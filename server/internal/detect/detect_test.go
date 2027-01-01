package detect

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

func f(v float64) *float64 { return &v }

// ex is one exposure: daysAgo, then sets.
type ex struct {
	ago  int
	sets []Set
	cfg  string
	ord  int
}

func rir(w float64, reps int, r float64) Set { return Set{WeightKg: w, Reps: reps, RIR: f(r)} }
func rpe(w float64, reps int, r float64) Set { return Set{WeightKg: w, Reps: reps, RPE: f(r)} }
func fail(w float64, reps int) Set           { return Set{WeightKg: w, Reps: reps, Failure: true} }
func plain(w float64, reps int) Set          { return Set{WeightKg: w, Reps: reps} }

func in(exs []ex, mut ...func(*Input)) Input {
	i := Input{ExerciseUUID: "u1", Name: "Supino", Now: now}
	for _, e := range exs {
		i.Sessions = append(i.Sessions, Session{Date: now.AddDate(0, 0, -e.ago), Order: e.ord, ConfigKey: e.cfg, Sets: e.sets})
	}
	for _, m := range mut {
		m(&i)
	}
	return i
}

// weekly builds exposures every 7 days (oldest first) from a list of set lists.
func weekly(ags ...[]Set) []ex {
	var out []ex
	for i, s := range ags {
		out = append(out, ex{ago: (len(ags) - 1 - i) * 7, sets: s})
	}
	return out
}

func TestStates(t *testing.T) {
	cases := []struct {
		name     string
		in       Input
		state    string
		flags    []string
		action   string
		severity string
	}{
		{"progressing by load", in(weekly(
			[]Set{rir(80, 6, 2)}, []Set{rir(80, 6, 2)}, []Set{rir(82.5, 6, 2)}, []Set{rir(85, 6, 2)})),
			StateProgressing, nil, "", ""},
		{"progressing by reps at same load", in(weekly(
			[]Set{rir(80, 5, 2)}, []Set{rir(80, 5, 2)}, []Set{rir(80, 7, 2)}, []Set{rir(80, 8, 2)})),
			StateProgressing, nil, "", ""},
		{"stalled (real plateau, near failure)", in(weekly(
			[]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)})),
			StateStalled, nil, ActionIncreaseReserve, ""},
		{"stalled with reserve", in(weekly(
			[]Set{rir(80, 6, 3)}, []Set{rir(80, 6, 3)}, []Set{rir(80, 6, 4)}, []Set{rir(80, 6, 3)})),
			StateStalledReserve, nil, "", ""},
		// The e1RM credits reserve, so same load x reps with the best set unchanged keeps e1RM flat
		// while later sets get harder: that is the reachable shape of "same load costs more".
		{"stalled effort rising (moderate)", in(weekly(
			[]Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)}, []Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)},
			[]Set{rir(80, 6, 2), rir(80, 6, 1), rir(80, 6, 0)}, []Set{rir(80, 6, 2), rir(80, 6, 1), rir(80, 6, 0)})),
			StateStalledEffortRise, nil, ActionIncreaseReserve, "moderate"},
		{"stalled effort rising (strong)", in(weekly(
			[]Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)}, []Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)},
			[]Set{rir(80, 6, 2), rir(80, 6, 0), rir(80, 6, 0), rir(80, 6, 0)}, []Set{rir(80, 6, 2), rir(80, 6, 0), rir(80, 6, 0), rir(80, 6, 0)})),
			StateStalledEffortRise, nil, ActionIncreaseReserve, "strong"},
		{"stalled effort rising (no e1rm: high reps)", in(weekly(
			[]Set{rir(40, 12, 2)}, []Set{rir(40, 12, 2)}, []Set{rir(40, 12, 1)}, []Set{rir(40, 12, 1)})),
			StateStalledEffortRise, nil, ActionIncreaseReserve, "moderate"},
		{"stalled effort unknown (nothing logged)", in(weekly(
			[]Set{plain(80, 6)}, []Set{plain(80, 6)}, []Set{plain(80, 6)}, []Set{plain(80, 6)})),
			StateStalledEffortUnkn, []string{FlagEffortNotLogged}, "", ""},
		{"regressing", in(weekly(
			[]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(70, 6, 1)}, []Set{rir(70, 5, 1)})),
			StateRegressing, nil, "", ""},
		{"regression with big effort drop = intentionally light", in(weekly(
			[]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(60, 6, 4)}, []Set{rir(60, 6, 4)})),
			StateConsolidating, []string{FlagDeloadLikely}, "", ""},
		{"consolidating: effort dropping at same load", in(weekly(
			[]Set{rir(80, 6, 2), rir(80, 6, 0), rir(80, 6, 0)}, []Set{rir(80, 6, 2), rir(80, 6, 0), rir(80, 6, 0)},
			[]Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)}, []Set{rir(80, 6, 2), rir(80, 6, 2), rir(80, 6, 2)})),
			StateConsolidating, []string{FlagEffortDropping}, "", ""},
		{"effort spike: gain only by going closer to failure", in(weekly(
			[]Set{rir(80, 6, 4)}, []Set{rir(80, 6, 4)}, []Set{rir(82.5, 6, 2)}, []Set{rir(82.5, 6, 2)})),
			StateConsolidating, []string{FlagEffortSpike}, "", ""},
		{"consolidating default (load dropped, e1rm within drift)", in(weekly(
			[]Set{rir(80, 6, 2)}, []Set{rir(80, 6, 2)}, []Set{rir(77.5, 7, 2)}, []Set{rir(77.5, 7, 2)})),
			StateConsolidating, nil, "", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := Analyze(c.in)
			if r.State != c.state {
				t.Fatalf("state = %s, want %s\n%s", r.State, c.state, dump(r))
			}
			for _, fl := range c.flags {
				if !contains(r.EffortSignals.Flags, fl) {
					t.Errorf("missing flag %s in %v", fl, r.EffortSignals.Flags)
				}
			}
			if r.DefaultAction != c.action {
				t.Errorf("defaultAction = %q, want %q", r.DefaultAction, c.action)
			}
			if r.Severity != c.severity {
				t.Errorf("severity = %q, want %q", r.Severity, c.severity)
			}
		})
	}
}

