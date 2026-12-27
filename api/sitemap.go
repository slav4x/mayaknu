package main

import (
	"context"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
)

const (
	sitemapNamespace  = "http://www.sitemaps.org/schemas/sitemap/0.9"
	sitemapSizeLimit  = 2 * 1024 * 1024
	sitemapFetchLimit = 12
	sitemapListLimit  = 50
)

type sitemapFile struct {
	URL        string   `json:"url"`
	FinalURL   string   `json:"finalUrl"`
	Source     string   `json:"source"`
	Parent     string   `json:"parent"`
	HTTPStatus *int     `json:"httpStatus"`
	Format     string   `json:"format"`
	Entries    int      `json:"entries"`
	Issue      string   `json:"issue"`
	SampleURLs []string `json:"sampleUrls,omitempty"`
	children   []*url.URL
}

type sitemapXML struct {
	samples  []string
	format   string
	entries  int
	issue    string
	children []*url.URL
}

func sitemapLocation(value string) (*url.URL, bool) {
	value = strings.TrimSpace(value)
	if len(value) == 0 || len(value) >= 2048 || strings.ContainsAny(value, " \t\r\n\\#") {
		return nil, false
	}
	u, err := url.Parse(value)
	return u, err == nil && (u.Scheme == "http" || u.Scheme == "https") &&
		u.Hostname() != "" && u.User == nil
}

func parseSitemap(body string) sitemapXML {
	decoder := xml.NewDecoder(strings.NewReader(strings.TrimPrefix(body, "\ufeff")))
	var result sitemapXML
	var root xml.Name
	closed := false
	entryName := "url"
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			result.issue = "invalid_xml"
			return result
		}
		switch t := token.(type) {
		case xml.Directive:
			result.issue = "invalid_xml"
			return result
		case xml.CharData:
			if strings.TrimSpace(string(t)) != "" {
				result.issue = "invalid_xml"
				return result
			}
		case xml.StartElement:
			if closed {
				result.issue = "invalid_xml"
				return result
			}
			if root.Local == "" {
				root = t.Name
				switch root.Local {
				case "sitemapindex":
					entryName = "sitemap"
				case "urlset":
				default:
					result.issue = "unsupported_format"
					return result
				}
				result.format = root.Local
				if root.Space != sitemapNamespace {
					result.issue = "invalid_sitemap"
				}
				continue
			}
			if t.Name.Local != entryName || t.Name.Space != root.Space {
				if t.Name.Space == root.Space {
					result.issue = "invalid_sitemap"
				}
				if decoder.Skip() != nil {
					result.issue = "invalid_xml"
					return result
				}
				continue
			}
			var entry struct {
				Loc []string `xml:"http://www.sitemaps.org/schemas/sitemap/0.9 loc"`
			}
			if decoder.DecodeElement(&entry, &t) != nil {
				result.issue = "invalid_xml"
				return result
			}
			result.entries++
			if len(entry.Loc) != 1 {
				result.issue = "invalid_sitemap"
				continue
			}
			u, ok := sitemapLocation(entry.Loc[0])
			if !ok {
				result.issue = "invalid_sitemap"
			} else if entryName == "url" && len(result.samples) < 5 && u.RawQuery == "" {
				if page, issue := parse(u.String()); issue == "" && !slices.Contains(result.samples, safe(page)) {
					result.samples = append(result.samples, safe(page))
				}
			} else if entryName == "sitemap" && len(result.children) < sitemapListLimit {
				result.children = append(result.children, u)
			}
		case xml.EndElement:
			closed = true
		}
	}
	if !closed {
		result.issue = "invalid_xml"
	} else if result.entries == 0 || result.entries > 50_000 {
		result.issue = "invalid_sitemap"
	}
	return result
}

