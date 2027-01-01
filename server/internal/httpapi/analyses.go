package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/coach"
	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/store"
)

type analysisError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type usageDTO struct {
	PromptTokens     *int     `json:"promptTokens"`
	CompletionTokens *int     `json:"completionTokens"`
	CostUSD          *float64 `json:"costUsd"`
	Model            *string  `json:"model"`
	PromptVersion    *string  `json:"promptVersion"`
	RulesVersion     int      `json:"rulesVersion"`
}

// analysisItem is one analysis as the app reads it. Response, detection and
// usage are present where the route says so; the light list leaves them out.
type analysisItem struct {
	ID           string          `json:"id"`
	Kind         string          `json:"kind"`
	Status       string          `json:"status"`
	Stale        bool            `json:"stale"`
	SessionUUID  *string         `json:"sessionUuid"`
	ExerciseUUID *string         `json:"exerciseUuid"`
	Model        *string         `json:"model"`
	CreatedAt    string          `json:"createdAt"`
	FinishedAt   *string         `json:"finishedAt"`
	Error        *analysisError  `json:"error"`
	Response     json.RawMessage `json:"response,omitempty"`
	Detection    json.RawMessage `json:"detection,omitempty"`
	Usage        *usageDTO       `json:"usage,omitempty"`
	Proposals    *[]proposalDTO  `json:"proposals,omitempty"`
}

func rfc3339(t time.Time) string { return t.UTC().Format(time.RFC3339) }

func toItem(a store.AnalysisRow, full bool) analysisItem {
	it := analysisItem{
		ID: a.ID, Kind: a.Kind, Status: a.Status, Stale: a.Stale, SessionUUID: a.SessionUUID, ExerciseUUID: a.ExerciseUUID,
		Model: a.Model, CreatedAt: rfc3339(a.CreatedAt),
	}
	if a.FinishedAt != nil {
		f := rfc3339(*a.FinishedAt)
		it.FinishedAt = &f
	}
	if a.ErrorCode != nil {
		msg := coach.Message(*a.ErrorCode)
		if a.ErrorMessage != nil {
			msg = *a.ErrorMessage
		}
		it.Error = &analysisError{Code: *a.ErrorCode, Message: msg}
	}
	if full {
		it.Response, it.Detection = a.Response, a.Detection
		if len(it.Response) == 0 {
			it.Response = json.RawMessage("null")
		}
		if len(it.Detection) == 0 {
			it.Detection = json.RawMessage("null")
		}
	}
	return it
}

// withUsage adds the usage block and the proposals of the analysis.
func withUsage(it analysisItem, a store.AnalysisRow, proposals []store.ProposalRow) analysisItem {
	var req struct {
		PromptVersion *string `json:"promptVersion"`
	}
	_ = json.Unmarshal(a.Request, &req)
	it.Usage = &usageDTO{
		PromptTokens: a.PromptTokens, CompletionTokens: a.CompletionTk, CostUSD: a.CostUSD,
		Model: a.Model, PromptVersion: req.PromptVersion, RulesVersion: a.RulesVersion,
	}
	list := toProposalDTOs(proposals)
	it.Proposals = &list
	return it
}

// GET /v1/analyses?session=&kind=&exercise=&limit=
func (s *Server) handleListAnalyses(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	q := r.URL.Query()
	f := store.AnalysisFilter{SessionUUID: q.Get("session"), Kind: q.Get("kind"), ExerciseUUID: q.Get("exercise")}
	switch f.Kind {
	case "", "session", "explain_exercise", "propose_swap", "propose_split":
	default:
		validationFailed(w, "kind inválido.")
		return
	}
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 100 {
			validationFailed(w, "limit deve estar entre 1 e 100.")
			return
		}
		f.Limit = n
	}
	full := f.SessionUUID != "" || f.ExerciseUUID != "" || strings.HasPrefix(f.Kind, "propose_")
	if full {
		s.expireProposals(r.Context(), p.UserID)
	}
	rows, err := s.store.ListAnalyses(r.Context(), p.UserID, f)
	if err != nil {
		s.fail(w, "list analyses", err)
		return
	}
	var byAnalysis map[string][]store.ProposalRow
	if full {
		ids := make([]string, len(rows))
		for i, a := range rows {
			ids[i] = a.ID
		}
		if byAnalysis, err = s.store.ProposalsForAnalyses(r.Context(), p.UserID, ids); err != nil {
			s.fail(w, "list analyses proposals", err)
			return
		}
	}
	items := make([]analysisItem, 0, len(rows))
	for _, a := range rows {
		it := toItem(a, full)
		if full {
			it = withUsage(it, a, byAnalysis[a.ID])
		}
		items = append(items, it)
	}
	out := map[string]any{"analyses": items}
	if f.SessionUUID != "" {
		// The pending proposals of the person: what the session screen offers next.
		pending, err := s.store.ListProposals(r.Context(), p.UserID, "pending")
		if err != nil {
			s.fail(w, "list analyses proposals", err)
			return
		}
		out["proposals"] = toProposalDTOs(pending)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleGetAnalysis(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	s.expireProposals(r.Context(), p.UserID)
	a, err := s.store.GetAnalysis(r.Context(), p.UserID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "get analysis", err)
		return
	}
	props, err := s.store.ProposalsForAnalyses(r.Context(), p.UserID, []string{a.ID})
	if err != nil {
		s.fail(w, "get analysis proposals", err)
		return
	}
	writeJSON(w, http.StatusOK, withUsage(toItem(a, true), a, props[a.ID]))
}