func TestInsufficientData(t *testing.T) {
	short := []ex{{ago: 14, sets: []Set{rir(80, 6, 2)}}, {ago: 10, sets: []Set{rir(80, 6, 2)}}, {ago: 5, sets: []Set{rir(80, 6, 2)}}, {ago: 0, sets: []Set{rir(80, 6, 2)}}}
	three := weekly([]Set{rir(80, 6, 2)}, []Set{rir(80, 6, 2)}, []Set{rir(80, 6, 2)})
	old := []ex{{ago: 60, sets: []Set{rir(80, 6, 2)}}, {ago: 50, sets: []Set{rir(80, 6, 2)}}, {ago: 45, sets: []Set{rir(80, 6, 2)}}, {ago: 43, sets: []Set{rir(80, 6, 2)}}}
	for name, i := range map[string]Input{
		"span 14 days": in(short), "3 exposures": in(three), "older than 42 days": in(old), "no sessions": in(nil),
	} {
		if s := Analyze(i).State; s != StateInsufficient {
			t.Errorf("%s: state = %s", name, s)
		}
	}
}

func TestSpan21vs28(t *testing.T) {
	// 4 exposures over exactly 21 days.
	exs := []ex{{ago: 21, sets: []Set{rir(80, 6, 1)}}, {ago: 14, sets: []Set{rir(80, 6, 1)}}, {ago: 7, sets: []Set{rir(80, 6, 1)}}, {ago: 0, sets: []Set{rir(80, 6, 1)}}}
	if s := Analyze(in(exs)).State; s != StateStalled {
		t.Fatalf("novice at 21 days: %s", s)
	}
	exp := func(i *Input) { i.TrainingYears = f(3) }
	if s := Analyze(in(exs, exp)).State; s != StateInsufficient {
		t.Fatalf("experienced at 21 days: %s", s)
	}
	exs28 := []ex{{ago: 28, sets: []Set{rir(80, 6, 1)}}, {ago: 21, sets: []Set{rir(80, 6, 1)}}, {ago: 7, sets: []Set{rir(80, 6, 1)}}, {ago: 0, sets: []Set{rir(80, 6, 1)}}}
	if s := Analyze(in(exs28, exp)).State; s != StateStalled {
		t.Fatalf("experienced at 28 days: %s", s)
	}
	young := func(i *Input) { i.TrainingYears = f(1) }
	if s := Analyze(in(exs, young)).State; s != StateStalled {
		t.Fatalf("1 year of training at 21 days: %s", s)
	}
}

