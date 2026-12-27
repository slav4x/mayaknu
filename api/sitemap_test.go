package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"testing"
)

const exampleURLSet = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.org/page?x=1&amp;y=2</loc></url></urlset>`

func TestParseSitemap(t *testing.T) {
	for _, tt := range []struct {
		body, issue string
		count       int
	}{
		{exampleURLSet, "", 1},
		{"\ufeff" + exampleURLSet, "", 1},
		{`<html><body>Not a sitemap</body></html>`, "unsupported_format", 0},
		{`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>/relative</loc></url></urlset>`, "invalid_sitemap", 1},
		{`<urlset><url><loc>https://example.org/page</loc></url></urlset>`, "invalid_sitemap", 1},
		{strings.TrimSuffix(exampleURLSet, "</urlset>"), "invalid_xml", 1},
		{exampleURLSet + exampleURLSet, "invalid_xml", 1},
	} {
		parsed := parseSitemap(tt.body)
		if parsed.issue != tt.issue || parsed.entries != tt.count {
			t.Errorf("%s: entries=%d issue=%q; want %d %q", tt.body, parsed.entries, parsed.issue, tt.count, tt.issue)
		}
	}
}

func testSitemapLookup(_ context.Context, _ string) ([]netip.Addr, string) {
	return []netip.Addr{netip.MustParseAddr("192.0.2.1")}, ""
}

func sitemapResponse(status int, content string) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(content))}
}

func TestSitemapDiscoveryAndChildren(t *testing.T) {
	target, _ := url.Parse("https://example.org/")
	report := M{}
	var requested []string
	sitemapReport(context.Background(), target, report, testSitemapLookup,
		func(_ context.Context, u *url.URL, _ []netip.Addr) (*http.Response, error) {
			requested = append(requested, u.RequestURI())
			switch u.Path {
			case "/robots.txt":
				return sitemapResponse(200, "Sitemap: https://example.org/index.xml\r\nsitemap: https://example.org/other.xml\r\nSitemap: https://example.org/index.xml"), nil
			case "/index.xml":
				return sitemapResponse(200, `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://example.org/child.xml?token=private-marker</loc></sitemap><sitemap><loc>https://example.org/missing.xml</loc></sitemap></sitemapindex>`), nil
			case "/other.xml", "/child.xml":
				return sitemapResponse(200, exampleURLSet), nil
			case "/missing.xml":
				return sitemapResponse(503, ""), nil
			default:
				t.Fatalf("unexpected request to %s", u)
				return nil, nil
			}
		})
	if !slices.Equal(requested, []string{"/robots.txt", "/index.xml", "/other.xml", "/child.xml?token=private-marker", "/missing.xml"}) {
		t.Fatal(requested)
	}
	rows := report["maps"].([]sitemapFile)
	if report["stop"] != "complete" || len(rows) != 4 ||
		rows[0].Format != "sitemapindex" || rows[0].Entries != 2 ||
		rows[2].Source != "index" || rows[2].Entries != 1 || rows[2].Parent != "https://example.org/index.xml" ||
		rows[3].Issue != "http_status" || rows[3].HTTPStatus == nil || *rows[3].HTTPStatus != 503 {
		t.Fatalf("unexpected sitemap report: %+v", rows)
	}
	payload, err := json.Marshal(report)
	if err != nil || bytes.Contains(payload, []byte("private-marker")) {
		t.Fatal("query parameter leaked or report did not serialize")
	}
}

func TestSitemapDirectAndFallback(t *testing.T) {
	for _, tt := range []struct {
		input, source string
		requests      []string
	}{
		{"https://example.org/map.xml.gz", "direct", []string{"/map.xml.gz"}},
		{"https://example.org/", "default", []string{"/robots.txt", "/sitemap.xml"}},
	} {
		target, _ := url.Parse(tt.input)
		report := M{}
		var requested []string
		sitemapReport(context.Background(), target, report, testSitemapLookup,
			func(_ context.Context, u *url.URL, _ []netip.Addr) (*http.Response, error) {
				requested = append(requested, u.Path)
				if u.Path == "/robots.txt" {
					return sitemapResponse(404, ""), nil
				}
				var compressed bytes.Buffer
				writer := gzip.NewWriter(&compressed)
				writer.Write([]byte(exampleURLSet))
				writer.Close()
				return &http.Response{StatusCode: 200, Body: io.NopCloser(&compressed)}, nil
			})
		rows := report["maps"].([]sitemapFile)
		if !slices.Equal(requested, tt.requests) || len(rows) != 1 ||
			rows[0].Source != tt.source || rows[0].Format != "urlset" || rows[0].Entries != 1 || rows[0].Issue != "" {
			t.Fatalf("%s: requests=%v maps=%+v", tt.input, requested, rows)
		}
	}
}

func TestSitemapFetchBudget(t *testing.T) {
	target, _ := url.Parse("https://example.org/index.xml")
	const childCount = sitemapFetchLimit + 3
	var index strings.Builder
	index.WriteString(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`)
	for i := range childCount {
		fmt.Fprintf(&index, "<sitemap><loc>https://example.org/%d.xml</loc></sitemap>", i)
	}
	index.WriteString("</sitemapindex>")
	report := M{}
	requested := 0
	sitemapReport(context.Background(), target, report, testSitemapLookup,
		func(_ context.Context, u *url.URL, _ []netip.Addr) (*http.Response, error) {
			requested++
			if u.Path == "/index.xml" {
				return sitemapResponse(200, index.String()), nil
			}
			return sitemapResponse(200, exampleURLSet), nil
		})
	rows := report["maps"].([]sitemapFile)
	if requested != sitemapFetchLimit || report["stop"] != "partial" || len(rows) != childCount+1 {
		t.Fatalf("requests=%d stop=%v rows=%d", requested, report["stop"], len(rows))
	}
	for _, row := range rows[sitemapFetchLimit:] {
		if row.Issue != "not_checked" {
			t.Fatalf("map after budget: %+v", row)
		}
	}
}

func TestSitemapGzipSizeLimit(t *testing.T) {
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	if _, err := io.WriteString(writer, strings.Repeat("x", sitemapSizeLimit+1)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	response := &http.Response{Body: io.NopCloser(&compressed)}
	if body, issue := readProbeFile(response, sitemapSizeLimit, true); body != "" || issue != "file_too_large" {
		t.Fatalf("read returned %d bytes and issue %q", len(body), issue)
	}
}

func TestSitemapSamples(t *testing.T) {
	var body strings.Builder
	body.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`)
	for _, path := range []string{"private?secret=1", "one", "one", "two", "three", "four", "five", "six"} {
		fmt.Fprintf(&body, "<url><loc>https://example.org/%s</loc></url>", path)
	}
	body.WriteString("</urlset>")
	got := parseSitemap(body.String())
	if got.entries != 8 || got.issue != "" || !slices.Equal(got.samples, []string{"https://example.org/one", "https://example.org/two", "https://example.org/three", "https://example.org/four", "https://example.org/five"}) {
		t.Fatalf("Unexpected sitemap sample: %+v", got)
	}
}
