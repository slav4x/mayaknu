package main

import (
	"context"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestSpeedReport(t *testing.T) {
	lookup := func(context.Context, string) ([]netip.Addr, string) { return nil, "" }
	for _, tc := range []struct {
		name   string
		status int
		body   io.Reader
		stop   string
		stage  string
		bytes  int64
	}{
		{"complete", 200, strings.NewReader("page"), "complete", "done", 4},
		{"exact limit", 200, strings.NewReader(strings.Repeat("a", speedBodyLimit)), "complete", "done", speedBodyLimit},
		{"body limit", 200, strings.NewReader(strings.Repeat("a", speedBodyLimit+1)), "body_limit", "body", speedBodyLimit},
		{"body timeout", 200, io.MultiReader(strings.NewReader("page"), iotest.ErrReader(context.DeadlineExceeded)), "timeout", "body", 4},
		{"HTTP error", 503, iotest.ErrReader(io.ErrUnexpectedEOF), "http_status", "done", -1},
		{"partial content", 206, iotest.ErrReader(io.ErrUnexpectedEOF), "http_status", "done", -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			start, _ := parse("https://example.org/?private=1")
			report := M{}
			page := speedReport(context.Background(), start, report, false, lookup, func(_ context.Context, target *url.URL, _ []netip.Addr, _ time.Time, encoding string) (*http.Response, any, string, string) {
				if encoding != "gzip" {
					t.Fatalf("unexpected Accept-Encoding %q", encoding)
				}
				if target.Path == "/" {
					return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"/page?private=2"}}, Body: io.NopCloser(iotest.ErrReader(io.ErrUnexpectedEOF))}, 20, "done", "complete"
				}
				return &http.Response{StatusCode: tc.status, Body: io.NopCloser(tc.body)}, 45, "done", "complete"
			})
			if page != nil {
				t.Fatal("ordinary speed check retained the response")
			}
			steps := report["steps"].([]M)
			if report["stop"] != tc.stop || report["stage"] != tc.stage || report["transitions"] != 1 || len(steps) != 2 {
				t.Fatal(report)
			}
			if steps[0]["url"] != "https://example.org/" || steps[0]["to"] != "https://example.org/page" || steps[1]["url"] != "https://example.org/page" || steps[1]["ttfbMs"] != 45 {
				t.Fatal(steps)
			}
			if tc.bytes < 0 {
				if report["transfer"] != nil {
					t.Fatal(report)
				}
			} else if transfer, ok := report["transfer"].(M); !ok || transfer["bytes"] != tc.bytes {
				t.Fatal(report)
			}
		})
	}
}
