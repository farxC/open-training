package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"reflect"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/coach"
	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/store"
)

const (
	maxReason              = 280
	maxKeepExercises       = 30
	maxAppliedIDs          = 50
	maxIDLen               = 100
	splitDetectionMax      = 20 // exercises in the detection sent with a split request
	splitDetectionEvidence = 3
)

// proposalDTO is a proposal as the app reads it (design §8). payload is the
// SwapProposal or SplitProposal exactly as it was validated.
type proposalDTO struct {
	ID          string          `json:"id"`
	AnalysisID  string          `json:"analysisId"`
	Kind        string          `json:"kind"`   // swap | split
	Status      string          `json:"status"` // pending | accepted | rejected | reverted | expired
	Payload     json.RawMessage `json:"payload"`
	RoutineHash string          `json:"routineHash"`
	CreatedAt   string          `json:"createdAt"`
	DecidedAt   *string         `json:"decidedAt"`
	Applied     json.RawMessage `json:"applied"`
}

func toProposalDTO(p store.ProposalRow) proposalDTO {
	d := proposalDTO{
		ID: p.ID, AnalysisID: p.AnalysisID, Kind: p.Kind, Status: p.Status, Payload: p.Payload,
		RoutineHash: p.RoutineHash, CreatedAt: rfc3339(p.CreatedAt), Applied: p.Applied,
	}
	if len(d.Applied) == 0 {
		d.Applied = json.RawMessage("null")
	}
	if p.DecidedAt != nil {
		t := rfc3339(*p.DecidedAt)
		d.DecidedAt = &t
	}
	return d
}

func toProposalDTOs(rows []store.ProposalRow) []proposalDTO {
	out := make([]proposalDTO, 0, len(rows))
	for _, p := range rows {
		out = append(out, toProposalDTO(p))
	}
	return out
}

// expireProposals turns pending proposals that no longer match the mirror
// into expired: the routine changed (hash), or an item they point at is gone
// or archived. It runs before every read of proposals; an error is logged and
// the read goes on with what is stored.
func (s *Server) expireProposals(ctx context.Context, userID string) {
	var facts *coach.ProposalFacts
	gone := func(p store.ProposalRow) (bool, error) {
		if facts == nil {
			f, err := coach.LoadProposalFacts(ctx, s.store, userID)
			if err != nil {
				return false, err
			}
			facts = f
		}
		return !facts.StillValid(p.Kind, p.Payload), nil
	}
	if _, err := s.store.ExpirePending(ctx, userID, s.now(), gone); err != nil {
		s.log.Error("expire proposals", slog.String("error", err.Error()))
	}
}

// ---- requests --------------------------------------------------------------

func clean(p *string) string {
	if p == nil {
		return ""
	}
	return strings.TrimSpace(*p)
}

