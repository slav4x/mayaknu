package main

import (
	"bytes"
	"context"
	"log"
	"net"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestOriginAndPeer(t *testing.T) {
	p := policy{origin: "https://site.example.org"}
	for _, c := range []struct {
		host, origin string
		ok           bool
	}{
		{"site.example.org", "https://site.example.org", true},
		{"site.example.org", "http://site.example.org", false},
		{"spoof.org", "https://spoof.org", false},
		{"spoof.org", "https://site.example.org", false},
		{"localhost:4321", "http://localhost:4321", true},
		{"localhost:4321", "null", false},
	} {
		q := httptest.NewRequest("POST", "http://"+c.host+"/", nil)
		q.Header.Set("Origin", c.origin)
		if p.allowed(q) != c.ok {
			t.Error(c)
		}
		q.Header.Add("Origin", c.origin)
		if p.allowed(q) {
			t.Error("duplicate origin")
		}
	}
	q := httptest.NewRequest("POST", "/", nil)
	q.RemoteAddr = "192.0.2.1:1234"
	q.Header.Set("X-Real-IP", "192.0.2.2")
	if ip, ok := p.clientIP(q); !ok || ip != "192.0.2.1" {
		t.Fatal(ip)
	}
	p.proxy = "192.0.2.3"
	if _, ok := p.clientIP(q); ok {
		t.Fatal("untrusted peer")
	}
	p.proxy = "192.0.2.1"
	if ip, ok := p.clientIP(q); !ok || ip != "192.0.2.2" {
		t.Fatal(ip)
	}
	q.Header.Add("X-Real-IP", "192.0.2.3")
	if _, ok := p.clientIP(q); ok {
		t.Fatal("duplicate client")
	}
}

func TestResolverPolicy(t *testing.T) {
	old := settings
	defer func() { settings = old }()
	t.Setenv("SITE_ORIGIN", "https://site.example.org")
	t.Setenv("DENY_CIDRS", "8.8.8.0/24")
	var err error
	settings, err = loadPolicy()
	if err != nil {
		t.Fatal(err)
	}
	if _, issue := parse("sub.site.example.org"); issue != "forbidden" {
		t.Fatal(issue)
	}
	good := netip.MustParseAddr("1.1.1.1")
	ctx := context.Background()
	for _, bad := range []string{"::1", "fc00::1", "::ffff:10.1.1.1", "8.8.8.8"} {
		for allowed := 0; allowed <= 2; allowed++ {
			calls, dials := 0, 0
			lookup := func(context.Context, string, string) ([]netip.Addr, error) {
				calls++
				if calls <= allowed {
					return []netip.Addr{good}, nil
				}
				return []netip.Addr{good, netip.MustParseAddr(bad)}, nil
			}
			r := M{}
			u, _ := parse("example.org")
			inspect(ctx, u, r, func(ctx context.Context, h string) ([]netip.Addr, string) { return lookupTarget(ctx, h, lookup) }, func(_ context.Context, u *url.URL, ips []netip.Addr, _ time.Time) (int, []string, any, string, string) {
				if len(ips) != 1 || ips[0] != good {
					t.Fatal(ips)
				}
				dials++
				return 302, []string{u.Path + "next"}, 1, "done", "complete"
			})
			if dials != allowed || r["stop"] != "blocked" {
				t.Fatal(dials, r)
			}
		}
	}
	for _, want := range []string{"timeout", "dns_error", "unavailable"} {
		_, got := lookupTarget(ctx, "missing.example.org", func(_ context.Context, _, name string) ([]netip.Addr, error) {
			if name == "example.com." && want != "unavailable" {
				return []netip.Addr{good}, nil
			}
			if want == "timeout" {
				return nil, context.DeadlineExceeded
			}
			return nil, &net.DNSError{IsNotFound: true}
		})
		if got != want {
			t.Error(got, want)
		}
	}
}

func TestCapacityAndLogs(t *testing.T) {
	var buf bytes.Buffer
	defer log.SetOutput(log.Writer())
	log.SetOutput(&buf)
	const marker = "do-not-log"
	run := func(code int) {
		q := httptest.NewRequest("POST", "/", strings.NewReader(`{"kind":"availability","target":"example.org/?secret=do-not-log"}`))
		q.Header.Set("Content-Type", "application/json")
		q.RemoteAddr = "192.0.2.44:1234"
		w := httptest.NewRecorder()
		check(w, q)
		if w.Code != code || code == 429 && w.Header().Get("Retry-After") != "60" {
			t.Fatal(w.Code)
		}
	}
	if cap(slots) != 24 {
		t.Fatal(cap(slots))
	}
	for range cap(slots) {
		slots <- struct{}{}
	}
	defer func() {
		for len(slots) > 0 {
			<-slots
		}
		delete(limits.hits, "192.0.2.44")
	}()
	for range 10 {
		run(503)
	}
	run(429)
	if len(limits.active) > 0 || strings.Contains(buf.String(), marker) {
		t.Fatal("active slot or sensitive log")
	}
	pool := limiter{hits: map[string][]time.Time{}, active: map[string]int{}}
	for range 10 {
		for range 3 {
			if !pool.enter("example.org", 30, 3) {
				t.Fatal("early limit")
			}
		}
		if pool.enter("example.org", 30, 3) {
			t.Fatal("parallel limit")
		}
		for range 3 {
			pool.leave("example.org")
		}
	}
	if pool.enter("example.org", 30, 3) {
		t.Fatal("minute limit")
	}
}

func TestCancelledProbeReleasesSlots(t *testing.T) {
	q := httptest.NewRequest("POST", "/", strings.NewReader(`{"kind":"availability","target":"cancel.example.org"}`))
	q.Header.Set("Content-Type", "application/json")
	q.RemoteAddr = "192.0.2.45:1234"
	ctx, cancel := context.WithCancel(q.Context())
	cancel()
	w := httptest.NewRecorder()
	check(w, q.WithContext(ctx))
	defer delete(limits.hits, "192.0.2.45")
	defer delete(limits.hits, "example.org")
	if len(slots) != 0 || len(limits.active) != 0 || !strings.Contains(w.Body.String(), `"stop":"timeout"`) {
		t.Fatal(w.Code, w.Body.String())
	}
}
