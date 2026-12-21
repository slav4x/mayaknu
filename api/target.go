package main

import (
	"context"
	_ "embed"
	"golang.org/x/net/idna"
	"net"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

//go:embed blocked.txt
var blockedRanges string

var denied = func() []netip.Prefix {
	var out []netip.Prefix
	for _, s := range strings.Fields(blockedRanges) {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

func public(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip) {
		return false
	}
	for _, p := range settings.extra {
		if p.Contains(ip) {
			return false
		}
	}
	for _, p := range denied {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}
func parse(raw string) (*url.URL, string) {
	return parseTarget(raw, false)
}

func parseTarget(raw string, registryLookup bool) (*url.URL, string) {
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
	if e != nil || strings.Contains(host, "..") || strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") || len(host) > 253 {
		return nil, "invalid_input"
	}
	labels := strings.Split(host, ".")
	for _, label := range labels {
		if len(label) > 63 {
			return nil, "invalid_input"
		}
	}
	if strings.Trim(labels[len(labels)-1], "0123456789") == "" || !strings.Contains(host, ".") || net.ParseIP(host) != nil || strings.Trim(host, ".0123456789") == "" {
		return nil, "forbidden"
	}
	for _, s := range []string{"localhost", "internal", "local", "home.arpa", "invalid", "test", "onion", "lan", "arpa", "localdomain", "home", "corp"} {
		if host == s || strings.HasSuffix(host, "."+s) {
			return nil, "forbidden"
		}
	}
	if !registryLookup {
		for _, own := range []string{"mayaknu.ru", settings.ownHost} {
			if host == own || strings.HasSuffix(host, "."+own) {
				return nil, "forbidden"
			}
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
	return lookupTarget(ctx, h, settings.resolver.LookupNetIP)
}
func connect(ctx context.Context, ips []netip.Addr, p string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var err error
	for _, ip := range ips[:min(2, len(ips))] {
		var conn net.Conn
		if !public(ip) || p != "80" && p != "443" {
			return nil, net.InvalidAddrError("denied")
		}
		conn, err = (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), p))
		if err == nil {
			return conn, nil
		}
	}
	return nil, err
}
