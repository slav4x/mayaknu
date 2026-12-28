package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"strings"
	"testing"
)

func TestPublicHeaders(t *testing.T) {
	h := http.Header{}
	for _, k := range []string{"Set-Cookie", "Authorization", "Content-Security-Policy", "ETag", "X-Test"} {
		h.Set(k, "secret")
	}
	h.Set("Vary", "/foo?secret=1")
	h.Add("Cache-Control", "public")
	h.Add("Cache-Control", "max-age=42")
	got := publicHeaders(h)
	if len(got) != 4 || got[0]["value"] != "public, max-age=42" {
		t.Fatal(got)
	}
	for _, item := range got {
		if strings.Contains(item["value"].(string), "secret") {
			t.Fatal(got)
		}
	}
}
func TestThumbnail(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 1280, 640))); err != nil {
		t.Fatal(err)
	}
	p := seoPage{header: http.Header{"Content-Type": {"image/png"}}, body: buf.Bytes()}
	data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(p.thumbnail(), "data:image/jpeg;base64,"))
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width != 640 || cfg.Height != 320 {
		t.Fatal(cfg, err)
	}
	for _, typ := range []string{"image/svg+xml", "image/jpeg", "text/html"} {
		p.header.Set("Content-Type", typ)
		if p.thumbnail() != "" {
			t.Fatal(typ)
		}
	}
}
