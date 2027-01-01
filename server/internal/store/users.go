package store

import (
	"context"
	"database/sql"
	"time"
)

// CountUsers returns the number of users (used by the dev boot to decide
// whether to print a pairing code).
func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

// UserExists reports whether the user exists.
func (s *Store) UserExists(ctx context.Context, userID string) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE id = ?`, userID).Scan(&n)
	return n > 0, err
}

// userScopedTables lists every domain table that carries user_id, children
// first. Tables with a foreign key to users also cascade, but DELETE /v1/me
// removes everything explicitly in one transaction (design §6).
var userScopedTables = []string{
	"coach_quota", "proposals", "analyses", "jobs", "checkins", "sets", "session_exercises",
	"sessions", "exercises", "splits", "openrouter_keys", "user_settings",
	"pairing_codes", "devices",
}

// DeleteUser removes the user and all their data. It reports whether the
// user existed.
func (s *Store) DeleteUser(ctx context.Context, userID string) (bool, error) {
	var existed bool
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		for _, t := range userScopedTables {
			if _, err := tx.ExecContext(ctx, `DELETE FROM `+t+` WHERE user_id = ?`, userID); err != nil {
				return err
			}
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM users WHERE id = ?`, userID)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		existed = n > 0
		return err
	})
	return existed, err
}

// PurgePairingCodes deletes codes that expired before the given time.
func (s *Store) PurgePairingCodes(ctx context.Context, before time.Time) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM pairing_codes WHERE expires_at < ?`, FormatTime(before))
	return err
}
