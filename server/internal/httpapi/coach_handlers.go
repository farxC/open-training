package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/ingest"
	"github.com/farxC/open-training/server/internal/store"
)

// bootstrapDeadline is how long a bootstrap upload and its processing may
// take. The server-wide ReadTimeout (15 s) is too short for a 25 MB body on a
// phone connection, so this route extends it (review S3).
const bootstrapDeadline = 3 * time.Minute

// catalogFor builds the catalog lookup used to validate sessions: exercises
// sent in the same request win over the stored ones.
func catalogFor(stored map[string]store.CatalogEntry, sent []ingest.Exercise) func(string) (ingest.Config, []ingest.MuscleGroup, bool) {
	byUUID := make(map[string]*ingest.Exercise, len(sent))
	for i := range sent {
		byUUID[sent[i].UUID] = &sent[i]
	}
	return func(u string) (ingest.Config, []ingest.MuscleGroup, bool) {
		if e, ok := byUUID[u]; ok {
			return e.Config, e.MuscleGroups, true
		}
		if e, ok := stored[u]; ok {
			return e.Config, e.MuscleGroups, true
		}
		return ingest.Config{}, nil, false
	}
}

func (s *Server) fail(w http.ResponseWriter, what string, err error) {
	if ingest.IsValidation(err) {
		validationFailed(w, err.Error())
		return
	}
	s.log.Error(what, slog.String("error", err.Error()))
	internalError(w)
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(bootstrapDeadline)) // not supported by every ResponseWriter (tests)
	var in ingest.Payload
	if !readJSONLenient(w, r, &in) {
		return
	}
	_ = rc.SetWriteDeadline(time.Now().Add(bootstrapDeadline))
	if err := ingest.NormalizePayload(&in); err != nil {
		s.fail(w, "bootstrap", err)
		return
	}
	stored, err := s.store.CatalogMap(r.Context(), p.UserID)
	if err != nil {
		s.fail(w, "bootstrap catalog", err)
		return
	}
	cat := catalogFor(stored, in.Exercises)
	seen := make(map[string]bool, len(in.Sessions))
	for i := range in.Sessions {
		if err := ingest.NormalizeSession(&in.Sessions[i], cat); err != nil {
			s.fail(w, "bootstrap session", err)
			return
		}
		if seen[in.Sessions[i].UUID] {
			validationFailed(w, "Sessão repetida: "+in.Sessions[i].UUID+".")
			return
		}
		seen[in.Sessions[i].UUID] = true
	}
	res, err := s.store.Bootstrap(r.Context(), p.UserID, &in, s.now())
	if err != nil {
		s.fail(w, "bootstrap", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"exercises": res.Exercises, "sessions": res.Sessions, "splits": res.Splits})
}

func (s *Server) handlePutCatalog(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	var in struct {
		Exercises []ingest.Exercise `json:"exercises"`
	}
	if !readJSONLenient(w, r, &in) {
		return
	}
	if len(in.Exercises) > ingest.MaxExercises {
		validationFailed(w, "Exercícios demais.")
		return
	}
	if err := ingest.NormalizeExercises(in.Exercises); err != nil {
		s.fail(w, "put catalog", err)
		return
	}
	if err := s.store.PutCatalog(r.Context(), p.UserID, in.Exercises, s.now()); err != nil {
		s.fail(w, "put catalog", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"exercises": len(in.Exercises)})
}

func (s *Server) handlePutRoutine(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	var in struct {
		Splits []ingest.Split `json:"splits"`
	}
	if !readJSONLenient(w, r, &in) {
		return
	}
	if len(in.Splits) > ingest.MaxSplits {
		validationFailed(w, "Splits demais.")
		return
	}
	seen := map[string]bool{}
	for i := range in.Splits {
		if err := ingest.NormalizeSplit(&in.Splits[i]); err != nil {
			s.fail(w, "put routine", err)
			return
		}
		if seen[in.Splits[i].UUID] {
			validationFailed(w, "Split repetido: "+in.Splits[i].UUID+".")
			return
		}
		seen[in.Splits[i].UUID] = true
	}
	if err := s.store.PutRoutine(r.Context(), p.UserID, in.Splits, s.now()); err != nil {
		s.fail(w, "put routine", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"splits": len(in.Splits)})
}

