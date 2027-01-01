// Package detect is the deterministic stagnation engine (design §7): from the
// logged sets of one exercise it decides whether the user is progressing,
// consolidating, stalled (four flavours) or regressing. It is pure: no
// database, no clock, no I/O. The AI only interprets what it returns.
package detect

// RulesVersion is stored with every analysis. Bump it whenever a threshold or
// rule changes, so old analyses can be told apart from new ones.
//
// Version 1 is the performance-based classification (F3.0). The reserve-credited
// rule of the first F2 draft was never deployed or released, so it has no
// version of its own: bump this before the first release only if v1 changes again.
const RulesVersion = 1

// Thresholds calibrated by the F0 research (design §7). They are conventions,
// not clinical truth: review them with real data and bump RulesVersion.
const (
	HorizonDays         = 42 // only exposures this recent count
	MinExposures        = 4  // a window needs at least this many exposures
	SpanDays            = 21 // minimum first-to-last span (under 2 years of training or unknown)
	SpanDaysExperienced = 28 // same, with ExperiencedYears or more of training
	ExperiencedYears    = 2.0

	FlatPct      = 0.025 // +-2.5% on the strength metric counts as flat
	LoadFlatKg   = 0.5   // a top load is flat when it moved at most max(LoadFlatKg, LoadFlatFrac*load)
	LoadFlatFrac = 0.01

	RegressionDrop       = 0.05 // last two exposures this far below the median of the earlier ones
	RegressionMinPrev    = 2    // ... which must be at least this many
	RegressionEffortDrop = -1.5 // regression with effort down this much: intentionally light

	MaxRepsForE1RM = 10 // e1RM (with reserve) is only trusted up to reps+reserve = 10
	MaxRepsForPerf = 30 // perf (no reserve) is a relative index, valid up to this many reps
	WorkSetEffort  = 6  // sets below this effort are warm-ups in the effort average

	EffortLoggedMin    = 0.5  // below this share of sets with known effort, effort is "not logged"
	EffortDropping     = -1.0 // same load, effort fell: adaptation
	EffortRising       = 1.0  // same load, effort rose: fatigue (moderate)
	EffortRisingStrong = 1.5  // ... strong
	EffortSpike        = 1.5  // a gain with this much more effort may just be going closer to failure
	HighReserveRir     = 3    // median rirTop at or above this with a flat load: lacking progression
	RirTopDropMin      = 2    // rirTop fell by this much: the same load costs more

	FailureRateFrequent = 0.5 // share of failure sets that counts as frequent
	UnderEffortRir      = 4   // rirTop at or above this ...
	UnderEffortRun      = 3   // ... in this many exposures in a row: under effort
)

// States.
const (
	StateInsufficient      = "insufficient_data"
	StateProgressing       = "progressing"
	StateConsolidating     = "consolidating"
	StateStalled           = "stalled"
	StateStalledReserve    = "stalled_with_reserve"
	StateStalledEffortRise = "stalled_effort_rising"
	StateStalledEffortUnkn = "stalled_effort_unknown"
	StateRegressing        = "regressing"
)

// Flags (effortSignals.flags) and the default action.
const (
	FlagDeloadLikely    = "deloadLikely" // info only: the Coach never suggests a deload
	FlagEffortDropping  = "effortDropping"
	FlagEffortSpike     = "effortSpike"
	FlagFrequentFailure = "frequent_failure"
	FlagUnderEffort     = "under_effort"
	FlagEffortNotLogged = "effort_not_logged"

	ActionIncreaseReserve = "increase_reserve"
)

// Load modes of an exercise config.
const (
	LoadModeTotal    = "total"
	LoadModeAdded    = "added"
	LoadModeAssisted = "assisted"
)
