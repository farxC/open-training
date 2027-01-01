package ingest

import (
	"encoding/json"
	"strings"
	"testing"
)

func cat(string) (Config, []MuscleGroup, bool) { return Config{}, nil, true }

func session(t *testing.T, js string) Session {
	t.Helper()
	var s Session
	if err := json.Unmarshal([]byte(js), &s); err != nil {
		t.Fatal(err)
	}
	return s
}

const base = `{"uuid":"s1","date":"2026-12-30","modality":"musculacao","sets":[
 {"exercise_uuid":"e1","set_number":1,"reps":5,"weight_kg":80,"failure":0},
 {"exercise_uuid":"e2","set_number":1,"reps":8,"weight_kg":20,"failure":1}]}`

func TestFlagAcceptsIntsAndBools(t *testing.T) {
	var f struct{ A, B, C, D Flag }
	if err := json.Unmarshal([]byte(`{"A":1,"B":0,"C":true,"D":null}`), &f); err != nil || f.A != 1 || f.B != 0 || f.C != 1 || f.D != 0 {
		t.Fatalf("%+v %v", f, err)
	}
	if err := json.Unmarshal([]byte(`{"A":2}`), &f); err == nil {
		t.Fatal("2 is not a flag")
	}
}

func TestSessionHashHalves(t *testing.T) {
	s := session(t, base)
	h1 := SessionHash(s, nil, nil)
	if h1 != SessionHash(session(t, base), nil, nil) {
		t.Fatal("hash must be stable")
	}
	// an empty check-in is the same as none
	if h1 != SessionHash(s, nil, &Checkin{}) {
		t.Fatal("empty check-in changed the hash")
	}
	ci := &Checkin{SessionRPE: new(int)}
	*ci.SessionRPE = 8
	h2 := SessionHash(s, nil, ci)
	if h1 == h2 || !DataEqual(h1[:], h2[:]) {
		t.Fatal("the check-in must change the hash but not the data half")
	}
	other := session(t, strings.Replace(base, `"reps":5`, `"reps":6`, 1))
	h3 := SessionHash(other, nil, nil)
	if DataEqual(h1[:], h3[:]) {
		t.Fatal("changed sets must change the data half")
	}
	if DataEqual(h1[:10], h3[:10]) {
		t.Fatal("short hashes are never equal")
	}
}

func TestNormalizeSessionDerivesSnapshots(t *testing.T) {
	s := session(t, base)
	if err := NormalizeSession(&s, cat); err != nil {
		t.Fatal(err)
	}
	if len(s.Exercises) != 2 || s.Exercises[0].ExerciseUUID != "e1" || s.Exercises[1].ExerciseUUID != "e2" || s.Exercises[1].Order != 1 {
		t.Fatalf("%+v", s.Exercises)
	}
	missing := session(t, base)
	err := NormalizeSession(&missing, func(u string) (Config, []MuscleGroup, bool) { return Config{}, nil, u == "e1" })
	if !IsValidation(err) || !strings.Contains(err.Error(), "e2") {
		t.Fatalf("%v", err)
	}
}

func TestNormalizeRejects(t *testing.T) {
	for name, js := range map[string]string{
		"nan-like weight":     strings.Replace(base, `"weight_kg":80`, `"weight_kg":1e9`, 1),
		"zero set number":     strings.Replace(base, `"set_number":1,"reps":5`, `"set_number":0,"reps":5`, 1),
		"negative reps":       strings.Replace(base, `"reps":5`, `"reps":-5`, 1),
		"long notes":          strings.Replace(base, `"failure":0}`, `"failure":0,"notes":"`+strings.Repeat("x", 2001)+`"}`, 1),
		"bad duration":        strings.Replace(base, `"modality"`, `"duration_seconds":-4,"modality"`, 1),
		"modality uppercase":  strings.Replace(base, `"musculacao"`, `"Musculacao"`, 1),
		"date without day":    strings.Replace(base, `2026-12-30`, `2026-12`, 1),
		"impossible calendar": strings.Replace(base, `2026-12-30`, `2026-13-40`, 1),
	} {
		s := session(t, js)
		if err := NormalizeSession(&s, cat); !IsValidation(err) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// a date with a time is accepted
	s := session(t, strings.Replace(base, `2026-12-30`, `2026-12-30T21:00:00.000Z`, 1))
	if err := NormalizeSession(&s, cat); err != nil {
		t.Fatal(err)
	}
}

func TestNormalizeCheckinTrimsAndChecksRanges(t *testing.T) {
	txt := "  dor no ombro  "
	c := &Checkin{PainText: &txt}
	if err := NormalizeCheckin(c); err != nil || *c.PainText != "dor no ombro" {
		t.Fatalf("%v %v", c, err)
	}
	blank := "   "
	c = &Checkin{Notes: &blank}
	if err := NormalizeCheckin(c); err != nil || c.Notes != nil || !c.Empty() {
		t.Fatalf("%+v %v", c, err)
	}
	ctl := "a\x00b"
	if err := NormalizeCheckin(&Checkin{Notes: &ctl}); !IsValidation(err) {
		t.Fatalf("%v", err)
	}
	if (*Checkin)(nil).Empty() != true {
		t.Fatal("nil check-in is empty")
	}
}

func TestNormalizeDefaultsOfOlderExports(t *testing.T) {
	var e Exercise
	if err := json.Unmarshal([]byte(`{"uuid":"x","name":" Rosca ","muscle_groups":[{"muscle_group":"biceps","counting_factor":1}]}`), &e); err != nil {
		t.Fatal(err)
	}
	if err := NormalizeExercise(&e); err != nil || e.Name != "Rosca" || e.Modality != "musculacao" {
		t.Fatalf("%+v %v", e, err)
	}
}
