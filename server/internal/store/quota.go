package store

import (
	"context"
	"database/sql"
	"time"
)

// ConsumeQuota takes one slot from a sliding one-hour window of perHour
// slots for the user. It reports whether a slot was free; a refused call
// consumes nothing. The window lives in the database, so it survives a
// restart.
func (s *Store) ConsumeQuota(ctx context.Context, userID string, now time.Time, perHour int) (bool, error) {
	var ok bool
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM coach_quota WHERE user_id = ? AND at <= ?`,
			userID, FormatTime(now.Add(-time.Hour))); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM coach_quota WHERE user_id = ?`, userID).Scan(&n); err != nil {
			return err
		}
		if n >= perHour {
			ok = false
			return nil
		}
		ok = true
		_, err := tx.ExecContext(ctx, `INSERT INTO coach_quota (user_id, at) VALUES (?, ?)`, userID, FormatTime(now))
		return err
	})
	return ok, err
}

// PurgeQuota drops window rows older than an hour for every user.
func (s *Store) PurgeQuota(ctx context.Context, now time.Time) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM coach_quota WHERE at <= ?`, FormatTime(now.Add(-time.Hour)))
	return err
}
