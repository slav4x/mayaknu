package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func inspectMarkup(t *testing.T, body string) seoReport {
	t.Helper()
	target, _ := url.Parse("https://example.org/page?private=1")
	got := (seoPage{target, http.Header{"Content-Type": {"text/html; charset=utf-8"}}, []byte(body)}).analyze(t.Context())
	encoded, err := json.Marshal(got)
	if err != nil || got.Status != "ok" || strings.Contains(string(encoded), "private") {
		t.Fatal(err, string(encoded))
	}
	return got
}

func TestSEORichMeta(t *testing.T) {
	r := inspectMarkup(t, `<base href="/dir/"><title>A</title><title>B</title>
<meta name=description content="one"><meta name=description content="two">
<meta property="og:url" content="product?private=1"><meta property="og:type" content="product">
<meta property="og:site_name" content="Example Shop"><meta property="og:image:url" content="/cover?private=1">
<meta property="og:image:alt" content="Photograph"><meta property="og:image:width" content="1200">
<meta property="og:image" content="other"><meta property="og:image:height" content="123">
<template><h1>private</h1></template>
<h2>Two</h2><h1>A<br> <span>title</span></h1><h3></h3><h4>file?private=2</h4><h5>X</h5><h6>Last`)
	if r.TitleCount != 2 || r.Title != "A" || r.DescriptionCount != 2 || r.Description != "one" || r.OGURL != "https://example.org/dir/product" ||
		r.OGType != "product" || r.OGSiteName != "Example Shop" || r.OGImage != "https://example.org/cover" || r.OGImageAlt != "Photograph" || r.OGImageWidth != "1200" || r.OGImageHeight != "" {
		t.Fatal(r)
	}
	if r.H1Count != 1 || r.H1 != "A title" || r.HeadingCount != 6 || !slices.Equal(r.Headings, []seoHeading{{2, "Two"}, {1, "A title"}, {3, ""}, {4, "file"}, {5, "X"}, {6, "Last"}}) {
		t.Fatal(r.Headings)
	}
}

func TestSEOBlocks(t *testing.T) {
	r := inspectMarkup(t, `<div itemscope itemtype="https://schema.org/Thing?private=1 https://schema.org/Book"></div>
 <span itemscope></span><i itemtype="private"></i>
 <script type="application/ld+json">{"@context":{"@vocab":"https://schema.org/","id":{"@type":"private"}},"@graph":[{"@type":["Product","Thing"],"name":"private","brand":{"@type":"Brand"}},{"@type":"Thing"}]}</script>
 <script type="application/ld+json">{"@type":42,"@graph":true}</script>
 <script type="application/ld+json">{"private": }</script>
 <script type="application/ld+json">[]</script>`)
	if r.MicrodataCount != 2 || r.MicrodataUntyped != 1 || !slices.Equal(r.MicrodataTypes, []string{"https://schema.org/Book", "https://schema.org/Thing"}) {
		t.Fatal(r)
	}
	if len(r.JSONLDBlocks) != 4 || r.JSONLDErrors != 1 || r.JSONLDCount != 4 {
		t.Fatal(r)
	}
	blocks := r.JSONLDBlocks
	if len(blocks[0].Issues) != 0 || !slices.Equal(blocks[0].Types, []string{"Brand", "Product", "Thing"}) ||
		len(blocks[1].Issues) != 4 || blocks[1].ErrorOffset != 0 || blocks[2].ErrorOffset != 13 || len(blocks[3].Issues) == 0 {
		t.Fatal(blocks)
	}
}

func TestSEOOutputLimits(t *testing.T) {
	r := inspectMarkup(t, strings.Repeat(`<h2>N</h2><script type="application/ld+json">{}</script>`, 110)+"<h1>First</h1>")
	if len(r.Headings) != 100 || r.HeadingCount != 111 || r.H1 != "First" || len(r.JSONLDBlocks) != 32 || r.JSONLDCount != 110 {
		t.Fatal(r)
	}
}
