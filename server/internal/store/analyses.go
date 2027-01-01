package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// AnalysisRow is a full analysis record.
type AnalysisRow struct {
	ID           string
	Kind         string
	SessionUUID  *string
	ExerciseUUID *string
	Status       string
	Stale        bool
	Model        *string
	RulesVersion int
	Request      json.RawMessage
	Detection    json.RawMessage
	Context      json.RawMessage
	Response     json.RawMessage
	ErrorCode    *string
	ErrorMessage *string
	PromptTokens *int
	CompletionTk *int
	CostUSD      *float64
	CreatedAt    time.Time
	FinishedAt   *time.Time
}

const analysisCols = `id, kind, session_uuid, exercise_uuid, status, stale, model, rules_version, request_json,
	detection_json, context_json, response_json, error_code, error_message, prompt_tokens, completion_tokens, cost_usd, created_at, finished_at`

func scanAnalysis(r rowScanner) (AnalysisRow, error) {
	var (
		a                                     AnalysisRow
		sess, ex, model, req, det, ctxJ, resp sql.NullString
		ecode, emsg, finished                 sql.NullString
		stale                                 int
		pt, ct                                sql.NullInt64
		cost                                  sql.NullFloat64
		created                               string
	)
	if err := r.Scan(&a.ID, &a.Kind, &sess, &ex, &a.Status, &stale, &model, &a.RulesVersion, &req, &det, &ctxJ, &resp,
		&ecode, &emsg, &pt, &ct, &cost, &created, &finished); err != nil {
		return AnalysisRow{}, err
	}
	a.SessionUUID, a.ExerciseUUID, a.Model, a.ErrorCode, a.ErrorMessage = strPtr(sess), strPtr(ex), strPtr(model), strPtr(ecode), strPtr(emsg)
	a.Stale = stale == 1
	raw := func(n sql.NullString) json.RawMessage {
		if n.Valid && n.String != "" {
			return json.RawMessage(n.String)
		}
		return nil
	}
	a.Request, a.Detection, a.Context, a.Response = raw(req), raw(det), raw(ctxJ), raw(resp)
	a.PromptTokens, a.CompletionTk = intPtr(pt), intPtr(ct)
	if cost.Valid {
		v := cost.Float64
		a.CostUSD = &v
	}
	a.CreatedAt, _ = ParseTime(created)
	if finished.Valid {
		if t, err := ParseTime(finished.String); err == nil {
			a.FinishedAt = &t
		}
	}
	return a, nil
}