// readSessionRequest decodes POST /v1/sessions. The envelope, routineRef and
// checkin are strict: a misspelt check-in field (sessionRpe vs session_rpe)
// would otherwise vanish silently and the AI would never see the check-in
// (review D3). The session and exercises reuse the app's export types and stay
// lenient, as those grow with the app.
func readSessionRequest(w http.ResponseWriter, r *http.Request) (*ingest.SessionRequest, bool) {
	var raw struct {
		Session    json.RawMessage `json:"session"`
		Exercises  json.RawMessage `json:"exercises"`
		RoutineRef json.RawMessage `json:"routineRef"`
		Checkin    json.RawMessage `json:"checkin"`
		Analyze    bool            `json:"analyze"`
	}
	if !readJSON(w, r, &raw) {
		return nil, false
	}
	in := &ingest.SessionRequest{Analyze: raw.Analyze}
	bad := func(where string, err error) (*ingest.SessionRequest, bool) {
		msg := "JSON inválido em " + where + "."
		if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			msg = "Campo desconhecido em " + where + ": " + strings.Trim(field, `"`) + "."
		} else if te := new(json.UnmarshalTypeError); errors.As(err, &te) {
			msg = "Campo com tipo inválido em " + where + ": " + te.Field + "."
		}
		writeError(w, http.StatusBadRequest, codeBadRequest, msg, 0)
		return nil, false
	}
	if err := json.Unmarshal(raw.Session, &in.Session); err != nil || len(raw.Session) == 0 {
		return bad("session", errors.New("ausente ou inválido"))
	}
	if len(raw.Exercises) > 0 {
		if err := json.Unmarshal(raw.Exercises, &in.Exercises); err != nil {
			return bad("exercises", err)
		}
	}
	if err := decodeStrict(raw.RoutineRef, &in.RoutineRef); err != nil {
		return bad("routineRef", err)
	}
	if err := decodeStrict(raw.Checkin, &in.Checkin); err != nil {
		return bad("checkin", err)
	}
	return in, true
}

