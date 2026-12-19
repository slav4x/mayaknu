package main

import (
	"context"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"time"
)

type policy struct {
	origin     string
	ownHost    string
	extra      []netip.Prefix
	dnsAddress string
	resolver   *net.Resolver
	proxy      string
	ipv4Only   bool
}

var settings = policy{origin: "https://mayaknu.ru", ownHost: "mayaknu.ru", resolver: net.DefaultResolver}

func loadPolicy() (policy, error) {
	p := settings
	origin := strings.TrimSuffix(os.Getenv("SITE_ORIGIN"), "/")
	if origin == "" {
		origin = "https://mayaknu.ru"
	}
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" || origin != u.Scheme+"://"+u.Host {
		return p, errors.New("invalid SITE_ORIGIN")
	}
	p.origin = origin
	p.ownHost = strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	for _, s := range strings.Fields(os.Getenv("DENY_CIDRS")) {
		prefix, e := netip.ParsePrefix(s)
		if e != nil || prefix.Addr().Is4In6() {
			return p, errors.New("invalid DENY_CIDRS")
		}
		p.extra = append(p.extra, prefix.Masked())
	}
	if os.Getenv("LOCAL_CADDY") == "1" {
		p.ipv4Only = true
		p.proxy = os.Getenv("TRUSTED_PROXY")
		if p.proxy == "" || os.Getenv("DNS_RESOLVER") == "" {
			return p, errors.New("missing proxy or DNS configuration")
		}
	}
	if dns := os.Getenv("DNS_RESOLVER"); dns != "" {
		ip, e := netip.ParseAddr(dns)
		if e != nil || !ip.Is4() || ip.IsUnspecified() || ip.IsMulticast() {
			return p, errors.New("invalid DNS_RESOLVER")
		}
		p.dnsAddress = net.JoinHostPort(ip.String(), "53")
		p.resolver = &net.Resolver{PreferGo: true, StrictErrors: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(ip.String(), "53"))
		}}
	}
	return p, nil
}

func (p policy) allowed(q *http.Request) bool {
	origins := q.Header.Values("Origin")
	if len(origins) == 0 {
		return true
	}
	if len(origins) != 1 {
		return false
	}
	origin := origins[0]
	if origin == p.origin {
		return origin == "https://"+q.Host || origin == "http://"+q.Host
	}
	return origin == "http://"+q.Host && (q.Host == "127.0.0.1:4321" || q.Host == "localhost:4321" || q.Host == "[::1]:4321")
}

func (p policy) clientIP(q *http.Request) (string, bool) {
	peer, err := netip.ParseAddrPort(q.RemoteAddr)
	if err != nil {
		return "", false
	}
	if p.proxy == "" {
		return peer.Addr().Unmap().String(), true
	}
	ctx, cancel := context.WithTimeout(q.Context(), time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", p.proxy)
	if err != nil {
		return "", false
	}
	for _, ip := range ips {
		if ip.Unmap() != peer.Addr().Unmap() {
			continue
		}
		headers := q.Header.Values("X-Real-IP")
		if len(headers) != 1 {
			return "", false
		}
		client, e := netip.ParseAddr(headers[0])
		if e == nil && client.Zone() == "" {
			return client.Unmap().String(), true
		}
	}
	return "", false
}

type lookupIP func(context.Context, string, string) ([]netip.Addr, error)

func dnsReady(ctx context.Context, lookup lookupIP) bool {
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	addrs, e := lookup(ctx, "ip", "example.com.")
	if e != nil || len(addrs) == 0 {
		return false
	}
	usable := false
	for _, ip := range addrs {
		if !public(ip) {
			return false
		}
		usable = usable || !settings.ipv4Only || ip.Unmap().Is4()
	}
	return usable
}

func ready(w http.ResponseWriter, q *http.Request) {
	if roots, e := x509.SystemCertPool(); e != nil || len(roots.Subjects()) == 0 || !dnsReady(q.Context(), settings.resolver.LookupNetIP) {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func lookupTarget(ctx context.Context, h string, lookup lookupIP) ([]netip.Addr, string) {
	// Absolute names prevent search-domain expansion by local resolvers.
	query, cancel := context.WithTimeout(ctx, 2*time.Second)
	ips, err := lookup(query, "ip", h+".")
	timedOut := query.Err() != nil
	cancel()
	if err != nil || len(ips) == 0 {
		if ctx.Err() != nil {
			return nil, "timeout"
		}
		if !dnsReady(ctx, lookup) {
			if ctx.Err() != nil {
				return nil, "timeout"
			}
			return nil, "unavailable"
		}
		var networkError net.Error
		if timedOut || errors.As(err, &networkError) && networkError.Timeout() {
			return nil, "timeout"
		}
		return nil, "dns_error"
	}
	approved := make([]netip.Addr, 0, len(ips))
	for _, a := range ips {
		ip := a.Unmap()
		if !public(ip) {
			return nil, "blocked"
		}
		if !settings.ipv4Only || ip.Is4() {
			approved = append(approved, ip)
		}
	}
	if len(approved) == 0 {
		return nil, "unavailable"
	}
	return approved, ""
}
