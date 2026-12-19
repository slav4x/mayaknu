package main

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/netip"
	"strings"
	"sync"
	"time"

	dns "golang.org/x/net/dns/dnsmessage"
	"golang.org/x/net/publicsuffix"
)

type record struct {
	Name  string `json:"name"`
	Type  string `json:"type"`
	Value string `json:"value"`
	TTL   uint32 `json:"ttl"`
}
type answer struct {
	Name    string   `json:"name"`
	Type    string   `json:"type"`
	Status  string   `json:"status"`
	Records []record `json:"records"`
}

var typesDNS = map[string]dns.Type{"A": 1, "AAAA": 28, "NS": 2, "CNAME": 5, "MX": 15, "TXT": 16, "SOA": 6, "CAA": 257}

func dnsName(n dns.Name) string {
	if n.String() == "." {
		return "."
	}
	return strings.ToLower(strings.TrimSuffix(n.String(), "."))
}

func dnsValue(r dns.Resource) string {
	switch v := r.Body.(type) {
	case *dns.AResource:
		return netip.AddrFrom4(v.A).String()
	case *dns.AAAAResource:
		return netip.AddrFrom16(v.AAAA).String()
	case *dns.CNAMEResource:
		return dnsName(v.CNAME)
	case *dns.NSResource:
		return dnsName(v.NS)
	case *dns.MXResource:
		return fmt.Sprintf("%d %s", v.Pref, dnsName(v.MX))
	case *dns.TXTResource:
		return strings.ToValidUTF8(strings.Join(v.TXT, ""), "�")
	case *dns.SOAResource:
		return fmt.Sprintf("%s %s %d %d %d %d %d", dnsName(v.NS), dnsName(v.MBox), v.Serial, v.Refresh, v.Retry, v.Expire, v.MinTTL)
	case *dns.UnknownResource:
		b := v.Data
		if r.Header.Type == 257 && len(b) > 2 && b[1] > 0 && int(b[1])+2 <= len(b) {
			n := int(b[1]) + 2
			return fmt.Sprintf("%d %s %q", b[0], b[2:n], b[n:])
		}
	}
	return ""
}

// Only the configured resolver is contacted. A truncated datagram gets one TCP retry.
func dnsExchange(ctx context.Context, network string, packet []byte) ([]byte, error) {
	conn, err := (&net.Dialer{}).DialContext(ctx, network, settings.dnsAddress)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err = conn.SetDeadline(deadline); err != nil {
		return nil, err
	}
	tcp := network == "tcp"
	if tcp {
		packet = append(binary.BigEndian.AppendUint16(nil, uint16(len(packet))), packet...)
	}
	if _, err = conn.Write(packet); err != nil {
		return nil, err
	}
	const limit = 16384
	if tcp {
		var size [2]byte
		if _, err = io.ReadFull(conn, size[:]); err != nil {
			return nil, err
		}
		n := binary.BigEndian.Uint16(size[:])
		if n > limit {
			return nil, fmt.Errorf("DNS response too large")
		}
		buf := make([]byte, n)
		_, err = io.ReadFull(conn, buf)
		return buf, err
	}
	buf := make([]byte, limit+1)
	n, err := conn.Read(buf)
	if n > limit {
		return nil, fmt.Errorf("DNS response too large")
	}
	return buf[:n], err
}

func queryDNS(ctx context.Context, a *answer) {
	ctx, cancel := context.WithTimeout(ctx, 2400*time.Millisecond)
	defer cancel()
	a.Status = "error"
	name, err := dns.NewName(a.Name + ".")
	if err != nil {
		return
	}
	var id [2]byte
	rand.Read(id[:])
	q := dns.Question{Name: name, Type: typesDNS[a.Type], Class: dns.ClassINET}
	msg := dns.Message{Header: dns.Header{ID: binary.BigEndian.Uint16(id[:]), RecursionDesired: true}, Questions: []dns.Question{q}}
	packet, err := msg.Pack()
	if err != nil {
		return
	}
	for _, network := range []string{"udp", "tcp"} {
		raw, err := dnsExchange(ctx, network, packet)
		if err != nil {
			if e, ok := err.(net.Error); ctx.Err() != nil || ok && e.Timeout() {
				a.Status = "timeout"
			}
			return
		}
		var p dns.Parser
		header, err := p.Start(raw)
		if err != nil || !header.Response || header.ID != msg.ID || header.OpCode != 0 {
			return
		}
		got, err := p.Question()
		if err != nil || got != q {
			return
		}
		if header.Truncated {
			continue
		}
		var reply dns.Message
		if reply.Unpack(raw) != nil || len(reply.Questions) != 1 {
			return
		}
		readDNS(a, reply)
		return
	}
}

