package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

func seoGzip(t *testing.T, raw string) []byte {
	t.Helper()
	var b bytes.Buffer
	writer := gzip.NewWriter(&b)
	if _, err := io.WriteString(writer, raw); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestSEOAuditUsesFinalSpeedBody(t *testing.T) {
	body := seoGzip(t, `<!doctype html><html><head>
 <base href="/shop/">
 <title>  Чай &amp; кофе </title>
 <meta NAME="description" content="Описание   товара">
 <meta name="ROBOTS" content="index, follow"><meta name="yandexbot" content="noindex">
 <link rel="CANONICAL" href="42?private=1#private"><link rel="canonical" href="other">
 <meta property="og:title" content="Чай"><meta property="og:description" content="Зелёный">
 <meta property="og:image" content="//CDN.example.org/image.png?private=1">
 <script type="application/ld+json">{"@graph":[{"@type":["Product","Thing"]},{"@type":"Product","price":"private"}]}</script>
 <script type="application/ld+json">{bad}</script>
 <script type="application/ld+json"></script>
 </head>
 <body><template><script>alert()</script><h1>private</h1></template>
 <h1>Купить <strong>чай</strong><script>private</script><br>в Москве</h1><h1>Второй</h1></body></html>`)
	first, _ := url.Parse("https://example.org/?private=1")
	lookup := func(context.Context, string) ([]netip.Addr, string) { return nil, "" }
	calls := 0
	report := M{}
	page := speedReport(t.Context(), first, report, true, lookup, func(_ context.Context, u *url.URL, _ []netip.Addr, _ time.Time, _ string) (*http.Response, any, string, string) {
		calls++
		if calls == 1 {
			return &http.Response{StatusCode: 301, Header: http.Header{"Location": {"https://new.example.org/start?private=2"}}, Body: http.NoBody}, 20, "done", "complete"
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Encoding": {"gzip"}, "Content-Type": {"text/html; charset=utf-8"}, "X-Robots-Tag": {"googlebot: none", "noarchive"}}, Body: io.NopCloser(bytes.NewReader(body))}, 25, "done", "complete"
	})
	if calls != 2 || report["stop"] != "complete" || report["transfer"].(M)["bytes"] != int64(len(body)) || page == nil {
		t.Fatal(calls, report)
	}
	got := page.analyze(t.Context())
	if got.Status != "ok" || got.Version != 1 || got.Title != "Чай & кофе" || got.Description != "Описание товара" || got.H1 != "Купить чай в Москве" || got.H1Count != 2 ||
		got.Canonical != "https://new.example.org/shop/42" || got.CanonicalCount != 2 || got.OGTitle != "Чай" || got.OGDescription != "Зелёный" || got.OGImage != "https://cdn.example.org/image.png" ||
		!slices.Equal(got.XRobotsTag, []string{"googlebot: none", "noarchive"}) || !slices.Equal(got.Robots, []string{"index, follow", "yandexbot: noindex"}) ||
		got.JSONLDCount != 3 || got.JSONLDErrors != 2 || !slices.Equal(got.JSONLDTypes, []string{"Product", "Thing"}) {
		t.Fatalf("%+v", got)
	}
	report["seo"] = got
	raw, err := json.Marshal(report)
	if err != nil || bytes.Contains(raw, []byte("private")) {
		t.Fatal(err, string(raw))
	}
}

func TestSEOParsingLimits(t *testing.T) {
	target, _ := url.Parse("https://example.org/")
	for _, tc := range []struct {
		mime, encoding string
		body           []byte
		status         string
	}{
		{"application/json", "", []byte("{}"), "not_html"},
		{"text/html", "gzip", seoGzip(t, strings.Repeat("a", speedBodyLimit+1)), "too_large"},
		{"text/html", "gzip", []byte("bad"), "unreadable"},
		{"text/html", "br", []byte("bad"), "unreadable"},
		{"text/html", "", []byte(strings.Repeat(`<meta name="robots" content="none">`, 33)), "unreadable"},
		{"", "", []byte("<!DOCTYPE html><title>ok</title>"), "ok"},
	} {
		p := seoPage{target, http.Header{"Content-Type": {tc.mime}, "Content-Encoding": {tc.encoding}, "X-Robots-Tag": {"noindex"}}, tc.body}
		got := p.analyze(t.Context())
		if got.Status != tc.status || !slices.Equal(got.XRobotsTag, []string{"noindex"}) || got.Robots == nil || len(got.Robots) != 0 {
			t.Fatal(got)
		}
	}
	p := seoPage{target, http.Header{"Content-Type": {"text/html; charset=windows-1251"}}, []byte("<title>\xCC\xE8\xF0</title>")}
	if got := p.analyze(t.Context()); got.Title != "Мир" {
		t.Fatal(got)
	}
	for _, raw := range []string{"javascript:alert(1)", "data:text/plain,abc", "https://u:pass@example.org/", ""} {
		if seoAddress(target, raw) != "" {
			t.Fatal(raw)
		}
	}
}

func TestSEOFlagValidation(t *testing.T) {
	for _, payload := range []string{
		`{"kind":"dns","target":"example.org","seo":true}`,
		`{"kind":"speed","target":"example.org","seo":null}`,
		`{"kind":"speed","target":"example.org","seo":"true"}`,
	} {
		q := httptest.NewRequest("POST", "/", strings.NewReader(payload))
		q.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		check(w, q)
		if w.Code != 400 {
			t.Fatalf("%s: %d", payload, w.Code)
		}
	}
}
