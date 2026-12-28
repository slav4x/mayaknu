package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
	"golang.org/x/net/idna"
)

// Retained only for the final successful response of an opt-in speed check.
type seoPage struct {
	target *url.URL
	header http.Header
	body   []byte
}

type seoReport struct {
	Version        int      `json:"version"`
	Status         string   `json:"status"`
	XRobotsTag     []string `json:"xRobotsTag"`
	Title          string   `json:"title"`
	Description    string   `json:"description"`
	H1             string   `json:"h1"`
	H1Count        int      `json:"h1Count"`
	Canonical      string   `json:"canonical"`
	CanonicalCount int      `json:"canonicalCount"`
	Robots         []string `json:"robots"`
	OGTitle        string   `json:"ogTitle"`
	OGDescription  string   `json:"ogDescription"`
	OGImage        string   `json:"ogImage"`
	JSONLDCount    int      `json:"jsonLdCount"`
	JSONLDErrors   int      `json:"jsonLdErrors"`
	JSONLDTypes    []string `json:"jsonLdTypes"`
}

func (p seoPage) analyze(ctx context.Context) seoReport {
	r := seoReport{Version: 1, Status: "unreadable", XRobotsTag: []string{}, Robots: []string{}, JSONLDTypes: []string{}}
	for _, v := range p.header.Values("X-Robots-Tag") {
		if len(r.XRobotsTag) >= 32 || utf8.RuneCountInString(v) > 512 {
			return r
		}
		r.XRobotsTag = append(r.XRobotsTag, seoText(v))
	}
	if status := p.decodeHTML(); status != "ok" {
		r.Status = status
		return r
	}
	result := r
	if !result.extract(ctx, p) {
		return r
	}
	result.Status = "ok"
	return result
}

func seoText(s string) string {
	var text strings.Builder
	count := 0
	for word := range strings.FieldsSeq(s) {
		if count > 0 {
			text.WriteByte(' ')
			count++
		}
		if strings.Contains(word, "://") || strings.HasPrefix(word, "/") {
			word, _, _ = strings.Cut(word, "?")
			word, _, _ = strings.Cut(word, "#")
		}
		for _, c := range word {
			if count >= 511 {
				return strings.TrimSpace(text.String()) + "…"
			}
			text.WriteRune(c)
			count++
		}
	}
	return text.String()
}

func seoAddress(base *url.URL, raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 2048 || strings.Contains(raw, "\\") {
		return ""
	}
	u, err := base.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	host, err := idna.Lookup.ToASCII(strings.ToLower(u.Hostname()))
	if err != nil {
		return ""
	}
	if u.Port() != "" && u.Port() != port(u) {
		host += ":" + u.Port()
	}
	u.Host = host
	u.Fragment = ""
	if u.Path == "" {
		u.Path = "/"
	}
	value := safe(u)
	if len(value) > 2048 {
		return ""
	}
	return value
}

func seoAttr(t html.Token, key string) string {
	for _, a := range t.Attr {
		if a.Key == key {
			return strings.TrimSpace(a.Val)
		}
	}
	return ""
}

func (r *seoReport) readMeta(t html.Token) bool {
	content := seoAttr(t, "content")
	name := strings.ToLower(seoAttr(t, "name"))
	switch name {
	case "description":
		if r.Description == "" {
			r.Description = seoText(content)
		}
	case "robots", "googlebot", "yandex", "yandexbot":
		if name != "robots" {
			content = name + ": " + content
		}
		if len(r.Robots) >= 32 || utf8.RuneCountInString(content) > 512 {
			return false
		}
		r.Robots = append(r.Robots, seoText(content))
	}
	property := strings.ToLower(seoAttr(t, "property"))
	if property == "" {
		property = name
	}
	switch property {
	case "og:title":
		if r.OGTitle == "" {
			r.OGTitle = seoText(content)
		}
	case "og:description":
		if r.OGDescription == "" {
			r.OGDescription = seoText(content)
		}
	case "og:image":
		if r.OGImage == "" {
			r.OGImage = content
		}
	}
	return true
}

