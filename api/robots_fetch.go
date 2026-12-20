package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
)

const (
	robotsSizeLimit     = 500 * 1024
	robotsRedirectLimit = 5
)

type robotsFile struct {
	url, stage, stop string
	status           int
	body             string
}

func requestRobots(ctx context.Context, u *url.URL, ips []netip.Addr) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "MayaknuBot/1.0 (+"+settings.origin+"/contacts/)")
	req.Header.Set("Accept-Encoding", "identity")
	return probeTransport(ctx, u, ips).RoundTrip(req)
}

func fetchRobots(
	ctx context.Context,
	page *url.URL,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr) (*http.Response, error),
) robotsFile {
	u := &url.URL{Scheme: page.Scheme, Host: page.Host, Path: "/robots.txt"}
	file := robotsFile{url: u.String()}
	seen := map[string]bool{}
	for redirects := 0; ; redirects++ {
		file.stage = "dns"
		ips, issue := lookup(ctx, u.Host)
		if issue != "" {
			file.stop = issue
			return file
		}
		file.url, file.stage = safe(u), "http"
		seen[u.String()] = true
		response, err := get(ctx, u, ips)
		if err != nil {
			file.stop = robotsReadError(err)
			return file
		}
		file.status = response.StatusCode
		switch file.status {
		case 301, 302, 303, 307, 308:
			response.Body.Close()
			file.stage = "redirect"
			if redirects == robotsRedirectLimit {
				file.stop = "limit"
				return file
			}
			locations := response.Header.Values("Location")
			if len(locations) == 0 || locations[0] == "" {
				file.stop = "missing_location"
				return file
			}
			if len(locations) != 1 || len(locations[0]) > 2048 {
				file.stop = "invalid_location"
				return file
			}
			next, err := u.Parse(locations[0])
			if err != nil {
				file.stop = "invalid_location"
				return file
			}
			u, issue = parse(next.String())
			if issue != "" {
				file.stop = "invalid_location"
				if issue == "forbidden" {
					file.stop = "blocked"
				}
				return file
			}
			if seen[u.String()] {
				file.stop = "loop"
				return file
			}
		default:
			defer response.Body.Close()
			if file.status < 200 || file.status >= 300 || file.status == http.StatusPartialContent {
				return file
			}
			if encoding := response.Header.Get("Content-Encoding"); encoding != "" && !strings.EqualFold(encoding, "identity") {
				file.stop = "http_error"
				return file
			}
			body, err := io.ReadAll(io.LimitReader(response.Body, robotsSizeLimit+1))
			switch {
			case err != nil:
				file.stop = robotsReadError(err)
			case len(body) > robotsSizeLimit:
				file.stop = "robots_too_large"
			default:
				file.body = string(body)
			}
			return file
		}
	}
}

func robotsReadError(err error) string {
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	return "http_error"
}

func robotsFileDecision(file robotsFile, page *url.URL, agent string) robotsDecision {
	if file.stop != "" {
		return robotsDecision{Agent: agent, Access: "unknown", Reason: "unavailable"}
	}
	switch {
	case file.status == 200 || agent == "Googlebot" && file.status >= 200 && file.status < 300 && file.status != 206:
		return evaluateRobots(file.body, page, agent)
	case file.status == 404 || file.status == 410 ||
		agent == "Googlebot" && file.status >= 400 && file.status < 500 && file.status != 429:
		return robotsDecision{Agent: agent, Access: "allowed", Reason: "no_file"}
	default:
		return robotsDecision{Agent: agent, Access: "unknown", Reason: "unavailable"}
	}
}

func robotsReport(
	ctx context.Context,
	page *url.URL,
	r M,
	lookup func(context.Context, string) ([]netip.Addr, string),
) {
	file := fetchRobots(ctx, page, lookup, requestRobots)
	r["page"], r["robotsUrl"] = safe(page), file.url
	r["httpStatus"] = nil
	if file.status != 0 {
		r["httpStatus"] = file.status
	}
	decisions := []robotsDecision{
		robotsFileDecision(file, page, "YandexBot"),
		robotsFileDecision(file, page, "Googlebot"),
	}
	r["decisions"] = decisions
	r["stage"], r["stop"] = file.stage, file.stop
	switch {
	case file.stop != "":
	case decisions[0].Access != "unknown" && decisions[1].Access != "unknown":
		r["stop"] = "complete"
	case decisions[0].Access == "unknown" && decisions[1].Access == "unknown":
		r["stop"] = "robots_http_error"
	default:
		r["stop"] = "partial"
	}
}