func TestE1RM(t *testing.T) {
	get := func(sets []Set, mut ...func(*Input)) *float64 {
		e, ok := buildExposure(in(nil, mut...), Session{Date: now, Sets: sets})
		if !ok {
			t.Fatal("no exposure")
		}
		return e.e1rm
	}
	approx := func(got *float64, want float64) {
		t.Helper()
		if got == nil || math.Abs(*got-want) > 0.01 {
			t.Errorf("e1rm = %v, want %v", got, want)
		}
	}
	approx(get([]Set{plain(100, 5)}), 100*(1+5.0/30))  // unknown reserve counts as 0
	approx(get([]Set{rir(100, 5, 2)}), 100*(1+7.0/30)) // reserve raises e1rm
	approx(get([]Set{fail(100, 5)}), 100*(1+5.0/30))   // failure = 0 reserve
	approx(get([]Set{rpe(100, 5, 8)}), 100*(1+7.0/30)) // rpe 8 -> rir 2
	approx(get([]Set{rpe(100, 5, 5)}), 100*(1+5.0/30)) // rpe < 6 is unknown reserve
	approx(get([]Set{fail(100, 1)}), 100)              // 1 rep to failure: no Epley inflation
	approx(get([]Set{rir(100, 1, 0)}), 100)            // same via RIR
	approx(get([]Set{rir(100, 3, 2)}), 100*(1+5.0/30)) // reps+rir=5
	// the best set wins: a set left with reserve does not lower the estimate
	approx(get([]Set{plain(100, 5), rir(100, 3, 3)}), 100*(1+6.0/30))
	// above 10 reps+reserve: no e1rm
	if v := get([]Set{plain(40, 12), rir(40, 10, 3)}); v != nil {
		t.Errorf("e1rm above 10 reps should be nil, got %v", *v)
	}
	// ignores sets without load
	if v := get([]Set{plain(0, 8)}); v != nil {
		t.Errorf("zero load should have no e1rm")
	}
	// bodyweight: only with added load
	bw := func(mode string) func(*Input) { return func(i *Input) { i.UsesBodyweight = true; i.LoadMode = mode } }
	if v := get([]Set{plain(10, 5)}, bw("")); v != nil {
		t.Errorf("bodyweight without load_mode should have no e1rm")
	}
	approx(get([]Set{plain(10, 5)}, bw(LoadModeAdded)), 10*(1+5.0/30))
	if v := get([]Set{plain(20, 5)}, bw(LoadModeAssisted)); v != nil {
		t.Errorf("assisted should have no e1rm")
	}
}

func TestResearchCases(t *testing.T) {
	t.Run("single rep tops use weight as e1rm", func(t *testing.T) {
		r := Analyze(in(weekly([]Set{fail(100, 1)}, []Set{fail(100, 1)}, []Set{fail(102.5, 1)}, []Set{fail(105, 1)})))
		if r.State != StateProgressing {
			t.Fatalf("%s", dump(r))
		}
		if *r.Evidence[0].E1RM != 100 || *r.Evidence[3].E1RM != 105 {
			t.Errorf("e1rm evidence = %v / %v", *r.Evidence[0].E1RM, *r.Evidence[3].E1RM)
		}
	})
	t.Run("only above 10 reps has no e1rm but is judged by load and reps", func(t *testing.T) {
		r := Analyze(in(weekly([]Set{plain(30, 15)}, []Set{plain(30, 15)}, []Set{plain(30, 17)}, []Set{plain(30, 18)})))
		if r.Evidence[0].E1RM != nil {
			t.Fatalf("e1rm should be nil")
		}
		if r.State != StateProgressing {
			t.Fatalf("%s", dump(r))
		}
		r = Analyze(in(weekly([]Set{plain(30, 15)}, []Set{plain(30, 15)}, []Set{plain(30, 15)}, []Set{plain(30, 15)})))
		if r.State != StateStalledEffortUnkn {
			t.Fatalf("flat high reps: %s", r.State)
		}
	})
	t.Run("failed attempt at heavier load and return", func(t *testing.T) {
		// week 3: tried 85 and failed at 3 reps, back to 80x6 on week 4: still a plateau, not a regression
		r := Analyze(in(weekly(
			[]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 4, 1), fail(85, 3)}, []Set{rir(80, 6, 1)})))
		if r.State == StateRegressing {
			t.Fatalf("a failed attempt must not read as regression: %s", dump(r))
		}
	})
	t.Run("intentional light training", func(t *testing.T) {
		r := Analyze(in(weekly(
			[]Set{rir(100, 5, 1)}, []Set{rir(100, 5, 1)}, []Set{rir(70, 6, 4)}, []Set{rir(70, 6, 4)})))
		if r.State != StateConsolidating || !contains(r.EffortSignals.Flags, FlagDeloadLikely) {
			t.Fatalf("%s", dump(r))
		}
	})
}

