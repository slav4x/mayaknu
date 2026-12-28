package main

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"sync"
)

var selectorLabel = regexp.MustCompile(`^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)

func emailSelector(raw json.RawMessage, host string) (string, bool) {
	if len("_dmarc."+host) > 253 {
		return "", false
	}
	if raw == nil {
		return "", true
	}
	var s string
	if string(raw) == "null" || json.Unmarshal(raw, &s) != nil || len(s+"._domainkey."+host) > 253 {
		return "", false
	}
	for _, label := range strings.Split(s, ".") {
		if !selectorLabel.MatchString(label) {
			return "", false
		}
	}
	return strings.ToLower(s), true
}

func emailReport(ctx context.Context, host, selector string, r M, query func(context.Context, *answer)) {
	answers := []answer{
		{Name: host, Type: "MX", Records: []record{}},
		{Name: host, Type: "TXT", Records: []record{}},
		{Name: "_dmarc." + host, Type: "TXT", Records: []record{}},
	}
	if selector != "" {
		answers = append(answers, answer{Name: selector + "._domainkey." + host, Type: "TXT", Records: []record{}})
	}
	var wg sync.WaitGroup
	for i := range answers {
		wg.Go(func() { query(ctx, &answers[i]) })
	}
	wg.Wait()
	failed := 0
	for _, a := range answers {
		switch a.Status {
		case "ok", "nodata", "nxdomain":
		default:
			failed++
		}
	}
	r["host"], r["selector"], r["stage"], r["answers"] = host, selector, "dns", answers
	r["stop"] = "complete"
	if failed == len(answers) {
		r["stop"] = "dns_error"
	} else if failed > 0 {
		r["stop"] = "partial"
	}
}
