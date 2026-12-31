package detect

import (
	"math"
	"sort"
	"time"
)

// Set is one logged set. RPE and RIR are optional; Failure means "to failure".
type Set struct {
	WeightKg float64
	Reps     int
	RPE      *float64
	RIR      *float64
	Failure  bool
}

// Session is one exposure of the exercise: its sets plus the context needed to
// compare exposures.
type Session struct {
	Date      time.Time
	Order     int    // position of the exercise in the session
	ConfigKey string // canonical config snapshot; a change restarts the window
	Sets      []Set
}

// Input is everything the engine needs about one exercise.
type Input struct {
	ExerciseUUID   string
	Name           string
	LoadMode       string // "total", "added", "assisted" or ""
	UsesBodyweight bool
	TrainingYears  *float64 // from user_settings.training_start_date; nil if unknown
	Now            time.Time
	Sessions       []Session
}

type Evidence struct {
	Date        string   `json:"date"`
	TopLoad     float64  `json:"topLoad"`
	RepsAtTop   int      `json:"repsAtTop"`
	RirTop      *float64 `json:"rirTop"`
	FailureSets int      `json:"failureSets"`
	E1RM        *float64 `json:"e1rm"`
	Effort      *float64 `json:"effort"`
}

type Window struct {
	From          string `json:"from"`
	To            string `json:"to"`
	Exposures     int    `json:"exposures"`
	ConfigChanged bool   `json:"configChanged"`
	OrderChanged  bool   `json:"orderChanged"`
}

type Deltas struct {
	E1RMPct *float64 `json:"e1rmPct"`
	Effort  *float64 `json:"effort"`
	RirTop  *float64 `json:"rirTop"`
}

type EffortSignals struct {
	FailureRate  float64  `json:"failureRate"`
	EffortLogged float64  `json:"effortLogged"`
	Flags        []string `json:"flags"`
}

// Result is the detection output for one exercise (design §7).
type Result struct {
	ExerciseUUID  string        `json:"exerciseUuid"`
	Name          string        `json:"name"`
	State         string        `json:"state"`
	Severity      string        `json:"severity,omitempty"` // only for stalled_effort_rising: moderate | strong
	DefaultAction string        `json:"defaultAction,omitempty"`
	Window        Window        `json:"window"`
	Evidence      []Evidence    `json:"evidence"`
	Deltas        Deltas        `json:"deltas"`
	EffortSignals EffortSignals `json:"effortSignals"`
}

// Output is what goes into analyses.detection_json.
type Output struct {
	RulesVersion int      `json:"rulesVersion"`
	Exercises    []Result `json:"exercises"`
}

// exposure is the per-session summary of the exercise.
type exposure struct {
	date        time.Time
	order       int
	configKey   string
	topLoad     float64 // raw top load (for assisted: the lowest assistance)
	loadScore   float64 // topLoad oriented so that higher is always better
	repsAtTop   int
	rirTop      *float64
	failureSets int
	sets        int
	knownEffort int
	e1rm        *float64
	metric      *float64 // strength metric: e1rm, or reps+reserve when load carries no e1rm
	metricKind  string   // "e1rm" or "reps"
	effort      *float64
	volumeLoad  float64
}

