package main

import (
	"context"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"testing"
)

func TestRobotsRules(t *testing.T) {
	const rules = "\ufeffUser-agent: *\r\n" +
		"Disallow: /\r\n" +
		"User-agent: YaNdEx\r\n" +
		"Disallow: /catalog\r\n" +
		"Allow: /catalog/public$ # exception\r\n" +
		"User-agent: Googlebot\r\n" +
		"Sitemap: https://example.org/sitemap.xml\r\n" +
		"Disallow: /catalog/public\r\n" +
		"User-agent: Googlebot\r\n" +
		"Allow: /catalog/public\r\n" +
		"Disallow: /catalog/*?print=1$\r\n" +
		"Disallow: /папка/%7E\r\n" +
		"Disallow: /escaped%2Fslash\r\n" +
		"Disallow: \r\n" +
		"User-agent: YandexBot\r\n" +
		"Disallow: /only-yandexbot\r\n"
	for _, tt := range []struct {
		body, path, agent, access, reason string
		line                              int
	}{
		{rules, "/catalog/public", "Googlebot", "allowed", "rule", 10},
		{rules, "/catalog/public?print=1", "Googlebot", "disallowed", "rule", 11},
		{rules, "/catalog/public?print=12", "Googlebot", "allowed", "rule", 10},
		{rules, "/catalog/public", "YandexBot", "allowed", "no_match", 0},
		{rules, "/only-yandexbot", "YandexBot", "disallowed", "rule", 16},
		{rules, "/папка/~", "Googlebot", "disallowed", "rule", 12},
		{rules, "/escaped%2fslash", "Googlebot", "disallowed", "rule", 13},
		{rules, "/escaped/slash", "Googlebot", "allowed", "no_match", 0},
		{"User-agent: Yandex\nDisallow: /catalog\nAllow: /catalog/public$\n", "/catalog/public", "YandexBot", "allowed", "rule", 3},
		{"User-agent: Yandex\nDisallow: /catalog\nAllow: /catalog/public$\n", "/catalog/public?x=1", "YandexBot", "disallowed", "rule", 2},
		{"User-agent: *\nDisallow: /\n", "/", "Googlebot", "disallowed", "rule", 2},
		{"User-agent: Googlebot\nUser-agent: Yandex\nDisallow: /\n", "/", "YandexBot", "disallowed", "rule", 3},
		{"User-agent: googlebot*\nDisallow: /\n", "/", "Googlebot", "disallowed", "rule", 2},
		{"User-agent: googlebot/2.1\nDisallow: /\nAllow: /index.html\n", "/", "Googlebot", "allowed", "rule", 3},
		{"User-agent: Other\nDisallow: /\n", "/", "Googlebot", "allowed", "no_group", 0},
	} {
		u, err := url.Parse("https://example.org" + tt.path)
		if err != nil {
			t.Fatal(err)
		}
		got := evaluateRobots(tt.body, u, tt.agent)
		line := 0
		if got.Rule != nil {
			line = got.Rule.Line
		}
		if got.Access != tt.access || got.Reason != tt.reason || line != tt.line {
			t.Errorf("%s %s: %s, %s, line %d; want %s, %s, line %d", tt.agent, tt.path, got.Access, got.Reason, line, tt.access, tt.reason, tt.line)
		}
	}
}

func TestFetchRobots(t *testing.T) {
	page, _ := url.Parse("https://example.org/page?private=marker")
	lookup := func(_ context.Context, host string) ([]netip.Addr, string) {
		if host == "closed.example.net" {
			return nil, "blocked"
		}
		return []netip.Addr{netip.MustParseAddr("192.0.2.1")}, ""
	}
	const body = "User-agent: *\nDisallow: /page\n"
	for _, tt := range []struct {
		name, redirect, body, stop string
		code                       int
	}{
		{"direct", "", body, "", 200},
		{"public redirect", "https://cdn.example.net/rules?version=1", body, "", 200},
		{"loop", "/robots.txt", "", "loop", 302},
		{"blocked redirect", "https://closed.example.net/rules", "", "blocked", 302},
		{"oversize", "", strings.Repeat("x", robotsSizeLimit+1), "robots_too_large", 200},
		{"missing", "", "", "", 404},
		{"unavailable", "", "", "", 503},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			file := fetchRobots(context.Background(), page, lookup, func(_ context.Context, u *url.URL, _ []netip.Addr) (*http.Response, error) {
				calls++
				if calls == 1 && u.String() != "https://example.org/robots.txt" {
					t.Fatalf("first request: %s", u)
				}
				if calls == 1 && tt.redirect != "" {
					return &http.Response{StatusCode: 302, Header: http.Header{"Location": {tt.redirect}}, Body: http.NoBody}, nil
				}
				if calls > 1 && u.String() != tt.redirect {
					t.Fatalf("redirect request: %s", u)
				}
				return &http.Response{StatusCode: tt.code, Body: io.NopCloser(strings.NewReader(tt.body))}, nil
			})
			if file.stop != tt.stop || file.status != tt.code || strings.Contains(file.url, "?") {
				t.Fatalf("file: stop=%q code=%d url=%q", file.stop, file.status, file.url)
			}
			if tt.redirect != "" && tt.stop == "" && calls != 2 || tt.stop == "blocked" && calls != 1 {
				t.Fatalf("sent %d requests", calls)
			}
		})
	}
	for _, status := range []int{404, 403, 429, 503} {
		google := robotsFileDecision(robotsFile{status: status}, page, "Googlebot")
		yandex := robotsFileDecision(robotsFile{status: status}, page, "YandexBot")
		if (google.Access == "allowed") != (status == 404 || status == 403) ||
			(yandex.Access == "allowed") != (status == 404) {
			t.Errorf("HTTP %d: Google %q, Yandex %q", status, google.Access, yandex.Access)
		}
	}
}