func (r *seoReport) extract(ctx context.Context, p seoPage) bool {
	z := html.NewTokenizer(bytes.NewReader(p.body))
	var heading strings.Builder
	var inH1, inTitle, inLD bool
	var base string
	var ld []byte
	skip := 0
	for ctx.Err() == nil {
		switch z.Next() {
		case html.ErrorToken:
			if z.Err() != io.EOF {
				return false
			}
			if inLD {
				r.jsonLD(ld)
			}
			r.H1 = seoText(heading.String())
			root := p.target
			if address := seoAddress(root, base); address != "" {
				root, _ = url.Parse(address)
			}
			r.Canonical = seoAddress(root, r.Canonical)
			r.OGImage = seoAddress(root, r.OGImage)
			slices.Sort(r.JSONLDTypes)
			return true
		case html.StartTagToken, html.SelfClosingTagToken:
			t := z.Token()
			if t.Data == "template" || t.Data == "svg" || t.Data == "style" || t.Data == "noscript" || (skip > 0 && t.Data == "script") {
				if t.Type == html.StartTagToken {
					skip++
				}
				continue
			}
			if skip > 0 {
				continue
			}
			switch t.Data {
			case "base":
				if base == "" {
					base = seoAttr(t, "href")
				}
			case "title":
				inTitle = true
			case "h1":
				r.H1Count++
				inH1 = r.H1Count == 1
			case "br":
				if inH1 {
					heading.WriteByte(' ')
				}
			case "link":
				if slices.Contains(strings.Fields(strings.ToLower(seoAttr(t, "rel"))), "canonical") {
					r.CanonicalCount++
					if r.CanonicalCount == 1 {
						r.Canonical = seoAttr(t, "href")
					}
				}
			case "meta":
				if !r.readMeta(t) {
					return false
				}
			case "script":
				typ, _, _ := mime.ParseMediaType(seoAttr(t, "type"))
				inLD = typ == "application/ld+json"
				ld = nil
				if !inLD {
					skip++
				}
			}
		case html.TextToken:
			if skip > 0 {
				continue
			}
			switch {
			case inLD:
				ld = bytes.Clone(z.Text())
			case inTitle:
				if r.Title == "" {
					r.Title = seoText(string(z.Text()))
				}
			case inH1:
				heading.Write(z.Text())
			}
		case html.EndTagToken:
			tag, _ := z.TagName()
			switch string(tag) {
			case "template", "svg", "style", "noscript":
				if skip > 0 {
					skip--
				}
			case "script":
				if inLD {
					r.jsonLD(ld)
					inLD = false
				} else if skip > 0 {
					skip--
				}
			case "title":
				if skip == 0 {
					inTitle = false
				}
			case "h1":
				if skip == 0 {
					inH1 = false
				}
			}
		}
	}
	return false
}

func (r *seoReport) jsonLD(raw []byte) {
	r.JSONLDCount++
	if !json.Valid(raw) {
		r.JSONLDErrors++
		return
	}
	// Walk the token stream so a large graph never needs a second object tree.
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var visit func(bool)
	visit = func(isType bool) {
		tok, _ := d.Token()
		switch tok {
		case json.Delim('{'):
			for d.More() {
				key, _ := d.Token()
				visit(key == "@type")
			}
			d.Token()
		case json.Delim('['):
			for d.More() {
				visit(isType)
			}
			d.Token()
		default:
			if s, ok := tok.(string); isType && ok && len(r.JSONLDTypes) < 32 {
				s = seoText(s)
				if s != "" && !slices.Contains(r.JSONLDTypes, s) {
					r.JSONLDTypes = append(r.JSONLDTypes, s)
				}
			}
		}
	}
	visit(false)
}

func (p *seoPage) decodeHTML() string {
	ct := p.header.Get("Content-Type")
	typ, _, _ := mime.ParseMediaType(ct)
	if ct != "" && typ != "text/html" && typ != "application/xhtml+xml" {
		return "not_html"
	}
	switch strings.ToLower(strings.TrimSpace(p.header.Get("Content-Encoding"))) {
	case "", "identity":
	case "gzip":
		z, err := gzip.NewReader(bytes.NewReader(p.body))
		if err != nil {
			return "unreadable"
		}
		defer z.Close()
		p.body, err = io.ReadAll(io.LimitReader(z, speedBodyLimit+1))
		if err != nil {
			return "unreadable"
		}
		if len(p.body) > speedBodyLimit {
			return "too_large"
		}
	default:
		return "unreadable"
	}
	if ct == "" && !strings.HasPrefix(http.DetectContentType(p.body), "text/html") {
		return "not_html"
	}
	enc, name, certain := charset.DetermineEncoding(p.body, ct)
	if name != "utf-8" && (certain || name != "windows-1252" || !utf8.Valid(p.body)) {
		decoded, err := io.ReadAll(io.LimitReader(enc.NewDecoder().Reader(bytes.NewReader(p.body)), speedBodyLimit+1))
		if err != nil {
			return "unreadable"
		}
		if len(decoded) > speedBodyLimit {
			return "too_large"
		}
		p.body = decoded
	}
	return "ok"
}
