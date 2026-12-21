package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/netip"
	"net/url"
	"sync/atomic"
	"time"
)

type M = map[string]any

func probeTransport(ctx context.Context, u *url.URL, ips []netip.Addr) *http.Transport {
	return &http.Transport{
		DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32768,
		TLSHandshakeTimeout: 3 * time.Second, ResponseHeaderTimeout: 5 * time.Second,
		DialContext: func(_ context.Context, _, _ string) (net.Conn, error) { return connect(ctx, ips, port(u)) },
	}
}

func probeResponse(ctx context.Context, u *url.URL, ips []netip.Addr, start time.Time, acceptEncoding string) (*http.Response, any, string, string) {
	var current atomic.Value
	current.Store("tcp")
	var first atomic.Int64
	first.Store(-1)
	tr := probeTransport(ctx, u, ips)
	trace := &httptrace.ClientTrace{TLSHandshakeStart: func() { current.Store("tls") }, GotConn: func(httptrace.GotConnInfo) { current.Store("http") }, GotFirstResponseByte: func() { first.Store(time.Since(start).Milliseconds()) }}
	req, err := http.NewRequestWithContext(httptrace.WithClientTrace(ctx, trace), "GET", u.String(), nil)
	if err != nil {
		return nil, nil, "http", "http_error"
	}
	req.Header.Set("User-Agent", "MayaknuBot/1.0 (+"+settings.origin+"/contacts/)")
	if acceptEncoding != "" {
		req.Header.Set("Accept-Encoding", acceptEncoding)
	}
	resp, err := tr.RoundTrip(req)
	if err != nil {
		stage := current.Load().(string)
		var ne net.Error
		if errors.As(err, &ne) && ne.Timeout() {
			return nil, nil, stage, "timeout"
		}
		return nil, nil, stage, map[string]string{"tls": "tls_error", "tcp": "connect_error", "http": "http_error"}[stage]
	}
	var ttfb any
	if t := first.Load(); t >= 0 {
		ttfb = t
	}
	return resp, ttfb, "done", "complete"
}

func measure(ctx context.Context, u *url.URL, ips []netip.Addr, start time.Time) (int, []string, any, string, string) {
	resp, ttfb, stage, stop := probeResponse(ctx, u, ips, start, "")
	if resp == nil {
		return 0, nil, nil, stage, stop
	}
	resp.Body.Close()
	return resp.StatusCode, resp.Header.Values("Location"), ttfb, stage, stop
}

func isRedirect(code int) bool {
	switch code {
	case 301, 302, 303, 307, 308:
		return true
	default:
		return false
	}
}
func inspect(ctx context.Context, u *url.URL, r M, lookup func(context.Context, string) ([]netip.Addr, string), get func(context.Context, *url.URL, []netip.Addr, time.Time) (int, []string, any, string, string)) {
	steps := []M{}
	seen := map[string]int{}
	r["loopTo"] = nil
	r["transitions"] = 0
	defer func() { r["steps"] = steps }()
	for {
		start := time.Now()
		r["stoppedAt"] = safe(u)
		r["stage"] = "dns"
		ips, issue := lookup(ctx, u.Host)
		if issue != "" {
			r["stop"] = issue
			if issue == "blocked" {
				r["stoppedAt"] = nil
				if len(steps) > 0 {
					steps[len(steps)-1]["to"] = nil
				}
			}
			return
		}
		seen[u.String()] = len(steps) + 1
		code, loc, first, stage, stop := get(ctx, u, ips, start)
		if stage == "http" || code != 0 {
			r["transitions"] = len(steps)
		}
		r["stage"] = stage
		r["stop"] = stop
		if code == 0 {
			return
		}

		row := M{"url": safe(u), "status": code, "ttfbMs": first, "to": nil, "queryChanged": false}
		steps = append(steps, row)
		if !isRedirect(code) {
			if stop == "complete" {
				r["stoppedAt"] = nil
			}
			return
		}
		r["stage"] = "redirect"
		if len(loc) == 0 || loc[0] == "" {
			r["stop"] = "missing_location"
			return
		}
		if len(loc) != 1 || len(loc[0]) > 2048 {
			r["stop"] = "invalid_location"
			return
		}
		next, err := u.Parse(loc[0])
		if err != nil || next.Host == "" {
			r["stop"] = "invalid_location"
			return
		}
		next, issue = parse(next.String())
		if issue != "" {
			r["stop"] = "invalid_location"
			if issue == "forbidden" {
				r["stop"] = "blocked"
			}
			return
		}
		row["to"] = safe(next)
		row["queryChanged"] = u.RawQuery != next.RawQuery
		if n, ok := seen[next.String()]; ok {
			r["stop"] = "loop"
			r["loopTo"] = n
			return
		}
		if len(steps) > 10 {
			r["stop"] = "limit"
			return
		}
		u = next
	}
}
func ssl(ctx context.Context, h string, ips []netip.Addr, r M) {
	r["stage"] = "tcp"
	r["stop"] = "connect_error"
	conn, e := connect(ctx, ips, "443")
	if e != nil {
		if ne, ok := e.(net.Error); ok && ne.Timeout() {
			r["stop"] = "timeout"
		}
		return
	}
	defer conn.Close()
	verifyTLS(ctx, conn, h, nil, r)
}

func verifyTLS(ctx context.Context, conn net.Conn, h string, roots *x509.CertPool, r M) {
	r["stage"] = "tls"
	r["stop"] = "tls_error"
	c := tls.Client(conn, &tls.Config{ServerName: h, RootCAs: roots})
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	err := c.HandshakeContext(ctx)
	certs := c.ConnectionState().PeerCertificates
	var failure *tls.CertificateVerificationError
	if err != nil {
		if !errors.As(err, &failure) {
			if ctx.Err() != nil {
				r["stop"] = "timeout"
			}
			return
		}
		certs = failure.UnverifiedCertificates
	}
	if len(certs) == 0 {
		return
	}
	leaf := certs[0]
	now := time.Now().UTC()
	r["checkedAt"] = now
	pool := x509.NewCertPool()
	for _, cert := range certs[1:] {
		pool.AddCert(cert)
	}
	_, e := leaf.Verify(x509.VerifyOptions{Roots: roots, Intermediates: pool, CurrentTime: now})
	chain := "trusted"
	var ca x509.UnknownAuthorityError
	if e != nil {
		chain = "unknown"
		if errors.As(e, &ca) {
			chain = "untrusted"
		}
	}
	period := "current"
	if now.Before(leaf.NotBefore) {
		period = "future"
	} else if now.After(leaf.NotAfter) {
		period = "expired"
	}
	match := leaf.VerifyHostname(h) == nil
	names := append([]string{}, leaf.DNSNames[:min(50, len(leaf.DNSNames))]...)
	issuer := leaf.Issuer.String()
	if issuer == "" {
		issuer = "—"
	}
	r["certificate"] = M{"issuer": issuer, "names": names, "truncated": len(leaf.DNSNames) > 50, "period": period, "nameMatch": match, "chain": chain, "notBefore": leaf.NotBefore, "notAfter": leaf.NotAfter}
	r["stage"] = "done"
	r["stop"] = "complete"
	r["verdict"] = "invalid"
	if err == nil && match && period == "current" && chain == "trusted" {
		r["verdict"] = "valid"
	}
}
