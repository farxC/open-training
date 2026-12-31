package coach

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"sort"
	"time"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/store"
)

const (
	// MaxContextTokens is the budget of the JSON context (design §11). The
	// estimate is bytes/3, which over-counts Portuguese a little on purpose.
	MaxContextTokens = 12000
	noteMaxRunes     = 280
	checkinDays      = 28
	lastWeekDays     = 7
	historyExposures = 8
	baselineMinN     = 3
)

// Context is the JSON the model reads. It carries no name, email, ids of the
// account or device: only what the analysis needs.
type Context struct {
	Athlete          Athlete         `json:"athlete"`
	CurrentSession   *CurrentSession `json:"currentSession,omitempty"`
	LastWeek         []WeekExercise  `json:"lastWeek,omitempty"`
	Detection        json.RawMessage `json:"detection"`
	Checkins         []CheckinCtx    `json:"checkins,omitempty"`
	WellnessBaseline *Baseline       `json:"wellnessBaseline,omitempty"`
	Routine          *RoutineCtx     `json:"routine,omitempty"`
	ExerciseHistory  []ExposureCtx   `json:"exerciseHistory,omitempty"`
	UserNotes        []Note          `json:"userNotes,omitempty"`
}

type Athlete struct {
	Age            *int     `json:"age,omitempty"`
	TrainingYears  *float64 `json:"trainingYears,omitempty"`
	Goal           *string  `json:"goal,omitempty"`
	DaysPerWeek    *int     `json:"daysPerWeek,omitempty"`
	SessionMinutes *int     `json:"sessionMinutes,omitempty"`
	Limitations    *string  `json:"limitations,omitempty"`
}

type CurrentSession struct {
	Date      string        `json:"date"`
	Unit      string        `json:"unit,omitempty"`
	Exercises []ExposureCtx `json:"exercises"`
}

type SetCtx struct {
	Reps     int      `json:"reps"`
	WeightKg float64  `json:"weightKg"`
	RPE      *float64 `json:"rpe,omitempty"`
	RIR      *float64 `json:"rir,omitempty"`
	Failure  bool     `json:"failure,omitempty"`
}

type ExposureCtx struct {
	UUID string   `json:"uuid,omitempty"`
	Name string   `json:"name,omitempty"`
	Date string   `json:"date,omitempty"`
	Sets []SetCtx `json:"sets"`
}

type WeekExercise struct {
	Date        string   `json:"date"`
	UUID        string   `json:"exerciseUuid"`
	Name        string   `json:"name"`
	TopLoad     float64  `json:"topLoad"`
	RepsAtTop   int      `json:"repsAtTop"`
	RirTop      *float64 `json:"rirTop"`
	FailureSets int      `json:"failureSets"`
	Sets        int      `json:"sets"`
	Effort      *float64 `json:"effort"`
}

type CheckinCtx struct {
	Date         string   `json:"date"`
	Current      bool     `json:"current,omitempty"`
	SessionRPE   *int     `json:"sessionRpe,omitempty"`
	Sleep        *int     `json:"sleep,omitempty"`
	Readiness    *int     `json:"readiness,omitempty"`
	Soreness     *int     `json:"soreness,omitempty"`
	Stress       *int     `json:"stress,omitempty"`
	Wellness     *int     `json:"wellnessScore,omitempty"`
	InternalLoad *float64 `json:"internalLoad,omitempty"`
	Pain         *Pain    `json:"pain,omitempty"`
}

type Pain struct {
	Region string `json:"region,omitempty"`
}

type Baseline struct {
	Mean float64 `json:"mean"`
	SD   float64 `json:"sd"`
	N    int     `json:"n"`
}

type RoutineCtx struct {
	Split string        `json:"split"`
	Units []RoutineUnit `json:"units"`
}

type RoutineUnit struct {
	Label     string            `json:"label"`
	Exercises []RoutineExercise `json:"exercises"`
}

