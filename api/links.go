package main

import (
	"bytes"
	"context"
	"io"
	"strings"

	"golang.org/x/net/html"
)

const linkLimit = 100

type pageLink struct {
	URL      string `json:"url"`
	Text     string `json:"text"`
	Line     int    `json:"line"`
	External bool   `json:"external"`
}
type pageLinks struct {
	Status         string     `json:"status"`
	Items          []pageLink `json:"items"`
	Truncated      bool       `json:"truncated"`
	SkippedQueries int        `json:"skippedQueries"`
}

// Extraction is passive. Only links explicitly selected by the user go to the
// existing redirects checker, which resolves and validates every hop again.
func (p seoPage) links(ctx context.Context) pageLinks {
	report := pageLinks{Status: p.decodeHTML(), Items: []pageLink{}}
	if report.Status != "ok" {
		return report
	}
	z := html.NewTokenizer(bytes.NewReader(p.body))
	seen := map[string]bool{}
	base := p.target
	line, skip := 1, 0
	var anchor *pageLink
	var text strings.Builder
	finish := func() {
		if anchor != nil {
			if visible := seoText(text.String()); visible != "" {
				anchor.Text = visible
			}
			text.Reset()
			anchor = nil
		}
	}
	for ctx.Err() == nil {
		kind := z.Next()
		start := line
		line += bytes.Count(z.Raw(), []byte{'\n'})
		if kind == html.ErrorToken {
			if z.Err() != io.EOF {
				break
			}
			finish()
			return report
		}
		if kind == html.TextToken {
			if skip == 0 && anchor != nil && text.Len() < 2048 {
				text.Write(z.Text())
			}
			continue
		}
		if kind != html.StartTagToken && kind != html.EndTagToken && kind != html.SelfClosingTagToken {
			continue
		}
		t := z.Token()
		switch t.Data {
		case "script", "style", "template", "noscript", "svg":
			if kind == html.StartTagToken {
				skip++
			} else if kind == html.EndTagToken && skip > 0 {
				skip--
			}
			continue
		}
		if skip > 0 {
			continue
		}
		if kind == html.EndTagToken {
			if t.Data == "a" {
				finish()
			}
			continue
		}
		switch t.Data {
		case "base":
			if href := seoAttr(t, "href"); base == p.target && href != "" {
				if len(href) > 2048 {
					return pageLinks{Status: "unreadable", Items: []pageLink{}}
				}
				if u, err := p.target.Parse(href); err == nil {
					base = u
				}
			}
		case "br", "img":
			if anchor != nil && text.Len() < 2048 {
				text.WriteString(" " + seoAttr(t, "alt") + " ")
			}
		case "a":
			finish()
			href := seoAttr(t, "href")
			if href == "" || len(href) > 2048 || strings.HasPrefix(href, "#") || strings.Contains(href, "\\") {
				continue
			}
			u, err := base.Parse(href)
			if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil {
				continue
			}
			if u.RawQuery != "" || u.ForceQuery {
				report.SkippedQueries++
				continue
			}
			u.Fragment = ""
			target, issue := parse(u.String())
			if issue != "" {
				continue
			}
			address := safe(target)
			if len(address) > 2048 || seen[address] {
				continue
			}
			if len(report.Items) == linkLimit {
				report.Truncated = true
				return report
			}
			seen[address] = true
			label := seoAttr(t, "aria-label")
			if label == "" {
				label = seoAttr(t, "title")
			}
			report.Items = append(report.Items, pageLink{URL: address, Line: start, External: target.Hostname() != p.target.Hostname(), Text: seoText(label)})
			anchor = &report.Items[len(report.Items)-1]
		}
	}
	return pageLinks{Status: "unreadable", Items: []pageLink{}}
}
