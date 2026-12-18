package main

import (
	"context"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"runtime"
	"sort"
	"sync"
	"testing"
	"time"
)

// Controlled targets only. Exercise the redirect engine without external traffic.
func TestSustainedProbes(t *testing.T) {
	duration := os.Getenv("PROBE_LOAD_DURATION")
	if duration == "" {
		t.Skip("set PROBE_LOAD_DURATION for a sustained run")
	}
	d, err := time.ParseDuration(duration)
	if err != nil || d <= 0 {
		t.Fatal(duration)
	}
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	var timings [10][]time.Duration
	var wg sync.WaitGroup
	until := time.Now().Add(d)
	pool := limiter{hits: map[string][]time.Time{}, active: map[string]int{}}
	for n := range timings {
		wg.Go(func() {
			host := fmt.Sprintf("fixture-%d.example.org", n)
			u, _ := url.Parse("https://" + host + "/")
			for time.Now().Before(until) {
				start := time.Now()
				if !pool.enter(host, 100000, 3) {
					t.Error("unexpected limit")
					return
				}
				slots <- struct{}{}
				r := M{}
				inspect(context.Background(), u, r, func(context.Context, string) ([]netip.Addr, string) { return nil, "" }, func(_ context.Context, v *url.URL, _ []netip.Addr, _ time.Time) (int, []string, any, string, string) {
					time.Sleep(50 * time.Millisecond)
					if v.Path == "/" {
						return 301, []string{"/final"}, 50, "done", "complete"
					}
					return 200, nil, 50, "done", "complete"
				})
				<-slots
				pool.leave(host)
				if r["stop"] != "complete" || r["transitions"] != 1 {
					t.Error(r)
					return
				}
				timings[n] = append(timings[n], time.Since(start))
			}
		})
	}
	wg.Wait()
	if len(pool.active) != 0 || len(slots) != 0 {
		t.Fatal("leaked slots")
	}
	runtime.GC()
	runtime.ReadMemStats(&after)
	var all []time.Duration
	for _, ts := range timings {
		all = append(all, ts...)
	}
	sort.Slice(all, func(i, j int) bool { return all[i] < all[j] })
	t.Logf("checks=%d p95=%s heap_before=%d heap_after=%d", len(all), all[len(all)*95/100], before.HeapAlloc, after.HeapAlloc)
}
