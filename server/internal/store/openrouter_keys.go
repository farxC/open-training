package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// ErrNoKey means the user has no OpenRouter key saved.
var ErrNoKey = errors.New("store: no openrouter key")

// KeyRow is the stored (sealed) OpenRouter key. The plaintext never reaches
// the database.
type KeyRow struct {
	UserID        string
	Ciphertext    []byte
	Nonce         []byte
	KeyVersion    int64
	Last4         string
	CreatedAt     time.Time
	LastCheckedAt *time.Time
	LastStatus    *string
}

// PutKey stores (replaces) the user's sealed key.
func (s *Store) PutKey(ctx context.Context, userID string, ciphertext, nonce []byte, version int64, last4, status string, now time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO openrouter_keys (user_id, ciphertext, nonce, key_version, last4, created_at, last_checked_at, last_status)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET ciphertext = excluded.ciphertext, nonce = excluded.nonce,
		   key_version = excluded.key_version, last4 = excluded.last4, created_at = excluded.created_at,
		   last_checked_at = excluded.last_checked_at, last_status = excluded.last_status`,
		userID, ciphertext, nonce, version, last4, FormatTime(now), FormatTime(now), status)
	return err
}

// GetKey returns the sealed key or ErrNoKey.
func (s *Store) GetKey(ctx context.Context, userID string) (KeyRow, error) {
	var (
		k       KeyRow
		created string
		checked sql.NullString
		status  sql.NullString
	)
	err := s.db.QueryRowContext(ctx,
		`SELECT user_id, ciphertext, nonce, key_version, last4, created_at, last_checked_at, last_status
		   FROM openrouter_keys WHERE user_id = ?`, userID).
		Scan(&k.UserID, &k.Ciphertext, &k.Nonce, &k.KeyVersion, &k.Last4, &created, &checked, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return KeyRow{}, ErrNoKey
	}
	if err != nil {
		return KeyRow{}, err
	}
	k.CreatedAt, _ = ParseTime(created)
	if checked.Valid {
		if t, err := ParseTime(checked.String); err == nil {
			k.LastCheckedAt = &t
		}
	}
	k.LastStatus = strPtr(status)
	return k, nil
}

// DeleteKey removes the user's key and reports whether there was one.
func (s *Store) DeleteKey(ctx context.Context, userID string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM openrouter_keys WHERE user_id = ?`, userID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// SetKeyStatus records the result of a key check (ok, invalid, no_credits...).
func (s *Store) SetKeyStatus(ctx context.Context, userID, status string, now time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE openrouter_keys SET last_status = ?, last_checked_at = ? WHERE user_id = ?`,
		status, FormatTime(now), userID)
	return err
}

// KeysToRotate lists the rows sealed with a version other than current whose
// user_id is greater than after, in user_id order. Paging by that cursor lets
// a rotation walk past rows that cannot be opened.
func (s *Store) KeysToRotate(ctx context.Context, current int64, after string, limit int) ([]KeyRow, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT user_id, ciphertext, nonce, key_version, last4 FROM openrouter_keys
		  WHERE key_version <> ? AND user_id > ? ORDER BY user_id LIMIT ?`, current, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []KeyRow
	for rows.Next() {
		var k KeyRow
		if err := rows.Scan(&k.UserID, &k.Ciphertext, &k.Nonce, &k.KeyVersion, &k.Last4); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// ReplaceKeyCiphertext swaps the sealed value only if the row still has the
// version we read (so a concurrent PUT is never overwritten by a rotation).
func (s *Store) ReplaceKeyCiphertext(ctx context.Context, userID string, oldVersion int64, ciphertext, nonce []byte, newVersion int64) (bool, error) {
	res, err := s.db.ExecContext(ctx,
		`UPDATE openrouter_keys SET ciphertext = ?, nonce = ?, key_version = ?
		  WHERE user_id = ? AND key_version = ?`, ciphertext, nonce, newVersion, userID, oldVersion)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