// POST /v1/coach/propose-swap
func (s *Server) handleProposeSwap(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	var in struct {
		ExerciseUUID string  `json:"exerciseUuid"`
		SplitUUID    string  `json:"splitUuid"`
		UnitOrdinal  *int    `json:"unitOrdinal"`
		Reason       *string `json:"reason"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	reason := clean(in.Reason)
	switch {
	case in.ExerciseUUID == "" || in.SplitUUID == "":
		validationFailed(w, "exerciseUuid e splitUuid são obrigatórios.")
		return
	case in.UnitOrdinal == nil || *in.UnitOrdinal < 0 || *in.UnitOrdinal > 99:
		validationFailed(w, "unitOrdinal é obrigatório e deve ser um número de 0 a 99.")
		return
	case utf8.RuneCountInString(reason) > maxReason:
		validationFailed(w, "reason deve ter no máximo 280 caracteres.")
		return
	}
	ctx := r.Context()
	name, modality, err := s.store.ExerciseName(ctx, p.UserID, in.ExerciseUUID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && modality != "musculacao") {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "propose swap", err)
		return
	}
	sp, err := s.store.SplitByUUID(ctx, p.UserID, in.SplitUUID)
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "propose swap", err)
		return
	}
	if sp.Archived {
		validationFailed(w, "O split está arquivado.")
		return
	}
	found := false
	for _, u := range sp.Units {
		if u.Ordinal != *in.UnitOrdinal {
			continue
		}
		for _, e := range u.Exercises {
			found = found || e.ExerciseUUID == in.ExerciseUUID
		}
	}
	if !found {
		validationFailed(w, "O exercício não está nessa unidade do split.")
		return
	}
	out, _, err := s.exerciseDetection(ctx, p.UserID, in.ExerciseUUID, name)
	if err != nil {
		s.fail(w, "propose swap detect", err)
		return
	}
	det, err := json.Marshal(out)
	if err != nil {
		s.fail(w, "propose swap", err)
		return
	}
	req := coach.SwapRequest{ExerciseUUID: in.ExerciseUUID, SplitUUID: in.SplitUUID, UnitOrdinal: *in.UnitOrdinal, Reason: reason}
	reqJSON, _ := json.Marshal(req)
	same := func(raw json.RawMessage) bool {
		var x coach.SwapRequest
		return json.Unmarshal(raw, &x) == nil && x == req
	}
	exercise := in.ExerciseUUID
	a, _, err := s.store.CreateProposalAnalysis(ctx, p.UserID, "propose_swap", &exercise, reqJSON, det, detect.RulesVersion, same, s.now())
	if err != nil {
		s.fail(w, "propose swap", err)
		return
	}
	if a.Status == "queued" {
		s.wake()
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"analysisId": a.ID, "status": a.Status})
}

// firstSplitUUID is the split a request without replaceSplitUuid replaces:
// the first strength split that is not archived, or "" when there is none.
func (s *Server) firstSplitUUID(ctx context.Context, userID string) (string, error) {
	splits, err := s.store.Splits(ctx, userID)
	if err != nil {
		return "", err
	}
	best := -1
	for i, sp := range splits {
		if sp.Modality != "" && sp.Modality != "musculacao" {
			continue
		}
		if best < 0 || sp.Order < splits[best].Order || (sp.Order == splits[best].Order && sp.UUID < splits[best].UUID) {
			best = i
		}
	}
	if best < 0 {
		return "", nil
	}
	return splits[best].UUID, nil
}

// splitDetection is the detection sent with a split request: the rules for
// the exercises trained recently, most recent first, trimmed.
func (s *Server) splitDetection(ctx context.Context, userID string) (detect.Output, error) {
	years, err := s.trainingYears(ctx, userID)
	if err != nil {
		return detect.Output{}, err
	}
	now := s.now()
	rows, err := s.store.Exposures(ctx, userID, "", sinceDate(now))
	if err != nil {
		return detect.Output{}, err
	}
	by := map[string][]store.ExposureRow{}
	for _, row := range rows {
		by[row.ExerciseUUID] = append(by[row.ExerciseUUID], row)
	}
	results := []detect.Result{}
	for _, list := range by {
		res := detect.Analyze(detectInput(list, now, years))
		if res.Window.To == "" {
			continue
		}
		if n := len(res.Evidence); n > splitDetectionEvidence {
			res.Evidence = res.Evidence[n-splitDetectionEvidence:]
		}
		results = append(results, res)
	}
	sort.Slice(results, func(i, j int) bool {
		a, b := results[i], results[j]
		if a.Window.To != b.Window.To {
			return a.Window.To > b.Window.To
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ExerciseUUID < b.ExerciseUUID
	})
	if len(results) > splitDetectionMax {
		results = results[:splitDetectionMax]
	}
	return detect.Output{RulesVersion: detect.RulesVersion, Exercises: results}, nil
}

// POST /v1/coach/propose-split
func (s *Server) handleProposeSplit(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	var in struct {
		ReplaceSplitUUID  *string  `json:"replaceSplitUuid"`
		Reason            *string  `json:"reason"`
		KeepExerciseUUIDs []string `json:"keepExerciseUuids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	reason := clean(in.Reason)
	if utf8.RuneCountInString(reason) > maxReason {
		validationFailed(w, "reason deve ter no máximo 280 caracteres.")
		return
	}
	if len(in.KeepExerciseUUIDs) > maxKeepExercises {
		validationFailed(w, "keepExerciseUuids aceita no máximo 30 exercícios.")
		return
	}
	ctx := r.Context()

	var replace *string
	if u := clean(in.ReplaceSplitUUID); u != "" {
		sp, err := s.store.SplitByUUID(ctx, p.UserID, u)
		if errors.Is(err, store.ErrNotFound) {
			notFound(w)
			return
		}
		if err != nil {
			s.fail(w, "propose split", err)
			return
		}
		if sp.Archived {
			validationFailed(w, "O split a substituir está arquivado.")
			return
		}
		if sp.Modality != "" && sp.Modality != "musculacao" {
			validationFailed(w, "O split a substituir não é de musculação.")
			return
		}
		replace = &u
	} else {
		first, err := s.firstSplitUUID(ctx, p.UserID)
		if err != nil {
			s.fail(w, "propose split", err)
			return
		}
		if first != "" {
			replace = &first
		}
	}

	keep := []string{}
	seen := map[string]bool{}
	if len(in.KeepExerciseUUIDs) > 0 {
		facts, err := coach.LoadProposalFacts(ctx, s.store, p.UserID)
		if err != nil {
			s.fail(w, "propose split", err)
			return
		}
		for _, u := range in.KeepExerciseUUIDs {
			if _, ok := facts.Eligible(u); !ok {
				validationFailed(w, "keepExerciseUuids tem um exercício que não existe, está arquivado ou não é de musculação.")
				return
			}
			if !seen[u] {
				seen[u] = true
				keep = append(keep, u)
			}
		}
		sort.Strings(keep)
	}

	out, err := s.splitDetection(ctx, p.UserID)
	if err != nil {
		s.fail(w, "propose split detect", err)
		return
	}
	det, err := json.Marshal(out)
	if err != nil {
		s.fail(w, "propose split", err)
		return
	}
	req := coach.SplitRequest{ReplaceSplitUUID: replace, Reason: reason, KeepExerciseUUIDs: keep}
	reqJSON, _ := json.Marshal(req)
	same := func(raw json.RawMessage) bool {
		var x coach.SplitRequest
		if json.Unmarshal(raw, &x) != nil {
			return false
		}
		if x.KeepExerciseUUIDs == nil {
			x.KeepExerciseUUIDs = []string{}
		}
		return reflect.DeepEqual(x, req)
	}
	a, _, err := s.store.CreateProposalAnalysis(ctx, p.UserID, "propose_split", nil, reqJSON, det, detect.RulesVersion, same, s.now())
	if err != nil {
		s.fail(w, "propose split", err)
		return
	}
	if a.Status == "queued" {
		s.wake()
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"analysisId": a.ID, "status": a.Status})
}

