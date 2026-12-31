package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Settings is the per-user Coach configuration (user_settings).
type Settings struct {
	Model             *string
	Goal              *string
	DaysPerWeek       *int
	SessionMinutes    *int
	Limitations       *string
	BirthYear         *int
	TrainingStartDate *string
	UpdatedAt         *time.Time // nil when never saved
}

// GetSettings returns the user's settings; a user who never saved any gets an
// empty value (not an error).
func (s *Store) GetSettings(ctx context.Context, userID string) (Settings, error) {
	var (
		out                        Settings
		model, goal, limits, start sql.NullString
		days, minutes, birth       sql.NullInt64
		updated                    string
	)
	err := s.db.QueryRowContext(ctx,
		`SELECT model, goal, days_per_week, session_minutes, limitations, birth_year, training_start_date, updated_at
		   FROM user_settings WHERE user_id = ?`, userID).
		Scan(&model, &goal, &days, &minutes, &limits, &birth, &start, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return Settings{}, nil
	}
	if err != nil {
		return Settings{}, err
	}
	out.Model, out.Goal, out.Limitations, out.TrainingStartDate = strPtr(model), strPtr(goal), strPtr(limits), strPtr(start)
	out.DaysPerWeek, out.SessionMinutes, out.BirthYear = intPtr(days), intPtr(minutes), intPtr(birth)
	if t, err := ParseTime(updated); err == nil {
		out.UpdatedAt = &t
	}
	return out, nil
}

// PutSettings replaces the user's settings.
func (s *Store) PutSettings(ctx context.Context, userID string, v Settings, now time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO user_settings (user_id, model, goal, days_per_week, session_minutes, limitations, birth_year, training_start_date, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET model = excluded.model, goal = excluded.goal,
		   days_per_week = excluded.days_per_week, session_minutes = excluded.session_minutes,
		   limitations = excluded.limitations, birth_year = excluded.birth_year,
		   training_start_date = excluded.training_start_date, updated_at = excluded.updated_at`,
		userID, v.Model, v.Goal, v.DaysPerWeek, v.SessionMinutes, v.Limitations, v.BirthYear, v.TrainingStartDate, FormatTime(now))
	return err
}

func strPtr(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	return &n.String
}

func intPtr(n sql.NullInt64) *int {
	if !n.Valid {
		return nil
	}
	v := int(n.Int64)
	return &v
}
