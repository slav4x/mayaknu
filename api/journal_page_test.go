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
	if w := request(address+"?page=0", cookies[0]); w.Code != 400 {
		t.Fatalf("invalid page: HTTP %d", w.Code)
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
	if w.Code != 200 || strings.Count(body, "<tr>") != 2 || !strings.Contains(body, "/older") ||
		strings.Contains(body, "dns_error") || strings.Contains(body, "href=\"?page=3\"") {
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