func TestEffortSources(t *testing.T) {
	// RPE only, RIR only and failure-only series all resolve effort.
	rpeS := Analyze(in(weekly([]Set{rpe(80, 6, 9)}, []Set{rpe(80, 6, 9)}, []Set{rpe(80, 6, 9)}, []Set{rpe(80, 6, 9)})))
	rirS := Analyze(in(weekly([]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)})))
	if rpeS.State != StateStalled || rirS.State != StateStalled {
		t.Fatalf("rpe: %s rir: %s", rpeS.State, rirS.State)
	}
	if rpeS.EffortSignals.EffortLogged != 1 {
		t.Errorf("effortLogged = %v", rpeS.EffortSignals.EffortLogged)
	}
	// failure only: effort = 10, reserve 0, stalled and frequent failure not flagged (state is stalled)
	fo := Analyze(in(weekly([]Set{fail(80, 6)}, []Set{fail(80, 6)}, []Set{fail(80, 6)}, []Set{fail(80, 6)})))
	if fo.State != StateStalled || fo.EffortSignals.FailureRate != 1 {
		t.Fatalf("%s", dump(fo))
	}
	if fo.DefaultAction != ActionIncreaseReserve {
		t.Errorf("defaultAction = %q", fo.DefaultAction)
	}
	// RPE below 6 does not count as reserve info
	low := Analyze(in(weekly([]Set{rpe(80, 6, 5)}, []Set{rpe(80, 6, 5)}, []Set{rpe(80, 6, 5)}, []Set{rpe(80, 6, 5)})))
	if low.State != StateStalledEffortUnkn {
		t.Fatalf("rpe<6 should leave effort unknown: %s", low.State)
	}
	// warm-ups do not enter the effort mean
	e, _ := buildExposure(in(nil), Session{Date: now, Sets: []Set{rpe(40, 10, 3), rpe(80, 6, 9), rpe(80, 6, 9)}})
	if e.effort == nil || *e.effort != 9 {
		t.Errorf("effort = %v, want 9 (warm-up excluded)", e.effort)
	}
}

func TestFlags(t *testing.T) {
	// frequent failure with effort rising
	r := Analyze(in(weekly(
		[]Set{rir(80, 6, 2), rir(80, 6, 2)}, []Set{rir(80, 6, 2), rir(80, 6, 2)}, []Set{rir(80, 6, 2), fail(80, 5), fail(80, 5), fail(80, 5)}, []Set{rir(80, 6, 2), fail(80, 5), fail(80, 5), fail(80, 5)})))
	if r.State != StateStalledEffortRise || !contains(r.EffortSignals.Flags, FlagFrequentFailure) || r.DefaultAction != ActionIncreaseReserve {
		t.Fatalf("%s", dump(r))
	}
	// always high reserve
	r = Analyze(in(weekly([]Set{rir(80, 6, 4)}, []Set{rir(80, 6, 4)}, []Set{rir(80, 6, 5)}, []Set{rir(80, 6, 4)})))
	if !contains(r.EffortSignals.Flags, FlagUnderEffort) {
		t.Fatalf("under_effort missing: %s", dump(r))
	}
	// reserve interrupted: no under_effort
	r = Analyze(in(weekly([]Set{rir(80, 6, 4)}, []Set{rir(80, 6, 4)}, []Set{rir(80, 6, 2)}, []Set{rir(80, 6, 4)})))
	if contains(r.EffortSignals.Flags, FlagUnderEffort) {
		t.Fatalf("under_effort should need 3 in a row")
	}
}

