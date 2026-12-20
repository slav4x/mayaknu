package main

import (
	"net/url"
	"strings"
	"unicode/utf8"
)

type robotsRule struct {
	Directive string `json:"directive"`
	Pattern   string `json:"pattern"`
	Line      int    `json:"line"`
}

type robotsDecision struct {
	Agent  string      `json:"agent"`
	Access string      `json:"access"`
	Reason string      `json:"reason"`
	Group  string      `json:"group"`
	Rule   *robotsRule `json:"rule"`
}

type robotsGroup struct {
	agents []string
	rules  []robotsRule
}

func parseRobots(body string, yandex bool) []robotsGroup {
	body = strings.TrimPrefix(body, "\ufeff")
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")
	var groups []robotsGroup
	var current robotsGroup
	sawRule := false
	finish := func() {
		if len(current.agents) > 0 {
			groups = append(groups, current)
		}
		current = robotsGroup{}
		sawRule = false
	}
	lineNumber := 0
	for raw := range strings.SplitSeq(body, "\n") {
		lineNumber++
		if yandex && strings.TrimSpace(raw) == "" {
			finish()
			continue
		}
		line, _, _ := strings.Cut(raw, "#")
		directive, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		switch strings.ToLower(strings.TrimSpace(directive)) {
		case "user-agent":
			if value == "" {
				continue
			}
			if sawRule {
				finish()
			}
			current.agents = append(current.agents, value)
		case "allow", "disallow":
			if len(current.agents) == 0 {
				continue
			}
			sawRule = true
			if value == "" || !utf8.ValidString(value) || value[0] != '/' && value[0] != '*' {
				continue
			}
			name := "Disallow"
			if strings.EqualFold(strings.TrimSpace(directive), "allow") {
				name = "Allow"
			}
			current.rules = append(current.rules, robotsRule{name, value, lineNumber})
		}
	}
	finish()
	return groups
}

func robotsAgentRank(value, agent string) int {
	value = strings.ToLower(value)
	if agent == "Googlebot" {
		if strings.Fields(value)[0] == "*" {
			return 1
		}
		if end := strings.IndexFunc(value, func(r rune) bool {
			return !(r >= 'a' && r <= 'z' || r == '-' || r == '_')
		}); end >= 0 {
			value = value[:end]
		}
	}
	switch {
	case value == strings.ToLower(agent):
		return 3
	case agent == "YandexBot" && value == "yandex":
		return 2
	case value == "*":
		return 1
	}
	return 0
}

func evaluateRobots(body string, target *url.URL, agent string) robotsDecision {
	yandex := agent == "YandexBot"
	groups := parseRobots(body, yandex)
	path := target.EscapedPath()
	if target.RawQuery != "" || target.ForceQuery {
		path += "?" + target.RawQuery
	}
	path = robotsOctets(path)
	decision := robotsDecision{Agent: agent, Access: "allowed", Reason: "no_group"}
	bestRank, bestLength := 0, -1
	for _, group := range groups {
		rank, selected := 0, ""
		for _, value := range group.agents {
			if candidate := robotsAgentRank(value, agent); candidate > rank {
				rank, selected = candidate, value
			}
		}
		if rank == 0 || rank < bestRank {
			continue
		}
		if rank > bestRank {
			bestRank, bestLength = rank, -1
			decision.Group, decision.Rule = selected, nil
			decision.Access, decision.Reason = "allowed", "no_match"
		}
		for _, rule := range group.rules {
			pattern := robotsOctets(rule.Pattern)
			if !matchRobotsPath(path, pattern) {
				// Google also applies an Allow for an index document to its directory URL.
				slash := strings.LastIndexByte(pattern, '/')
				if yandex || rule.Directive != "Allow" || slash < 0 ||
					!strings.HasPrefix(pattern[slash+1:], "index.htm") {
					continue
				}
				pattern = pattern[:slash+1] + "$"
				if !matchRobotsPath(path, pattern) {
					continue
				}
			}
			if len(pattern) < bestLength ||
				len(pattern) == bestLength && (rule.Directive == "Disallow" || decision.Access == "allowed") {
				continue
			}
			bestLength = len(pattern)
			decision.Rule, decision.Group, decision.Reason = &rule, selected, "rule"
			decision.Access = "disallowed"
			if rule.Directive == "Allow" {
				decision.Access = "allowed"
			}
		}
	}
	return decision
}

func matchRobotsPath(path, pattern string) bool {
	anchored := strings.HasSuffix(pattern, "$")
	pattern = strings.TrimSuffix(pattern, "$")
	prefix, rest, wildcard := strings.Cut(pattern, "*")
	path, matched := strings.CutPrefix(path, prefix)
	if !matched {
		return false
	}
	if !wildcard {
		return !anchored || path == ""
	}
	if anchored {
		last := strings.LastIndexByte(rest, '*')
		path, matched = strings.CutSuffix(path, rest[last+1:])
		if !matched {
			return false
		}
		rest = rest[:last+1]
	}
	for literal := range strings.SplitSeq(rest, "*") {
		_, after, ok := strings.Cut(path, literal)
		if !ok {
			return false
		}
		path = after
	}
	return true
}

// Decode escaped unreserved bytes and use uppercase escapes for non-ASCII bytes
// and escaped reserved bytes. Literal * and $ keep their meaning in patterns.
func robotsOctets(value string) string {
	const hex = "0123456789ABCDEF"
	var normalized strings.Builder
	normalized.Grow(len(value))
	for i := 0; i < len(value); i++ {
		b := value[i]
		escaped := false
		if b == '%' && i+2 < len(value) {
			hi := strings.IndexByte(hex, upperASCII(value[i+1]))
			lo := strings.IndexByte(hex, upperASCII(value[i+2]))
			if hi >= 0 && lo >= 0 {
				escaped = true
				b = byte(hi<<4 | lo)
				i += 2
			}
		}
		unreserved := b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z' ||
			b >= '0' && b <= '9' || strings.ContainsRune("-._~", rune(b))
		if b >= 128 || escaped && !unreserved {
			normalized.WriteByte('%')
			normalized.WriteByte(hex[b>>4])
			normalized.WriteByte(hex[b&15])
		} else {
			normalized.WriteByte(b)
		}
	}
	return normalized.String()
}

func upperASCII(value byte) byte {
	if value >= 'a' && value <= 'f' {
		return value - ('a' - 'A')
	}
	return value
}
