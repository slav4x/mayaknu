package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"golang.org/x/net/publicsuffix"
	"io"
	"log"
	"mime"
	"net/http"
	"net/netip"
	"os"
	"strconv"
	"sync"
	"time"
)

const pruneInterval = 10 * time.Second

type limitHit struct {
	at    time.Time
	group string
}

type limiter struct {
	sync.Mutex
	hits   map[string][]limitHit
	active map[string]int
}

func newLimiter() *limiter {
	return &limiter{hits: map[string][]limitHit{}, active: map[string]int{}}
}

var limits = newLimiter()

func recentHits(hits []limitHit, now time.Time) []limitHit {
	cutoff := now.Add(-time.Minute)
	for len(hits) > 0 && !hits[0].at.After(cutoff) {
		hits = hits[1:]
	}
	return hits
}

func (l *limiter) prune(now time.Time) {
	l.Lock()
	defer l.Unlock()
	for k, t := range l.hits {
		t = recentHits(t, now)
		if len(t) == 0 {
			delete(l.hits, k)
		} else {
			l.hits[k] = t
		}
	}
}

func (l *limiter) enter(key string, n, parallel int) bool {
	return l.reserve(key, "", n, parallel) == 0
}

func (l *limiter) reserveClient(ip, kind string) int {
	if kind == "http-status" || kind == "redirects" {
		kind = "availability"
	}
	return l.reserve(ip, kind, 20, 10)
}

// reserve returns zero on admission or the number of seconds to wait.
// One history per IP keeps the overall and per-group decisions atomic.
func (l *limiter) reserve(key, group string, n, parallel int) int {
	l.Lock()
	defer l.Unlock()
	now := time.Now()
	history, known := l.hits[key]
	if !known && len(l.hits) >= 4096 {
		return int(pruneInterval / time.Second)
	}
	hits := recentHits(history, now)
	var wait time.Duration
	if len(hits) >= n {
		wait = hits[len(hits)-n].at.Add(time.Minute).Sub(now)
	}
	if group != "" {
		count := 0
		for i := len(hits) - 1; i >= 0; i-- {
			if hits[i].group != group {
				continue
			}
			count++
			if count == 10 {
				wait = max(wait, hits[i].at.Add(time.Minute).Sub(now))
				break
			}
		}
	}
	if l.active[key] >= parallel {
		wait = max(wait, 2*time.Second)
	}
	if wait > 0 {
		return int((wait + time.Second - 1) / time.Second)
	}
	l.hits[key] = append(hits, limitHit{at: now, group: group})
	l.active[key]++
	return 0
}

func (l *limiter) leave(key string) {
	l.Lock()
	defer l.Unlock()
	l.active[key]--
	if l.active[key] == 0 {
		delete(l.active, key)
	}
}

var slots = make(chan struct{}, 24)
var journal *checkJournal

