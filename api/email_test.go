package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEmailSelector(t *testing.T) {
	host := "shop.example.org"
	if s, ok := emailSelector(nil, host); !ok || s != "" {
		t.Fatal(s, ok)
	}
	if s, ok := emailSelector(json.RawMessage(`"Mail-1.A"`), host); !ok || s != "mail-1.a" {
		t.Fatal(s, ok)
	}
	for _, value := range []string{"null", "true", `""`, `"s._domainkey"`, `"mail."`, `"-a"`, `"a-"`, `"one..two"`, `"a b"`, `"x/y"`, `"` + strings.Repeat("x", 64) + `"`} {
		if _, ok := emailSelector(json.RawMessage(value), host); ok {
			t.Fatal(value)
		}
	}
	if _, ok := emailSelector(nil, strings.Repeat("a", 247)); ok {
		t.Fatal("oversized DMARC name")
	}
	if _, ok := emailSelector(json.RawMessage(`"x"`), strings.Repeat("a", 241)); ok {
		t.Fatal("oversized DKIM name")
	}
}
func TestEmailReport(t *testing.T) {
	for _, tc := range []struct {
		selector, status, stop string
		count                  int
	}{{"", "nodata", "complete", 3}, {"mail", "timeout", "partial", 4}, {"mail", "nxdomain", "complete", 4}, {"mail", "error", "dns_error", 4}} {
		r := M{}
		emailReport(t.Context(), "shop.example.org", tc.selector, r, func(ctx context.Context, a *answer) {
			a.Status = "nodata"
			if a.Type == "MX" || tc.status == "error" {
				a.Status = tc.status
			}
		})
		a := r["answers"].([]answer)
		if r["stop"] != tc.stop || len(a) != tc.count || a[0].Name != "shop.example.org" || a[0].Type != "MX" || a[1].Type != "TXT" || a[2].Name != "_dmarc.shop.example.org" || tc.count == 4 && a[3].Name != "mail._domainkey.shop.example.org" {
			t.Fatal(r)
		}
	}
}
func TestEmailSelectorRequest(t *testing.T) {
	for _, payload := range []string{`{"kind":"dns","target":"example.org","selector":"s"}`, `{"kind":"email","target":"example.org","selector":null}`, `{"kind":"email","target":"example.org","selector":"s._domainkey"}`} {
		req := httptest.NewRequest("POST", "/", strings.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		check(w, req)
		if w.Code != 400 {
			t.Fatal(payload, w.Code)
		}
	}
}
