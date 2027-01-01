// Package ingest holds the wire types of the app's export format (v9) and
// their validation. The Coach API reuses the export types on purpose (design
// §8): the app already produces them, and they are the contract with it.
//
// Decoding is lenient with unknown fields (the app's export grows, and parts
// such as fitImport or trainingPrograms are not mirrored) and strict with
// everything the server stores or computes with.
package ingest

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
)

// Export format versions the server accepts (the app accepts 7, 8 and 9).
const (
	CurrentExportFormat = 9
	MinExportFormat     = 7
)

// Flag is the app's 0|1 integer boolean; true/false are accepted too.
type Flag int

func (f *Flag) UnmarshalJSON(b []byte) error {
	switch string(bytes.TrimSpace(b)) {
	case "0", "false", "null":
		*f = 0
	case "1", "true":
		*f = 1
	default:
		return fmt.Errorf("esperado 0 ou 1, recebido %s", b)
	}
	return nil
}

type MuscleGroup struct {
	MuscleGroup    string  `json:"muscle_group"`
	CountingFactor float64 `json:"counting_factor"`
}

// Config is the exercise configuration snapshot. Its marshalled form is the
// canonical text stored in config_json and compared to find config changes.
type Config struct {
	ResistanceCurve   string   `json:"resistance_curve"`
	LoadType          string   `json:"load_type"`
	PulleyType        *string  `json:"pulley_type"`
	Laterality        string   `json:"laterality"`
	ROM               string   `json:"rom"`
	UsesBench         Flag     `json:"uses_bench"`
	BenchAngleDegrees *float64 `json:"bench_angle_degrees"`
	GripType          *string  `json:"grip_type"`
	GripWidth         *string  `json:"grip_width"`
	UsesBodyweight    Flag     `json:"uses_bodyweight"`
	LoadMode          *string  `json:"load_mode"`
}

type Exercise struct {
	UUID               string        `json:"uuid"`
	Name               string        `json:"name"`
	MuscleGroups       []MuscleGroup `json:"muscle_groups"`
	Equipment          string        `json:"equipment"`
	Type               string        `json:"type"`
	IsCustom           Flag          `json:"is_custom"`
	Modality           string        `json:"modality"`
	Config             Config        `json:"config"`
	IsArchived         Flag          `json:"is_archived"`
	ParentExerciseUUID *string       `json:"parent_exercise_uuid"`
	IsDefaultVariation Flag          `json:"is_default_variation"`
}

type Set struct {
	ExerciseUUID string   `json:"exercise_uuid"`
	SetNumber    int      `json:"set_number"`
	Reps         int      `json:"reps"`
	WeightKg     float64  `json:"weight_kg"`
	RPE          *float64 `json:"rpe"`
	RIR          *float64 `json:"rir"`
	Notes        *string  `json:"notes"`
	DistanceKm   *float64 `json:"distance_km"`
	DurationSec  *float64 `json:"duration_sec"`
	PaceSec      *float64 `json:"pace_sec"`
	Failure      Flag     `json:"failure"`
}

type SessionExercise struct {
	ExerciseUUID string        `json:"exercise_uuid"`
	Order        int           `json:"order"`
	Config       Config        `json:"config"`
	MuscleGroups []MuscleGroup `json:"muscle_groups"`
}

type Session struct {
	UUID            string            `json:"uuid"`
	Date            string            `json:"date"`
	Name            *string           `json:"name"`
	Notes           *string           `json:"notes"`
	DurationSeconds *float64          `json:"duration_seconds"`
	StartTime       *string           `json:"start_time"`
	EndTime         *string           `json:"end_time"`
	Modality        string            `json:"modality"`
	Sets            []Set             `json:"sets"`
	Exercises       []SessionExercise `json:"exercises,omitempty"`
}

