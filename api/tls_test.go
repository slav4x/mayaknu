package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"net"
	"testing"
	"time"
)

func TestLocalTLSChains(t *testing.T) {
	now := time.Now()
	type identity struct {
		cert *x509.Certificate
		key  ed25519.PrivateKey
	}
	issue := func(n int, ca bool, start, end time.Duration, parent *identity) *identity {
		pub, key, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		tmpl := &x509.Certificate{SerialNumber: big.NewInt(int64(n)), Subject: pkix.Name{CommonName: fmt.Sprint(n)}, IsCA: ca, BasicConstraintsValid: true, NotBefore: now.Add(start), NotAfter: now.Add(end), KeyUsage: x509.KeyUsageDigitalSignature}
		if ca {
			tmpl.KeyUsage |= x509.KeyUsageCertSign
		} else {
			for i := range 51 {
				tmpl.DNSNames = append(tmpl.DNSNames, fmt.Sprintf("site%d.example.org", i))
			}
		}
		if parent == nil {
			parent = &identity{tmpl, key}
		}
		raw, err := x509.CreateCertificate(rand.Reader, tmpl, parent.cert, pub, parent.key)
		if err != nil {
			t.Fatal(err)
		}
		cert, err := x509.ParseCertificate(raw)
		if err != nil {
			t.Fatal(err)
		}
		return &identity{cert, key}
	}
	root := issue(1, true, -72*time.Hour, 72*time.Hour, nil)
	ca := issue(2, true, -48*time.Hour, 48*time.Hour, root)
	roots := x509.NewCertPool()
	roots.AddCert(root.cert)
	for _, tc := range []struct {
		name, period, chain string
		match               bool
		start, end          time.Duration
	}{
		{"valid", "current", "trusted", true, -time.Hour, time.Hour},
		{"wrong", "current", "trusted", false, -time.Hour, time.Hour},
		{"future", "future", "unknown", true, time.Hour, 2 * time.Hour},
		{"expired", "expired", "unknown", false, -2 * time.Hour, -time.Hour},
		{"missing", "current", "untrusted", true, -time.Hour, time.Hour},
	} {
		t.Run(tc.name, func(t *testing.T) {
			leaf := issue(3, false, tc.start, tc.end, ca)
			cert := tls.Certificate{Certificate: [][]byte{leaf.cert.Raw}, PrivateKey: leaf.key}
			if tc.name != "missing" {
				cert.Certificate = append(cert.Certificate, ca.cert.Raw)
			}
			client, server := net.Pipe()
			defer client.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			go func() {
				defer server.Close()
				_ = tls.Server(server, &tls.Config{Certificates: []tls.Certificate{cert}}).HandshakeContext(ctx)
			}()
			host := "site0.example.org"
			if !tc.match {
				host = "other.example.org"
			}
			r := M{}
			verifyTLS(ctx, client, host, roots, r)
			c, ok := r["certificate"].(M)
			if !ok || c["chain"] != tc.chain || c["period"] != tc.period || c["nameMatch"] != tc.match || c["truncated"] != true || len(c["names"].([]string)) != 50 || (r["verdict"] == "valid") != (tc.name == "valid") {
				t.Fatal(tc.name, r["stop"], c["chain"], c["period"], r["verdict"])
			}
		})
	}
	client, server := net.Pipe()
	server.Close()
	defer client.Close()
	r := M{"verdict": "unknown"}
	verifyTLS(context.Background(), client, "site0.example.org", roots, r)
	if r["certificate"] != nil || r["verdict"] != "unknown" || r["stop"] != "tls_error" {
		t.Fatal(r)
	}
}
