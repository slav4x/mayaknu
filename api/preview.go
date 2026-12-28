package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/jpeg"
	_ "image/png"
	"mime"
	"net/http"
	"strings"
)

// Never expose arbitrary headers, cookies, opaque ETags or CSP nonces.
func publicHeaders(h http.Header) []M {
	result := []M{}
	for _, name := range []string{"Date", "Content-Type", "Content-Length", "Content-Encoding", "Content-Language", "Cache-Control", "Age", "Expires", "Last-Modified", "ETag", "Vary", "Pragma", "Accept-Ranges", "Strict-Transport-Security", "Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "X-Robots-Tag", "X-Cache", "CF-Cache-Status"} {
		values := h.Values(name)
		if len(values) == 0 {
			continue
		}
		value := strings.Join(values, ", ")
		if name == "ETag" || name == "Content-Security-Policy" {
			value = "присутствует"
		}
		if strings.ContainsAny(value, "?#") {
			value = "значение скрыто"
		}
		result = append(result, M{"name": name, "value": seoText(value)})
	}
	return result
}

// Bound simultaneous decoding independently from the network worker pool.
var previewSlots = make(chan struct{}, 2)

func (p seoPage) thumbnail() string {
	typ, _, _ := mime.ParseMediaType(p.header.Get("Content-Type"))
	if typ != "image/jpeg" && typ != "image/png" || p.header.Get("Content-Encoding") != "" {
		return ""
	}
	select {
	case previewSlots <- struct{}{}:
		defer func() { <-previewSlots }()
	default:
		return ""
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(p.body))
	if err != nil || typ != "image/"+format || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 || cfg.Height*cfg.Width > 4000000 {
		return ""
	}
	original, _, err := image.Decode(bytes.NewReader(p.body))
	if err != nil {
		return ""
	}
	scale := max(1.0, float64(cfg.Width)/640, float64(cfg.Height)/640)
	w, h := max(1, int(float64(cfg.Width)/scale)), max(1, int(float64(cfg.Height)/scale))
	thumb := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			thumb.Set(x, y, original.At(x*cfg.Width/w, y*cfg.Height/h))
		}
	}
	var b bytes.Buffer
	if jpeg.Encode(&b, thumb, &jpeg.Options{Quality: 82}) != nil {
		return ""
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(b.Bytes())
}
