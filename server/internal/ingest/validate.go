package ingest

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// ValidationError carries a user-facing message (answered as 422).
type ValidationError struct{ Msg string }

func (e *ValidationError) Error() string { return e.Msg }

func bad(format string, a ...any) error { return &ValidationError{Msg: fmt.Sprintf(format, a...)} }

// IsValidation reports whether err is a ValidationError.
func IsValidation(err error) bool {
	var v *ValidationError
	return errors.As(err, &v)
}

// Size limits; the HTTP body limit is the first line of defence, these keep
// the per-row work bounded.
const (
	MaxExercises      = 5000
	MaxSessions       = 50000
	MaxSetsPerSession = 2000
	MaxSplits         = 200
	MaxUnitsPerSplit  = 60
	MaxUnitExercises  = 100
	maxText           = 2000
	maxName           = 200
)

var (
	uuidRe       = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	modalities   = map[string]bool{"musculacao": true, "corrida": true, "ciclismo": true, "natacao": true, "caminhada": true}
	splitModes   = map[string]bool{"cyclic": true, "weekly": true}
	loadModes    = map[string]bool{"total": true, "added": true, "assisted": true}
	muscleGroups = map[string]bool{"chest": true, "back": true, "traps": true, "shoulders": true, "biceps": true, "triceps": true,
		"legs": true, "femoral": true, "glutes": true, "calves": true, "adductor": true, "core": true, "cardio": true, "full_body": true}
)

// Modality is musculacao, corrida, ciclismo, natacao or caminhada.
func ValidModality(m string) bool { return modalities[m] }

func checkUUID(what, v string) error {
	if !uuidRe.MatchString(v) {
		return bad("%s: uuid inválido (use 1 a 64 letras, números, - ou _).", what)
	}
	return nil
}

func checkText(what string, v string, max int) error {
	if utf8.RuneCountInString(v) > max {
		return bad("%s: no máximo %d caracteres.", what, max)
	}
	return nil
}

func checkOptText(what string, v *string, max int) error {
	if v == nil {
		return nil
	}
	return checkText(what, *v, max)
}

func finite(what string, v float64, lo, hi float64) error {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < lo || v > hi {
		return bad("%s: valor fora do intervalo (%g a %g).", what, lo, hi)
	}
	return nil
}

func optFinite(what string, v *float64, lo, hi float64) error {
	if v == nil {
		return nil
	}
	return finite(what, *v, lo, hi)
}

// NormalizeExercise fills defaults of older export versions and validates.
func NormalizeExercise(e *Exercise) error {
	if err := checkUUID("exercício", e.UUID); err != nil {
		return err
	}
	e.Name = strings.TrimSpace(e.Name)
	if e.Name == "" {
		return bad("exercício %s: nome vazio.", e.UUID)
	}
	if err := checkText("exercício "+e.UUID+" nome", e.Name, maxName); err != nil {
		return err
	}
	if e.Modality == "" {
		e.Modality = "musculacao"
	}
	if !modalities[e.Modality] {
		return bad("exercício %s: modality inválida.", e.UUID)
	}
	for _, f := range []struct {
		n, v string
	}{{"equipment", e.Equipment}, {"type", e.Type}} {
		if err := checkText("exercício "+e.UUID+" "+f.n, f.v, 40); err != nil {
			return err
		}
	}
	if e.ParentExerciseUUID != nil {
		if err := checkUUID("exercício "+e.UUID+" parent_exercise_uuid", *e.ParentExerciseUUID); err != nil {
			return err
		}
	}
	if e.MuscleGroups == nil {
		e.MuscleGroups = []MuscleGroup{}
	}
	if err := checkMuscleGroups(e.UUID, e.MuscleGroups); err != nil {
		return err
	}
	return checkConfig(e.UUID, &e.Config)
}

func checkMuscleGroups(who string, mg []MuscleGroup) error {
	if len(mg) > 20 {
		return bad("%s: grupos musculares demais.", who)
	}
	for _, g := range mg {
		if !muscleGroups[g.MuscleGroup] {
			return bad("%s: muscle_group desconhecido %q.", who, g.MuscleGroup)
		}
		if err := finite(who+" counting_factor", g.CountingFactor, 0, 10); err != nil {
			return err
		}
	}
	return nil
}