type RoutineExercise struct {
	Name     string   `json:"name"`
	Sets     *int     `json:"sets,omitempty"`
	Reps     *int     `json:"reps,omitempty"`
	RepsMax  *int     `json:"repsMax,omitempty"`
	WeightKg *float64 `json:"weightKg,omitempty"`
}

// Note is free text written by the user. It reaches the model only as data
// inside the user message, never in the system prompt.
type Note struct {
	Date string `json:"date"`
	Kind string `json:"kind"` // session | checkin | pain
	Text string `json:"text"`
}

// Builder reads the user's data and assembles the context.
type Builder struct {
	Store *store.Store
	Now   func() time.Time
}

func dayOf(s string) string {
	if len(s) >= 10 {
		return s[:10]
	}
	return s
}

func clip(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n])
}

func setsCtx(in []store.SetRow) []SetCtx {
	out := make([]SetCtx, len(in))
	for i, s := range in {
		out[i] = SetCtx{Reps: s.Reps, WeightKg: s.WeightKg, RPE: s.RPE, RIR: s.RIR, Failure: s.Failure}
	}
	return out
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

// effortOf is the mean effort of the sets that have RPE or RIR (RPE, else 10-RIR).
func effortOf(sets []store.SetRow) *float64 {
	var sum float64
	var n int
	for _, s := range sets {
		switch {
		case s.RPE != nil:
			sum += *s.RPE
		case s.RIR != nil:
			sum += 10 - *s.RIR
		default:
			continue
		}
		n++
	}
	if n == 0 {
		return nil
	}
	v := round1(sum / float64(n))
	return &v
}

// topSet is the heaviest set (more reps on ties).
func topSet(sets []store.SetRow) (store.SetRow, bool) {
	if len(sets) == 0 {
		return store.SetRow{}, false
	}
	best := sets[0]
	for _, s := range sets[1:] {
		if s.WeightKg > best.WeightKg || (s.WeightKg == best.WeightKg && s.Reps > best.Reps) {
			best = s
		}
	}
	return best, true
}

func (b *Builder) athlete(ctx context.Context, userID string, now time.Time) (Athlete, store.Settings, error) {
	st, err := b.Store.GetSettings(ctx, userID)
	if err != nil {
		return Athlete{}, st, err
	}
	a := Athlete{Goal: st.Goal, DaysPerWeek: st.DaysPerWeek, SessionMinutes: st.SessionMinutes, Limitations: st.Limitations}
	if st.BirthYear != nil {
		age := now.Year() - *st.BirthYear
		a.Age = &age
	}
	if st.TrainingStartDate != nil {
		if start, err := time.Parse("2006-01-02", *st.TrainingStartDate); err == nil {
			y := round1(now.Sub(start).Hours() / 24 / 365.25)
			a.TrainingYears = &y
		}
	}
	return a, st, nil
}

func wellness(c store.CheckinRow) *int {
	if c.Sleep == nil || c.Readiness == nil || c.Soreness == nil || c.Stress == nil {
		return nil
	}
	v := *c.Sleep + *c.Readiness + *c.Soreness + *c.Stress
	return &v
}

func checkinCtx(c store.CheckinRow, current bool) CheckinCtx {
	out := CheckinCtx{
		Date: dayOf(c.Date), Current: current, SessionRPE: c.SessionRPE, Sleep: c.Sleep, Readiness: c.Readiness,
		Soreness: c.Soreness, Stress: c.Stress, Wellness: wellness(c),
	}
	if c.SessionRPE != nil && c.DurationSeconds != nil {
		v := round1(float64(*c.SessionRPE) * float64(*c.DurationSeconds) / 60)
		out.InternalLoad = &v
	}
	if c.PainRegion != nil {
		out.Pain = &Pain{Region: *c.PainRegion}
	}
	return out
}

func baseline(rows []store.CheckinRow, skip string) *Baseline {
	var xs []float64
	for _, c := range rows {
		if c.SessionUUID == skip {
			continue
		}
		if w := wellness(c); w != nil {
			xs = append(xs, float64(*w))
		}
	}
	if len(xs) < baselineMinN {
		return nil
	}
	var sum float64
	for _, x := range xs {
		sum += x
	}
	mean := sum / float64(len(xs))
	var sq float64
	for _, x := range xs {
		sq += (x - mean) * (x - mean)
	}
	return &Baseline{Mean: round1(mean), SD: round1(math.Sqrt(sq / float64(len(xs)))), N: len(xs)}
}

func notesOf(rows []store.CheckinRow, sessNotes map[string]string) []Note {
	var out []Note
	for d, t := range sessNotes {
		if t != "" {
			out = append(out, Note{Date: d, Kind: "session", Text: clip(t, noteMaxRunes)})
		}
	}
	for _, c := range rows {
		if c.Notes != nil && *c.Notes != "" {
			out = append(out, Note{Date: dayOf(c.Date), Kind: "checkin", Text: clip(*c.Notes, noteMaxRunes)})
		}
		if c.PainText != nil && *c.PainText != "" {
			out = append(out, Note{Date: dayOf(c.Date), Kind: "pain", Text: clip(*c.PainText, noteMaxRunes)})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Date != out[j].Date {
			return out[i].Date < out[j].Date
		}
		return out[i].Kind < out[j].Kind
	})
	return out
}

// Session builds the context of a session analysis. detection is the stored
// analyses.detection_json.
func (b *Builder) Session(ctx context.Context, userID, sessionUUID string, detection json.RawMessage) ([]byte, error) {
	now := b.Now()
	info, err := b.Store.GetSessionInfo(ctx, userID, sessionUUID)
	if err != nil {
		return nil, err
	}
	day := dayOf(info.Date)
	date, err := time.Parse("2006-01-02", day)
	if err != nil {
		date = now
	}
	athlete, _, err := b.athlete(ctx, userID, now)
	if err != nil {
		return nil, err
	}
	from := date.AddDate(0, 0, -lastWeekDays).Format("2006-01-02")
	rows, err := b.Store.Exposures(ctx, userID, "", from)
	if err != nil {
		return nil, err
	}
	c := Context{Athlete: athlete, Detection: detection, CurrentSession: &CurrentSession{Date: day, Exercises: []ExposureCtx{}}}
	if info.Name != nil {
		c.CurrentSession.Unit = *info.Name
	}
	for _, r := range rows {
		rd := dayOf(r.Date)
		switch {
		case r.SessionUUID == sessionUUID:
			c.CurrentSession.Exercises = append(c.CurrentSession.Exercises, ExposureCtx{UUID: r.ExerciseUUID, Name: r.Name, Sets: setsCtx(r.Sets)})
		case rd < day:
			w := WeekExercise{Date: rd, UUID: r.ExerciseUUID, Name: r.Name, FailureSets: 0, Sets: len(r.Sets), Effort: effortOf(r.Sets)}
			for _, s := range r.Sets {
				if s.Failure {
					w.FailureSets++
				}
			}
			if t, ok := topSet(r.Sets); ok {
				w.TopLoad, w.RepsAtTop, w.RirTop = t.WeightKg, t.Reps, t.RIR
			}
			c.LastWeek = append(c.LastWeek, w)
		}
	}

	cfrom := date.AddDate(0, 0, -checkinDays).Format("2006-01-02")
	cks, err := b.Store.CheckinsBetween(ctx, userID, cfrom, day)
	if err != nil {
		return nil, err
	}
	for _, ck := range cks {
		c.Checkins = append(c.Checkins, checkinCtx(ck, ck.SessionUUID == sessionUUID))
	}
	c.WellnessBaseline = baseline(cks, sessionUUID)

	sessNotes := map[string]string{}
	if info.Notes != nil {
		sessNotes[day] = *info.Notes
	}
	c.UserNotes = notesOf(cks, sessNotes)

	if c.Routine, err = b.routine(ctx, userID, info); err != nil {
		return nil, err
	}
	return finish(&c)
}

func (b *Builder) routine(ctx context.Context, userID string, info store.SessionInfo) (*RoutineCtx, error) {
	splits, err := b.Store.Splits(ctx, userID)
	if err != nil || len(splits) == 0 {
		return nil, err
	}
	sp := splits[0]
	if info.SplitUUID != nil {
		for _, s := range splits {
			if s.UUID == *info.SplitUUID {
				sp = s
			}
		}
	}
	r := &RoutineCtx{Split: sp.Name}
	for _, u := range sp.Units {
		ru := RoutineUnit{Label: u.Label}
		for _, e := range u.Exercises {
			name, _, err := b.Store.ExerciseName(ctx, userID, e.ExerciseUUID)
			if err != nil {
				continue
			}
			ru.Exercises = append(ru.Exercises, RoutineExercise{Name: name, Sets: e.TargetSets, Reps: e.TargetReps, RepsMax: e.TargetRepsMax, WeightKg: e.TargetWeightKg})
		}
		r.Units = append(r.Units, ru)
	}
	return r, nil
}

// Explain builds the context of an exercise explanation.
func (b *Builder) Explain(ctx context.Context, userID, exerciseUUID string, detection json.RawMessage) ([]byte, error) {
	now := b.Now()
	athlete, _, err := b.athlete(ctx, userID, now)
	if err != nil {
		return nil, err
	}
	since := now.AddDate(0, 0, -42).UTC().Format("2006-01-02")
	rows, err := b.Store.Exposures(ctx, userID, exerciseUUID, since)
	if err != nil {
		return nil, err
	}
	if len(rows) > historyExposures {
		rows = rows[len(rows)-historyExposures:]
	}
	c := Context{Athlete: athlete, Detection: detection}
	sessNotes := map[string]string{}
	for _, r := range rows {
		c.ExerciseHistory = append(c.ExerciseHistory, ExposureCtx{UUID: r.ExerciseUUID, Name: r.Name, Date: dayOf(r.Date), Sets: setsCtx(r.Sets)})
	}
	today := now.UTC().Format("2006-01-02")
	cfrom := now.AddDate(0, 0, -checkinDays).UTC().Format("2006-01-02")
	cks, err := b.Store.CheckinsBetween(ctx, userID, cfrom, today)
	if err != nil {
		return nil, err
	}
	for _, ck := range cks {
		c.Checkins = append(c.Checkins, checkinCtx(ck, false))
	}
	c.WellnessBaseline = baseline(cks, "")
	c.UserNotes = notesOf(cks, sessNotes)
	return finish(&c)
}

func estimateTokens(b []byte) int { return (len(b) + 2) / 3 }

func marshal(c *Context) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(c); err != nil {
		return nil, err
	}
	return bytes.TrimSpace(buf.Bytes()), nil
}