// ---- proposals -------------------------------------------------------------

var proposalStatuses = map[string]bool{"pending": true, "accepted": true, "rejected": true, "reverted": true, "expired": true}

// GET /v1/proposals?status=pending
func (s *Server) handleListProposals(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "pending"
	}
	if !proposalStatuses[status] {
		validationFailed(w, "status inválido.")
		return
	}
	s.expireProposals(r.Context(), p.UserID)
	rows, err := s.store.ListProposals(r.Context(), p.UserID, status)
	if err != nil {
		s.fail(w, "list proposals", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"proposals": toProposalDTOs(rows)})
}

func validIDs(ids []string) bool {
	if len(ids) > maxAppliedIDs {
		return false
	}
	for _, id := range ids {
		if id == "" || len(id) > maxIDLen {
			return false
		}
	}
	return true
}

// POST /v1/proposals/{id}/decision
func (s *Server) handleDecideProposal(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	var in struct {
		Decision             string   `json:"decision"`
		AppliedSplitUUID     *string  `json:"appliedSplitUuid"`
		CreatedExerciseUUIDs []string `json:"createdExerciseUuids"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	switch in.Decision {
	case "accepted", "rejected", "reverted":
	default:
		validationFailed(w, "decision deve ser accepted, rejected ou reverted.")
		return
	}
	if (in.AppliedSplitUUID != nil && (*in.AppliedSplitUUID == "" || len(*in.AppliedSplitUUID) > maxIDLen)) || !validIDs(in.CreatedExerciseUUIDs) {
		validationFailed(w, "appliedSplitUuid ou createdExerciseUuids inválido.")
		return
	}
	var applied json.RawMessage
	if in.AppliedSplitUUID != nil || len(in.CreatedExerciseUUIDs) > 0 {
		if in.Decision == "rejected" {
			validationFailed(w, "Uma proposta recusada não tem o que informar de aplicado.")
			return
		}
		created := in.CreatedExerciseUUIDs
		if created == nil {
			created = []string{}
		}
		applied, _ = json.Marshal(map[string]any{"appliedSplitUuid": in.AppliedSplitUUID, "createdExerciseUuids": created})
	}
	row, err := s.store.DecideProposal(r.Context(), p.UserID, r.PathValue("id"), in.Decision, applied, s.now())
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if errors.Is(err, store.ErrBadTransition) {
		validationFailed(w, "Esta proposta não pode receber essa decisão no estado atual.")
		return
	}
	if err != nil {
		s.fail(w, "decide proposal", err)
		return
	}
	writeJSON(w, http.StatusOK, toProposalDTO(row))
}