// Analyze runs the rules for one exercise.
func Analyze(in Input) Result {
	res := Result{ExerciseUUID: in.ExerciseUUID, Name: in.Name, State: StateInsufficient, Evidence: []Evidence{}, EffortSignals: EffortSignals{Flags: []string{}}}

	sess := append([]Session(nil), in.Sessions...)
	sort.SliceStable(sess, func(i, j int) bool { return sess[i].Date.Before(sess[j].Date) })
	cutoff := in.Now.AddDate(0, 0, -HorizonDays)
	var exps []exposure
	for _, s := range sess {
		if s.Date.Before(cutoff) || s.Date.After(in.Now.Add(24*time.Hour)) {
			continue
		}
		if e, ok := buildExposure(in, s); ok {
			exps = append(exps, e)
		}
	}
	if len(exps) == 0 {
		return res
	}

	// A config change restarts the window at the exposure that changed it.
	start := 0
	for i := 1; i < len(exps); i++ {
		if exps[i].configKey != exps[i-1].configKey {
			start = i
		}
	}
	configChanged := start > 0
	exps = exps[start:]

	// Strength metrics only compare like with like: keep the kind of the latest exposure.
	kind := exps[len(exps)-1].metricKind
	for i := range exps {
		if exps[i].metricKind != kind {
			exps[i].metric = nil
		}
	}

	res.Window = Window{
		From: day(exps[0].date), To: day(exps[len(exps)-1].date),
		Exposures: len(exps), ConfigChanged: configChanged, OrderChanged: orderChanged(exps),
	}
	for _, e := range exps {
		res.Evidence = append(res.Evidence, Evidence{
			Date: day(e.date), TopLoad: round2(e.topLoad), RepsAtTop: e.repsAtTop, RirTop: e.rirTop,
			FailureSets: e.failureSets, E1RM: roundPtr(e.e1rm, 1), Effort: roundPtr(e.effort, 1),
		})
	}

	var totalSets, failSets, known int
	for _, e := range exps {
		totalSets += e.sets
		failSets += e.failureSets
		known += e.knownEffort
	}
	if totalSets > 0 {
		res.EffortSignals.FailureRate = round2(float64(failSets) / float64(totalSets))
		res.EffortSignals.EffortLogged = round2(float64(known) / float64(totalSets))
	}
	effortLoggedLow := totalSets > 0 && float64(known)/float64(totalSets) < EffortLoggedMin

	minSpan := SpanDays
	if in.TrainingYears != nil && *in.TrainingYears >= ExperiencedYears {
		minSpan = SpanDaysExperienced
	}
	span := int(exps[len(exps)-1].date.Sub(exps[0].date).Hours() / 24)
	if len(exps) < MinExposures || span < minSpan {
		return res // insufficient_data; no flags without a valid window
	}

	n := len(exps)
	first, last := exps[:2], exps[n-2:]

	dE1 := pctDelta(medianOf(first, func(e exposure) *float64 { return e.metric }), medianOf(last, func(e exposure) *float64 { return e.metric }))
	dEffort := diffOf(meanOf(last, effortOf), meanOf(first, effortOf))
	dRir := diffOf(medianOf(last, rirOf), medianOf(first, rirOf))
	res.Deltas = Deltas{E1RMPct: roundPtr(scale(dE1, 100), 1), Effort: roundPtr(dEffort, 1), RirTop: roundPtr(dRir, 1)}

	loadScore := func(e exposure) *float64 { v := e.loadScore; return &v }
	repsOf := func(e exposure) *float64 { v := float64(e.repsAtTop); return &v }
	loadFirst, loadLast := *medianOf(first, loadScore), *medianOf(last, loadScore)
	topLoadFlat := math.Abs(loadLast-loadFirst) <= math.Max(LoadFlatKg, LoadFlatFrac*math.Abs(loadFirst))
	repsFirst, repsLast := *medianOf(first, repsOf), *medianOf(last, repsOf)
	repsFlat := repsLast <= repsFirst

	flags := &res.EffortSignals.Flags
	switch {
	case isRegression(exps):
		if dEffort != nil && *dEffort <= RegressionEffortDrop {
			res.State = StateConsolidating
			*flags = append(*flags, FlagDeloadLikely)
		} else {
			res.State = StateRegressing
		}
	case topLoadFlat && repsFlat && (dE1 == nil || math.Abs(*dE1) <= FlatPct):
		switch {
		case effortLoggedLow:
			res.State = StateStalledEffortUnkn
		case dEffort != nil && *dEffort <= EffortDropping:
			res.State = StateConsolidating
			*flags = append(*flags, FlagEffortDropping)
		case valueOr(medianOf(exps, rirOf), -1) >= HighReserveRir:
			res.State = StateStalledReserve
		case (dEffort != nil && *dEffort >= EffortRising) || (dRir != nil && *dRir <= -RirTopDropMin):
			res.State = StateStalledEffortRise
			res.Severity = "moderate"
			if dEffort != nil && *dEffort >= EffortRisingStrong {
				res.Severity = "strong"
			}
		default:
			res.State = StateStalled
		}
	case (dE1 != nil && *dE1 >= FlatPct) || loadLast > loadFirst+math.Max(LoadFlatKg, LoadFlatFrac*math.Abs(loadFirst)) || (topLoadFlat && repsLast > repsFirst):
		if dEffort != nil && *dEffort >= EffortSpike {
			res.State = StateConsolidating
			*flags = append(*flags, FlagEffortSpike)
		} else {
			res.State = StateProgressing
		}
	default:
		res.State = StateConsolidating
	}

	if res.EffortSignals.FailureRate >= FailureRateFrequent && (res.State == StateRegressing || res.State == StateStalledEffortRise) {
		*flags = append(*flags, FlagFrequentFailure)
	}
	if underEffort(exps) {
		*flags = append(*flags, FlagUnderEffort)
	}
	if effortLoggedLow {
		*flags = append(*flags, FlagEffortNotLogged)
	}
	if res.State == StateStalled || res.State == StateStalledEffortRise || contains(*flags, FlagFrequentFailure) {
		res.DefaultAction = ActionIncreaseReserve
	}
	return res
}

