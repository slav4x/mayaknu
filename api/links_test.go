package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func linkPage(body string) seoPage {
	u, _ := url.Parse("https://example.org/store/category/")
	return seoPage{target: u, header: http.Header{"Content-Type": {"text/html; charset=utf-8"}}, body: []byte(body)}
}

func TestPageLinks(t *testing.T) {
	html := `<base href="../">
<a href="product#top"><b>Tea</b> &amp; coffee</a>
<a href="product">Duplicate</a><a href="?private=1">Private</a>
<a href="//cdn.example.org/image"><img alt="Лого"></a>
<a aria-label="About" href="/about"></a>
<a href="/with?a=1#test">Secret</a>
<a href="https://foo:password@example.org/">Secret</a>
<a href="#here">Here</a><a href="mailto:first@example.org">Mail</a><a href="javascript:noop()">JS</a>
<template><a href="fake">Fake</a></template><a href="http://localhost">No</a>`
	page := linkPage(html)
	page.header.Set("Content-Encoding", "gzip")
	page.body = seoGzip(t, html)
	got := page.links(t.Context())
	if got.Status != "ok" || got.SkippedQueries != 2 || got.Truncated || len(got.Items) != 3 {
		t.Fatal(got)
	}
	want := []pageLink{
		{URL: "https://example.org/store/product", Text: "Tea & coffee", Line: 2},
		{URL: "https://cdn.example.org/image", Text: "Лого", Line: 4, External: true},
		{URL: "https://example.org/about", Text: "About", Line: 5},
	}
	for i, row := range want {
		if got.Items[i] != row {
			t.Fatal(got.Items[i], row)
		}
	}
}
func TestPageLinksLimits(t *testing.T) {
	var body strings.Builder
	for i := range linkLimit + 1 {
		fmt.Fprintf(&body, `<a href="/product/%d">Link</a>`, i)
	}
	page := linkPage(body.String())
	if got := page.links(t.Context()); !got.Truncated || len(got.Items) != linkLimit {
		t.Fatal(len(got.Items))
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if got := page.links(ctx); got.Status != "unreadable" {
		t.Fatal(got.Status)
	}
	tooLong := linkPage(`<base href="/` + strings.Repeat("x", 2048) + `/"><a href="relative">Link</a>`)
	if got := tooLong.links(t.Context()); got.Status != "unreadable" {
		t.Fatal(got.Status)
	}
	page.header.Set("Content-Type", "application/pdf")
	if got := page.links(t.Context()); got.Status != "not_html" || len(got.Items) > 0 {
		t.Fatal(got.Status)
	}
}