// GetAnalysis returns the user's analysis or ErrNotFound (also for another
// user's id).
func (s *Store) GetAnalysis(ctx context.Context, userID, id string) (AnalysisRow, error) {
	a, err := scanAnalysis(s.db.QueryRowContext(ctx, `SELECT `+analysisCols+` FROM analyses WHERE user_id = ? AND id = ?`, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return AnalysisRow{}, ErrNotFound
	}
	return a, err
}

// AnalysisFilter narrows ListAnalyses.
type AnalysisFilter struct {
	SessionUUID  string
	Kind         string
	ExerciseUUID string
	Limit        int
}

// ListAnalyses returns the user's analyses, newest first.
func (s *Store) ListAnalyses(ctx context.Context, userID string, f AnalysisFilter) ([]AnalysisRow, error) {
	q := `SELECT ` + analysisCols + ` FROM analyses WHERE user_id = ?`
	args := []any{userID}
	if f.SessionUUID != "" {
		q += ` AND session_uuid = ?`
		args = append(args, f.SessionUUID)
	}
	if f.Kind != "" {
		q += ` AND kind = ?`
		args = append(args, f.Kind)
	}
	if f.ExerciseUUID != "" {
		q += ` AND exercise_uuid = ?`
		args = append(args, f.ExerciseUUID)
	}
	if f.Limit <= 0 || f.Limit > 100 {
		f.Limit = 30
	}
	q += ` ORDER BY created_at DESC, id LIMIT ?`
	args = append(args, f.Limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AnalysisRow
	for rows.Next() {
		a, err := scanAnalysis(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// SetAnalysisStatus changes the status (and clears any error) of the user's analysis.
func (s *Store) SetAnalysisStatus(ctx context.Context, userID, id, status string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE analyses SET status = ?, error_code = NULL, error_message = NULL
		  WHERE user_id = ? AND id = ? AND status IN ('queued','running','needs_key','needs_model')`, status, userID, id)
	return err
}

// StartAnalysis records what is about to be sent to the model and marks the
// analysis running.
// It returns ErrAnalysisClosed if the analysis is no longer queued or running.
func (s *Store) StartAnalysis(ctx context.Context, userID, id string, contextJSON, requestJSON []byte, model string) error {
	return s.openAnalysisUpdate(ctx,
		`UPDATE analyses SET status = 'running', context_json = ?, request_json = ?, model = ?, error_code = NULL, error_message = NULL
		  WHERE user_id = ? AND id = ? AND status IN ('queued','running')`, string(contextJSON), string(requestJSON), model, userID, id)
}

// ErrAnalysisClosed means the analysis already ended (done, failed) or is
// waiting for a key or model, so a late result must be dropped.
var ErrAnalysisClosed = errors.New("store: analysis is closed")

func (s *Store) openAnalysisUpdate(ctx context.Context, q string, args ...any) error {
	res, err := s.db.ExecContext(ctx, q, args...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrAnalysisClosed
	}
	return nil
}

// Usage is what a model call cost.
type Usage struct {
	Model            string
	PromptTokens     int
	CompletionTokens int
	CostUSD          float64
}

// FinishAnalysis stores the validated response and closes the analysis as done.
// It returns ErrAnalysisClosed if the analysis was already closed meanwhile.
func (s *Store) FinishAnalysis(ctx context.Context, userID, id string, response []byte, u Usage, now time.Time) error {
	return s.openAnalysisUpdate(ctx,
		`UPDATE analyses SET status = 'done', response_json = ?, model = ?, prompt_tokens = ?, completion_tokens = ?, cost_usd = ?,
		        error_code = NULL, error_message = NULL, finished_at = ?
		  WHERE user_id = ? AND id = ? AND status IN ('queued','running')`,
		string(response), u.Model, u.PromptTokens, u.CompletionTokens, u.CostUSD, FormatTime(now), userID, id)
}

// FailAnalysis closes the analysis as failed with a code and a fixed message.
// It returns ErrAnalysisClosed if the analysis was already closed.
func (s *Store) FailAnalysis(ctx context.Context, userID, id, code, message string, u *Usage, now time.Time) error {
	if u == nil {
		return s.openAnalysisUpdate(ctx,
			`UPDATE analyses SET status = 'failed', error_code = ?, error_message = ?, finished_at = ?
			  WHERE user_id = ? AND id = ? AND status IN ('queued','running')`,
			code, message, FormatTime(now), userID, id)
	}
	return s.openAnalysisUpdate(ctx,
		`UPDATE analyses SET status = 'failed', error_code = ?, error_message = ?, finished_at = ?,
		        prompt_tokens = ?, completion_tokens = ?, cost_usd = ?
		  WHERE user_id = ? AND id = ? AND status IN ('queued','running')`,
		code, message, FormatTime(now), u.PromptTokens, u.CompletionTokens, u.CostUSD, userID, id)
}

// pendingStatus is what a new or retried analysis becomes given the user's
// key and model.
func pendingStatus(ctx context.Context, tx *sql.Tx, userID string) (string, error) {
	var keys int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM openrouter_keys WHERE user_id = ?`, userID).Scan(&keys); err != nil {
		return "", err
	}
	var model sql.NullString
	if err := tx.QueryRowContext(ctx, `SELECT model FROM user_settings WHERE user_id = ?`, userID).Scan(&model); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	switch {
	case keys == 0:
		return "needs_key", nil
	case !model.Valid || model.String == "":
		return "needs_model", nil
	}
	return "queued", nil
}

// ErrNotRetryable means the analysis is done and current, or still waiting.
var ErrNotRetryable = errors.New("store: analysis cannot be retried")

// PrepareRetry re-arms a failed, waiting or stale analysis with a fresh
// detection: it clears the error and stale flag and becomes queued (with a
// job) or needs_key/needs_model. A queued or running analysis is left alone
// and returned as is. A done, non-stale analysis is ErrNotRetryable.
func (s *Store) PrepareRetry(ctx context.Context, userID, id string, detection []byte, rulesVersion int, now time.Time) (AnalysisRow, error) {
	var out AnalysisRow
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		a, err := scanAnalysis(tx.QueryRowContext(ctx, `SELECT `+analysisCols+` FROM analyses WHERE user_id = ? AND id = ?`, userID, id))
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		out = a
		switch {
		case a.Status == "queued" || a.Status == "running":
			return nil
		case a.Status == "done" && !a.Stale:
			return ErrNotRetryable
		}
		status, err := pendingStatus(ctx, tx, userID)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE analyses SET status = ?, stale = 0, error_code = NULL, error_message = NULL, finished_at = NULL,
			        response_json = NULL, context_json = NULL, prompt_tokens = NULL, completion_tokens = NULL, cost_usd = NULL,
			        detection_json = ?, rules_version = ?
			  WHERE user_id = ? AND id = ?`, status, string(detection), rulesVersion, userID, id); err != nil {
			return err
		}
		if status == "queued" {
			if err := enqueueJob(ctx, tx, userID, a.Kind, id, now); err != nil {
				return err
			}
		}
		out.Status, out.Stale = status, false
		out.Detection = detection
		return nil
	})
	return out, err
}

// CreateExplainAnalysis stores an explain_exercise analysis for an exercise,
// reusing one that is already queued or running. created is false in that case.
func (s *Store) CreateExplainAnalysis(ctx context.Context, userID, exerciseUUID string, detection []byte, rulesVersion int, now time.Time) (a AnalysisRow, created bool, err error) {
	err = s.inTx(ctx, func(tx *sql.Tx) error {
		existing, err := scanAnalysis(tx.QueryRowContext(ctx,
			`SELECT `+analysisCols+` FROM analyses
			  WHERE user_id = ? AND kind = 'explain_exercise' AND exercise_uuid = ? AND status IN ('queued','running')
			  ORDER BY created_at DESC LIMIT 1`, userID, exerciseUUID))
		if err == nil {
			a = existing
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		status, err := pendingStatus(ctx, tx, userID)
		if err != nil {
			return err
		}
		id := NewID()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO analyses (id, user_id, kind, exercise_uuid, status, stale, rules_version, detection_json, created_at)
			 VALUES (?, ?, 'explain_exercise', ?, ?, 0, ?, ?, ?)`,
			id, userID, exerciseUUID, status, rulesVersion, string(detection), FormatTime(now)); err != nil {
			return err
		}
		if status == "queued" {
			if err := enqueueJob(ctx, tx, userID, "explain_exercise", id, now); err != nil {
				return err
			}
		}
		a = AnalysisRow{ID: id, Kind: "explain_exercise", Status: status, Detection: detection, RulesVersion: rulesVersion}
		created = true
		return nil
	})
	return
}
