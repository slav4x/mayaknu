package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/netip"
	"os"
	"strings"
	"time"
)

const tciHost = "whois.tcinet.ru"

func queryTCI(parent context.Context, domain string) (registration, string) {
	const key = "whois-tci"
	if !limits.enter(key, 60, 4) {
		return registration{}, "source_rate_limited"
	}
	defer limits.leave(key)
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	allowed, configured := os.LookupEnv("TCI_WHOIS_IPV4")
	pinned, pinError := netip.ParseAddr(allowed)
	if configured && (pinError != nil || !pinned.Is4()) {
		return registration{}, "source_unavailable"
	}
	ips, issue := resolve(ctx, tciHost)
	if issue != "" {
		if issue == "timeout" {
			return registration{}, "source_timeout"
		}
		return registration{}, "source_unavailable"
	}
	for _, ip := range ips {
		if configured && ip != pinned {
			continue
		}
		data, err := readTCI(ctx, ip, domain)
		if err == nil {
			return decodeTCI(data, domain)
		}
		var netErr net.Error
		if ctx.Err() != nil || errors.As(err, &netErr) && netErr.Timeout() {
			return registration{}, "source_timeout"
		}
	}
	return registration{}, "source_unavailable"
}

func readTCI(ctx context.Context, ip netip.Addr, domain string) (string, error) {
	conn, err := (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), "43"))
	if err != nil {
		return "", err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		if err := conn.SetDeadline(deadline); err != nil {
			return "", err
		}
	}
	if _, err := io.WriteString(conn, domain+"\r\n"); err != nil {
		return "", err
	}
	const limit = 64 * 1024
	data, err := io.ReadAll(io.LimitReader(conn, limit+1))
	if err == nil && len(data) > limit {
		err = errors.New("WHOIS response too large")
	}
	return string(data), err
}

func decodeTCI(body, wanted string) (registration, string) {
	var data registration
	domain := ""
	for raw := range strings.SplitSeq(body, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "%") {
			continue
		}
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			switch {
			case strings.HasPrefix(line, "No entries found"):
				return registration{Status: "not_found"}, ""
			case strings.Contains(strings.ToLower(line), "limit exceeded"):
				return registration{}, "source_rate_limited"
			}
			continue
		}
		value = strings.TrimSpace(value)
		switch strings.ToLower(key) {
		case "domain":
			domain = value
		case "state":
			for state := range strings.SplitSeq(value, ",") {
				if state := strings.TrimSpace(state); state != "" {
					data.States = append(data.States, state)
				}
			}
		case "registrar":
			data.Registrar = value
		case "created":
			data.RegisteredAt = registrationDate(value)
		case "paid-till":
			data.ExpiresAt = registrationDate(value)
		case "nserver":
			if fields := strings.Fields(value); len(fields) > 0 {
				data.Nameservers = append(data.Nameservers, strings.ToLower(strings.TrimSuffix(fields[0], ".")))
			}
		case "blocking":
			if strings.EqualFold(value, "Domain can not be registered") {
				return registration{Status: "reserved"}, ""
			}
		}
	}
	if !strings.EqualFold(domain, wanted) {
		return registration{}, "source_unavailable"
	}
	data.Status = "registered"
	return data, ""
}