func checkConfig(who string, c *Config) error {
	if c.LoadMode != nil && !loadModes[*c.LoadMode] {
		return bad("%s: load_mode inválido %q.", who, *c.LoadMode)
	}
	for n, v := range map[string]*string{"pulley_type": c.PulleyType, "grip_type": c.GripType, "grip_width": c.GripWidth} {
		if err := checkOptText(who+" "+n, v, 40); err != nil {
			return err
		}
	}
	for n, v := range map[string]string{"resistance_curve": c.ResistanceCurve, "load_type": c.LoadType, "laterality": c.Laterality, "rom": c.ROM} {
		if err := checkText(who+" "+n, v, 40); err != nil {
			return err
		}
	}
	return optFinite(who+" bench_angle_degrees", c.BenchAngleDegrees, -90, 180)
}

// NormalizeSession validates a session and fills what older exports omit:
// the exercise snapshots (derived from the sets in order of first appearance,
// with the catalog config given by cfg) when "exercises" is absent.
func NormalizeSession(s *Session, catalog func(uuid string) (Config, []MuscleGroup, bool)) error {
	if err := checkUUID("sessão", s.UUID); err != nil {
		return err
	}
	if len(s.Date) < 10 {
		return bad("sessão %s: date deve começar com AAAA-MM-DD.", s.UUID)
	}
	if _, err := time.Parse("2006-01-02", s.Date[:10]); err != nil {
		return bad("sessão %s: date deve começar com AAAA-MM-DD.", s.UUID)
	}
	if err := checkText("sessão "+s.UUID+" date", s.Date, 40); err != nil {
		return err
	}
	if s.Modality == "" {
		s.Modality = "musculacao"
	}
	if !modalities[s.Modality] {
		return bad("sessão %s: modality inválida.", s.UUID)
	}
	for n, v := range map[string]*string{"name": s.Name, "notes": s.Notes} {
		if err := checkOptText("sessão "+s.UUID+" "+n, v, maxText); err != nil {
			return err
		}
	}
	for n, v := range map[string]*string{"start_time": s.StartTime, "end_time": s.EndTime} {
		if err := checkOptText("sessão "+s.UUID+" "+n, v, 40); err != nil {
			return err
		}
	}
	if err := optFinite("sessão "+s.UUID+" duration_seconds", s.DurationSeconds, 0, 7*24*3600); err != nil {
		return err
	}
	if s.Sets == nil {
		s.Sets = []Set{}
	}
	if len(s.Sets) > MaxSetsPerSession {
		return bad("sessão %s: séries demais (máximo %d).", s.UUID, MaxSetsPerSession)
	}
	type key struct {
		ex string
		n  int
	}
	seen := map[key]bool{}
	var order []string
	inOrder := map[string]bool{}
	for i := range s.Sets {
		st := &s.Sets[i]
		who := fmt.Sprintf("sessão %s série %d", s.UUID, i+1)
		if err := checkUUID(who+" exercise_uuid", st.ExerciseUUID); err != nil {
			return err
		}
		if st.SetNumber < 1 || st.SetNumber > 10000 {
			return bad("%s: set_number inválido.", who)
		}
		if seen[key{st.ExerciseUUID, st.SetNumber}] {
			return bad("%s: set_number %d repetido no exercício %s.", who, st.SetNumber, st.ExerciseUUID)
		}
		seen[key{st.ExerciseUUID, st.SetNumber}] = true
		if st.Reps < 0 || st.Reps > 10000 {
			return bad("%s: reps fora do intervalo (0 a 10000).", who)
		}
		for _, c := range []struct {
			n      string
			v      *float64
			lo, hi float64
		}{
			{"rpe", st.RPE, 0, 10}, {"rir", st.RIR, 0, 10}, {"distance_km", st.DistanceKm, 0, 100000},
			{"duration_sec", st.DurationSec, 0, 7 * 24 * 3600}, {"pace_sec", st.PaceSec, 0, 100000},
		} {
			if err := optFinite(who+" "+c.n, c.v, c.lo, c.hi); err != nil {
				return err
			}
		}
		if err := finite(who+" weight_kg", st.WeightKg, 0, 5000); err != nil {
			return err
		}
		if err := checkOptText(who+" notes", st.Notes, maxText); err != nil {
			return err
		}
		if !inOrder[st.ExerciseUUID] {
			inOrder[st.ExerciseUUID] = true
			order = append(order, st.ExerciseUUID)
		}
	}
	if len(s.Exercises) > 200 {
		return bad("sessão %s: exercícios demais.", s.UUID)
	}
	have := map[string]bool{}
	for i := range s.Exercises {
		se := &s.Exercises[i]
		if err := checkUUID("sessão "+s.UUID+" exercício", se.ExerciseUUID); err != nil {
			return err
		}
		if have[se.ExerciseUUID] {
			return bad("sessão %s: exercício %s repetido em exercises.", s.UUID, se.ExerciseUUID)
		}
		have[se.ExerciseUUID] = true
		if se.Order < 0 || se.Order > 1000 {
			return bad("sessão %s: order inválido.", s.UUID)
		}
		if se.MuscleGroups == nil {
			se.MuscleGroups = []MuscleGroup{}
		}
		if err := checkMuscleGroups("sessão "+s.UUID+" "+se.ExerciseUUID, se.MuscleGroups); err != nil {
			return err
		}
		if err := checkConfig("sessão "+s.UUID+" "+se.ExerciseUUID, &se.Config); err != nil {
			return err
		}
	}
	// Every exercise with sets needs a snapshot; derive the missing ones.
	for _, ex := range order {
		if have[ex] {
			continue
		}
		cfg, mg, ok := catalog(ex)
		if !ok {
			return bad("sessão %s: exercício %s não existe no catálogo enviado.", s.UUID, ex)
		}
		s.Exercises = append(s.Exercises, SessionExercise{ExerciseUUID: ex, Order: len(s.Exercises), Config: cfg, MuscleGroups: mg})
	}
	for _, se := range s.Exercises {
		if _, _, ok := catalog(se.ExerciseUUID); !ok {
			return bad("sessão %s: exercício %s não existe no catálogo enviado.", s.UUID, se.ExerciseUUID)
		}
	}
	return nil
}

