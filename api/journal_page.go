package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"html/template"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

//go:embed journal_page.html
var journalPageHTML string

var journalTools = map[string]string{
	"availability": "Доступность", "http-status": "HTTP-код", "redirects": "Редиректы",
	"ssl": "SSL", "dns": "DNS", "email": "Почта", "robots-txt": "robots.txt",
	"sitemap": "Sitemap", "whois": "WHOIS", "speed": "Скорость",
}

var journalStatuses = map[string]string{
	"running": "В работе", "success": "Завершено", "partial": "Неполный отчёт", "error": "Ошибка",
}

var journalPeriods = map[string]time.Duration{
	"24h": 24 * time.Hour, "7d": 7 * 24 * time.Hour, "30d": 30 * 24 * time.Hour,
}

var journalToken = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

var journalPageTemplate = template.Must(template.New("journal").Parse(journalPageHTML))

const (
	journalPageSize    = 50
	journalPath        = "/api/journal/"
	journalCookie      = "mayaknu_journal"
	journalSessionLife = 8 * time.Hour
)

type journalRow struct {
	ID, Target, Tool, Time, Status, ErrorCode string
}

func (j *checkJournal) protectedPage(password, httpsHost string) http.HandlerFunc {
	expected := sha256.Sum256([]byte(password))
	sessionKey := []byte(rand.Text())
	origin := http.NewCrossOriginProtection()
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Robots-Tag", "noindex")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		local := host == "127.0.0.1" || host == "localhost"
		secure := httpsHost != "" && host == httpsHost &&
			(r.TLS != nil || settings.proxy == "127.0.0.1" && r.Header.Get("X-Forwarded-Proto") == "https")
		if !(secure || httpsHost == "" && local) {
			http.NotFound(w, r)
			return
		}
		if r.Method == http.MethodPost {
			if err := origin.Check(r); err != nil {
				http.Error(w, "Откройте страницу входа в журнал.", http.StatusForbidden)
				return
			}
			if secure {
				ip, ok := settings.clientIP(r)
				if !ok {
					http.Error(w, "Не удалось проверить источник запроса.", http.StatusForbidden)
					return
				}
				key := "journal-login:" + ip
				if !limits.enter(key, 10, 4) {
					w.Header().Set("Retry-After", "60")
					http.Error(w, "Слишком много попыток. Повторите через минуту.", http.StatusTooManyRequests)
					return
				}
				defer limits.leave(key)
			}
			r.Body = http.MaxBytesReader(w, r.Body, 4096)
			if err := r.ParseForm(); err != nil {
				http.Error(w, "Не удалось прочитать форму входа.", http.StatusBadRequest)
				return
			}
			actual := sha256.Sum256([]byte(r.PostForm.Get("password")))
			if subtle.ConstantTimeCompare(actual[:], expected[:]) != 1 {
				renderJournal(w, "login", http.StatusUnauthorized, true)
				return
			}
			expires := time.Now().Add(journalSessionLife)
			http.SetCookie(w, &http.Cookie{
				Name: journalCookie, Value: signJournalSession(sessionKey, strconv.FormatInt(expires.Unix(), 10)),
				Path: journalPath, Expires: expires, HttpOnly: true, Secure: secure, SameSite: http.SameSiteStrictMode,
			})
			http.Redirect(w, r, journalPath, http.StatusSeeOther)
			return
		}
		cookie, err := r.Cookie(journalCookie)
		if err != nil || !validJournalSession(sessionKey, cookie.Value) {
			renderJournal(w, "login", http.StatusOK, false)
			return
		}
		j.page(w, r)
	}
}

func signJournalSession(key []byte, expiry string) string {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(expiry))
	return expiry + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func validJournalSession(key []byte, token string) bool {
	expiry, _, _ := strings.Cut(token, ".")
	unix, err := strconv.ParseInt(expiry, 10, 64)
	return err == nil && unix > time.Now().Unix() && hmac.Equal([]byte(token), []byte(signJournalSession(key, expiry)))
}

type journalFilter struct {
	Period, Tool, Status, Code, ID string
}

func (f journalFilter) valid() bool {
	return (f.Period == "" || journalPeriods[f.Period] != 0) &&
		(f.Tool == "" || journalTools[f.Tool] != "") &&
		(f.Status == "" || journalStatuses[f.Status] != "") &&
		(f.Code == "" || journalToken.MatchString(f.Code)) &&
		(f.ID == "" || journalToken.MatchString(f.ID))
}

