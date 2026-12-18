package main

import (
	"context"
	"golang.org/x/net/idna"
	"net"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

var denied = func() []netip.Prefix {
	var out []netip.Prefix
	for _, s := range strings.Fields("0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.31.196.0/24 192.52.193.0/24 192.88.99.0/24 192.168.0.0/16 192.175.48.0/24 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3 2001::/23 2001:db8::/32 2002::/16 3fff::/20 2620:4f:8000::/48 168.63.129.16/32") {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

func public(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip) {
		return false
	}
	for _, p := range denied {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}
func parse(raw string) (*url.URL, string) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 2048 || strings.ContainsAny(raw, "\\\r\n\t ") {
		return nil, "invalid_input"
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, e := url.Parse(raw)
	if e != nil || u.User != nil || u.Hostname() == "" || u.Scheme != "https" && u.Scheme != "http" || strings.HasSuffix(u.Host, ":") {
		return nil, "invalid_input"
	}
	if u.Port() != "" && u.Port() != port(u) {
		return nil, "forbidden"
	}
	host, e := idna.Lookup.ToASCII(strings.TrimSuffix(strings.ToLower(u.Hostname()), "."))
	if e != nil || strings.Contains(host, "..") || strings.HasPrefix(host, ".") || len(host) > 253 {
		return nil, "invalid_input"
	}
	if !strings.Contains(host, ".") || net.ParseIP(host) != nil || strings.Trim(host, ".0123456789") == "" {
		return nil, "forbidden"
	}
	for _, s := range []string{"localhost", "internal", "local", "home.arpa", "invalid", "test", "onion", "lan", "mayaknu.ru"} {
		if host == s || strings.HasSuffix(host, "."+s) {
			return nil, "forbidden"
		}
	}
	u.Host = host
	u.Fragment = ""
	if u.Path == "" {
		u.Path = "/"
	}
	return u, ""
}
func port(u *url.URL) string {
	if u.Scheme == "http" {
		return "80"
	}
	return "443"
}
func safe(u *url.URL) string { x := *u; x.RawQuery = ""; x.ForceQuery = false; return x.String() }
func resolve(ctx context.Context, h string) ([]netip.Addr, string) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", h)
	if e != nil || len(ips) == 0 {
		if ctx.Err() != nil {
			return nil, "timeout"
		}
		return nil, "dns_error"
	}
	for _, ip := range ips {
		if !public(ip) {
			return nil, "blocked"
		}
	}
	return ips, ""
}
func connect(ctx context.Context, ips []netip.Addr, p string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var err error
	for _, ip := range ips[:min(2, len(ips))] {
		var conn net.Conn
		conn, err = (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), p))
		if err == nil {
			return conn, nil
		}
	}
	return nil, err
}
