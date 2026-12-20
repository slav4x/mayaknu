package main

import (
	"context"
	"database/sql"
	"time"

	_ "modernc.org/sqlite"
)

type checkJournal struct {
	db *sql.DB
}

func openCheckJournal(path string) (*checkJournal, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err = db.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS checks (
			id TEXT PRIMARY KEY NOT NULL,
			target TEXT NOT NULL,
			tool TEXT NOT NULL,
			started_at INTEGER NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'error')),
			error_code TEXT,
			CHECK ((status IN ('running', 'success') AND error_code IS NULL) OR
			       (status IN ('partial', 'error') AND error_code IS NOT NULL))
		);
		CREATE INDEX IF NOT EXISTS checks_started_at ON checks(started_at);
		UPDATE checks SET status = 'error', error_code = 'interrupted' WHERE status = 'running';
	`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &checkJournal{db: db}, nil
}

func (j *checkJournal) start(id, target, tool string, at time.Time) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err := j.db.ExecContext(ctx, `
		INSERT INTO checks (id, target, tool, started_at, status) VALUES (?, ?, ?, ?, 'running')
	`, id, target, tool, at.UnixMilli())
	return err
}

func (j *checkJournal) finish(id string, report M, requestErr error) error {
	status, code := journalOutcome(report, requestErr)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err := j.db.ExecContext(ctx, `
		UPDATE checks SET status = ?, error_code = NULLIF(?, '') WHERE id = ?
	`, status, code, id)
	return err
}

func journalOutcome(report M, requestErr error) (status, code string) {
	stop, _ := report["stop"].(string)
	if stop == "complete" {
		return "success", ""
	}
	status = "error"
	steps, _ := report["steps"].([]M)
	if stop == "partial" || len(steps) > 0 {
		status = "partial"
	}
	if requestErr == context.Canceled {
		return status, "canceled"
	}
	if stop == "" {
		return status, "interrupted"
	}
	if answers, ok := report["answers"].([]answer); ok {
		return status, dnsJournalError(answers)
	}
	return status, stop
}

func dnsJournalError(answers []answer) string {
	code := ""
	for _, a := range answers {
		var failure string
		switch a.Status {
		case "ok", "nodata", "nxdomain":
			continue
		case "timeout":
			failure = "timeout"
		case "servfail", "refused":
			failure = "dns_" + a.Status
		default:
			failure = "dns_error"
		}
		if code != "" && code != failure {
			return "dns_error"
		}
		code = failure
	}
	if code == "" {
		return "dns_error"
	}
	return code
}