// finish marshals the context and, over budget, drops the oldest entries
// first: last-week exercises, check-ins, history, notes; then the routine.
// Each round removes about half of the excess, so it converges fast and never
// cuts more than needed.
func finish(c *Context) ([]byte, error) {
	for {
		out, err := marshal(c)
		if err != nil {
			return nil, err
		}
		est := estimateTokens(out)
		if est <= MaxContextTokens {
			return out, nil
		}
		frac := 1 - float64(MaxContextTokens)/float64(est)
		cut := func(n int) int { return max(1, int(float64(n)*frac/2)) }
		switch {
		case len(c.LastWeek) > 0:
			c.LastWeek = c.LastWeek[min(cut(len(c.LastWeek)), len(c.LastWeek)):]
		case len(c.Checkins) > 1:
			c.Checkins = c.Checkins[min(cut(len(c.Checkins)), len(c.Checkins)-1):]
		case len(c.ExerciseHistory) > 1:
			c.ExerciseHistory = c.ExerciseHistory[min(cut(len(c.ExerciseHistory)), len(c.ExerciseHistory)-1):]
		case len(c.UserNotes) > 0:
			c.UserNotes = c.UserNotes[min(cut(len(c.UserNotes)), len(c.UserNotes)):]
		case c.Routine != nil:
			c.Routine = nil
		case len(c.Checkins) > 0:
			c.Checkins = nil
		default:
			return out, nil // detection alone is over budget: send it as is
		}
	}
}