// AnalyzeAll runs Analyze for several exercises and wraps the output.
func AnalyzeAll(ins []Input) Output {
	out := Output{RulesVersion: RulesVersion, Exercises: []Result{}}
	for _, in := range ins {
		out.Exercises = append(out.Exercises, Analyze(in))
	}
	return out
}

func buildExposure(in Input, s Session) (exposure, bool) {
	e := exposure{date: s.Date, order: s.Order, configKey: s.ConfigKey}
	assisted := in.LoadMode == LoadModeAssisted
	e1Eligible := !assisted && (!in.UsesBodyweight || in.LoadMode == LoadModeAdded)

	type rset struct {
		Set
		rirEff *float64
	}
	var sets []rset
	for _, st := range s.Sets {
		if st.Reps <= 0 && !st.Failure {
			continue
		}
		sets = append(sets, rset{st, rirEff(st)})
	}
	if len(sets) == 0 {
		return e, false
	}
	e.sets = len(sets)
	for _, st := range sets {
		if st.rirEff != nil {
			e.knownEffort++
		}
		if st.Failure {
			e.failureSets++
		}
		e.volumeLoad += st.WeightKg * float64(st.Reps)
	}

	// Top load: heaviest set; for assisted, the lowest assistance.
	e.topLoad = sets[0].WeightKg
	for _, st := range sets {
		if (assisted && st.WeightKg < e.topLoad) || (!assisted && st.WeightKg > e.topLoad) {
			e.topLoad = st.WeightKg
		}
	}
	e.loadScore = e.topLoad
	if assisted {
		e.loadScore = -e.topLoad
	}

	// Sets at the top load: reps, reserve (closest to failure) and effort.
	var atTop []rset
	for _, st := range sets {
		if st.WeightKg == e.topLoad {
			atTop = append(atTop, st)
		}
	}
	var topScore float64 = -1
	for _, st := range atTop {
		if st.Reps > e.repsAtTop {
			e.repsAtTop = st.Reps
		}
		if st.rirEff != nil && (e.rirTop == nil || *st.rirEff < *e.rirTop) {
			v := *st.rirEff
			e.rirTop = &v
		}
		if sc := float64(st.Reps) + valueOr(st.rirEff, 0); sc > topScore {
			topScore = sc
		}
	}

	// e1RM over all sets with load > 0.
	if e1Eligible {
		for _, st := range sets {
			if st.WeightKg <= 0 {
				continue
			}
			sc := float64(st.Reps) + valueOr(st.rirEff, 0)
			if sc < 1 || sc > MaxRepsForE1RM {
				continue
			}
			v := st.WeightKg
			if sc != 1 {
				v = st.WeightKg * (1 + sc/30)
			}
			if e.e1rm == nil || v > *e.e1rm {
				x := v
				e.e1rm = &x
			}
		}
	}
	switch {
	case e1Eligible && e.topLoad > 0:
		e.metricKind = "e1rm"
		e.metric = e.e1rm // nil when every set is above 10 reps+reserve
	default:
		e.metricKind = "reps"
		v := topScore
		e.metric = &v
	}

	// Effort: mean over working sets (effort >= 6 or a set at the top load).
	var sum float64
	var cnt int
	for _, st := range sets {
		ef := setEffort(st.Set, st.rirEff)
		if ef == nil {
			continue
		}
		if *ef >= WorkSetEffort || st.WeightKg == e.topLoad {
			sum += *ef
			cnt++
		}
	}
	if cnt > 0 {
		v := sum / float64(cnt)
		e.effort = &v
	}
	return e, true
}

