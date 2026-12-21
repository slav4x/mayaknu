package main

import (
	"bufio"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
)

type probeFile struct {
	url, stage, stop string
	status           int
	body             string
}

type probeFileOptions struct {
	limit        int
	allowGzip    bool
	readNotFound bool
}

func requestProbeFile(ctx context.Context, u *url.URL, ips []netip.Addr) (*http.Response, error) {
	return requestProbeDocument(ctx, u, ips, "")
}

func requestProbeDocument(ctx context.Context, u *url.URL, ips []netip.Addr, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "MayaknuBot/1.0 (+"+settings.origin+"/contacts/)")
	req.Header.Set("Accept-Encoding", "identity")
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	return probeTransport(ctx, u, ips).RoundTrip(req)
}

func fetchProbeFile(
	ctx context.Context,
	u *url.URL,
	lookup func(context.Context, string) ([]netip.Addr, string),
	get func(context.Context, *url.URL, []netip.Addr) (*http.Response, error),
	options probeFileOptions,
) probeFile {
	file := probeFile{url: safe(u)}
	seen := map[string]bool{}
	for redirects := 0; ; redirects++ {
		file.stage = "dns"
		ips, issue := lookup(ctx, u.Host)
		if issue != "" {
			file.stop = issue
			return file
		}
		file.stage = "http"
		seen[u.String()] = true
		response, err := get(ctx, u, ips)
		if err != nil {
			file.stop = probeReadError(err)
			return file
		}
		file.url = safe(u)
		file.status = response.StatusCode
		switch file.status {
		case 301, 302, 303, 307, 308:
			response.Body.Close()
			file.stage = "redirect"
			if redirects == 5 {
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
			success := file.status >= 200 && file.status < 300 && file.status != http.StatusPartialContent
			if !success && !(options.readNotFound && file.status == http.StatusNotFound) {
				return file
			}
			file.body, file.stop = readProbeFile(response, options.limit, options.allowGzip)
			return file
		}
	}
}

func probeReadError(err error) string {
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	return "http_error"
}

func readProbeFile(response *http.Response, limit int, allowGzip bool) (string, string) {
	var reader io.Reader = io.LimitReader(response.Body, int64(limit)+1)
	switch strings.ToLower(strings.TrimSpace(response.Header.Get("Content-Encoding"))) {
	case "", "identity":
	case "gzip":
		if !allowGzip {
			return "", "http_error"
		}
		compressed, err := gzip.NewReader(reader)
		if err != nil {
			return "", probeReadError(err)
		}
		defer compressed.Close()
		reader = io.LimitReader(compressed, int64(limit)+1)
	default:
		return "", "http_error"
	}
	if allowGzip {
		buffered := bufio.NewReader(reader)
		reader = buffered
		if prefix, _ := buffered.Peek(2); len(prefix) == 2 && prefix[0] == 0x1f && prefix[1] == 0x8b {
			compressed, err := gzip.NewReader(buffered)
			if err != nil {
				return "", probeReadError(err)
			}
			defer compressed.Close()
			reader = compressed
		}
	}
	body, err := io.ReadAll(io.LimitReader(reader, int64(limit)+1))
	if err != nil {
		return "", probeReadError(err)
	}
	if len(body) > limit {
		return "", "file_too_large"
	}
	return string(body), ""
}
