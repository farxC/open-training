package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// PendingMaxAge is how long a needs_key/needs_model analysis stays eligible
// to run automatically once the missing piece arrives.
const PendingMaxAge = 7 * 24 * time.Hour

// JobKindFor maps an analysis kind to its job kind and priority. The analysis
// of a just-finished session is what the athlete waits for, so it goes first.
func JobKindFor(analysisKind string) (jobKind string, priority int) {
	if analysisKind == "session" {
		return "analyze_session", 0
	}
	return analysisKind, 1
}

// ResumePending re-evaluates the user's needs_key / needs_model analyses
// (from the last 7 days) after a key was saved or a model chosen. Analyses
// whose requirements are now met go to queued with a job; the others move to
// the status that names what is still missing. It returns how many were queued.
func (s *Store) ResumePending(ctx context.Context, userID string, now time.Time) (queued int, err error) {
	err = s.inTx(ctx, func(tx *sql.Tx) error {
		var keys int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM openrouter_keys WHERE user_id = ?`, userID).Scan(&keys); err != nil {
			return err
		}
		var model sql.NullString
		if err := tx.QueryRowContext(ctx, `SELECT model FROM user_settings WHERE user_id = ?`, userID).Scan(&model); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		target := "queued"
		switch {
		case keys == 0:
			target = "needs_key"
		case !model.Valid || model.String == "":
			target = "needs_model"
		}
		rows, err := tx.QueryContext(ctx,
			`SELECT id, kind, status FROM analyses
			  WHERE user_id = ? AND status IN ('needs_key','needs_model') AND stale = 0 AND created_at >= ?`,
			userID, FormatTime(now.Add(-PendingMaxAge)))
		if err != nil {
			return err
		}
		type item struct{ id, kind, status string }
		var items []item
		for rows.Next() {
			var it item
			if err := rows.Scan(&it.id, &it.kind, &it.status); err != nil {
				rows.Close()
				return err
			}
			items = append(items, it)
		}
		if err := rows.Close(); err != nil {
			return err
		}
		for _, it := range items {
			if it.status == target {
				continue
			}
			if _, err := tx.ExecContext(ctx, `UPDATE analyses SET status = ?, error_code = NULL, error_message = NULL WHERE id = ? AND user_id = ?`,
				target, it.id, userID); err != nil {
				return err
			}
			if target != "queued" {
				continue
			}
			if err := enqueueJob(ctx, tx, userID, it.kind, it.id, now); err != nil {
				return err
			}
			queued++
		}
		return nil
	})
	return
}

// enqueueJob adds a job for the analysis unless one is already waiting or running.
func enqueueJob(ctx context.Context, tx *sql.Tx, userID, analysisKind, analysisID string, now time.Time) error {
	var open int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM jobs WHERE user_id = ? AND ref_id = ? AND status IN ('queued','running')`, userID, analysisID).Scan(&open); err != nil {
		return err
	}
	if open > 0 {
		return nil
	}
	kind, prio := JobKindFor(analysisKind)
	_, err := tx.ExecContext(ctx,
		`INSERT INTO jobs (id, user_id, kind, ref_id, priority, status, run_after, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
		NewID(), userID, kind, analysisID, prio, FormatTime(now), FormatTime(now), FormatTime(now))
	return err
}

// Job is a claimed unit of work.
type Job struct {
	ID       string
	UserID   string
	Kind     string
	RefID    string
	Priority int
	Attempts int // including the current run
	// LockedAt is the claim time. Together with Attempts it is the lease token
	// that FinishJob, RetryJob, FailJob and ReleaseJob check, so a run that was
	// recovered and claimed again cannot overwrite the newer run.
	LockedAt string
}

// ErrLeaseLost means the job is no longer running under the claim the caller
// holds (it was recovered, re-claimed or already closed). The caller must drop
// its result.
var ErrLeaseLost = errors.New("store: job lease lost")

// ClaimJob takes the next ready job: lowest priority number first, then the
// oldest run_after. A user with a running job is skipped, so at most one job
// per user runs at a time. The claim is one short immediate transaction; no
// transaction stays open while the job runs. It returns nil when nothing is ready.
func (s *Store) ClaimJob(ctx context.Context, now time.Time) (*Job, error) {
	var job *Job
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		var j Job
		err := tx.QueryRowContext(ctx,
			`SELECT id, user_id, kind, ref_id, priority, attempts FROM jobs q
			  WHERE status = 'queued' AND run_after <= ?
			    AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.user_id = q.user_id AND r.status = 'running')
			  ORDER BY priority, run_after, created_at LIMIT 1`, FormatTime(now)).
			Scan(&j.ID, &j.UserID, &j.Kind, &j.RefID, &j.Priority, &j.Attempts)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		j.Attempts++
		if _, err := tx.ExecContext(ctx,
			`UPDATE jobs SET status = 'running', locked_at = ?, attempts = ?, updated_at = ? WHERE id = ?`,
			FormatTime(now), j.Attempts, FormatTime(now), j.ID); err != nil {
			return err
		}
		j.LockedAt = FormatTime(now)
		job = &j
		return nil
	})
	return job, err
}

// leased runs an update that only applies while j's claim is still current.
func (s *Store) leased(ctx context.Context, j Job, set string, args ...any) error {
	args = append(args, j.ID, j.LockedAt, j.Attempts)
	res, err := s.db.ExecContext(ctx,
		`UPDATE jobs SET `+set+` WHERE id = ? AND status = 'running' AND locked_at = ? AND attempts = ?`, args...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrLeaseLost
	}
	return nil
}

// FinishJob marks a job done. It returns ErrLeaseLost if the claim is stale.
func (s *Store) FinishJob(ctx context.Context, j Job, now time.Time) error {
	return s.leased(ctx, j, `status = 'done', locked_at = NULL, last_error = NULL, updated_at = ?`, FormatTime(now))
}

// RetryJob puts a job back in the queue to run at runAfter. lastError is a
// short code, never provider text.
func (s *Store) RetryJob(ctx context.Context, j Job, runAfter time.Time, lastError string, now time.Time) error {
	return s.leased(ctx, j, `status = 'queued', locked_at = NULL, run_after = ?, last_error = ?, updated_at = ?`,
		FormatTime(runAfter), lastError, FormatTime(now))
}

// FailJob marks a job as permanently failed.
func (s *Store) FailJob(ctx context.Context, j Job, lastError string, now time.Time) error {
	return s.leased(ctx, j, `status = 'failed', locked_at = NULL, last_error = ?, updated_at = ?`, lastError, FormatTime(now))
}

// ReleaseJob returns a job interrupted by a shutdown to the queue without
// counting the interrupted run as an attempt.
func (s *Store) ReleaseJob(ctx context.Context, j Job, now time.Time) error {
	return s.leased(ctx, j, `status = 'queued', locked_at = NULL, attempts = MAX(attempts - 1, 0), run_after = ?, updated_at = ?`,
		FormatTime(now), FormatTime(now))
}

// RecoverStuck re-queues jobs that have been "running" for longer than
// olderThan (the process died). Jobs that already used maxAttempts fail
// instead. Jobs in skip (the ones this process is running right now) are never
// touched: a live call that is merely slow, or that straddled a sleep of the
// machine, must not run twice. It returns the number of jobs touched.
func (s *Store) RecoverStuck(ctx context.Context, now time.Time, olderThan time.Duration, maxAttempts int, skip ...string) (int, error) {
	cutoff := FormatTime(now.Add(-olderThan))
	skipArgs := []any(nil)
	for _, id := range skip {
		skipArgs = append(skipArgs, id)
	}
	// notSkipped(col) is the clause that leaves the running jobs alone; col is
	// the job id column as named in the statement that uses it.
	notSkipped := func(col string) string {
		if len(skip) == 0 {
			return ""
		}
		return " AND " + col + " NOT IN (?" + strings.Repeat(",?", len(skip)-1) + ")"
	}
	var n int64
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		// An analysis whose job gives up here would otherwise wait forever.
		if _, err := tx.ExecContext(ctx,
			`UPDATE analyses SET status = 'failed', error_code = 'internal', error_message = 'Erro interno ao analisar. Tente reanalisar.', finished_at = ?
			  WHERE status IN ('queued','running') AND EXISTS (
			        SELECT 1 FROM jobs j WHERE j.user_id = analyses.user_id AND j.ref_id = analyses.id
			           AND j.status = 'running' AND j.locked_at < ? AND j.attempts >= ?`+notSkipped("j.id")+`)`,
			append([]any{FormatTime(now), cutoff, maxAttempts}, skipArgs...)...); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx,
			`UPDATE jobs SET status = 'failed', locked_at = NULL, last_error = 'stuck', updated_at = ?
			  WHERE status = 'running' AND locked_at < ? AND attempts >= ?`+notSkipped("id"),
			append([]any{FormatTime(now), cutoff, maxAttempts}, skipArgs...)...)
		if err != nil {
			return err
		}
		a, _ := res.RowsAffected()
		res, err = tx.ExecContext(ctx,
			`UPDATE jobs SET status = 'queued', locked_at = NULL, run_after = ?, last_error = 'recovered', updated_at = ?
			  WHERE status = 'running' AND locked_at < ?`+notSkipped("id"),
			append([]any{FormatTime(now), FormatTime(now), cutoff}, skipArgs...)...)
		if err != nil {
			return err
		}
		b, _ := res.RowsAffected()
		n = a + b
		return nil
	})
	return int(n), err
}

// EnqueueJob queues a job for an analysis of the given kind unless one is
// already waiting or running for it.
func (s *Store) EnqueueJob(ctx context.Context, userID, analysisKind, analysisID string, now time.Time) error {
	return s.inTx(ctx, func(tx *sql.Tx) error { return enqueueJob(ctx, tx, userID, analysisKind, analysisID, now) })
}

// JobRow is a job as stored (for tests and admin views).
type JobRow struct {
	ID        string
	UserID    string
	Kind      string
	RefID     string
	Priority  int
	Status    string
	Attempts  int
	RunAfter  time.Time
	LastError string
}

// JobByRef returns the newest job for an analysis id.
func (s *Store) JobByRef(ctx context.Context, refID string) (JobRow, error) {
	var (
		j        JobRow
		runAfter string
		lastErr  sql.NullString
	)
	err := s.db.QueryRowContext(ctx,
		`SELECT id, user_id, kind, ref_id, priority, status, attempts, run_after, last_error
		   FROM jobs WHERE ref_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, refID).
		Scan(&j.ID, &j.UserID, &j.Kind, &j.RefID, &j.Priority, &j.Status, &j.Attempts, &runAfter, &lastErr)
	if err != nil {
		return JobRow{}, err
	}
	j.RunAfter, _ = ParseTime(runAfter)
	j.LastError = lastErr.String
	return j, nil
}