type UnitExercise struct {
	ExerciseUUID      string   `json:"exercise_uuid"`
	Order             int      `json:"order"`
	TargetSets        *int     `json:"target_sets"`
	TargetReps        *int     `json:"target_reps"`
	TargetRepsMax     *int     `json:"target_reps_max"`
	TargetWeightKg    *float64 `json:"target_weight_kg"`
	TargetDistanceKm  *float64 `json:"target_distance_km"`
	TargetDurationMin *float64 `json:"target_duration_min"`
	RunType           *string  `json:"run_type"`
	TargetPaceSec     *float64 `json:"target_pace_sec"`
	IntervalReps      *int     `json:"interval_reps"`
	IntervalWorkSec   *float64 `json:"interval_work_sec"`
	IntervalWorkKm    *float64 `json:"interval_work_km"`
	IntervalRestSec   *float64 `json:"interval_rest_sec"`
}

type Unit struct {
	Ordinal   int            `json:"ordinal"`
	Label     string         `json:"label"`
	Exercises []UnitExercise `json:"exercises"`
}

// Split is one routine split. Archived is not part of the app's export; it is
// set by PUT /v1/routine.
type Split struct {
	UUID         string  `json:"uuid"`
	Name         string  `json:"name"`
	Mode         string  `json:"mode"`
	Modality     string  `json:"modality"`
	AnchorDate   *string `json:"anchor_date"`
	RestWeekdays []int   `json:"rest_weekdays"`
	Order        int     `json:"order"`
	Units        []Unit  `json:"units"`
	Archived     bool    `json:"archived"`
}

// Payload is the app's full export (POST /v1/sync/bootstrap). Programs, fit
// and health imports are accepted and ignored.
type Payload struct {
	ExportFormatVersion int        `json:"exportFormatVersion"`
	ExportedAt          string     `json:"exportedAt"`
	AppSchemaVersion    int        `json:"appSchemaVersion"`
	Exercises           []Exercise `json:"exercises"`
	Sessions            []Session  `json:"sessions"`
	RoutineSplits       []Split    `json:"routineSplits"`
}

type RoutineRef struct {
	SplitUUID   string `json:"splitUuid"`
	UnitOrdinal int    `json:"unitOrdinal"`
}

// Checkin is the optional per-session check-in (design §9). 1 is the worst,
// 5 the best, for sleep, readiness, soreness and stress.
type Checkin struct {
	SessionRPE *int    `json:"sessionRpe"`
	Sleep      *int    `json:"sleep"`
	Readiness  *int    `json:"readiness"`
	Soreness   *int    `json:"soreness"`
	Stress     *int    `json:"stress"`
	PainRegion *string `json:"painRegion"`
	PainText   *string `json:"painText"`
	Notes      *string `json:"notes"`
}

// Empty reports whether nothing was filled in.
func (c *Checkin) Empty() bool {
	return c == nil || *c == Checkin{}
}

// SessionRequest is the body of POST /v1/sessions.
type SessionRequest struct {
	Session    Session     `json:"session"`
	Exercises  []Exercise  `json:"exercises"`
	RoutineRef *RoutineRef `json:"routineRef"`
	Checkin    *Checkin    `json:"checkin"`
	Analyze    bool        `json:"analyze"`
}

// Hash is stored in sessions.payload_hash: 64 bytes, the SHA-256 of the
// canonical session data followed by the SHA-256 of its context (routine
// reference and check-in). The bootstrap compares only the first half, so
// re-sending a backup never erases a check-in; POST /v1/sessions compares both
// halves, so the check-in is part of the payload hash (design §8).
type Hash [64]byte

// SessionHash computes the hash of a session with its context.
func SessionHash(s Session, ref *RoutineRef, c *Checkin) Hash {
	var h Hash
	copy(h[:32], canonicalSum(s))
	if c.Empty() {
		c = nil
	}
	copy(h[32:], canonicalSum(struct {
		RoutineRef *RoutineRef `json:"routineRef"`
		Checkin    *Checkin    `json:"checkin"`
	}{ref, c}))
	return h
}

// DataEqual compares only the session data halves.
func DataEqual(a, b []byte) bool { return len(a) >= 32 && len(b) >= 32 && bytes.Equal(a[:32], b[:32]) }

// canonicalSum hashes the marshalled form of a typed value. The types above
// have a fixed field order and no maps, so the encoding is deterministic.
func canonicalSum(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err) // plain data types: cannot fail
	}
	sum := sha256.Sum256(b)
	return sum[:]
}