func readDNS(a *answer, msg dns.Message) {
	switch msg.RCode {
	case dns.RCodeNameError:
		a.Status = "nxdomain"
		return
	case dns.RCodeServerFailure:
		a.Status = "servfail"
		return
	case dns.RCodeRefused:
		a.Status = "refused"
		return
	case dns.RCodeSuccess:
	default:
		a.Status = "error"
		return
	}
	a.Status = "nodata"
	owner := a.Name
	// Accept only this name and the aliases in its answer, never additional glue.
	aliases := map[string]string{}
	for _, r := range msg.Answers {
		if v, ok := r.Body.(*dns.CNAMEResource); ok && r.Header.Class == dns.ClassINET {
			aliases[dnsName(r.Header.Name)] = dnsName(v.CNAME)
		}
	}
	if a.Type != "CNAME" {
		seen := map[string]bool{}
		for aliases[owner] != "" {
			if seen[owner] || len(seen) >= 12 {
				a.Status = "error"
				return
			}
			seen[owner] = true
			owner = aliases[owner]
		}
	}
	size := 0
	for _, r := range msg.Answers {
		if r.Header.Class != dns.ClassINET || r.Header.Type != typesDNS[a.Type] || dnsName(r.Header.Name) != owner {
			continue
		}
		value := dnsValue(r)
		if value == "" && a.Type != "TXT" {
			a.Status = "error"
			return
		}
		if a.Type == "A" || a.Type == "AAAA" {
			ip, err := netip.ParseAddr(value)
			if err != nil || !public(ip) {
				a.Status = "blocked"
				a.Records = nil
				return
			}
		}
		size += len(value) + len(owner)
		if size > 8192 || len(a.Records) >= 32 {
			a.Status = "limited"
			return
		}
		a.Records = append(a.Records, record{owner, a.Type, value, r.Header.TTL})
		a.Status = "ok"
	}
}

func dnsReport(parent context.Context, host string, r M, query func(context.Context, *answer)) {
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	domain, err := publicsuffix.EffectiveTLDPlusOne(host)
	if err != nil {
		domain = host
	}
	var answers []answer
	add := func(name string, kinds ...string) {
		for _, t := range kinds {
			answers = append(answers, answer{Name: name, Type: t, Records: []record{}})
		}
	}
	add(host, "A", "AAAA", "CNAME", "TXT", "CAA")
	add(domain, "NS", "MX", "SOA")
	if host != domain {
		add(domain, "TXT")
	}
	if len(domain) <= 246 {
		add("_dmarc."+domain, "TXT")
	}
	www := "www." + domain
	if host == domain && len(www) <= 253 {
		add(www, "A", "AAAA", "CNAME")
	} else if host == www {
		add(domain, "A", "AAAA")
	}
	var wg sync.WaitGroup
	// Four workers per report, at most twelve fixed questions.
	for i := range 4 {
		wg.Go(func() {
			for j := i; j < len(answers); j += 4 {
				if ctx.Err() != nil {
					answers[j].Status = "timeout"
					continue
				}
				query(ctx, &answers[j])
			}
		})
	}
	wg.Wait()
	r["host"], r["domain"], r["stage"] = host, domain, "dns"
	success, failed := 0, 0
	for _, a := range answers {
		switch a.Status {
		case "blocked":
			r["stop"] = "blocked"
			return
		case "ok", "nodata", "nxdomain":
			success++
		default:
			failed++
		}
	}
	r["answers"] = answers
	r["stop"] = "complete"
	if failed > 0 {
		r["stop"] = "partial"
		if success == 0 {
			r["stop"] = "dns_error"
		}
	}
}