func check(w http.ResponseWriter, q *http.Request) {
	id := rand.Text()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	fail := func(n int, code string) {
		log.Printf("id=%s api=%d reason=%s", id, n, code)
		w.WriteHeader(n)
		json.NewEncoder(w).Encode(M{"requestId": id, "code": code})
	}
	limited := func(seconds int) {
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		fail(429, "rate_limited")
	}
	if !settings.allowed(q) {
		fail(403, "forbidden")
		return
	}
	ip, ok := settings.clientIP(q)
	if !ok {
		fail(403, "forbidden")
		return
	}
	if typ, _, _ := mime.ParseMediaType(q.Header.Get("Content-Type")); typ != "application/json" {
		fail(415, "unsupported_media")
		return
	}
	var input struct {
		Kind     string
		Selector json.RawMessage
		Target   string
		Links    json.RawMessage
		Preview  json.RawMessage
		SEO      json.RawMessage
	}
	data, e := io.ReadAll(http.MaxBytesReader(w, q.Body, 8192))
	if e != nil {
		fail(413, "too_large")
		return
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || !errors.Is(dec.Decode(new(any)), io.EOF) {
		fail(400, "invalid_input")
		return
	}
	if !validAnalysisFlag(input.Kind, input.Preview) || !validAnalysisFlag(input.Kind, input.SEO) || !validAnalysisFlag(input.Kind, input.Links) {
		fail(400, "invalid_input")
		return
	}
	switch input.Kind {
	case "availability", "redirects", "http-status", "ssl", "dns", "email", "robots-txt", "sitemap", "whois", "speed":
	default:
		fail(400, "invalid_input")
		return
	}
	u, issue := parseTarget(input.Target, input.Kind == "whois")
	if issue != "" {
		if issue == "forbidden" {
			fail(403, issue)
		} else {
			fail(400, issue)
		}
		return
	}
	var selector string
	if input.Kind == "email" {
		var ok bool
		selector, ok = emailSelector(input.Selector, u.Host)
		if !ok {
			fail(400, "invalid_input")
			return
		}
	} else if input.Selector != nil {
		fail(400, "invalid_input")
		return
	}
	if input.Kind == "whois" {
		u.Host = registeredName(u.Host)
		if u.Host == "" {
			fail(400, "invalid_input")
			return
		}
	}
	if retry := limits.reserveClient(ip, input.Kind); retry != 0 {
		limited(retry)
		return
	}
	defer limits.leave(ip)
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	default:
		fail(503, "unavailable")
		return
	}
	domains := map[string]bool{}
	defer func() {
		for k := range domains {
			limits.leave(k)
		}
	}()
	var domainRetry int
	reserve := func(h string) bool {
		d, e := publicsuffix.EffectiveTLDPlusOne(h)
		if e != nil {
			d = h
		}
		if !domains[d] {
			if retry := limits.reserve(d, "", 30, 3); retry != 0 {
				domainRetry = retry
				return false
			}
			domains[d] = true
		}
		return true
	}
	lookup := func(ctx context.Context, h string) ([]netip.Addr, string) {
		if !reserve(h) {
			return nil, "rate_limited"
		}
		return resolve(ctx, h)
	}
	if !reserve(u.Host) {
		limited(domainRetry)
		return
	}
	start := time.Now()
	r := M{"kind": input.Kind, "requestId": id, "startedAt": start.UTC()}
	if journal != nil {
		target := u.Host
		if input.Kind != "email" && input.Kind != "dns" && input.Kind != "ssl" && input.Kind != "whois" {
			target = safe(u)
		}
		if err := journal.start(id, target, input.Kind, start); err != nil {
			log.Printf("id=%s journal insert: %v", id, err)
		} else {
			defer func() {
				if err := journal.finish(id, r, q.Context().Err()); err != nil {
					log.Printf("id=%s journal update: %v", id, err)
				}
			}()
		}
	}
	ctx, cancel := context.WithTimeout(q.Context(), 12*time.Second)
	defer cancel()
	loc := os.Getenv("PROBE_LOCATION")
	if loc == "" {
		loc = "Локальный сервер"
	}
	r["location"] = loc
	var page *seoPage
	if input.Kind == "dns" || input.Kind == "email" {
		if settings.dnsAddress == "" {
			r["stop"] = "unavailable"
			fail(503, "unavailable")
			return
		}
		if input.Kind == "email" {
			emailReport(ctx, u.Host, selector, r, queryDNS)
		} else {
			dnsReport(ctx, u.Host, r, queryDNS)
		}
	} else if input.Kind == "ssl" {
		r["host"] = u.Host
		r["checkedAt"] = start.UTC()
		r["certificate"] = nil
		r["verdict"] = "unknown"
		r["stage"] = "dns"
		ips, issue := lookup(ctx, u.Host)
		r["stop"] = issue
		if issue == "" {
			ssl(ctx, u.Host, ips, r)
		}
	} else if input.Kind == "robots-txt" {
		robotsReport(ctx, u, r, lookup)
	} else if input.Kind == "sitemap" {
		sitemapReport(ctx, u, r, lookup, requestProbeFile)
	} else if input.Kind == "whois" {
		whoisReport(ctx, u.Host, r)
	} else if input.Kind == "speed" {
		page = speedReport(ctx, u, r, string(input.SEO) == "true" || string(input.Links) == "true" || string(input.Preview) == "true", lookup, probeResponse)
	} else {
		inspect(ctx, u, r, lookup, measure)
	}
	if s, ok := r["steps"].([]M); !ok || len(s) == 0 {
		if r["stop"] == "unavailable" {
			fail(503, "unavailable")
			return
		}
		if r["stop"] == "blocked" {
			fail(403, "forbidden")
			return
		}
		if r["stop"] == "rate_limited" {
			limited(domainRetry)
			return
		}
	}
	r["durationMs"] = time.Since(start).Milliseconds()
	if page != nil {
		if string(input.Preview) == "true" {
			if thumbnail := page.thumbnail(); thumbnail != "" {
				r["preview"] = thumbnail
			}
		}
		if string(input.SEO) == "true" {
			r["seo"] = page.analyze(ctx)
		}
		if string(input.Links) == "true" {
			r["links"] = page.links(ctx)
		}
	}
	class := 0
	if steps, ok := r["steps"].([]M); ok && len(steps) > 0 {
		class = steps[len(steps)-1]["status"].(int) / 100
	}
	log.Printf("id=%s kind=%s stage=%s stop=%s class=%d elapsed=%dms", id, input.Kind, r["stage"], r["stop"], class, r["durationMs"])
	json.NewEncoder(w).Encode(r)
}
func main() {
	var err error
	settings, err = loadPolicy()
	if err != nil {
		log.Fatal(err)
	}
	if path := os.Getenv("CHECK_JOURNAL_PATH"); path != "" {
		journal, err = openCheckJournal(path)
		if err != nil {
			log.Fatalf("open check journal: %v", err)
		}
	}
	// Очистка даже при отсутствии новых запросов.
	go func() {
		ticker := time.NewTicker(pruneInterval)
		defer ticker.Stop()
		for now := range ticker.C {
			limits.prune(now)
		}
	}()

	addr := "127.0.0.1:8080"
	if os.Getenv("LOCAL_CADDY") == "1" && settings.proxy != "127.0.0.1" {
		addr = ":8080"
	}
	http.HandleFunc("POST /api/v1/check", check)
	if password := os.Getenv("CHECK_JOURNAL_PASSWORD"); journal != nil && password != "" {
		httpsHost := ""
		if os.Getenv("CHECK_JOURNAL_HTTPS") == "1" {
			httpsHost = settings.ownHost
		}
		handler := journal.protectedPage(password, httpsHost)
		http.HandleFunc("GET /api/journal/{$}", handler)
		http.HandleFunc("POST /api/journal/{$}", handler)
	}
	http.HandleFunc("GET /readyz", ready)
	http.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) })
	log.Fatal((&http.Server{Addr: addr, MaxHeaderBytes: 16 << 10, ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 5 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second}).ListenAndServe())
}
