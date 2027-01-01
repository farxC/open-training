package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/farxC/open-training/server/internal/ingest"
)

// ProposalRow is a swap or split proposal (design §6).
type ProposalRow struct {
	ID          string
	AnalysisID  string
	Kind        string // swap | split
	Status      string // pending | accepted | rejected | reverted | expired
	Payload     json.RawMessage
	RoutineHash string
	CreatedAt   time.Time
	DecidedAt   *time.Time
	Applied     json.RawMessage // what the app reported on accept; nil before
}

const proposalCols = `id, analysis_id, kind, status, payload_json, routine_hash, created_at, decided_at, applied_json`

func scanProposal(r rowScanner) (ProposalRow, error) {
	var (
		p                ProposalRow
		payload          string
		created          string
		decided, applied sql.NullString
	)
	if err := r.Scan(&p.ID, &p.AnalysisID, &p.Kind, &p.Status, &payload, &p.RoutineHash, &created, &decided, &applied); err != nil {
		return ProposalRow{}, err
	}
	p.Payload = json.RawMessage(payload)
	p.CreatedAt, _ = ParseTime(created)
	if decided.Valid {
		if t, err := ParseTime(decided.String); err == nil {
			p.DecidedAt = &t
		}
	}
	if applied.Valid && applied.String != "" {
		p.Applied = json.RawMessage(applied.String)
	}
	return p, nil
}

// CreateProposalAnalysis stores a propose_swap or propose_split analysis and
// its job. request is the canonical request JSON; same tells whether a queued
// or running analysis of that kind already answers the same request, and then
// that one is returned (created is false). exerciseUUID is set for swaps.
func (s *Store) CreateProposalAnalysis(ctx context.Context, userID, kind string, exerciseUUID *string, request, detection []byte,
	rulesVersion int, same func(request json.RawMessage) bool, now time.Time) (a AnalysisRow, created bool, err error) {
	err = s.inTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx,
			`SELECT `+analysisCols+` FROM analyses
			  WHERE user_id = ? AND kind = ? AND status IN ('queued','running') ORDER BY created_at DESC`, userID, kind)
		if err != nil {
			return err
		}
		var open []AnalysisRow
		for rows.Next() {
			x, err := scanAnalysis(rows)
			if err != nil {
				rows.Close()
				return err
			}
			open = append(open, x)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, x := range open {
			if same(x.Request) {
				a = x
				return nil
			}
		}
		status, err := pendingStatus(ctx, tx, userID)
		if err != nil {
			return err
		}
		id := NewID()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO analyses (id, user_id, kind, exercise_uuid, status, stale, rules_version, request_json, detection_json, created_at)
			 VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			id, userID, kind, nullStr(exerciseUUID), status, rulesVersion, string(request), string(detection), FormatTime(now)); err != nil {
			return err
		}
		if status == "queued" {
			if err := enqueueJob(ctx, tx, userID, kind, id, now); err != nil {
				return err
			}
		}
		a = AnalysisRow{ID: id, Kind: kind, ExerciseUUID: exerciseUUID, Status: status, Detection: detection, Request: request, RulesVersion: rulesVersion}
		created = true
		return nil
	})
	return
}

func nullStr(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}

// ErrRoutineChanged means the mirrored routine is not the one the proposal
// was built against.
var ErrRoutineChanged = errors.New("store: routine changed")

