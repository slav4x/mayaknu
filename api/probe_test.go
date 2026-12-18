package main

import (
	"context"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestTarget(t *testing.T) {
	for _, s := range []string{"127.0.0.1", "https://[::1]", "http://user@example.com", "ftp://example.com", "foo.local", "example.com:2222", "foo.internal", "https://a.com:9999"} {
		if _, e := parse(s); e == "" {
			t.Error(s)
		}
	}
	for _, s := range []string{"127.0.0.1", "::ffff:10.0.0.1", "169.254.169.254", "fc00::1", "192.168.1.1", "100.64.0.1"} {
		if public(netip.MustParseAddr(s)) {
			t.Error(s)
		}
	}
	u, _ := parse("http://пример.рф/Cat?a=b#z")
	if safe(u) != "http://xn--e1afmkfd.xn--p1ai/Cat" {
		t.Error(u)
	}
}
func TestSteps(t *testing.T) {
	for _, test := range []struct {
		loc, stop string
		n         int
	}{{"/b", "complete", 2}, {"/", "loop", 1}, {"http://127.0.0.1", "blocked", 1}, {"", "missing_location", 1}, {"?x=1", "loop", 2}} {
		u, _ := parse("example.org")
		r := M{}
		inspect(context.Background(), u, r, func(context.Context, string) ([]netip.Addr, string) { return nil, "" }, func(_ context.Context, v *url.URL, _ []netip.Addr, _ time.Time) (int, []string, any, string, string) {
			if v.Path == "/b" {
				return 404, nil, 3, "done", "complete"
			}
			return 301, []string{test.loc}, 2, "done", "complete"
		})
		if r["stop"] != test.stop || len(r["steps"].([]M)) != test.n {
			t.Fatal(r)
		}
	}
}
func TestReject(t *testing.T) {
	for _, data := range []string{`{"kind":"ssl","target":"localhost"}`, `{"kind":"ssl","target":"example.com","method":"POST"}`} {
		w := httptest.NewRecorder()
		q := httptest.NewRequest("POST", "/api/v1/check", strings.NewReader(data))
		q.Header.Set("Content-Type", "application/json")
		check(w, q)
		if w.Code < 400 {
			t.Fatal(data)
		}
	}
}

func TestPartialAndLimit(t *testing.T) {
	for _, mode := range []string{"timeout", "limit", "blocked", "unavailable"} {
		u, _ := parse("example.org")
		r := M{}
		inspect(context.Background(), u, r, func(_ context.Context, h string) ([]netip.Addr, string) {
			if h == "denied.example.org" {
				return nil, mode
			}
			return nil, ""
		}, func(_ context.Context, v *url.URL, _ []netip.Addr, _ time.Time) (int, []string, any, string, string) {
			if mode == "timeout" && v.Path != "/" {
				return 0, nil, nil, "http", "timeout"
			}
			dest := v.Path + "a"
			if mode == "blocked" || mode == "unavailable" {
				dest = "https://denied.example.org/"
			}
			return 301, []string{dest}, 1, "done", "complete"
		})
		steps := r["steps"].([]M)
		if r["stop"] != mode || len(steps) > 11 {
			t.Fatal(r)
		}
		if mode == "unavailable" && len(steps) != 1 {
			t.Fatal(r)
		}
		if mode == "blocked" && (steps[0]["to"] != nil || r["stoppedAt"] != nil) {
			t.Fatal(r)
		}
		if mode == "timeout" && (len(steps) != 1 || r["transitions"] != 1) {
			t.Fatal(r)
		}
	}
}

func TestLimiterExpiry(t *testing.T) {
	l := limiter{hits: map[string][]time.Time{}, active: map[string]int{}}
	if !l.enter("example.org", 1, 1) {
		t.Fatal("first attempt rejected")
	}
	l.leave("example.org")
	if l.enter("example.org", 1, 1) {
		t.Fatal("limit not applied")
	}
	now := time.Now()
	l.hits["other"] = []time.Time{now.Add(time.Minute)}
	l.prune(now.Add(61 * time.Second))
	if _, ok := l.hits["example.org"]; ok || len(l.hits["other"]) != 1 {
		t.Fatal("unexpected cleanup")
	}
}
