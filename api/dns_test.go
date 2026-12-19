package main

import (
	"context"
	"encoding/binary"
	dns "golang.org/x/net/dns/dnsmessage"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDNSReport(t *testing.T) {
	u, issue := parse("https://пример.рф/private?secret=1")
	if issue != "" || u.Host != "xn--e1afmkfd.xn--p1ai" {
		t.Fatal(issue, u)
	}
	for _, status := range []string{"ok", "nodata", "nxdomain", "servfail", "refused", "timeout", "blocked"} {
		r := M{}
		dnsReport(context.Background(), u.Host, r, func(_ context.Context, a *answer) {
			a.Status = "nodata"
			if a.Type == "MX" {
				a.Status = status
			}
		})
		if status == "blocked" {
			if r["stop"] != "blocked" || r["answers"] != nil {
				t.Fatal(r)
			}
			continue
		}
		list := r["answers"].([]answer)
		if len(list) != 12 || list[8].Name != "_dmarc."+u.Host || list[9].Name != "www."+u.Host {
			t.Fatal(list)
		}
		if (r["stop"] == "partial") != (status == "timeout" || status == "servfail" || status == "refused") {
			t.Fatal(status, r)
		}
	}
}
func TestDNSRecords(t *testing.T) {
	a := answer{Name: "example.org", Type: "A"}
	h := dns.ResourceHeader{Name: dns.MustNewName("example.org."), Class: dns.ClassINET, Type: dns.TypeA, TTL: 120}
	msg := dns.Message{Answers: []dns.Resource{{Header: h, Body: &dns.AResource{A: [4]byte{127, 0, 0, 1}}}}}
	readDNS(&a, msg)
	if a.Status != "blocked" {
		t.Fatal(a)
	}
	msg.Answers[0].Body = &dns.AResource{A: [4]byte{1, 1, 1, 1}}
	readDNS(&a, msg)
	if a.Status != "ok" || a.Records[0].TTL != 120 {
		t.Fatal(a)
	}
	for code, want := range map[dns.RCode]string{2: "servfail", 3: "nxdomain", 5: "refused", 0: "nodata"} {
		readDNS(&a, dns.Message{Header: dns.Header{RCode: code}})
		if a.Status != want {
			t.Fatal(a)
		}
	}
	h.Type = dns.TypeTXT
	a = answer{Name: "example.org", Type: "TXT"}
	readDNS(&a, dns.Message{Answers: []dns.Resource{{Header: h, Body: &dns.TXTResource{TXT: []string{strings.Repeat("x", 8193)}}}}})
	if a.Status != "limited" || len(a.Records) != 0 {
		t.Fatal(a)
	}
}

func TestDNSFallback(t *testing.T) {
	tcp, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer tcp.Close()
	udp, err := net.ListenPacket("udp4", tcp.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer udp.Close()
	old := settings.dnsAddress
	defer func() { settings.dnsAddress = old }()
	settings.dnsAddress = tcp.Addr().String()
	go func() {
		buf := make([]byte, 512)
		n, addr, e := udp.ReadFrom(buf)
		var msg dns.Message
		if e != nil || msg.Unpack(buf[:n]) != nil {
			return
		}
		msg.Response = true
		msg.Truncated = true
		wire, _ := msg.Pack()
		udp.WriteTo(wire, addr)
		c, e := tcp.Accept()
		if e != nil {
			return
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(time.Second))
		if _, e = io.ReadFull(c, buf[:n+2]); e != nil {
			return
		}
		msg.Truncated = false
		msg.Answers = []dns.Resource{{Header: dns.ResourceHeader{Name: msg.Questions[0].Name, Class: dns.ClassINET, TTL: 60}, Body: &dns.TXTResource{TXT: []string{"v=spf1", " -all"}}}}
		wire, _ = msg.Pack()
		c.Write(append(binary.BigEndian.AppendUint16(nil, uint16(len(wire))), wire...))
	}()
	a := answer{Name: "example.org", Type: "TXT"}
	queryDNS(context.Background(), &a)
	if a.Status != "ok" || a.Records[0].Value != "v=spf1 -all" {
		t.Fatal(a)
	}
}

func TestDNSAPI(t *testing.T) {
	old := settings.dnsAddress
	settings.dnsAddress = ""
	defer func() { settings.dnsAddress = old }()
	const ip = "192.0.2.90"
	defer delete(limits.hits, ip)
	defer delete(limits.hits, "example.net")
	for _, tc := range []struct {
		body string
		code int
	}{
		{`{"kind":"dns","target":"localhost"}`, 403},
		{`{"kind":"dns","target":"127.0.0.1"}`, 403},
		{`{"kind":"dns","target":"example.net","resolver":"custom"}`, 400},
		{`{"kind":"dns","target":"example.net"}`, 503},
	} {
		q := httptest.NewRequest("POST", "/", strings.NewReader(tc.body))
		q.RemoteAddr = ip + ":1234"
		q.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		check(w, q)
		if w.Code != tc.code {
			t.Fatalf("DNS API %d, want %d", w.Code, tc.code)
		}
	}
	if len(limits.hits[ip]) != 1 || len(limits.hits["example.net"]) != 1 {
		t.Fatal("missing quota accounting")
	}
}