// NormalizeCheckin validates the check-in ranges.
func NormalizeCheckin(c *Checkin) error {
	if c == nil {
		return nil
	}
	rng := func(n string, v *int, lo, hi int) error {
		if v != nil && (*v < lo || *v > hi) {
			return bad("checkin.%s deve estar entre %d e %d.", n, lo, hi)
		}
		return nil
	}
	if err := rng("sessionRpe", c.SessionRPE, 1, 10); err != nil {
		return err
	}
	for n, v := range map[string]*int{"sleep": c.Sleep, "readiness": c.Readiness, "soreness": c.Soreness, "stress": c.Stress} {
		if err := rng(n, v, 1, 5); err != nil {
			return err
		}
	}
	c.PainRegion = trimOpt(c.PainRegion)
	c.PainText = trimOpt(c.PainText)
	c.Notes = trimOpt(c.Notes)
	if err := checkOptText("checkin.painRegion", c.PainRegion, 60); err != nil {
		return err
	}
	if err := checkOptText("checkin.painText", c.PainText, 280); err != nil {
		return err
	}
	if err := checkOptText("checkin.notes", c.Notes, 500); err != nil {
		return err
	}
	for _, v := range []*string{c.PainRegion, c.PainText, c.Notes} {
		if v != nil && strings.IndexFunc(*v, func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\t' }) >= 0 {
			return bad("checkin: texto com caracteres de controle.")
		}
	}
	return nil
}

func trimOpt(s *string) *string {
	if s == nil {
		return nil
	}
	t := strings.TrimSpace(*s)
	if t == "" {
		return nil
	}
	return &t
}

// NormalizeRoutineRef validates the optional split reference.
func NormalizeRoutineRef(r *RoutineRef) error {
	if r == nil {
		return nil
	}
	if err := checkUUID("routineRef.splitUuid", r.SplitUUID); err != nil {
		return err
	}
	if r.UnitOrdinal < 0 || r.UnitOrdinal > 1000 {
		return bad("routineRef.unitOrdinal inválido.")
	}
	return nil
}