// rirEff is the effective reserve: 0 on failure, else the logged RIR, else
// round(10 - RPE) when RPE >= 6, else unknown.
func rirEff(s Set) *float64 {
	var v float64
	switch {
	case s.Failure:
		v = 0
	case s.RIR != nil:
		v = *s.RIR
	case s.RPE != nil && *s.RPE >= WorkSetEffort:
		v = math.Round(10 - *s.RPE)
	default:
		return nil
	}
	return &v
}

func setEffort(s Set, rir *float64) *float64 {
	if s.RPE != nil {
		v := *s.RPE
		return &v
	}
	if rir != nil {
		v := 10 - *rir
		return &v
	}
	return nil
}

func isRegression(exps []exposure) bool {
	n := len(exps)
	if n < RegressionMinPrev+2 {
		return false
	}
	var prev []float64
	for _, e := range exps[:n-2] {
		if e.metric != nil {
			prev = append(prev, *e.metric)
		}
	}
	if len(prev) < RegressionMinPrev {
		return false
	}
	base := median(prev)
	for _, e := range exps[n-2:] {
		if e.metric == nil || *e.metric > base*(1-RegressionDrop) {
			return false
		}
	}
	return true
}

func underEffort(exps []exposure) bool {
	run := 0
	for _, e := range exps {
		if e.rirTop != nil && *e.rirTop >= UnderEffortRir {
			run++
			if run >= UnderEffortRun {
				return true
			}
		} else {
			run = 0
		}
	}
	return false
}

func orderChanged(exps []exposure) bool {
	lo, hi := exps[0].order, exps[0].order
	for _, e := range exps {
		lo, hi = min(lo, e.order), max(hi, e.order)
	}
	return hi-lo >= 2
}

func effortOf(e exposure) *float64 { return e.effort }
func rirOf(e exposure) *float64    { return e.rirTop }

func medianOf(es []exposure, f func(exposure) *float64) *float64 {
	var v []float64
	for _, e := range es {
		if x := f(e); x != nil {
			v = append(v, *x)
		}
	}
	if len(v) == 0 {
		return nil
	}
	m := median(v)
	return &m
}

func meanOf(es []exposure, f func(exposure) *float64) *float64 {
	var sum float64
	var n int
	for _, e := range es {
		if x := f(e); x != nil {
			sum += *x
			n++
		}
	}
	if n == 0 {
		return nil
	}
	m := sum / float64(n)
	return &m
}

func median(v []float64) float64 {
	c := append([]float64(nil), v...)
	sort.Float64s(c)
	if len(c)%2 == 1 {
		return c[len(c)/2]
	}
	return (c[len(c)/2-1] + c[len(c)/2]) / 2
}

// pctDelta is last/first - 1 as a fraction; nil when either side is unknown.
func pctDelta(first, last *float64) *float64 {
	if first == nil || last == nil || *first == 0 {
		return nil
	}
	v := *last / *first - 1
	return &v
}

func diffOf(a, b *float64) *float64 {
	if a == nil || b == nil {
		return nil
	}
	v := *a - *b
	return &v
}

func scale(p *float64, k float64) *float64 {
	if p == nil {
		return nil
	}
	v := *p * k
	return &v
}

func valueOr(p *float64, d float64) float64 {
	if p == nil {
		return d
	}
	return *p
}

func roundPtr(p *float64, dec int) *float64 {
	if p == nil {
		return nil
	}
	k := math.Pow(10, float64(dec))
	v := math.Round(*p*k) / k
	return &v
}

func round2(v float64) float64 { return math.Round(v*100) / 100 }

func day(t time.Time) string { return t.UTC().Format("2006-01-02") }

func contains(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}
