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
	"strconv"
	"strings"
	"time"
)

//go:embed journal_page.html
var journalPageHTML string

var journalPageTemplate = template.Must(template.New("journal").Parse(journalPageHTML))

const (
	journalPageSize    = 50
	journalPath        = "/api/journal/"
	journalCookie      = "mayaknu_journal"
	journalSessionLife = 8 * time.Hour
)

type journalRow struct {
	Target, Tool, Time, Status, ErrorCode string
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

func (j *checkJournal) page(w http.ResponseWriter, r *http.Request) {
	page := int64(1)
	if value := r.URL.Query().Get("page"); value != "" {
		var err error
		page, err = strconv.ParseInt(value, 10, 32)
		if err != nil || page < 1 {
			http.Error(w, "Некорректный номер страницы.", http.StatusBadRequest)
			return
		}
	}

	rows, err := j.list(r.Context(), (page-1)*journalPageSize)
	if err != nil {
		log.Printf("read check journal: %v", err)
		http.Error(w, "Не удалось прочитать журнал.", http.StatusInternalServerError)
		return
	}
	data := struct {
		Rows                 []journalRow
		Page, Previous, Next int64
	}{Rows: rows, Page: page}
	if page > 1 {
		data.Previous = page - 1
	}
	if len(rows) > journalPageSize {
		data.Rows = rows[:journalPageSize]
		data.Next = page + 1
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

func (j *checkJournal) list(ctx context.Context, offset int64) ([]journalRow, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	rows, err := j.db.QueryContext(ctx, `
		SELECT target, tool, started_at, status, coalesce(error_code, '')
		FROM checks ORDER BY started_at DESC, rowid DESC LIMIT ? OFFSET ?
	`, journalPageSize+1, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []journalRow
	for rows.Next() {
		var row journalRow
		var startedAt int64
		if err := rows.Scan(&row.Target, &row.Tool, &startedAt, &row.Status, &row.ErrorCode); err != nil {
			return nil, err
		}
		row.Time = time.UnixMilli(startedAt).UTC().Format("02.01.2006 15:04:05.000")
		result = append(result, row)
	}
	return result, rows.Err()
}
