package store

import (
	"context"
	"database/sql"
	"errors"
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
