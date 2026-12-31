package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"time"

	"github.com/farxC/open-training/server/internal/ingest"
)

// CatalogEntry is what a session needs to know about a catalog exercise.
type CatalogEntry struct {
	Config       ingest.Config
	MuscleGroups []ingest.MuscleGroup
	Modality     string
}

// CatalogMap returns the user's whole catalog by uuid.
func (s *Store) CatalogMap(ctx context.Context, userID string) (map[string]CatalogEntry, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT uuid, modality, config_json, muscle_groups_json FROM exercises WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]CatalogEntry{}
	for rows.Next() {
		var uuid, modality, cfg, mg string
		if err := rows.Scan(&uuid, &modality, &cfg, &mg); err != nil {
			return nil, err
		}
		e := CatalogEntry{Modality: modality}
		if err := json.Unmarshal([]byte(cfg), &e.Config); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(mg), &e.MuscleGroups); err != nil {
			return nil, err
		}
		out[uuid] = e
	}
	return out, rows.Err()
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err) // plain data types: cannot fail
	}
	return string(b)
}

func upsertExercisesTx(ctx context.Context, tx *sql.Tx, userID string, list []ingest.Exercise, now time.Time) error {
	stmt, err := tx.PrepareContext(ctx,
		`INSERT INTO exercises (user_id, uuid, name, equipment, type, modality, is_custom, is_archived, parent_uuid, config_json, muscle_groups_json, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, uuid) DO UPDATE SET name = excluded.name, equipment = excluded.equipment, type = excluded.type,
		   modality = excluded.modality, is_custom = excluded.is_custom, is_archived = excluded.is_archived,
		   parent_uuid = excluded.parent_uuid, config_json = excluded.config_json,
		   muscle_groups_json = excluded.muscle_groups_json, updated_at = excluded.updated_at`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, e := range list {
		if _, err := stmt.ExecContext(ctx, userID, e.UUID, e.Name, e.Equipment, e.Type, e.Modality, int(e.IsCustom), int(e.IsArchived),
			e.ParentExerciseUUID, mustJSON(e.Config), mustJSON(e.MuscleGroups), FormatTime(now)); err != nil {
			return err
		}
	}
	return nil
}

// PutCatalog upserts exercises by uuid.
func (s *Store) PutCatalog(ctx context.Context, userID string, list []ingest.Exercise, now time.Time) error {
	return s.inTx(ctx, func(tx *sql.Tx) error { return upsertExercisesTx(ctx, tx, userID, list, now) })
}

// RoutineHash is the hash of the mirrored routine (all splits, archived or
// not). Proposals store it; a proposal is stale when it no longer matches.
func (s *Store) RoutineHash(ctx context.Context, userID string) (string, error) {
	return routineHash(ctx, s.db, userID)
}

type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func routineHash(ctx context.Context, q queryer, userID string) (string, error) {
	rows, err := q.QueryContext(ctx, `SELECT uuid, json, archived FROM splits WHERE user_id = ? ORDER BY uuid`, userID)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	h := sha256.New()
	for rows.Next() {
		var uuid, js string
		var archived int
		if err := rows.Scan(&uuid, &js, &archived); err != nil {
			return "", err
		}
		h.Write([]byte(uuid))
		h.Write([]byte{0})
		h.Write([]byte(js))
		h.Write([]byte{0, byte(archived), '\n'})
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func upsertSplitsTx(ctx context.Context, tx *sql.Tx, userID string, splits []ingest.Split, now time.Time) error {
	for _, sp := range splits {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO splits (user_id, uuid, json, archived, updated_at) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(user_id, uuid) DO UPDATE SET json = excluded.json, archived = excluded.archived, updated_at = excluded.updated_at`,
			userID, sp.UUID, mustJSON(sp), boolInt(sp.Archived), FormatTime(now)); err != nil {
			return err
		}
	}
	return nil
}

// expireProposalsTx marks pending proposals made against another routine.
func expireProposalsTx(ctx context.Context, tx *sql.Tx, userID string, now time.Time) error {
	h, err := routineHash(ctx, tx, userID)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx,
		`UPDATE proposals SET status = 'expired', decided_at = ? WHERE user_id = ? AND status = 'pending' AND routine_hash <> ?`,
		FormatTime(now), userID, h)
	return err
}

// PutRoutine replaces the mirrored routine: splits missing from the list are
// removed, the rest upserted. Pending proposals made against a different
// routine expire.
func (s *Store) PutRoutine(ctx context.Context, userID string, splits []ingest.Split, now time.Time) error {
	return s.inTx(ctx, func(tx *sql.Tx) error {
		keep := map[string]bool{}
		for _, sp := range splits {
			keep[sp.UUID] = true
		}
		rows, err := tx.QueryContext(ctx, `SELECT uuid FROM splits WHERE user_id = ?`, userID)
		if err != nil {
			return err
		}
		var drop []string
		for rows.Next() {
			var u string
			if err := rows.Scan(&u); err != nil {
				rows.Close()
				return err
			}
			if !keep[u] {
				drop = append(drop, u)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, u := range drop {
			if _, err := tx.ExecContext(ctx, `DELETE FROM splits WHERE user_id = ? AND uuid = ?`, userID, u); err != nil {
				return err
			}
		}
		if err := upsertSplitsTx(ctx, tx, userID, splits, now); err != nil {
			return err
		}
		return expireProposalsTx(ctx, tx, userID, now)
	})
}

// SessionOutcome says what an upsert did.
type SessionOutcome int

const (
	SessionCreated SessionOutcome = iota
	SessionUnchanged
	SessionUpdated
)

// upsertSessionTx writes one session. bootstrap compares only the data half
// of the hash and leaves the routine reference and check-in of an existing
// session alone; POST /v1/sessions compares everything and replaces them.
func upsertSessionTx(ctx context.Context, tx *sql.Tx, userID string, s ingest.Session, ref *ingest.RoutineRef, checkin *ingest.Checkin, h ingest.Hash, bootstrap bool, now time.Time) (SessionOutcome, error) {
	var old []byte
	err := tx.QueryRowContext(ctx, `SELECT payload_hash FROM sessions WHERE user_id = ? AND uuid = ?`, userID, s.UUID).Scan(&old)
	exists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	if exists {
		same := string(old) == string(h[:])
		if bootstrap {
			same = ingest.DataEqual(old, h[:])
		}
		if same {
			return SessionUnchanged, nil
		}
	}
	stored := h[:]
	if exists && bootstrap && len(old) == 64 {
		stored = append(append([]byte{}, h[:32]...), old[32:]...)
	}
	var splitUUID *string
	var unit *int
	if ref != nil {
		splitUUID, unit = &ref.SplitUUID, &ref.UnitOrdinal
	}
	dur := roundInt(s.DurationSeconds)
	if !exists {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO sessions (user_id, uuid, date, name, notes, duration_seconds, start_time, end_time, modality, split_uuid, unit_ordinal, payload_hash, received_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			userID, s.UUID, s.Date, s.Name, s.Notes, dur, s.StartTime, s.EndTime, s.Modality, splitUUID, unit, stored, FormatTime(now)); err != nil {
			return 0, err
		}
	} else {
		q := `UPDATE sessions SET date = ?, name = ?, notes = ?, duration_seconds = ?, start_time = ?, end_time = ?, modality = ?, payload_hash = ?, received_at = ?`
		args := []any{s.Date, s.Name, s.Notes, dur, s.StartTime, s.EndTime, s.Modality, stored, FormatTime(now)}
		if !bootstrap {
			q += `, split_uuid = ?, unit_ordinal = ?`
			args = append(args, splitUUID, unit)
		}
		q += ` WHERE user_id = ? AND uuid = ?`
		args = append(args, userID, s.UUID)
		if _, err := tx.ExecContext(ctx, q, args...); err != nil {
			return 0, err
		}
		for _, t := range []string{"sets", "session_exercises"} {
			if _, err := tx.ExecContext(ctx, `DELETE FROM `+t+` WHERE user_id = ? AND session_uuid = ?`, userID, s.UUID); err != nil {
				return 0, err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE analyses SET stale = 1 WHERE user_id = ? AND session_uuid = ? AND kind = 'session'`, userID, s.UUID); err != nil {
			return 0, err
		}
	}
	for _, se := range s.Exercises {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO session_exercises (user_id, session_uuid, exercise_uuid, "order", config_json, muscle_groups_json) VALUES (?, ?, ?, ?, ?, ?)`,
			userID, s.UUID, se.ExerciseUUID, se.Order, mustJSON(se.Config), mustJSON(se.MuscleGroups)); err != nil {
			return 0, err
		}
	}
	for _, st := range s.Sets {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO sets (user_id, session_uuid, exercise_uuid, set_number, reps, weight_kg, rpe, rir, failure, notes, distance_km, duration_sec, pace_sec)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			userID, s.UUID, st.ExerciseUUID, st.SetNumber, st.Reps, st.WeightKg, st.RPE, st.RIR, int(st.Failure), st.Notes,
			st.DistanceKm, roundInt(st.DurationSec), roundInt(st.PaceSec)); err != nil {
			return 0, err
		}
	}
	if !bootstrap || !exists {
		if _, err := tx.ExecContext(ctx, `DELETE FROM checkins WHERE user_id = ? AND session_uuid = ?`, userID, s.UUID); err != nil {
			return 0, err
		}
		if checkin != nil {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO checkins (user_id, session_uuid, session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				userID, s.UUID, checkin.SessionRPE, checkin.Sleep, checkin.Readiness, checkin.Soreness, checkin.Stress,
				checkin.PainRegion, checkin.PainText, checkin.Notes, FormatTime(now)); err != nil {
				return 0, err
			}
		}
	}
	if exists {
		return SessionUpdated, nil
	}
	return SessionCreated, nil
}

// PutSession is POST /v1/sessions: the catalog entries sent with it, then the
// session, in one transaction.
func (s *Store) PutSession(ctx context.Context, userID string, req *ingest.SessionRequest, now time.Time) (SessionOutcome, error) {
	h := ingest.SessionHash(req.Session, req.RoutineRef, req.Checkin)
	var out SessionOutcome
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := upsertExercisesTx(ctx, tx, userID, req.Exercises, now); err != nil {
			return err
		}
		var err error
		out, err = upsertSessionTx(ctx, tx, userID, req.Session, req.RoutineRef, req.Checkin, h, false, now)
		return err
	})
	return out, err
}

// BootstrapResult counts what a bootstrap wrote.
type BootstrapResult struct{ Exercises, Sessions, Splits int }

// Bootstrap loads a full export in one transaction: idempotent, upsert by
// uuid, and it never creates analyses. The sessions must already be
// normalized against the merged catalog.
func (s *Store) Bootstrap(ctx context.Context, userID string, p *ingest.Payload, now time.Time) (BootstrapResult, error) {
	res := BootstrapResult{Exercises: len(p.Exercises), Sessions: len(p.Sessions), Splits: len(p.RoutineSplits)}
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		if err := upsertExercisesTx(ctx, tx, userID, p.Exercises, now); err != nil {
			return err
		}
		for i := range p.Sessions {
			sess := p.Sessions[i]
			h := ingest.SessionHash(sess, nil, nil)
			if _, err := upsertSessionTx(ctx, tx, userID, sess, nil, nil, h, true, now); err != nil {
				return err
			}
		}
		if err := upsertSplitsTx(ctx, tx, userID, p.RoutineSplits, now); err != nil {
			return err
		}
		return expireProposalsTx(ctx, tx, userID, now)
	})
	return res, err
}

// SetRow is one logged set for detection.
type SetRow struct {
	Reps     int
	WeightKg float64
	RPE, RIR *float64
	Failure  bool
}

// ExposureRow is one session of one exercise.
type ExposureRow struct {
	ExerciseUUID string
	Name         string
	SessionUUID  string
	Date         string
	Order        int
	ConfigJSON   string
	Sets         []SetRow
}

// Exposures returns the strength sessions (modality musculacao) on or after
// sinceDate (YYYY-MM-DD), oldest first, optionally for one exercise.
func (s *Store) Exposures(ctx context.Context, userID, exerciseUUID, sinceDate string) ([]ExposureRow, error) {
	q := `SELECT e.uuid, e.name, s.uuid, s.date, se."order", se.config_json, st.reps, st.weight_kg, st.rpe, st.rir, st.failure
	        FROM session_exercises se
	        JOIN sessions s ON s.user_id = se.user_id AND s.uuid = se.session_uuid
	        JOIN exercises e ON e.user_id = se.user_id AND e.uuid = se.exercise_uuid
	        LEFT JOIN sets st ON st.user_id = se.user_id AND st.session_uuid = se.session_uuid AND st.exercise_uuid = se.exercise_uuid
	       WHERE se.user_id = ? AND s.modality = 'musculacao' AND e.modality = 'musculacao' AND s.date >= ?`
	args := []any{userID, sinceDate}
	if exerciseUUID != "" {
		q += ` AND se.exercise_uuid = ?`
		args = append(args, exerciseUUID)
	}
	q += ` ORDER BY s.date, s.uuid, e.uuid, st.set_number`
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ExposureRow
	for rows.Next() {
		var (
			r        ExposureRow
			reps     sql.NullInt64
			weight   sql.NullFloat64
			rpe, rir sql.NullFloat64
			failure  sql.NullInt64
		)
		if err := rows.Scan(&r.ExerciseUUID, &r.Name, &r.SessionUUID, &r.Date, &r.Order, &r.ConfigJSON, &reps, &weight, &rpe, &rir, &failure); err != nil {
			return nil, err
		}
		if n := len(out); n == 0 || out[n-1].SessionUUID != r.SessionUUID || out[n-1].ExerciseUUID != r.ExerciseUUID {
			out = append(out, r)
		}
		if reps.Valid {
			set := SetRow{Reps: int(reps.Int64), WeightKg: weight.Float64, Failure: failure.Int64 == 1}
			if rpe.Valid {
				v := rpe.Float64
				set.RPE = &v
			}
			if rir.Valid {
				v := rir.Float64
				set.RIR = &v
			}
			out[len(out)-1].Sets = append(out[len(out)-1].Sets, set)
		}
	}
	return out, rows.Err()
}

// ExerciseName returns the name and modality of a catalog exercise, or
// ErrNotFound.
func (s *Store) ExerciseName(ctx context.Context, userID, exerciseUUID string) (name, modality string, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT name, modality FROM exercises WHERE user_id = ? AND uuid = ?`, userID, exerciseUUID).Scan(&name, &modality)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// SessionExerciseUUIDs lists the exercises with sets in a session, in order.
func (s *Store) SessionExerciseUUIDs(ctx context.Context, userID, sessionUUID string) ([]string, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT exercise_uuid FROM session_exercises WHERE user_id = ? AND session_uuid = ? ORDER BY "order", exercise_uuid`, userID, sessionUUID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var u string
		if err := rows.Scan(&u); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// Analysis is a stored analysis as the session route returns it.
type Analysis struct {
	ID        string
	Status    string
	Stale     bool
	Detection json.RawMessage
}

// LatestSessionAnalysis returns the newest analysis of a session, or nil.
func (s *Store) LatestSessionAnalysis(ctx context.Context, userID, sessionUUID string) (*Analysis, error) {
	return latestSessionAnalysis(ctx, s.db, userID, sessionUUID)
}

type rowQueryer interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func latestSessionAnalysis(ctx context.Context, q rowQueryer, userID, sessionUUID string) (*Analysis, error) {
	var a Analysis
	var stale int
	var det sql.NullString
	err := q.QueryRowContext(ctx,
		`SELECT id, status, stale, detection_json FROM analyses WHERE user_id = ? AND session_uuid = ? AND kind = 'session'
		  ORDER BY stale ASC, created_at DESC, id LIMIT 1`, userID, sessionUUID).Scan(&a.ID, &a.Status, &stale, &det)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a.Stale = stale == 1
	if det.Valid {
		a.Detection = json.RawMessage(det.String)
	}
	return &a, nil
}

// SessionExists reports whether the session is stored for the user.
func (s *Store) SessionExists(ctx context.Context, userID, sessionUUID string) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sessions WHERE user_id = ? AND uuid = ?`, userID, sessionUUID).Scan(&n)
	return n > 0, err
}

// CreateSessionAnalysis stores the analysis of a session with its detection.
// Without an OpenRouter key or a model the status is needs_key/needs_model
// and no job is queued; otherwise the status is queued and a high-priority
// job is created for the worker. If the session already has a current (not
// stale) analysis, that one is returned and created is false.
func (s *Store) CreateSessionAnalysis(ctx context.Context, userID, sessionUUID string, detection []byte, rulesVersion int, now time.Time) (a Analysis, created bool, err error) {
	err = s.inTx(ctx, func(tx *sql.Tx) error {
		var cur int
		if err := tx.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM analyses WHERE user_id = ? AND session_uuid = ? AND kind = 'session' AND stale = 0`, userID, sessionUUID).Scan(&cur); err != nil {
			return err
		}
		if cur > 0 {
			got, err := latestSessionAnalysis(ctx, tx, userID, sessionUUID)
			if err != nil {
				return err
			}
			a = *got
			return nil
		}
		var keys int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM openrouter_keys WHERE user_id = ?`, userID).Scan(&keys); err != nil {
			return err
		}
		var model sql.NullString
		if err := tx.QueryRowContext(ctx, `SELECT model FROM user_settings WHERE user_id = ?`, userID).Scan(&model); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		status := "queued"
		switch {
		case keys == 0:
			status = "needs_key"
		case !model.Valid || model.String == "":
			status = "needs_model"
		}
		a = Analysis{ID: NewID(), Status: status, Detection: detection}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO analyses (id, user_id, kind, session_uuid, status, stale, rules_version, detection_json, created_at)
			 VALUES (?, ?, 'session', ?, ?, 0, ?, ?, ?)`,
			a.ID, userID, sessionUUID, status, rulesVersion, string(detection), FormatTime(now)); err != nil {
			return err
		}
		if status == "queued" {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO jobs (id, user_id, kind, ref_id, priority, status, run_after, created_at, updated_at)
				 VALUES (?, ?, 'analyze_session', ?, 0, 'queued', ?, ?, ?)`,
				NewID(), userID, a.ID, FormatTime(now), FormatTime(now), FormatTime(now)); err != nil {
				return err
			}
		}
		created = true
		return nil
	})
	return
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func roundInt(f *float64) *int64 {
	if f == nil {
		return nil
	}
	v := int64(math.Round(*f))
	return &v
}
