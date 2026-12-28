package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestJournalPage(t *testing.T) {
	j, err := openCheckJournal(filepath.Join(t.TempDir(), "checks.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { j.db.Close() })
	handler := j.protectedPage("test-journal-password", "")

	const address = "http://127.0.0.1:4321/api/journal/"
	login := func(password, origin string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		data := url.Values{"password": {password}}
		req := httptest.NewRequest("POST", address, strings.NewReader(data.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Origin", origin)
		handler(w, req)
		return w
	}
	if w := login("incorrect", "http://127.0.0.1:4321"); w.Code != 401 ||
		w.Header().Get("WWW-Authenticate") != "" || !strings.Contains(w.Body.String(), "Неверный пароль.") {
		t.Fatalf("wrong password: HTTP %d", w.Code)
	}
	if w := login("test-journal-password", "https://example.org"); w.Code != 403 {
		t.Fatalf("cross-origin login: HTTP %d", w.Code)
	}
	w := login("test-journal-password", "http://127.0.0.1:4321")
	cookies := w.Result().Cookies()
	if w.Code != 303 || len(cookies) != 1 || !cookies[0].HttpOnly ||
		cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Path != journalPath {
		t.Fatalf("valid password: HTTP %d or missing session cookie", w.Code)
	}
	request := func(url string, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("GET", url, nil)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		handler(w, req)
		return w
	}
	forged := *cookies[0]
	forged.Value += "tamper"
	for _, cookie := range []*http.Cookie{nil, &forged} {
		w := request(address, cookie)
		body := w.Body.String()
		if w.Code != 200 || w.Header().Get("WWW-Authenticate") != "" ||
			strings.Count(body, "<input ") != 1 || !strings.Contains(body, `type="password"`) || strings.Contains(body, "<table>") {
			t.Fatalf("unauthenticated view: HTTP %d or unexpected markup", w.Code)
		}
	}
	if w := request(address, cookies[0]); w.Code != 200 || !strings.Contains(w.Body.String(), "Проверок пока нет.") {
		t.Fatalf("empty journal: HTTP %d", w.Code)
	}
	for _, query := range []string{"page=0", "period=1y", "tool=unknown", "status=bad", "code=bad%25", "id=<script>"} {
		if w := request(address+"?"+query, cookies[0]); w.Code != 400 {
			t.Fatalf("invalid query %q: HTTP %d", query, w.Code)
		}
	}
	if w := request("http://example.org/api/journal/", cookies[0]); w.Code != 404 {
		t.Fatalf("non-local host: HTTP %d", w.Code)
	}

	start := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	for i := range journalPageSize {
		if err := j.start(strconv.Itoa(i), "https://example.com/older", "http-status", start); err != nil {
			t.Fatal(err)
		}
	}
	if err := j.start("newest", "https://example.com/<script>", "dns", start.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := j.finish("newest", M{"stop": "dns_error"}, nil); err != nil {
		t.Fatal(err)
	}
	w = request(address, cookies[0])
	body := w.Body.String()
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" ||
		strings.Count(body, "<tr>") != journalPageSize+1 ||
		!strings.Contains(body, "&lt;script&gt;") || strings.Contains(body, "<script>") ||
		!strings.Contains(body, "20.12.2026 11:00:00.000") ||
		!strings.Contains(body, "dns_error") || !strings.Contains(body, "href=\"?page=2\"") {
		t.Fatalf("first page: HTTP %d or unexpected markup", w.Code)
	}
	w = request(address+"?page=2", cookies[0])
	body = w.Body.String()
	_, table, found := strings.Cut(body, "<tbody>")
	if w.Code != 200 || !found || strings.Count(body, "<tr>") != 2 || !strings.Contains(table, "/older") ||
		strings.Contains(table, "dns_error") || !strings.Contains(body, "Всего запросов</dt><dd>51") ||
		strings.Contains(body, "href=\"?page=3\"") {
		t.Fatalf("second page: HTTP %d or unexpected markup", w.Code)
	}
}

func TestProductionJournalRequiresHTTPS(t *testing.T) {
	j, err := openCheckJournal(filepath.Join(t.TempDir(), "checks.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { j.db.Close() })
	handler := j.protectedPage("test-password", "mayaknu.ru")
	for _, address := range []string{"http://mayaknu.ru/api/journal/", "http://127.0.0.1/api/journal/", "https://example.org/api/journal/"} {
		w := httptest.NewRecorder()
		handler(w, httptest.NewRequest("GET", address, nil))
		if w.Code != http.StatusNotFound {
			t.Fatalf("%s: HTTP %d", address, w.Code)
		}
	}

	w := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "https://mayaknu.ru/api/journal/", strings.NewReader("password=test-password"))
	req.RemoteAddr = "192.0.2.97:12345"
	t.Cleanup(func() { delete(limits.hits, "journal-login:192.0.2.97") })
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	handler(w, req)
	cookies := w.Result().Cookies()
	if w.Code != http.StatusSeeOther || len(cookies) != 1 || !cookies[0].Secure {
		t.Fatalf("HTTPS login: HTTP %d or missing secure cookie", w.Code)
	}
}

func TestJournalFilters(t *testing.T) {
	j, err := openCheckJournal(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer j.db.Close()
	now := time.Now()
	for _, check := range []struct {
		id, tool string
		age      time.Duration
		report   M
	}{
		{"complete", "http-status", 0, M{"stop": "complete", "steps": []M{{"status": 500}}}},
		{"pending", "speed", time.Hour, nil},
		{"timed-out", "dns", 24 * time.Hour, M{"stop": "timeout"}},
		{"partial", "speed", 25 * time.Hour, M{"stop": "timeout", "steps": []M{{"status": 301}}}},
		{"older", "dns", 8 * 24 * time.Hour, M{"stop": "dns_error"}},
		{"oldest", "ssl", 31 * 24 * time.Hour, M{"stop": "tls_error"}},
	} {
		if err := j.start(check.id, "example.org", check.tool, now.Add(-check.age)); err != nil {
			t.Fatal(err)
		}
		if check.report != nil {
			if err := j.finish(check.id, check.report, nil); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, tc := range []struct {
		filter                                   journalFilter
		total, success, partial, errors, running int
		firstID                                  string
	}{
		{journalFilter{}, 6, 1, 1, 3, 1, "complete"},
		{journalFilter{Period: "24h"}, 3, 1, 0, 1, 1, "complete"},
		{journalFilter{Period: "7d"}, 4, 1, 1, 1, 1, "complete"},
		{journalFilter{Period: "30d"}, 5, 1, 1, 2, 1, "complete"},
		{journalFilter{Code: "timeout"}, 2, 0, 1, 1, 0, "timed-out"},
		{journalFilter{Tool: "speed", Status: "partial", Period: "7d", Code: "timeout"}, 1, 0, 1, 0, 0, "partial"},
		{journalFilter{ID: "older"}, 1, 0, 0, 1, 0, "older"},
		{journalFilter{ID: "older", Period: "24h"}, 0, 0, 0, 0, 0, ""},
	} {
		view := journalView{Filter: tc.filter, Page: 1}
		if err := j.loadPage(t.Context(), &view, now); err != nil {
			t.Fatal(err)
		}
		if view.Total != tc.total || view.Success != tc.success || view.Partial != tc.partial ||
			view.Errors != tc.errors || view.Running != tc.running || len(view.Rows) != tc.total ||
			(tc.total > 0 && view.Rows[0].ID != tc.firstID) {
			t.Fatalf("filter %+v: unexpected results %+v", tc.filter, view)
		}
		if tc.filter == (journalFilter{}) && (len(view.Reasons) != 3 ||
			view.Reasons[0] != (journalReason{Code: "timeout", Errors: 1, Partial: 1})) {
			t.Fatalf("wrong failure breakdown: %+v", view.Reasons)
		}
	}
}

func TestJournalFilteredNavigation(t *testing.T) {
	j, err := openCheckJournal(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer j.db.Close()
	for i := range journalPageSize + 1 {
		id := strconv.Itoa(i)
		if err := j.start(id, "example.org", "email", time.Now()); err != nil {
			t.Fatal(err)
		}
		if err := j.finish(id, M{"stop": "timeout"}, nil); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest("GET", journalPath+"?period=24h&tool=email&status=error&code=timeout", nil)
	w := httptest.NewRecorder()
	j.page(w, req)
	for _, fragment := range []string{
		`href="?code=timeout&amp;page=2&amp;period=24h&amp;status=error&amp;tool=email"`,
		`href="?code=timeout&amp;page=1&amp;period=24h&amp;status=error&amp;tool=email"`,
		`<option value="email" selected>Почта</option>`, `<option value="error" selected>Ошибка</option>`,
		`Ошибок — 51`, `<code class="request">50</code>`,
	} {
		if !strings.Contains(w.Body.String(), fragment) {
			t.Fatalf("missing %s", fragment)
		}
	}
}