func robotsSitemaps(body string) ([]*url.URL, bool) {
	body = strings.TrimPrefix(body, "\ufeff")
	body = strings.ReplaceAll(strings.ReplaceAll(body, "\r\n", "\n"), "\r", "\n")
	var maps []*url.URL
	seen := map[string]bool{}
	for raw := range strings.SplitSeq(body, "\n") {
		line, _, _ := strings.Cut(raw, "#")
		directive, value, ok := strings.Cut(line, ":")
		if !ok || !strings.EqualFold(strings.TrimSpace(directive), "Sitemap") {
			continue
		}
		u, valid := sitemapLocation(value)
		if !valid || seen[u.String()] {
			continue
		}
		if len(maps) == sitemapListLimit {
			return maps, true
		}
		seen[u.String()] = true
		maps = append(maps, u)
	}
	return maps, false
}

func examineSitemap(
	ctx context.Context,
	candidate *url.URL,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr) (*http.Response, error),
) sitemapFile {
	result := sitemapFile{URL: safe(candidate)}
	target, issue := parse(candidate.String())
	if issue != "" {
		result.Issue = issue
		return result
	}
	file := fetchProbeFile(ctx, target, lookup, get, probeFileOptions{limit: sitemapSizeLimit, allowGzip: true})
	result.FinalURL, result.Issue = file.url, file.stop
	if file.status != 0 {
		result.HTTPStatus = &file.status
	}
	if result.Issue != "" {
		return result
	}
	if file.status != http.StatusOK {
		result.Issue = "http_status"
		return result
	}
	parsed := parseSitemap(file.body)
	if parsed.issue == "" {
		result.SampleURLs = parsed.samples
	}
	result.Format, result.Entries, result.Issue, result.children = parsed.format, parsed.entries, parsed.issue, parsed.children
	return result
}

func sitemapReport(
	ctx context.Context,
	target *url.URL,
	r M,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr) (*http.Response, error),
) {
	maps := make([]sitemapFile, 0)
	cache := map[string]sitemapFile{}
	remaining := sitemapFetchLimit
	truncated := false
	add := func(candidate *url.URL, source, parent string) {
		if len(maps) >= sitemapListLimit {
			truncated = true
			return
		}
		key := candidate.String()
		var result sitemapFile
		if previous, ok := cache[key]; ok {
			result = previous
		} else if remaining == 0 || ctx.Err() != nil {
			result = sitemapFile{URL: safe(candidate), Issue: "not_checked"}
			truncated = true
		} else {
			remaining--
			result = examineSitemap(ctx, candidate, lookup, get)
			cache[key] = result
		}
		if source == "index" && result.Issue == "" && result.Format == "sitemapindex" {
			result.Issue = "nested_index"
		}
		result.Source, result.Parent = source, parent
		maps = append(maps, result)
	}

	r["target"], r["stage"] = safe(target), "sitemap"
	r["robotsUrl"], r["robotsStatus"], r["robotsIssue"] = "", nil, ""
	if target.Path != "/" || target.RawQuery != "" || target.ForceQuery {
		add(target, "direct", "")
	} else {
		file := fetchRobots(ctx, target, lookup, get)
		r["robotsUrl"], r["robotsIssue"] = file.url, file.stop
		if file.status != 0 {
			r["robotsStatus"] = file.status
		}
		roots, more := robotsSitemaps(file.body)
		truncated = more
		defaultURL := &url.URL{Scheme: target.Scheme, Host: target.Host, Path: "/sitemap.xml"}
		found, triedDefault := false, false
		for _, candidate := range roots {
			add(candidate, "robots", "")
			last := maps[len(maps)-1]
			found = found || last.Issue == ""
			triedDefault = triedDefault || candidate.String() == defaultURL.String()
		}
		if !found && !triedDefault {
			add(defaultURL, "default", "")
		}
	}
	for _, root := range maps {
		if root.Format != "sitemapindex" || root.Issue == "invalid_xml" {
			continue
		}
		truncated = truncated || root.Entries > sitemapListLimit
		seen := map[string]bool{}
		for _, child := range root.children {
			if !seen[child.String()] {
				seen[child.String()] = true
				add(child, "index", root.FinalURL)
			}
		}
	}
	r["maps"], r["truncated"], r["stop"] = maps, truncated, "complete"
	if truncated {
		r["stop"] = "partial"
	} else {
		for _, file := range maps {
			if file.HTTPStatus != nil {
				return
			}
		}
		r["stop"] = "sitemap_unavailable"
	}
}
