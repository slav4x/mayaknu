package main

import (
	"bytes"
	"compress/gzip"
	"context"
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

type seoHeading struct {
	Level int    `json:"level"`
	Text  string `json:"text"`
}

type seoReport struct {
	TitleCount       int          `json:"titleCount"`
	DescriptionCount int          `json:"descriptionCount"`
	HeadingCount     int          `json:"headingCount"`
	Headings         []seoHeading `json:"headings"`
	OGType           string       `json:"ogType"`
	OGURL            string       `json:"ogUrl"`
	OGSiteName       string       `json:"ogSiteName"`
	OGImageAlt       string       `json:"ogImageAlt"`
	OGImageWidth     string       `json:"ogImageWidth"`
	OGImageHeight    string       `json:"ogImageHeight"`
	MicrodataCount   int          `json:"microdataCount"`
	MicrodataTypes   []string     `json:"microdataTypes"`
	MicrodataUntyped int          `json:"microdataUntyped"`
	JSONLDBlocks     []seoBlock   `json:"jsonLdBlocks"`
	Version          int          `json:"version"`
	Status           string       `json:"status"`
	XRobotsTag       []string     `json:"xRobotsTag"`
	Title            string       `json:"title"`
	Description      string       `json:"description"`
	H1               string       `json:"h1"`
	H1Count          int          `json:"h1Count"`
	Canonical        string       `json:"canonical"`
	CanonicalCount   int          `json:"canonicalCount"`
	Robots           []string     `json:"robots"`
	OGTitle          string       `json:"ogTitle"`
	OGDescription    string       `json:"ogDescription"`
	OGImage          string       `json:"ogImage"`
	JSONLDCount      int          `json:"jsonLdCount"`
	JSONLDErrors     int          `json:"jsonLdErrors"`
	JSONLDTypes      []string     `json:"jsonLdTypes"`
}

func (p seoPage) analyze(ctx context.Context) seoReport {
	r := seoReport{
		Version: 1, Status: "unreadable", XRobotsTag: []string{}, Robots: []string{},
		Headings: []seoHeading{}, MicrodataTypes: []string{}, JSONLDTypes: []string{}, JSONLDBlocks: []seoBlock{},
	}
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
		if strings.Contains(word, "://") || strings.HasPrefix(word, "/") ||
			(strings.Contains(word, "?") && strings.ContainsAny(word, "=/")) {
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

func (r *seoReport) readMeta(t html.Token, imageCount *int) bool {
	content := seoAttr(t, "content")
	name := strings.ToLower(seoAttr(t, "name"))
	switch name {
	case "description":
		r.DescriptionCount++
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
	case "og:site_name":
		if r.OGSiteName == "" {
			r.OGSiteName = seoText(content)
		}
	case "og:type":
		if r.OGType == "" {
			r.OGType = seoText(content)
		}
	case "og:url":
		if r.OGURL == "" {
			r.OGURL = content
		}
	case "og:image", "og:image:url":
		if content != "" {
			(*imageCount)++
			if *imageCount == 1 {
				r.OGImage = content
			}
		}
	case "og:image:alt":
		if *imageCount == 1 && r.OGImageAlt == "" {
			r.OGImageAlt = seoText(content)
		}
	case "og:image:width":
		if *imageCount == 1 && r.OGImageWidth == "" {
			r.OGImageWidth = seoText(content)
		}
	case "og:image:height":
		if *imageCount == 1 && r.OGImageHeight == "" {
			r.OGImageHeight = seoText(content)
		}

	}
	return true
}

func (r *seoReport) extract(ctx context.Context, p seoPage) bool {
	z := html.NewTokenizer(bytes.NewReader(p.body))
	var heading strings.Builder
	var inTitle, inLD bool
	var level, imageCount int
	finishHeading := func() {
		if level == 0 {
			return
		}
		text := seoText(heading.String())
		if level == 1 && r.H1Count == 1 {
			r.H1 = text
		}
		if len(r.Headings) < 100 {
			r.Headings = append(r.Headings, seoHeading{level, text})
		}
		level = 0
		heading.Reset()
	}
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
			finishHeading()
			root := p.target
			if address := seoAddress(root, base); address != "" {
				root, _ = url.Parse(address)
			}
			r.Canonical = seoAddress(root, r.Canonical)
			r.OGImage = seoAddress(root, r.OGImage)
			r.OGURL = seoAddress(root, r.OGURL)
			slices.Sort(r.MicrodataTypes)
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
			r.microdata(t)
			switch t.Data {
			case "base":
				if base == "" {
					base = seoAttr(t, "href")
				}
			case "title":
				inTitle = true
				r.TitleCount++
			case "h1", "h2", "h3", "h4", "h5", "h6":
				finishHeading()
				level = int(t.Data[1] - '0')
				r.HeadingCount++
				if level == 1 {
					r.H1Count++
				}
			case "br":
				if level != 0 {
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
				if !r.readMeta(t, &imageCount) {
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
			case level != 0:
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
			case "h1", "h2", "h3", "h4", "h5", "h6":
				if skip == 0 {
					finishHeading()
				}
			}
		}
	}
	return false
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