// GET /v1/analyses/{id}/context returns exactly what was sent to the model.
func (s *Server) handleAnalysisContext(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	a, err := s.store.GetAnalysis(r.Context(), p.UserID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "get analysis context", err)
		return
	}
	if len(a.Context) == 0 {
		writeError(w, http.StatusNotFound, codeNotFound, "Esta análise ainda não enviou dados à IA.", 0)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(append([]byte(a.Context), '\n'))
}

// exerciseDetection runs the rules for one exercise now.
func (s *Server) exerciseDetection(ctx context.Context, userID, exerciseUUID, name string) (detect.Output, int, error) {
	years, err := s.trainingYears(ctx, userID)
	if err != nil {
		return detect.Output{}, 0, err
	}
	now := s.now()
	rows, err := s.store.Exposures(ctx, userID, exerciseUUID, sinceDate(now))
	if err != nil {
		return detect.Output{}, 0, err
	}
	res := detect.Result{ExerciseUUID: exerciseUUID, Name: name, State: detect.StateInsufficient, Evidence: []detect.Evidence{}, EffortSignals: detect.EffortSignals{Flags: []string{}}}
	if len(rows) > 0 {
		res = detect.Analyze(detectInput(rows, now, years))
	}
	return detect.Output{RulesVersion: detect.RulesVersion, Exercises: []detect.Result{res}}, len(rows), nil
}

func (s *Server) handleRetryAnalysis(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	ctx := r.Context()
	a, err := s.store.GetAnalysis(ctx, p.UserID, r.PathValue("id"))
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "retry analysis", err)
		return
	}
	var det []byte
	switch {
	case a.Status == "queued" || a.Status == "running":
		det = a.Detection // left alone
	case a.Kind == "session" && a.SessionUUID != nil:
		det, err = s.detectSession(ctx, p.UserID, *a.SessionUUID)
	case a.Kind == "explain_exercise" && a.ExerciseUUID != nil:
		var name string
		if name, _, err = s.store.ExerciseName(ctx, p.UserID, *a.ExerciseUUID); err == nil {
			var out detect.Output
			if out, _, err = s.exerciseDetection(ctx, p.UserID, *a.ExerciseUUID, name); err == nil {
				det, err = json.Marshal(out)
			}
		}
	case (a.Kind == "propose_swap" || a.Kind == "propose_split") && a.Status != "done":
		det = a.Detection // the request is in request_json; only a failed proposal is redone
	default:
		validationFailed(w, "Esta análise não pode ser refeita.")
		return
	}
	if err != nil {
		s.fail(w, "retry analysis detect", err)
		return
	}
	got, err := s.store.PrepareRetry(ctx, p.UserID, a.ID, det, detect.RulesVersion, s.now())
	if errors.Is(err, store.ErrNotRetryable) {
		validationFailed(w, "A análise já está pronta e atualizada.")
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "retry analysis", err)
		return
	}
	if got.Status == "queued" {
		s.wake()
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"analysisId": got.ID, "status": got.Status, "stale": got.Stale})
}

// explainWindowDays is how far back an exercise must have been trained to be explained.
const explainWindowDays = detect.HorizonDays

func (s *Server) handleExplainExercise(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	var in struct {
		ExerciseUUID string `json:"exerciseUuid"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.ExerciseUUID == "" {
		validationFailed(w, "exerciseUuid é obrigatório.")
		return
	}
	ctx := r.Context()
	name, modality, err := s.store.ExerciseName(ctx, p.UserID, in.ExerciseUUID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && modality != "musculacao") {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "explain exercise", err)
		return
	}
	out, exposures, err := s.exerciseDetection(ctx, p.UserID, in.ExerciseUUID, name)
	if err != nil {
		s.fail(w, "explain exercise detect", err)
		return
	}
	if exposures == 0 {
		validationFailed(w, "Este exercício não teve treino nos últimos "+strconv.Itoa(explainWindowDays)+" dias.")
		return
	}
	det, err := json.Marshal(out)
	if err != nil {
		s.fail(w, "explain exercise", err)
		return
	}
	a, _, err := s.store.CreateExplainAnalysis(ctx, p.UserID, in.ExerciseUUID, det, detect.RulesVersion, s.now())
	if err != nil {
		s.fail(w, "explain exercise", err)
		return
	}
	if a.Status == "queued" {
		s.wake()
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"analysisId": a.ID, "status": a.Status})
}