func decodeStrict(raw json.RawMessage, dst any) error {
	if len(raw) == 0 {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

type analysisDTO struct {
	ID        string          `json:"id"`
	Status    string          `json:"status"`
	Stale     bool            `json:"stale"`
	Detection json.RawMessage `json:"detection"`
}

func toAnalysisDTO(a *store.Analysis) *analysisDTO {
	if a == nil {
		return nil
	}
	d := &analysisDTO{ID: a.ID, Status: a.Status, Stale: a.Stale, Detection: a.Detection}
	if len(d.Detection) == 0 {
		d.Detection = json.RawMessage("null")
	}
	return d
}

func (s *Server) handlePostSession(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	in, ok := readSessionRequest(w, r)
	if !ok {
		return
	}
	stored, err := s.store.CatalogMap(r.Context(), p.UserID)
	if err != nil {
		s.fail(w, "post session catalog", err)
		return
	}
	if err := ingest.NormalizeSessionRequest(in, catalogFor(stored, nil)); err != nil {
		s.fail(w, "post session", err)
		return
	}
	ctx := r.Context()
	outcome, err := s.store.PutSession(ctx, p.UserID, in, s.now())
	if err != nil {
		s.fail(w, "post session", err)
		return
	}
	uuid := in.Session.UUID
	wantAnalysis := in.Analyze && in.Session.Modality == "musculacao"

	var analysis *store.Analysis
	if outcome != store.SessionCreated {
		if analysis, err = s.store.LatestSessionAnalysis(ctx, p.UserID, uuid); err != nil {
			s.fail(w, "post session analysis", err)
			return
		}
	}
	// New session, or one re-sent unchanged that still has no analysis: run
	// the rules now. A changed session is never re-analysed on its own.
	status := http.StatusOK
	if outcome == store.SessionCreated || (outcome == store.SessionUnchanged && analysis == nil) {
		if outcome == store.SessionCreated {
			status = http.StatusCreated
		}
		if wantAnalysis {
			det, err := s.detectSession(ctx, p.UserID, uuid)
			if err != nil {
				s.fail(w, "post session detect", err)
				return
			}
			a, _, err := s.store.CreateSessionAnalysis(ctx, p.UserID, uuid, det, detect.RulesVersion, s.now())
			if err != nil {
				s.fail(w, "post session analysis", err)
				return
			}
			analysis = &a
			if outcome == store.SessionCreated {
				status = http.StatusAccepted
			}
		}
	}
	writeJSON(w, status, map[string]any{"sessionUuid": uuid, "analysis": toAnalysisDTO(analysis)})
}

// detectSession runs the rules for every strength exercise of a stored
// session and returns the detection JSON (analyses.detection_json).
func (s *Server) detectSession(ctx context.Context, userID, sessionUUID string) ([]byte, error) {
	uuids, err := s.store.SessionExerciseUUIDs(ctx, userID, sessionUUID)
	if err != nil {
		return nil, err
	}
	years, err := s.trainingYears(ctx, userID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	out := detect.Output{RulesVersion: detect.RulesVersion, Exercises: []detect.Result{}}
	for _, u := range uuids {
		rows, err := s.store.Exposures(ctx, userID, u, sinceDate(now))
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			continue // not a strength exercise
		}
		out.Exercises = append(out.Exercises, detect.Analyze(detectInput(rows, now, years)))
	}
	return json.Marshal(out)
}

func sinceDate(now time.Time) string {
	return now.AddDate(0, 0, -(detect.HorizonDays + 1)).UTC().Format("2006-01-02")
}

// trainingYears derives the years of training from user_settings, if set.
func (s *Server) trainingYears(ctx context.Context, userID string) (*float64, error) {
	st, err := s.store.GetSettings(ctx, userID)
	if err != nil || st.TrainingStartDate == nil {
		return nil, err
	}
	start, err := time.Parse("2006-01-02", *st.TrainingStartDate)
	if err != nil {
		return nil, nil
	}
	y := s.now().Sub(start).Hours() / 24 / 365.25
	return &y, nil
}

// detectInput turns the stored exposures of one exercise into the engine's
// input. The load mode comes from the config snapshot of the latest session.
func detectInput(rows []store.ExposureRow, now time.Time, years *float64) detect.Input {
	in := detect.Input{ExerciseUUID: rows[0].ExerciseUUID, Name: rows[0].Name, Now: now, TrainingYears: years}
	var last ingest.Config
	for _, r := range rows {
		// The snapshot was written by this server (normalised on ingest), so a
		// decode error cannot happen; if it did, the previous value is kept.
		_ = json.Unmarshal([]byte(r.ConfigJSON), &last)
		date := now
		if d, err := time.Parse("2006-01-02", r.Date[:10]); err == nil {
			date = d
		}
		sets := make([]detect.Set, len(r.Sets))
		for i, st := range r.Sets {
			sets[i] = detect.Set{WeightKg: st.WeightKg, Reps: st.Reps, RPE: st.RPE, RIR: st.RIR, Failure: st.Failure}
		}
		in.Sessions = append(in.Sessions, detect.Session{Date: date, Order: r.Order, ConfigKey: r.ConfigJSON, Sets: sets})
	}
	if last.LoadMode != nil {
		in.LoadMode = *last.LoadMode
	}
	in.UsesBodyweight = last.UsesBodyweight == 1
	return in
}

func (s *Server) handleExerciseStatus(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	u := r.PathValue("uuid")
	name, _, err := s.store.ExerciseName(r.Context(), p.UserID, u)
	if errors.Is(err, store.ErrNotFound) {
		notFound(w)
		return
	}
	if err != nil {
		s.fail(w, "exercise status", err)
		return
	}
	years, err := s.trainingYears(r.Context(), p.UserID)
	if err != nil {
		s.fail(w, "exercise status", err)
		return
	}
	rows, err := s.store.Exposures(r.Context(), p.UserID, u, sinceDate(s.now()))
	if err != nil {
		s.fail(w, "exercise status", err)
		return
	}
	res := detect.Result{ExerciseUUID: u, Name: name, State: detect.StateInsufficient, Evidence: []detect.Evidence{}, EffortSignals: detect.EffortSignals{Flags: []string{}}}
	if len(rows) > 0 {
		res = detect.Analyze(detectInput(rows, s.now(), years))
	}
	writeJSON(w, http.StatusOK, detect.Output{RulesVersion: detect.RulesVersion, Exercises: []detect.Result{res}})
}

type exerciseStatusDTO struct {
	ExerciseUUID  string            `json:"exerciseUuid"`
	Name          string            `json:"name"`
	State         string            `json:"state"`
	Severity      string            `json:"severity,omitempty"`
	DefaultAction string            `json:"defaultAction,omitempty"`
	LastDate      string            `json:"lastDate"`
	Evidence      []detect.Evidence `json:"evidence"`
	Deltas        detect.Deltas     `json:"deltas"`
	ConfigChanged bool              `json:"configChanged"`
	Flags         []string          `json:"flags"`
}

// summaryEvidence is how many of the latest exposures the batch route shows.
const summaryEvidence = 3

func (s *Server) handleExercisesStatus(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	years, err := s.trainingYears(r.Context(), p.UserID)
	if err != nil {
		s.fail(w, "exercises status", err)
		return
	}
	now := s.now()
	rows, err := s.store.Exposures(r.Context(), p.UserID, "", sinceDate(now))
	if err != nil {
		s.fail(w, "exercises status", err)
		return
	}
	by := map[string][]store.ExposureRow{}
	for _, row := range rows {
		by[row.ExerciseUUID] = append(by[row.ExerciseUUID], row)
	}
	out := []exerciseStatusDTO{}
	for _, list := range by {
		res := detect.Analyze(detectInput(list, now, years))
		if res.Window.To == "" {
			continue // no strength exposure in the last 42 days
		}
		ev := res.Evidence
		if len(ev) > summaryEvidence {
			ev = ev[len(ev)-summaryEvidence:]
		}
		out = append(out, exerciseStatusDTO{
			ExerciseUUID: res.ExerciseUUID, Name: res.Name, State: res.State, Severity: res.Severity,
			DefaultAction: res.DefaultAction, LastDate: res.Window.To, Evidence: ev, Deltas: res.Deltas,
			ConfigChanged: res.Window.ConfigChanged, Flags: res.EffortSignals.Flags,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].LastDate != out[j].LastDate {
			return out[i].LastDate > out[j].LastDate
		}
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].ExerciseUUID < out[j].ExerciseUUID
	})
	writeJSON(w, http.StatusOK, out)
}
