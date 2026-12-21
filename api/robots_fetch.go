package main

import (
	"context"
	"net/http"
	"net/netip"
	"net/url"
)

const robotsSizeLimit = 500 * 1024

func fetchRobots(
	ctx context.Context,
	page *url.URL,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr) (*http.Response, error),
) probeFile {
	u := &url.URL{Scheme: page.Scheme, Host: page.Host, Path: "/robots.txt"}
	file := fetchProbeFile(ctx, u, lookup, get, probeFileOptions{limit: robotsSizeLimit})
	if file.stop == "file_too_large" {
		file.stop = "robots_too_large"
	}
	return file
}

func robotsFileDecision(file probeFile, page *url.URL, agent string) robotsDecision {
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
	file := fetchRobots(ctx, page, lookup, requestProbeFile)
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
