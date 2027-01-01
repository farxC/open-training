package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/farxC/open-training/server/internal/ingest"
)

// SessionInfo is the header of a stored session.
type SessionInfo struct {
	UUID            string
	Date            string
	Name            *string
	Notes           *string
	DurationSeconds *int
	Modality        string
	SplitUUID       *string
	UnitOrdinal     *int
}

// GetSessionInfo returns a session header or ErrNotFound.
func (s *Store) GetSessionInfo(ctx context.Context, userID, sessionUUID string) (SessionInfo, error) {
	var (
		i                SessionInfo
		name, notes, spl sql.NullString
		dur, unit        sql.NullInt64
	)
	err := s.db.QueryRowContext(ctx,
		`SELECT uuid, date, name, notes, duration_seconds, modality, split_uuid, unit_ordinal
		   FROM sessions WHERE user_id = ? AND uuid = ?`, userID, sessionUUID).
		Scan(&i.UUID, &i.Date, &name, &notes, &dur, &i.Modality, &spl, &unit)
	if errors.Is(err, sql.ErrNoRows) {
		return SessionInfo{}, ErrNotFound
	}
	if err != nil {
		return SessionInfo{}, err
	}
	i.Name, i.Notes, i.SplitUUID = strPtr(name), strPtr(notes), strPtr(spl)
	i.DurationSeconds, i.UnitOrdinal = intPtr(dur), intPtr(unit)
	return i, nil
}

// SessionNames maps session uuid to its name for the sessions on or after sinceDate.
func (s *Store) SessionNames(ctx context.Context, userID, sinceDate string) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT uuid, COALESCE(name, '') FROM sessions WHERE user_id = ? AND date >= ?`, userID, sinceDate)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var u, n string
		if err := rows.Scan(&u, &n); err != nil {
			return nil, err
		}
		out[u] = n
	}
	return out, rows.Err()
}

// CheckinRow is a check-in with the date and duration of its session.
type CheckinRow struct {
	SessionUUID     string
	Date            string
	DurationSeconds *int
	SessionRPE      *int
	Sleep           *int
	Readiness       *int
	Soreness        *int
	Stress          *int
	PainRegion      *string
	PainText        *string
	Notes           *string
}

// CheckinsBetween lists the check-ins of sessions dated in [from, to], oldest first.
func (s *Store) CheckinsBetween(ctx context.Context, userID, from, to string) ([]CheckinRow, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT c.session_uuid, s.date, s.duration_seconds, c.session_rpe, c.sleep, c.readiness, c.soreness, c.stress,
		        c.pain_region, c.pain_text, c.notes
		   FROM checkins c JOIN sessions s ON s.user_id = c.user_id AND s.uuid = c.session_uuid
		  WHERE c.user_id = ? AND s.date >= ? AND s.date <= ?
		  ORDER BY s.date, s.uuid`, userID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CheckinRow
	for rows.Next() {
		var (
			c                                    CheckinRow
			dur, rpe, sleep, ready, sore, stress sql.NullInt64
			region, pain, notes                  sql.NullString
		)
		if err := rows.Scan(&c.SessionUUID, &c.Date, &dur, &rpe, &sleep, &ready, &sore, &stress, &region, &pain, &notes); err != nil {
			return nil, err
		}
		c.DurationSeconds, c.SessionRPE, c.Sleep, c.Readiness = intPtr(dur), intPtr(rpe), intPtr(sleep), intPtr(ready)
		c.Soreness, c.Stress = intPtr(sore), intPtr(stress)
		c.PainRegion, c.PainText, c.Notes = strPtr(region), strPtr(pain), strPtr(notes)
		out = append(out, c)
	}
	return out, rows.Err()
}

// Splits returns the mirrored routine (non-archived splits).
func (s *Store) Splits(ctx context.Context, userID string) ([]ingest.Split, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT json FROM splits WHERE user_id = ? AND archived = 0 ORDER BY uuid`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ingest.Split
	for rows.Next() {
		var js string
		if err := rows.Scan(&js); err != nil {
			return nil, err
		}
		var sp ingest.Split
		if err := json.Unmarshal([]byte(js), &sp); err != nil {
			continue // written by this server; skip a damaged row rather than fail the analysis
		}
		out = append(out, sp)
	}
	return out, rows.Err()
}
