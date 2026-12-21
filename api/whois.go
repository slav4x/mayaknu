package main

import (
	"context"
	"strings"
	"time"

	"golang.org/x/net/idna"
	"golang.org/x/net/publicsuffix"
)

type registration struct {
	Status       string   `json:"status"`
	Registrar    string   `json:"registrar"`
	RegisteredAt string   `json:"registeredAt"`
	ExpiresAt    string   `json:"expiresAt"`
	Nameservers  []string `json:"nameservers"`
	States       []string `json:"states"`
}

func registeredName(host string) string {
	candidate := host
	for {
		suffix, icann := publicsuffix.PublicSuffix(candidate)
		if icann || !strings.Contains(suffix, ".") {
			prefix, found := strings.CutSuffix(host, "."+suffix)
			if !found {
				return ""
			}
			return prefix[strings.LastIndexByte(prefix, '.')+1:] + "." + suffix
		}
		// Private suffixes decentralize cookie policy, not domain registration.
		_, candidate, _ = strings.Cut(suffix, ".")
	}
}

func registrationDate(raw string) string {
	value := strings.TrimSpace(raw)
	if _, err := time.Parse(time.RFC3339, value); err == nil {
		return value
	}
	if _, err := time.Parse(time.DateOnly, value); err == nil {
		return value
	}
	return ""
}

func whoisReport(ctx context.Context, domain string, report M) {
	var data registration
	var source, protocol, issue string
	if strings.HasSuffix(domain, ".ru") || strings.HasSuffix(domain, ".xn--p1ai") {
		source, protocol = tciHost, "whois"
		data, issue = queryTCI(ctx, domain)
	} else {
		protocol = "rdap"
		data, source, issue = queryRDAP(ctx, domain)
	}
	if data.Nameservers == nil {
		data.Nameservers = []string{}
	}
	if data.States == nil {
		data.States = []string{}
	}
	if issue != "" {
		data.Status = "unknown"
	} else {
		issue = "complete"
	}
	report["stage"], report["stop"] = "registration", issue
	report["domain"], report["source"], report["protocol"] = domain, source, protocol
	display, err := idna.Lookup.ToUnicode(domain)
	if err != nil {
		display = domain
	}
	report["displayDomain"] = display
	report["registration"] = data
}