func (f journalFilter) Link(page int64, code string) string {
	q := url.Values{"page": {strconv.FormatInt(page, 10)}}
	for name, value := range map[string]string{
		"period": f.Period, "tool": f.Tool, "status": f.Status, "code": code, "id": f.ID,
	} {
		if value != "" {
			q.Set(name, value)
		}
	}
	return "?" + q.Encode()
}

type journalReason struct {
	Code            string
	Partial, Errors int
}

type journalView struct {
	Filter                                   journalFilter
	Tools, Statuses                          map[string]string
	Rows                                     []journalRow
	Reasons                                  []journalReason
	Total, Running, Success, Partial, Errors int
	Page, Previous, Next                     int64
}

func (j *checkJournal) page(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	data := journalView{
		Filter: journalFilter{
			Period: query.Get("period"), Tool: query.Get("tool"), Status: query.Get("status"),
			Code: query.Get("code"), ID: strings.TrimSpace(query.Get("id")),
		},
		Tools: journalTools, Statuses: journalStatuses, Page: 1,
	}
	if !data.Filter.valid() {
		http.Error(w, "Некорректный фильтр журнала.", http.StatusBadRequest)
		return
	}
	if value := query.Get("page"); value != "" {
		page, err := strconv.ParseInt(value, 10, 32)
		if err != nil || page < 1 {
			http.Error(w, "Некорректный номер страницы.", http.StatusBadRequest)
			return
		}
		data.Page = page
	}

	if err := j.loadPage(r.Context(), &data, time.Now()); err != nil {
		log.Printf("read check journal: %v", err)
		http.Error(w, "Не удалось прочитать журнал.", http.StatusInternalServerError)
		return
	}
	if data.Page > 1 {
		data.Previous = data.Page - 1
	}
	if data.Page*journalPageSize < int64(data.Total) {
		data.Next = data.Page + 1
	}

	renderJournal(w, "journal", http.StatusOK, data)
}

func renderJournal(w http.ResponseWriter, name string, status int, data any) {
	var html bytes.Buffer
	if err := journalPageTemplate.ExecuteTemplate(&html, name, data); err != nil {
		log.Printf("render check journal: %v", err)
		http.Error(w, "Не удалось показать журнал.", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	html.WriteTo(w)
}

func (f journalFilter) where(now time.Time) (string, []any) {
	var terms []string
	var args []any
	if f.Period != "" {
		terms = append(terms, "started_at >= ?")
		args = append(args, now.Add(-journalPeriods[f.Period]).UnixMilli())
	}
	for _, field := range []struct{ column, value string }{
		{"tool", f.Tool}, {"status", f.Status}, {"error_code", f.Code}, {"id", f.ID},
	} {
		if field.value != "" {
			terms = append(terms, field.column+" = ?")
			args = append(args, field.value)
		}
	}
	if len(terms) == 0 {
		return "", nil
	}
	return " WHERE " + strings.Join(terms, " AND "), args
}

func (j *checkJournal) loadPage(ctx context.Context, data *journalView, now time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	// Keep the totals and rows consistent if a check finishes while the page loads.
	tx, err := j.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	where, args := data.Filter.where(now)
	stats, err := tx.QueryContext(ctx, `
		SELECT coalesce(error_code, ''), sum(status='running'), sum(status='success'),
		       sum(status='partial'), sum(status='error')
		FROM checks`+where+`
		GROUP BY error_code ORDER BY count(*) DESC, error_code`, args...)
	if err != nil {
		return err
	}
	defer stats.Close()
	for stats.Next() {
		var reason journalReason
		var running, success int
		if err := stats.Scan(&reason.Code, &running, &success, &reason.Partial, &reason.Errors); err != nil {
			return err
		}
		data.Running += running
		data.Success += success
		data.Partial += reason.Partial
		data.Errors += reason.Errors
		if reason.Code != "" {
			data.Reasons = append(data.Reasons, reason)
		}
	}
	if err := stats.Err(); err != nil {
		return err
	}
	data.Total = data.Running + data.Success + data.Partial + data.Errors
	offset := (data.Page - 1) * journalPageSize
	if offset >= int64(data.Total) {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT id, target, tool, started_at, status, coalesce(error_code, '')
		FROM checks`+where+` ORDER BY started_at DESC, rowid DESC LIMIT ? OFFSET ?
	`, append(args, journalPageSize, offset)...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var row journalRow
		var startedAt int64
		if err := rows.Scan(&row.ID, &row.Target, &row.Tool, &startedAt, &row.Status, &row.ErrorCode); err != nil {
			return err
		}
		row.Time = time.UnixMilli(startedAt).UTC().Format("02.01.2006 15:04:05.000")
		data.Rows = append(data.Rows, row)
	}
	return rows.Err()
}
