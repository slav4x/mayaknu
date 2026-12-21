package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/idna"
)

const rdapBootstrap = "https://data.iana.org/rdap/dns.json"

var rdapRegistry struct {
	sync.Mutex
	services map[string][]*url.URL
	refresh  time.Time
}

func readRDAP(ctx context.Context, u *url.URL) probeFile {
	get := func(ctx context.Context, target *url.URL, ips []netip.Addr) (*http.Response, error) {
		if target.Scheme != "https" {
			return nil, errors.New("RDAP requires HTTPS")
		}
		return requestProbeDocument(ctx, target, ips, "application/rdap+json, application/json")
	}
	return fetchProbeFile(ctx, u, resolve, get, probeFileOptions{
		limit: 512 * 1024, allowGzip: true, readNotFound: true,
	})
}

func decodeRDAPBootstrap(body string) map[string][]*url.URL {
	var registry struct {
		Services [][][]string `json:"services"`
	}
	if json.Unmarshal([]byte(body), &registry) != nil {
		return nil
	}
	services := map[string][]*url.URL{}
	for _, entry := range registry.Services {
		if len(entry) != 2 {
			continue
		}
		var bases []*url.URL
		for _, raw := range entry[1] {
			u, err := url.Parse(raw)
			if err == nil && u.Scheme == "https" && u.Hostname() != "" &&
				u.User == nil && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" &&
				(u.Port() == "" || u.Port() == "443") {
				bases = append(bases, u)
			}
		}
		if len(bases) > 0 {
			for _, suffix := range entry[0] {
				suffix = strings.ToLower(strings.TrimSuffix(suffix, "."))
				services[suffix] = append(services[suffix], bases...)
			}
		}
	}
	if len(services) == 0 {
		return nil
	}
	return services
}

func rdapServices(ctx context.Context) map[string][]*url.URL {
	rdapRegistry.Lock()
	defer rdapRegistry.Unlock()
	if time.Now().Before(rdapRegistry.refresh) {
		return rdapRegistry.services
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	bootstrap, _ := url.Parse(rdapBootstrap)
	file := readRDAP(ctx, bootstrap)
	rdapRegistry.refresh = time.Now().Add(time.Minute)
	if file.status == http.StatusOK && file.stop == "" {
		if services := decodeRDAPBootstrap(file.body); services != nil {
			rdapRegistry.services = services
			rdapRegistry.refresh = time.Now().Add(24 * time.Hour)
		}
	}
	return rdapRegistry.services
}

func rdapBases(services map[string][]*url.URL, domain string) []*url.URL {
	for name := domain; name != ""; {
		if urls := services[name]; len(urls) > 0 {
			return urls
		}
		_, name, _ = strings.Cut(name, ".")
	}
	return nil
}

func queryRDAP(ctx context.Context, domain string) (registration, string, string) {
	services := rdapServices(ctx)
	if services == nil {
		return registration{}, "data.iana.org", "source_unavailable"
	}
	bases := rdapBases(services, domain)
	if len(bases) == 0 {
		return registration{}, "", "source_unsupported"
	}
	var source string
	issue := "source_unavailable"
	for _, base := range bases {
		if ctx.Err() != nil {
			return registration{}, source, "source_timeout"
		}
		source = base.Hostname()
		endpoint := base.JoinPath("domain", domain)
		target, parseIssue := parse(endpoint.String())
		if parseIssue != "" {
			continue
		}
		timeout, cancel := context.WithTimeout(ctx, 5*time.Second)
		file := readRDAP(timeout, target)
		cancel()
		if final, err := url.Parse(file.url); err == nil && final.Scheme == "https" {
			source = final.Hostname()
		}
		if data, reason := decodeRDAPDomain(file, domain); reason == "" {
			return data, source, ""
		} else {
			issue = reason
		}
	}
	return registration{}, source, issue
}

func decodeRDAPDomain(file probeFile, domain string) (registration, string) {
	switch {
	case file.stop == "timeout":
		return registration{}, "source_timeout"
	case file.status == http.StatusTooManyRequests:
		return registration{}, "source_rate_limited"
	case file.stop != "":
		return registration{}, "source_unavailable"
	}
	var response struct {
		ErrorCode       int
		LDHName         string
		UnicodeName     string
		ObjectClassName string
		Status          []string
		Events          []struct {
			EventAction string
			EventDate   string
		}
		Nameservers []struct{ LDHName, UnicodeName string }
		Entities    []struct {
			Handle     string
			Roles      []string
			VCardArray []json.RawMessage
		}
	}
	if json.Unmarshal([]byte(file.body), &response) != nil {
		return registration{}, "source_unavailable"
	}
	if file.status == http.StatusNotFound && response.ErrorCode == http.StatusNotFound {
		return registration{Status: "not_found"}, ""
	}
	if file.status != http.StatusOK || response.ObjectClassName != "domain" ||
		rdapDomainName(response.LDHName, response.UnicodeName) != domain {
		return registration{}, "source_unavailable"
	}
	data := registration{Status: "registered", States: response.Status}
	var registrarExpiry string
	for _, event := range response.Events {
		switch event.EventAction {
		case "registration":
			data.RegisteredAt = registrationDate(event.EventDate)
		case "expiration":
			data.ExpiresAt = registrationDate(event.EventDate)
		case "registrar expiration":
			registrarExpiry = registrationDate(event.EventDate)
		}
	}
	if data.ExpiresAt == "" {
		data.ExpiresAt = registrarExpiry
	}
	for _, server := range response.Nameservers {
		if name := rdapDomainName(server.LDHName, server.UnicodeName); name != "" {
			data.Nameservers = append(data.Nameservers, name)
		}
	}
	for _, entity := range response.Entities {
		if slices.Contains(entity.Roles, "registrar") {
			data.Registrar = entity.Handle
			if organization := rdapRegistrarName(entity.VCardArray); organization != "" {
				data.Registrar = organization
			}
			break
		}
	}
	return data, ""
}

func rdapDomainName(ascii, unicode string) string {
	if ascii == "" {
		ascii = unicode
	}
	name, err := idna.Lookup.ToASCII(strings.TrimSuffix(ascii, "."))
	if err != nil {
		return ""
	}
	return strings.ToLower(name)
}

func rdapRegistrarName(vcard []json.RawMessage) string {
	if len(vcard) != 2 {
		return ""
	}
	var properties [][]json.RawMessage
	if json.Unmarshal(vcard[1], &properties) != nil {
		return ""
	}
	for _, property := range properties {
		var name, value string
		if len(property) >= 4 && json.Unmarshal(property[0], &name) == nil &&
			name == "fn" && json.Unmarshal(property[3], &value) == nil {
			return strings.TrimSpace(value)
		}
	}
	return ""
}