// FinishProposal stores the validated proposal and closes the analysis as
// done, in one transaction. ctxHash is the hash the context was built
// from: if the routine moved since, nothing is written and ErrRoutineChanged
// is returned. ErrAnalysisClosed means the analysis was closed meanwhile.
func (s *Store) FinishProposal(ctx context.Context, userID, analysisID, kind string, payload []byte, ctxHash string, u Usage, now time.Time) (ProposalRow, error) {
	var out ProposalRow
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		cur, err := routineHash(ctx, tx, userID)
		if err != nil {
			return err
		}
		if cur != ctxHash {
			return ErrRoutineChanged
		}
		res, err := tx.ExecContext(ctx,
			`UPDATE analyses SET status = 'done', response_json = ?, model = ?, prompt_tokens = ?, completion_tokens = ?, cost_usd = ?,
			        error_code = NULL, error_message = NULL, finished_at = ?
			  WHERE user_id = ? AND id = ? AND status IN ('queued','running')`,
			string(payload), u.Model, u.PromptTokens, u.CompletionTokens, u.CostUSD, FormatTime(now), userID, analysisID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrAnalysisClosed
		}
		id := NewID()
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO proposals (id, user_id, analysis_id, kind, payload_json, status, routine_hash, created_at)
			 VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
			id, userID, analysisID, kind, string(payload), ctxHash, FormatTime(now)); err != nil {
			return err
		}
		out = ProposalRow{ID: id, AnalysisID: analysisID, Kind: kind, Status: "pending", Payload: payload, RoutineHash: ctxHash, CreatedAt: now}
		return nil
	})
	return out, err
}