func TestBodyweight(t *testing.T) {
	bw := func(mode string) func(*Input) { return func(i *Input) { i.UsesBodyweight = true; i.LoadMode = mode } }
	// pure bodyweight: progress is reps
	r := Analyze(in(weekly([]Set{rir(0, 8, 1)}, []Set{rir(0, 8, 1)}, []Set{rir(0, 10, 1)}, []Set{rir(0, 11, 1)}), bw("")))
	if r.State != StateProgressing || r.Evidence[0].E1RM != nil {
		t.Fatalf("%s", dump(r))
	}
	r = Analyze(in(weekly([]Set{rir(0, 8, 1)}, []Set{rir(0, 8, 1)}, []Set{rir(0, 8, 1)}, []Set{rir(0, 8, 1)}), bw("")))
	if r.State != StateStalled {
		t.Fatalf("flat bodyweight: %s", dump(r))
	}
	r = Analyze(in(weekly([]Set{rir(0, 12, 1)}, []Set{rir(0, 12, 1)}, []Set{rir(0, 9, 1)}, []Set{rir(0, 8, 1)}), bw("")))
	if r.State != StateRegressing {
		t.Fatalf("bodyweight reps dropping: %s", dump(r))
	}
	// added load: e1rm exists and load increase is progress
	r = Analyze(in(weekly([]Set{rir(10, 6, 1)}, []Set{rir(10, 6, 1)}, []Set{rir(12.5, 6, 1)}, []Set{rir(15, 6, 1)}), bw(LoadModeAdded)))
	if r.State != StateProgressing || r.Evidence[0].E1RM == nil {
		t.Fatalf("%s", dump(r))
	}
	// assisted: less assistance is progress, more assistance is regression
	r = Analyze(in(weekly([]Set{rir(40, 6, 1)}, []Set{rir(40, 6, 1)}, []Set{rir(35, 6, 1)}, []Set{rir(30, 6, 1)}), bw(LoadModeAssisted)))
	if r.State != StateProgressing || r.Evidence[0].E1RM != nil || r.Evidence[3].TopLoad != 30 {
		t.Fatalf("assisted progress: %s", dump(r))
	}
	if r.LoadMode != LoadModeAssisted {
		t.Fatalf("result must carry the load mode: %q", r.LoadMode)
	}
	r = Analyze(in(weekly([]Set{rir(30, 6, 1)}, []Set{rir(30, 6, 1)}, []Set{rir(40, 6, 1)}, []Set{rir(45, 6, 1)}), bw(LoadModeAssisted)))
	if r.State == StateProgressing || r.State == StateStalled {
		t.Fatalf("assisted going backwards: %s", dump(r))
	}
}

func TestConfigChange(t *testing.T) {
	exs := weekly([]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)})
	for i := range exs {
		exs[i].cfg = "grip=pronated"
		if i >= 3 {
			exs[i].cfg = "grip=neutral"
		}
	}
	r := Analyze(in(exs))
	if r.State != StateInsufficient || !r.Window.ConfigChanged || r.Window.Exposures != 3 {
		t.Fatalf("config cut must restart the window: %s", dump(r))
	}
	// with enough exposures after the cut the window is valid and says configChanged
	exs = append([]ex{{ago: 56, sets: []Set{rir(80, 6, 1)}, cfg: "grip=pronated"}}, exs...)
	for i := range exs {
		exs[i].ago += 0
	}
	more := weekly([]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)})
	for i := range more {
		more[i].cfg = "grip=neutral"
		if i == 0 {
			more[i].cfg = "grip=pronated"
		}
	}
	r = Analyze(in(more))
	if r.State != StateStalled || !r.Window.ConfigChanged || r.Window.Exposures != 4 {
		t.Fatalf("%s", dump(r))
	}
}

