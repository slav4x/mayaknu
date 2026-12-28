package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"time"
)

const speedBodyLimit = 2 * 1024 * 1024

func speedReport(
	ctx context.Context,
	u *url.URL,
	r M,
	retainPage bool,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr, time.Time, string) (*http.Response, any, string, string),
) *seoPage {
	var page *seoPage
	r["transfer"] = nil
	inspect(ctx, u, r, lookup, func(ctx context.Context, target *url.URL, ips []netip.Addr, start time.Time) (int, []string, any, string, string) {
		response, ttfb, stage, stop := get(ctx, target, ips, start, "gzip")
		if response == nil {
			return 0, nil, nil, stage, stop
		}
		defer response.Body.Close()
		status := response.StatusCode
		if isRedirect(status) {
			return status, response.Header.Values("Location"), ttfb, stage, stop
		}
		r["headers"] = publicHeaders(response.Header)
		if status < 200 || status >= 300 || status == http.StatusPartialContent {
			return status, nil, ttfb, stage, "http_status"
		}
		var body bytes.Buffer
		var output io.Writer = io.Discard
		if retainPage {
			output = &body
		}
		started := time.Now()
		size, err := io.Copy(output, io.LimitReader(response.Body, speedBodyLimit+1))
		r["transfer"] = M{"bytes": min(size, speedBodyLimit), "durationMs": time.Since(started).Milliseconds()}
		if err != nil {
			return status, nil, ttfb, "body", probeReadError(err)
		}
		if size > speedBodyLimit {
			return status, nil, ttfb, "body", "body_limit"
		}
		if retainPage {
			page = &seoPage{target, response.Header, body.Bytes()}
		}
		return status, nil, ttfb, stage, stop
	})
	return page
}

func validAnalysisFlag(kind string, flag []byte) bool {
	return flag == nil || kind == "speed" && (string(flag) == "true" || string(flag) == "false")
}