// NormalizeSplit validates a routine split.
func NormalizeSplit(sp *Split) error {
	if err := checkUUID("split", sp.UUID); err != nil {
		return err
	}
	sp.Name = strings.TrimSpace(sp.Name)
	if sp.Name == "" {
		return bad("split %s: nome vazio.", sp.UUID)
	}
	if err := checkText("split "+sp.UUID+" nome", sp.Name, maxName); err != nil {
		return err
	}
	if sp.Mode == "" {
		sp.Mode = "cyclic"
	}
	if !splitModes[sp.Mode] {
		return bad("split %s: mode deve ser cyclic ou weekly.", sp.UUID)
	}
	if sp.Modality == "" {
		sp.Modality = "musculacao"
	}
	if !modalities[sp.Modality] {
		return bad("split %s: modality inválida.", sp.UUID)
	}
	if err := checkOptText("split "+sp.UUID+" anchor_date", sp.AnchorDate, 40); err != nil {
		return err
	}
	if sp.RestWeekdays == nil {
		sp.RestWeekdays = []int{}
	}
	for _, d := range sp.RestWeekdays {
		if d < 0 || d > 7 {
			return bad("split %s: rest_weekdays inválido.", sp.UUID)
		}
	}
	if sp.Units == nil {
		sp.Units = []Unit{}
	}
	if len(sp.Units) > MaxUnitsPerSplit {
		return bad("split %s: unidades demais.", sp.UUID)
	}
	for i := range sp.Units {
		u := &sp.Units[i]
		if err := checkText("split "+sp.UUID+" unidade", u.Label, maxName); err != nil {
			return err
		}
		if u.Exercises == nil {
			u.Exercises = []UnitExercise{}
		}
		if len(u.Exercises) > MaxUnitExercises {
			return bad("split %s: exercícios demais na unidade %d.", sp.UUID, u.Ordinal)
		}
		for _, ue := range u.Exercises {
			if err := checkUUID("split "+sp.UUID+" exercício", ue.ExerciseUUID); err != nil {
				return err
			}
			if ue.RunType != nil && *ue.RunType != "continuous" && *ue.RunType != "interval" {
				return bad("split %s: run_type inválido.", sp.UUID)
			}
		}
	}
	return nil
}

// NormalizePayload validates a full export.
func NormalizePayload(p *Payload) error {
	if p.ExportFormatVersion < MinExportFormat || p.ExportFormatVersion > CurrentExportFormat {
		return bad("Formato de exportação não suportado (versão %d). Aceitas: %d a %d.", p.ExportFormatVersion, MinExportFormat, CurrentExportFormat)
	}
	if len(p.Exercises) > MaxExercises {
		return bad("Exercícios demais (máximo %d).", MaxExercises)
	}
	if len(p.Sessions) > MaxSessions {
		return bad("Sessões demais (máximo %d).", MaxSessions)
	}
	if len(p.RoutineSplits) > MaxSplits {
		return bad("Splits demais (máximo %d).", MaxSplits)
	}
	if err := NormalizeExercises(p.Exercises); err != nil {
		return err
	}
	seenSplit := map[string]bool{}
	for i := range p.RoutineSplits {
		if err := NormalizeSplit(&p.RoutineSplits[i]); err != nil {
			return err
		}
		if seenSplit[p.RoutineSplits[i].UUID] {
			return bad("split %s repetido.", p.RoutineSplits[i].UUID)
		}
		seenSplit[p.RoutineSplits[i].UUID] = true
	}
	return nil
}

// NormalizeExercises validates a catalog and rejects repeated uuids.
func NormalizeExercises(list []Exercise) error {
	seen := map[string]bool{}
	for i := range list {
		if err := NormalizeExercise(&list[i]); err != nil {
			return err
		}
		if seen[list[i].UUID] {
			return bad("exercício %s repetido.", list[i].UUID)
		}
		seen[list[i].UUID] = true
	}
	return nil
}

// NormalizeSessionRequest validates a POST /v1/sessions body. known tells
// whether an exercise uuid already exists in the user's catalog.
func NormalizeSessionRequest(r *SessionRequest, known func(uuid string) (Config, []MuscleGroup, bool)) error {
	if len(r.Exercises) > 200 {
		return bad("exercises: exercícios demais.")
	}
	if err := NormalizeExercises(r.Exercises); err != nil {
		return err
	}
	sent := map[string]*Exercise{}
	for i := range r.Exercises {
		sent[r.Exercises[i].UUID] = &r.Exercises[i]
	}
	cat := func(u string) (Config, []MuscleGroup, bool) {
		if e, ok := sent[u]; ok {
			return e.Config, e.MuscleGroups, true
		}
		return known(u)
	}
	if err := NormalizeSession(&r.Session, cat); err != nil {
		return err
	}
	if err := NormalizeRoutineRef(r.RoutineRef); err != nil {
		return err
	}
	if err := NormalizeCheckin(r.Checkin); err != nil {
		return err
	}
	if r.Checkin.Empty() {
		r.Checkin = nil
	}
	return nil
}
