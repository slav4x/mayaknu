package main

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func TestClientAuditBudget(t *testing.T) {
	l := newLimiter()
	const ip = "192.0.2.9"
	accept := func(kind string) {
		t.Helper()
		if retry := l.reserveClient(ip, kind); retry != 0 {
			t.Fatalf("rejected %s after %d requests", kind, len(l.hits[ip]))
		}
		l.leave(ip)
	}
	accept("redirects")
	accept("dns")
	for range 2 {
		for _, kind := range []string{"availability", "ssl", "dns", "robots-txt", "sitemap", "whois", "speed"} {
			accept(kind)
		}
	}
	for range 4 {
		accept("http-status")
	}
	if l.reserveClient(ip, "whois") == 0 || len(l.hits[ip]) != 20 {
		t.Fatal("expected 20 requests per client")
	}
}

func TestClientLimitWindow(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := newLimiter()
		const ip = "192.0.2.10"
		attempt := func(kind string, want int) {
			t.Helper()
			got := l.reserveClient(ip, kind)
			if got != want {
				t.Fatalf("%s retry after %d seconds, want %d", kind, got, want)
			}
			if got == 0 {
				l.leave(ip)
			}
		}
		for range 10 {
			attempt("dns", 0)
		}
		time.Sleep(15 * time.Second)
		attempt("dns", 45)
		for i := range 10 {
			attempt([]string{"availability", "http-status", "redirects"}[i%3], 0)
		}
		time.Sleep(500 * time.Millisecond)
		attempt("redirects", 60)
		attempt("speed", 45)
		time.Sleep(45*time.Second - 500*time.Millisecond)
		attempt("availability", 15)
		attempt("dns", 0)
		time.Sleep(15 * time.Second)
		attempt("http-status", 0)
		l.prune(time.Now().Add(time.Minute))
		if len(l.hits) != 0 || len(l.active) != 0 {
			t.Fatal("stale quota entries")
		}
	})
}

func TestLimiterKeyCapacity(t *testing.T) {
	l := newLimiter()
	for i := range 4096 {
		key := strconv.Itoa(i)
		if l.reserveClient(key, "dns") != 0 {
			t.Fatalf("rejected key %s", key)
		}
		l.leave(key)
	}
	if l.reserveClient("next", "ssl") == 0 || l.reserveClient("1", "ssl") != 0 || len(l.hits) != 4096 {
		t.Fatal("expected a full table to admit only existing keys")
	}
	l.leave("1")
	l.prune(time.Now().Add(time.Minute))
	if l.reserveClient("next", "ssl") != 0 {
		t.Fatal("pruning did not free key slots")
	}
}

func TestConcurrentClientLimit(t *testing.T) {
	l := newLimiter()
	const ip = "192.0.2.11"
	var wg sync.WaitGroup
	for i := range 16 {
		wg.Go(func() {
			retry := l.reserveClient(ip, []string{"dns", "ssl"}[i%2])
			if retry != 0 && retry != 2 {
				t.Errorf("unexpected retry %d", retry)
			}
		})
	}
	wg.Wait()
	if len(l.hits[ip]) != 10 || l.active[ip] != 10 {
		t.Fatalf("admitted %d requests, active %d", len(l.hits[ip]), l.active[ip])
	}
	l.leave(ip)
	if l.reserveClient(ip, "speed") != 0 {
		t.Fatal("client slot not released")
	}
}

func TestDomainConcurrencyRetryAfter(t *testing.T) {
	const domain = "example.net"
	const ip = "192.0.2.12"
	defer delete(limits.hits, domain)
	defer delete(limits.hits, ip)
	for range 3 {
		if !limits.enter(domain, 30, 3) {
			t.Fatal("unexpected domain limit")
		}
		defer limits.leave(domain)
	}
	q := httptest.NewRequest("POST", "/api/v1/check", strings.NewReader(`{"kind":"dns","target":"www.example.net"}`))
	q.Header.Set("Content-Type", "application/json")
	q.RemoteAddr = ip + ":1234"
	w := httptest.NewRecorder()
	check(w, q)
	if w.Code != 429 || w.Header().Get("Retry-After") != "2" || len(limits.hits[domain]) != 3 {
		t.Fatalf("HTTP %d, Retry-After %s, domain hits %d", w.Code, w.Header().Get("Retry-After"), len(limits.hits[domain]))
	}
}
