package fake

import (
	"encoding/json"
	"errors"
)

// The fake proposal generators read the same context the validators' model
// reads and answer with something the validators accept. They use local types:
// this package must not import coach.

type muscle struct {
	Group  string  `json:"group"`
	Factor float64 `json:"factor"`
}

type catalogItem struct {
	UUID         string   `json:"uuid"`
	Name         string   `json:"name"`
	MuscleGroups []muscle `json:"muscleGroups"`
}

type target struct {
	Sets      int      `json:"sets"`
	RepsMin   int      `json:"repsMin"`
	RepsMax   int      `json:"repsMax"`
	WeightKg  *float64 `json:"weightKg"`
	RIR       *int     `json:"rir"`
	ToFailure bool     `json:"toFailure"`
}

func simTarget() target { return target{Sets: 3, RepsMin: 8, RepsMax: 12} }

func catalogRef(c catalogItem) map[string]any { return map[string]any{"catalogUuid": c.UUID} }

func newRef(name string) map[string]any {
	return map[string]any{"new": map[string]any{
		"name":         name,
		"muscleGroups": []muscle{{Group: "full_body", Factor: 1}},
		"equipment":    "other",
		"type":         "compound",
		"howTo":        "Execução simulada (modo de teste).",
	}}
}

func swapAnswer(raw []byte) (string, error) {
	var c struct {
		Request struct {
			ExerciseUUID string `json:"exerciseUuid"`
			SplitUUID    string `json:"splitUuid"`
			UnitOrdinal  int    `json:"unitOrdinal"`
		} `json:"request"`
		Catalog []catalogItem `json:"catalog"`
	}
	if err := json.Unmarshal(raw, &c); err != nil || c.Request.ExerciseUUID == "" {
		return "", errors.New("fake: no swap request in the context")
	}
	with := newRef("Exercício alternativo simulado")
	if len(c.Catalog) > 0 {
		with = catalogRef(c.Catalog[0])
	}
	out := map[string]any{
		"replace": map[string]any{
			"splitUuid": c.Request.SplitUUID, "unitOrdinal": c.Request.UnitOrdinal, "exerciseUuid": c.Request.ExerciseUUID,
		},
		"with":      with,
		"target":    simTarget(),
		"rationale": "Troca simulada (modo de teste): nenhum modelo real foi consultado.",
	}
	b, err := json.Marshal(out)
	return string(b), err
}

func splitAnswer(raw []byte) (string, error) {
	var c struct {
		Athlete struct {
			DaysPerWeek *int `json:"daysPerWeek"`
		} `json:"athlete"`
		Request struct {
			ReplaceSplitUUID  *string  `json:"replaceSplitUuid"`
			KeepExerciseUUIDs []string `json:"keepExerciseUuids"`
		} `json:"request"`
		Catalog []catalogItem `json:"catalog"`
	}
	if err := json.Unmarshal(raw, &c); err != nil {
		return "", errors.New("fake: no split request in the context")
	}
	days := 3
	if d := c.Athlete.DaysPerWeek; d != nil && *d >= 1 && *d <= 7 {
		days = *d
	}
	rest := []int{}
	for d := 0; len(rest) < 7-days; d++ {
		rest = append(rest, 6-d)
	}
	type ex struct {
		Ref    map[string]any `json:"ref"`
		Target target         `json:"target"`
	}
	type unit struct {
		Ordinal   int    `json:"ordinal"`
		Label     string `json:"label"`
		Exercises []ex   `json:"exercises"`
	}
	byUUID := map[string]catalogItem{}
	for _, it := range c.Catalog {
		byUUID[it.UUID] = it
	}
	units := make([]unit, days)
	for i := range units {
		units[i] = unit{Ordinal: i, Label: "Dia " + string(rune('A'+i))}
	}
	used := map[int]map[string]bool{}
	add := func(i int, ref map[string]any, key string) {
		if used[i] == nil {
			used[i] = map[string]bool{}
		}
		if used[i][key] {
			return
		}
		used[i][key] = true
		units[i].Exercises = append(units[i].Exercises, ex{Ref: ref, Target: simTarget()})
	}
	for k, u := range c.Request.KeepExerciseUUIDs {
		it, ok := byUUID[u]
		if !ok {
			it = catalogItem{UUID: u}
		}
		add(k%days, catalogRef(it), "c:"+u)
	}
	for i := range units {
		for k := 0; k < 3 && len(c.Catalog) > 0; k++ {
			it := c.Catalog[(i*3+k)%len(c.Catalog)]
			add(i, catalogRef(it), "c:"+it.UUID)
		}
		if len(units[i].Exercises) == 0 {
			add(i, newRef("Exercício simulado "+string(rune('A'+i))), "n")
		}
	}
	out := map[string]any{
		"replaceSplitUuid": c.Request.ReplaceSplitUUID,
		"name":             "Split simulado",
		"mode":             "cyclic",
		"restWeekdays":     rest,
		"units":            units,
		"rationale":        "Split simulado (modo de teste): nenhum modelo real foi consultado.",
		"changes":          []string{"Proposta simulada, sem mudanças reais."},
	}
	b, err := json.Marshal(out)
	return string(b), err
}
