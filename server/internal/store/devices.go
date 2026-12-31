package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Device is a paired device. Tokens are never stored, only their SHA-256.
type Device struct {
	ID         string
	UserID     string
	Name       string
	Platform   string
	CreatedAt  time.Time
	LastSeenAt *time.Time
	RevokedAt  *time.Time
}

const deviceCols = `id, user_id, name, platform, created_at, last_seen_at, revoked_at`

type rowScanner interface{ Scan(dest ...any) error }

func scanDevice(r rowScanner) (Device, error) {
	var d Device
	var created string
	var seen, revoked sql.NullString
	if err := r.Scan(&d.ID, &d.UserID, &d.Name, &d.Platform, &created, &seen, &revoked); err != nil {
		return Device{}, err
	}
	d.CreatedAt, _ = ParseTime(created)
	if seen.Valid {
		t, _ := ParseTime(seen.String)
		d.LastSeenAt = &t
	}
	if revoked.Valid {
		t, _ := ParseTime(revoked.String)
		d.RevokedAt = &t
	}
	return d, nil
}

// DeviceByTokenHash returns the active (not revoked) device with that token hash.
func (s *Store) DeviceByTokenHash(ctx context.Context, hash []byte) (Device, error) {
	d, err := scanDevice(s.db.QueryRowContext(ctx,
		`SELECT `+deviceCols+` FROM devices WHERE token_hash = ? AND revoked_at IS NULL`, hash))
	if errors.Is(err, sql.ErrNoRows) {
		return Device{}, ErrNotFound
	}
	return d, err
}

// TouchDevice sets last_seen_at unless it is already newer than staleBefore.
func (s *Store) TouchDevice(ctx context.Context, userID, deviceID string, now, staleBefore time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE devices SET last_seen_at = ? WHERE user_id = ? AND id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`,
		FormatTime(now), userID, deviceID, FormatTime(staleBefore))
	return err
}

// ListDevices returns the user's active devices, oldest first.
func (s *Store) ListDevices(ctx context.Context, userID string) ([]Device, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+deviceCols+` FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at, id`, userID)
	if err != nil {
		return nil, err
	}
	return collectDevices(rows)
}

// RevokeDevice revokes one of the user's active devices. A device of another
// user (or an already revoked one) yields ErrNotFound.
func (s *Store) RevokeDevice(ctx context.Context, userID, deviceID string, now time.Time) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE devices SET revoked_at = ? WHERE user_id = ? AND id = ? AND revoked_at IS NULL`,
		FormatTime(now), userID, deviceID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// AdminListDevices lists devices of every user (or of one user when userID is
// not empty), including revoked ones. For otctl only.
func (s *Store) AdminListDevices(ctx context.Context, userID string) ([]Device, error) {
	q := `SELECT ` + deviceCols + ` FROM devices`
	args := []any{}
	if userID != "" {
		q += ` WHERE user_id = ?`
		args = append(args, userID)
	}
	rows, err := s.db.QueryContext(ctx, q+` ORDER BY user_id, created_at, id`, args...)
	if err != nil {
		return nil, err
	}
	return collectDevices(rows)
}

// AdminRevokeDevice revokes any active device by id. For otctl only.
func (s *Store) AdminRevokeDevice(ctx context.Context, deviceID string, now time.Time) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, FormatTime(now), deviceID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func collectDevices(rows *sql.Rows) ([]Device, error) {
	defer rows.Close()
	out := []Device{}
	for rows.Next() {
		d, err := scanDevice(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