func TestOrderChanged(t *testing.T) {
	exs := weekly([]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)})
	for i, o := range []int{1, 1, 2, 1} {
		exs[i].ord = o
	}
	if Analyze(in(exs)).Window.OrderChanged {
		t.Fatal("one position is not a change")
	}
	exs[2].ord = 4
	r := Analyze(in(exs))
	if !r.Window.OrderChanged || r.State != StateStalled {
		t.Fatalf("order change is metadata only: %s", dump(r))
	}
}

func TestJSONShapeAndNoDeload(t *testing.T) {
	out := AnalyzeAll([]Input{in(weekly([]Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}, []Set{rir(80, 6, 1)}))})
	b, err := json.Marshal(out)
	if err != nil {
		t.Fatal(err)
	}
	var back map[string]any
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	if back["rulesVersion"].(float64) != RulesVersion {
		t.Fatal("rulesVersion")
	}
	e := back["exercises"].([]any)[0].(map[string]any)
	for _, k := range []string{"exerciseUuid", "name", "state", "window", "evidence", "deltas", "effortSignals", "defaultAction"} {
		if _, ok := e[k]; !ok {
			t.Errorf("missing key %s in %s", k, b)
		}
	}
	// "deloadLikely" is the only place the word appears; it is info for the AI input, never a state.
	for _, s := range []string{StateInsufficient, StateProgressing, StateConsolidating, StateStalled, StateStalledReserve, StateStalledEffortRise, StateStalledEffortUnkn, StateRegressing} {
		if strings.Contains(strings.ToLower(s), "deload") {
			t.Errorf("state %s mentions deload", s)
		}
	}
	// insufficient exposures still marshal with empty arrays, not null
	b, _ = json.Marshal(Analyze(in(nil)))
	if strings.Contains(string(b), "null,\"evidence\"") || strings.Contains(string(b), "\"evidence\":null") || strings.Contains(string(b), "\"flags\":null") {
		t.Errorf("null collections: %s", b)
	}
}

func dump(r Result) string {
	b, _ := json.MarshalIndent(r, "", " ")
	return string(b)
}

// F3.0: the state is decided by perf (no reserve); the reserve only reads effort.
func TestPerfDecidesStateNotReserve(t *testing.T) {
	cases := []struct {
		name    string
		in      Input
		state   string
		sev     string
		flags   []string
		perfPct float64
	}{
		{"5 reps RIR 2 -> 1 is effort rising, not consolidating", in(weekly(
			[]Set{rir(100, 5, 2)}, []Set{rir(100, 5, 2)}, []Set{rir(100, 5, 1)}, []Set{rir(100, 5, 1)})),
			StateStalledEffortRise, "moderate", nil, 0},
		{"5 reps RIR 3 -> 1 is effort rising (strong), not regressing", in(weekly(
			[]Set{rir(100, 5, 3)}, []Set{rir(100, 5, 3)}, []Set{rir(100, 5, 1)}, []Set{rir(100, 5, 1)})),
			StateStalledEffortRise, "strong", nil, 0},
		{"5 reps RIR 1 -> 2 is consolidating with effortDropping, not progressing", in(weekly(
			[]Set{rir(100, 5, 1)}, []Set{rir(100, 5, 1)}, []Set{rir(100, 5, 2)}, []Set{rir(100, 5, 2)})),
			StateConsolidating, "", []string{FlagEffortDropping}, 0},
		{"8 reps RIR 3 -> 1 stays effort rising", in(weekly(
			[]Set{rir(100, 8, 3)}, []Set{rir(100, 8, 3)}, []Set{rir(100, 8, 1)}, []Set{rir(100, 8, 1)})),
			StateStalledEffortRise, "strong", nil, 0},
		{"20 reps: a load drop is regression (no e1rm there)", in(weekly(
			[]Set{rir(60, 20, 0)}, []Set{rir(60, 20, 0)}, []Set{rir(40, 20, 0)}, []Set{rir(40, 20, 0)})),
			StateRegressing, "", nil, -33.3},
		{"15 reps leg press 200 -> 160 is regression", in(weekly(
			[]Set{rir(200, 15, 1)}, []Set{rir(200, 15, 1)}, []Set{rir(160, 15, 1)}, []Set{rir(160, 15, 1)})),
			StateRegressing, "", nil, -20},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := Analyze(c.in)
			if r.State != c.state || r.Severity != c.sev || !sameFlags(r.EffortSignals.Flags, c.flags) {
				t.Fatalf("got %s/%s %v want %s/%s %v\n%s", r.State, r.Severity, r.EffortSignals.Flags, c.state, c.sev, c.flags, dump(r))
			}
			if r.Deltas.PerfPct == nil || math.Abs(*r.Deltas.PerfPct-c.perfPct) > 0.15 {
				t.Fatalf("perfPct = %v want %v", r.Deltas.PerfPct, c.perfPct)
			}
			if r.MetricKind != "perf" {
				t.Fatalf("metricKind = %q", r.MetricKind)
			}
		})
	}
}

