package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// ErrPairingInvalid covers unknown, expired and already used codes alike, so
// callers cannot tell them apart.
var ErrPairingInvalid = errors.New("store: pairing code invalid")

// InsertPairingCode stores a code hash. userID == "" means the code creates a
// new user when redeemed.
func (s *Store) InsertPairingCode(ctx context.Context, hash []byte, userID string, created, expires time.Time) error {
	var uid any
	if userID != "" {
		uid = userID
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO pairing_codes (code_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
		hash, uid, FormatTime(created), FormatTime(expires))
	return err
}

// NewDevice carries the data of the device being paired.
type NewDevice struct {
	Name      string
	Platform  string
	TokenHash []byte
}

// Paired is the outcome of redeeming a code.
type Paired struct{ UserID, DeviceID string }

// RedeemPairingCode atomically consumes a valid code, creates the user when
// the code has none, and registers the device. Two concurrent redemptions of
// the same code cannot both succeed.
func (s *Store) RedeemPairingCode(ctx context.Context, hash []byte, now time.Time, dev NewDevice) (Paired, error) {
	var out Paired
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		var uid sql.NullString
		err := tx.QueryRowContext(ctx, `SELECT user_id FROM pairing_codes WHERE code_hash = ?`, hash).Scan(&uid)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrPairingInvalid
		}
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx,
			`UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
			FormatTime(now), hash, FormatTime(now))
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrPairingInvalid
		}
		out.UserID = uid.String
		if !uid.Valid {
			out.UserID = NewID()
			if _, err := tx.ExecContext(ctx, `INSERT INTO users (id, created_at) VALUES (?, ?)`,
				out.UserID, FormatTime(now)); err != nil {
				return err
			}
		}
		out.DeviceID = NewID()
		_, err = tx.ExecContext(ctx,
			`INSERT INTO devices (id, user_id, name, platform, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			out.DeviceID, out.UserID, dev.Name, dev.Platform, dev.TokenHash, FormatTime(now))
		return err
	})
	if err != nil {
		return Paired{}, err
	}
	return out, nil
}
