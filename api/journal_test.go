package main

import (
	"context"
	"database/sql"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCheckJournal(t *testing.T) {
	path := filepath.Join(t.TempDir(), "checks.sqlite")
	j, err := openCheckJournal(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { j.db.Close() })
	start := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		id, status, code string
		report           M
		requestErr       error
	}{
		{"http-502", "success", "", M{"stop": "complete", "steps": []M{{"status": 502}}}, nil},
		{"redirect-timeout", "partial", "timeout", M{"stop": "timeout", "steps": []M{{"status": 301}}}, nil},
		{"dns-timeout", "partial", "timeout", M{"stop": "partial", "answers": []answer{{Status: "ok"}, {Status: "timeout"}}}, nil},
		{"dns-refused", "error", "dns_refused", M{"stop": "dns_error", "answers": []answer{{Status: "refused"}}}, nil},
		{"canceled", "error", "canceled", M{"stop": "connect_error"}, context.Canceled},
		{"interrupted", "error", "interrupted", nil, nil},
	} {
		if err := j.start(tc.id, "https://example.com/", "http-status", start); err != nil {
			t.Fatal(err)
		}
		if tc.report != nil {
			if err := j.finish(tc.id, tc.report, tc.requestErr); err != nil {
				t.Fatal(err)
			}
		} else {
			if err := j.db.Close(); err != nil {
				t.Fatal(err)
			}
			j, err = openCheckJournal(path)
			if err != nil {
				t.Fatal(err)
			}
		}
		var target, status string
		var code sql.NullString
		var at int64
		err := j.db.QueryRow("SELECT target, started_at, status, error_code FROM checks WHERE id = ?", tc.id).
			Scan(&target, &at, &status, &code)
		if err != nil || target != "https://example.com/" || at != start.UnixMilli() ||
			status != tc.status || code.String != tc.code || code.Valid != (tc.code != "") {
			t.Fatalf("%s: target=%q started_at=%d status=%q code=%v err=%v", tc.id, target, at, status, code, err)
		}
	}
	var count int
	if err := j.db.QueryRow("SELECT count(*) FROM checks").Scan(&count); err != nil || count != 6 {
		t.Fatalf("count=%d err=%v", count, err)
	}
}

func TestCheckWritesJournal(t *testing.T) {
	j, err := openCheckJournal(filepath.Join(t.TempDir(), "checks.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	oldJournal, oldDNS := journal, settings.dnsAddress
	journal, settings.dnsAddress = j, ""
	const ip = "192.0.2.96"
	t.Cleanup(func() {
		journal, settings.dnsAddress = oldJournal, oldDNS
		delete(limits.hits, ip)
		delete(limits.hits, "example.net")
		j.db.Close()
	})
	for _, tc := range []struct {
		body string
		code int
	}{
		{`{"kind":"dns","target":"localhost"}`, 403},
		{`{"kind":"dns","target":"https://example.net/private?token=marker#fragment"}`, 503},
		{`{"kind":"dns","target":"https://example.net/private?token=marker#fragment"}`, 503},
	} {
		q := httptest.NewRequest("POST", "/api/v1/check", strings.NewReader(tc.body))
		q.RemoteAddr = ip + ":1234"
		q.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		check(w, q)
		if w.Code != tc.code {
			t.Fatalf("HTTP %d, want %d", w.Code, tc.code)
		}
	}
	var total, matching int
	err = j.db.QueryRow(`
		SELECT count(*), count(CASE WHEN tool = 'dns' AND target = 'example.net'
		  AND status = 'error' AND error_code = 'unavailable' THEN 1 END) FROM checks
	`).Scan(&total, &matching)
	if err != nil || total != 2 || matching != 2 {
		t.Fatalf("total=%d matching=%d err=%v", total, matching, err)
	}
}
