package main

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestRegisteredName(t *testing.T) {
	cases := map[string]string{
		"https://shop.example.co.uk/catalog?x=1": "example.co.uk",
		"https://site.blogspot.com/path":         "blogspot.com",
		"https://www.пример.рф/page":             "xn--e1afmkfd.xn--p1ai",
		"https://mayaknu.ru/":                    "mayaknu.ru",
		"example.futurezone":                     "example.futurezone",
		"co.uk":                                  "",
	}
	for input, expected := range cases {
		u, issue := parseTarget(input, true)
		if issue != "" || registeredName(u.Host) != expected {
			t.Errorf("%s: got %v/%q; want %q", input, u, issue, expected)
		}
	}
	if _, issue := parse("https://mayaknu.ru"); issue != "forbidden" {
		t.Fatal("active probes must still reject the service host")
	}
}

func TestRDAPBootstrap(t *testing.T) {
	services := decodeRDAPBootstrap(`{"services":[
	  [["example"], ["http://legacy.example/", "https://rdap.example/"]],
	  [["sub.example"], ["https://specific.example:443/rdap/"]],
	  [["unsafe"], ["https://user:password@rdap.example/", "https://rdap.example:8080/"]]
	]}`)
	for name, expected := range map[string]string{
		"test.sub.example": "https://specific.example:443/rdap/domain/test.sub.example",
		"test.example":     "https://rdap.example/domain/test.example",
	} {
		bases := rdapBases(services, name)
		if len(bases) != 1 || bases[0].JoinPath("domain", name).String() != expected {
			t.Errorf("%s: %v", name, bases)
		}
	}
	if len(rdapBases(services, "test.unsafe")) != 0 {
		t.Fatal("unsafe RDAP URL retained")
	}
}

func TestRDAPRegistration(t *testing.T) {
	body := `{
	  "objectClassName":"domain","ldhName":"EXAMPLE.ORG","status":["client transfer prohibited"],
	  "entities":[{"roles":["registrant"],"handle":"private-marker"},
	    {"roles":["registrar"],"handle":"R-1","vcardArray":["vcard",[["fn",{},"text","Registrar Example"]]]}],
	  "events":[{"eventAction":"registration","eventDate":"2021-08-03T10:00:00Z"},
	    {"eventAction":"expiration","eventDate":"2028-08-03T10:00:00Z"}],
	  "nameservers":[{"ldhName":"NS1.EXAMPLE.ORG."}]
	}`
	data, reason := decodeRDAPDomain(probeFile{status: 200, body: body}, "example.org")
	expected := registration{
		Status: "registered", Registrar: "Registrar Example",
		RegisteredAt: "2021-08-03T10:00:00Z", ExpiresAt: "2028-08-03T10:00:00Z",
		States: []string{"client transfer prohibited"}, Nameservers: []string{"ns1.example.org"},
	}
	if reason != "" || !reflect.DeepEqual(data, expected) {
		t.Fatalf("%+v %q", data, reason)
	}
	for _, tt := range []struct {
		file           probeFile
		status, reason string
	}{
		{probeFile{status: 404, body: `{"errorCode":404}`}, "not_found", ""},
		{probeFile{status: 404, body: "<html>Not found</html>"}, "", "source_unavailable"},
		{probeFile{status: 429}, "", "source_rate_limited"},
		{probeFile{status: 503}, "", "source_unavailable"},
		{probeFile{stop: "timeout"}, "", "source_timeout"},
	} {
		got, issue := decodeRDAPDomain(tt.file, "example.org")
		if got.Status != tt.status || issue != tt.reason {
			t.Errorf("%+v: %q %q", tt.file, got.Status, issue)
		}
	}
}

func TestTCIRegistration(t *testing.T) {
	const whois = "domain: XN--E1AFMKFD.XN--P1AI\r\n" +
		"state: REGISTERED, DELEGATED\r\nregistrar: EXAMPLE-RU\r\n" +
		"created: 2020-07-14T07:00:00Z\r\npaid-till: 2028-07-14\r\n" +
		"nserver: ns1.example.org. 192.0.2.1\r\nadmin-contact: private-marker\r\n"
	for _, tt := range []struct {
		body, status, reason string
	}{
		{whois, "registered", ""},
		{"No entries found for the selected source(s).", "not_found", ""},
		{"blocking: Domain can not be registered", "reserved", ""},
		{"Unrecognized response", "", "source_unavailable"},
	} {
		data, issue := decodeTCI(tt.body, "xn--e1afmkfd.xn--p1ai")
		if data.Status != tt.status || issue != tt.reason {
			t.Fatalf("%+v %s", data, issue)
		}
		if data.Status == "registered" {
			payload, err := json.Marshal(data)
			if err != nil || len(data.Nameservers) != 1 || data.Nameservers[0] != "ns1.example.org" ||
				data.ExpiresAt != "2028-07-14" || strings.Contains(string(payload), "private-marker") {
				t.Fatalf("unexpected registration fields: %+v", data)
			}
		}
	}
}