func sameFlags(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestAssistedProgressWithFewerReps(t *testing.T) {
	// B2: less assistance (40 -> 25 kg) with fewer reps (10 -> 6) is progress, not regression.
	r := Analyze(in(weekly([]Set{rir(40, 10, 2)}, []Set{rir(40, 10, 2)}, []Set{rir(25, 6, 2)}, []Set{rir(25, 6, 2)}), func(i *Input) {
		i.UsesBodyweight, i.LoadMode = true, LoadModeAssisted
	}))
	if r.State != StateProgressing || r.MetricKind != "reps" {
		t.Fatalf("%s", dump(r))
	}
	// more assistance and fewer reps is still a regression
	r = Analyze(in(weekly([]Set{rir(25, 10, 2)}, []Set{rir(25, 10, 2)}, []Set{rir(40, 6, 2)}, []Set{rir(40, 6, 2)}), func(i *Input) {
		i.UsesBodyweight, i.LoadMode = true, LoadModeAssisted
	}))
	if r.State != StateRegressing {
		t.Fatalf("%s", dump(r))
	}
	// more reps but with more assistance is not a clear gain
	r = Analyze(in(weekly([]Set{rir(25, 6, 2)}, []Set{rir(25, 6, 2)}, []Set{rir(40, 10, 2)}, []Set{rir(40, 10, 2)}), func(i *Input) {
		i.UsesBodyweight, i.LoadMode = true, LoadModeAssisted
	}))
	if r.State != StateConsolidating {
		t.Fatalf("%s", dump(r))
	}
}

func TestAddedLoadDeltasAreNotInflated(t *testing.T) {
	// D2: +2.5 kg on a 10 kg belt is not "+25%": percentages are null, the kg delta is given.
	r := Analyze(in(weekly([]Set{rir(10, 6, 1)}, []Set{rir(10, 6, 1)}, []Set{rir(12.5, 6, 1)}, []Set{rir(12.5, 6, 1)}), func(i *Input) {
		i.UsesBodyweight, i.LoadMode = true, LoadModeAdded
	}))
	if r.State != StateProgressing || r.MetricKind != "perf_added" {
		t.Fatalf("%s", dump(r))
	}
	if r.Deltas.PerfPct != nil || r.Deltas.E1RMPct != nil || r.Deltas.TopLoadKg == nil || *r.Deltas.TopLoadKg != 2.5 {
		t.Fatalf("%s", dump(r))
	}
}

func TestWindowCutsByWholeDays(t *testing.T) {
	// S3: the 42nd day is in at any hour of the request.
	exs := []ex{{ago: 42, sets: []Set{rir(80, 6, 1)}}, {ago: 28, sets: []Set{rir(80, 6, 1)}}, {ago: 14, sets: []Set{rir(80, 6, 1)}}, {ago: 0, sets: []Set{rir(80, 6, 1)}}}
	for _, h := range []int{0, 6, 12, 23} {
		i := in(exs)
		i.Now = time.Date(2026, 12, 30, h, 30, 0, 0, time.UTC)
		for k := range i.Sessions {
			i.Sessions[k].Date = time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -exs[k].ago)
		}
		if r := Analyze(i); r.Window.Exposures != 4 || r.State != StateStalled {
			t.Fatalf("hour %d: %s", h, dump(r))
		}
	}
}