// GetProposal returns the user's proposal or ErrNotFound (also for another
// user's id).
func (s *Store) GetProposal(ctx context.Context, userID, id string) (ProposalRow, error) {
	p, err := scanProposal(s.db.QueryRowContext(ctx, `SELECT `+proposalCols+` FROM proposals WHERE user_id = ? AND id = ?`, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return ProposalRow{}, ErrNotFound
	}
	return p, err
}

// ListProposals lists the user's proposals with the status ("" = any), newest first.
func (s *Store) ListProposals(ctx context.Context, userID, status string) ([]ProposalRow, error) {
	q := `SELECT ` + proposalCols + ` FROM proposals WHERE user_id = ?`
	args := []any{userID}
	if status != "" {
		q += ` AND status = ?`
		args = append(args, status)
	}
	q += ` ORDER BY created_at DESC, id LIMIT 100`
	return s.queryProposals(ctx, q, args...)
}

// ProposalsForAnalyses groups the proposals of the given analyses by analysis id.
func (s *Store) ProposalsForAnalyses(ctx context.Context, userID string, analysisIDs []string) (map[string][]ProposalRow, error) {
	out := map[string][]ProposalRow{}
	if len(analysisIDs) == 0 {
		return out, nil
	}
	marks := strings.TrimSuffix(strings.Repeat("?,", len(analysisIDs)), ",")
	args := []any{userID}
	for _, id := range analysisIDs {
		args = append(args, id)
	}
	rows, err := s.queryProposals(ctx,
		`SELECT `+proposalCols+` FROM proposals WHERE user_id = ? AND analysis_id IN (`+marks+`) ORDER BY created_at, id`, args...)
	if err != nil {
		return nil, err
	}
	for _, p := range rows {
		out[p.AnalysisID] = append(out[p.AnalysisID], p)
	}
	return out, nil
}

func (s *Store) queryProposals(ctx context.Context, q string, args ...any) ([]ProposalRow, error) {
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ProposalRow
	for rows.Next() {
		p, err := scanProposal(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Decision errors.
var ErrBadTransition = errors.New("store: proposal cannot take this decision")

// DecideProposal records the app's decision. Valid moves:
//
//	accepted: from pending, or from expired (the app applied it before the
//	          routine mirror caught up, so the mirror's change expired it)
//	rejected: from pending or expired
//	reverted: from accepted
//
// Repeating the decision the proposal is already in succeeds without change
// (the outbox may deliver twice). Anything else is ErrBadTransition.
func (s *Store) DecideProposal(ctx context.Context, userID, id, decision string, applied json.RawMessage, now time.Time) (ProposalRow, error) {
	var out ProposalRow
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		p, err := scanProposal(tx.QueryRowContext(ctx, `SELECT `+proposalCols+` FROM proposals WHERE user_id = ? AND id = ?`, userID, id))
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		out = p
		if p.Status == decision {
			return nil
		}
		switch {
		case decision == "accepted" && (p.Status == "pending" || p.Status == "expired"),
			decision == "rejected" && (p.Status == "pending" || p.Status == "expired"),
			decision == "reverted" && p.Status == "accepted":
		default:
			return ErrBadTransition
		}
		var appliedArg any
		if len(applied) > 0 {
			appliedArg = string(applied)
		} else {
			appliedArg = nullStr(nil)
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE proposals SET status = ?, decided_at = ?, applied_json = COALESCE(?, applied_json) WHERE user_id = ? AND id = ?`,
			decision, FormatTime(now), appliedArg, userID, id); err != nil {
			return err
		}
		out.Status, out.DecidedAt = decision, &now
		if len(applied) > 0 {
			out.Applied = applied
		}
		return nil
	})
	return out, err
}

// ExpirePending turns pending proposals into expired when the mirrored routine
// is no longer the one they were made against, or when gone says so for the
// proposal (an item it points at vanished or was archived). It returns how
// many expired. gone is only called for proposals whose hash still matches.
func (s *Store) ExpirePending(ctx context.Context, userID string, now time.Time, gone func(ProposalRow) (bool, error)) (int, error) {
	n := 0
	err := s.inTx(ctx, func(tx *sql.Tx) error {
		n = 0
		h, err := routineHash(ctx, tx, userID)
		if err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT `+proposalCols+` FROM proposals WHERE user_id = ? AND status = 'pending'`, userID)
		if err != nil {
			return err
		}
		var pending []ProposalRow
		for rows.Next() {
			p, err := scanProposal(rows)
			if err != nil {
				rows.Close()
				return err
			}
			pending = append(pending, p)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, p := range pending {
			expire := p.RoutineHash != h
			if !expire && gone != nil {
				if expire, err = gone(p); err != nil {
					return err
				}
			}
			if !expire {
				continue
			}
			if _, err := tx.ExecContext(ctx, `UPDATE proposals SET status = 'expired', decided_at = ? WHERE user_id = ? AND id = ? AND status = 'pending'`,
				FormatTime(now), userID, p.ID); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// CatalogItem is an exercise of the mirrored catalog, with the fields a
// proposal is checked against.
type CatalogItem struct {
	UUID         string
	Name         string
	Equipment    string
	Type         string
	Modality     string
	Archived     bool
	ParentUUID   *string
	MuscleGroups []ingest.MuscleGroup
}

// CatalogList returns the user's whole catalog, archived included, by name.
func (s *Store) CatalogList(ctx context.Context, userID string) ([]CatalogItem, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT uuid, name, equipment, type, modality, is_archived, parent_uuid, muscle_groups_json
		   FROM exercises WHERE user_id = ? ORDER BY name, uuid`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CatalogItem
	for rows.Next() {
		var (
			c        CatalogItem
			archived int
			parent   sql.NullString
			mg       string
		)
		if err := rows.Scan(&c.UUID, &c.Name, &c.Equipment, &c.Type, &c.Modality, &archived, &parent, &mg); err != nil {
			return nil, err
		}
		c.Archived, c.ParentUUID = archived != 0, strPtr(parent)
		if err := json.Unmarshal([]byte(mg), &c.MuscleGroups); err != nil {
			c.MuscleGroups = nil
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// SplitByUUID returns a mirrored split, archived or not, or ErrNotFound.
func (s *Store) SplitByUUID(ctx context.Context, userID, uuid string) (ingest.Split, error) {
	var js string
	var archived int
	err := s.db.QueryRowContext(ctx, `SELECT json, archived FROM splits WHERE user_id = ? AND uuid = ?`, userID, uuid).Scan(&js, &archived)
	if errors.Is(err, sql.ErrNoRows) {
		return ingest.Split{}, ErrNotFound
	}
	if err != nil {
		return ingest.Split{}, err
	}
	var sp ingest.Split
	if err := json.Unmarshal([]byte(js), &sp); err != nil {
		return ingest.Split{}, err
	}
	sp.Archived = archived != 0
	return sp, nil
}
