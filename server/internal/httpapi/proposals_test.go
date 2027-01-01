package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/farxC/open-training/server/internal/llm/fake"
)

type propItem struct {
	ID          string          `json:"id"`
	AnalysisID  string          `json:"analysisId"`
	Kind        string          `json:"kind"`
	Status      string          `json:"status"`
	Payload     json.RawMessage `json:"payload"`
	RoutineHash string          `json:"routineHash"`
	DecidedAt   *string         `json:"decidedAt"`
	Applied     json.RawMessage `json:"applied"`
}

type propList struct {
	Proposals []propItem `json:"proposals"`
}

// seedRoutine mirrors a catalog and one routine (sp-1 with ex-bench in unit 0).
func seedRoutine(t *testing.T, e *testEnv, token string) {
	t.Helper()
	expect(t, e.do("PUT", "/v1/catalog", token, `{"exercises":[`+exerciseJSON("ex-bench", "Supino reto")+`,`+exerciseJSON("ex-fly", "Crucifixo")+`]}`), 200, "")
	expect(t, e.do("PUT", "/v1/routine", token, `{"splits":[`+splitJSON("sp-1", false)+`,`+splitJSON("sp-arch", true)+`]}`), 200, "")
}

func proposeSwap(t *testing.T, e *testEnv, token string) string {
	t.Helper()
	rec := e.do("POST", "/v1/coach/propose-swap", token, `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":0,"reason":"dor no ombro"}`)
	expect(t, rec, 202, "")
	id := decode[struct{ AnalysisID string }](t, rec).AnalysisID
	if id == "" {
		t.Fatal(rec.Body.String())
	}
	eventually(t, "swap done", func() bool {
		return decode[item](t, e.do("GET", "/v1/analyses/"+id, token, "")).Status == "done"
	})
	return id
}

func pending(t *testing.T, e *testEnv, token string) []propItem {
	t.Helper()
	rec := e.do("GET", "/v1/proposals?status=pending", token, "")
	expect(t, rec, 200, "")
	return decode[propList](t, rec).Proposals
}

func TestProposeSwapEndToEnd(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedRoutine(t, e, a.Token)
	id := proposeSwap(t, e, a.Token)

	list := pending(t, e, a.Token)
	if len(list) != 1 || list[0].AnalysisID != id || list[0].Kind != "swap" || list[0].Status != "pending" || list[0].RoutineHash == "" || string(list[0].Applied) != "null" {
		t.Fatalf("%+v", list)
	}
	var payload struct {
		Replace struct {
			SplitUUID    string `json:"splitUuid"`
			UnitOrdinal  int    `json:"unitOrdinal"`
			ExerciseUUID string `json:"exerciseUuid"`
		} `json:"replace"`
		Rationale string `json:"rationale"`
	}
	if err := json.Unmarshal(list[0].Payload, &payload); err != nil || payload.Replace.ExerciseUUID != "ex-bench" || payload.Replace.SplitUUID != "sp-1" || payload.Rationale == "" {
		t.Fatalf("%s %v", list[0].Payload, err)
	}

	// the analysis carries its proposals, in get and in the kind-filtered list
	got := decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, ""))
	if got.Kind != "propose_swap" || got.Proposals == nil || len(*got.Proposals) != 1 {
		t.Fatalf("%+v", got)
	}
	rec := e.do("GET", "/v1/analyses?kind=propose_swap", a.Token, "")
	expect(t, rec, 200, "")
	byKind := decode[struct{ Analyses []item }](t, rec)
	if len(byKind.Analyses) != 1 || byKind.Analyses[0].Proposals == nil || len(*byKind.Analyses[0].Proposals) != 1 {
		t.Fatalf("%s", rec.Body.String())
	}

	// decisions: accept, revert, repeat (idempotent), invalid transition
	pid := list[0].ID
	rec = e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"accepted","appliedSplitUuid":"sp-1","createdExerciseUuids":["ex-new"]}`)
	expect(t, rec, 200, "")
	d := decode[propItem](t, rec)
	if d.Status != "accepted" || d.DecidedAt == nil || !strings.Contains(string(d.Applied), "ex-new") {
		t.Fatalf("%+v %s", d, d.Applied)
	}
	if len(pending(t, e, a.Token)) != 0 {
		t.Fatal("still pending")
	}
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"accepted"}`), 200, "")
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"rejected"}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"reverted"}`), 200, "")
	rec = e.do("GET", "/v1/proposals?status=reverted", a.Token, "")
	expect(t, rec, 200, "")
	if l := decode[propList](t, rec).Proposals; len(l) != 1 || l[0].Status != "reverted" {
		t.Fatalf("%s", rec.Body.String())
	}

	// bad input
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"maybe"}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"rejected","appliedSplitUuid":"sp-1"}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", a.Token, `{"decision":"accepted","bogus":1}`), 400, "bad_request")
	expect(t, e.do("POST", "/v1/proposals/nope/decision", a.Token, `{"decision":"accepted"}`), 404, "not_found")
	expect(t, e.do("GET", "/v1/proposals?status=bogus", a.Token, ""), 422, "validation_failed")
}

func TestProposeSwapValidation(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedRoutine(t, e, a.Token)
	cases := []struct {
		name, body string
		code       int
		err        string
	}{
		{"unknown exercise", `{"exerciseUuid":"nope","splitUuid":"sp-1","unitOrdinal":0}`, 404, "not_found"},
		{"unknown split", `{"exerciseUuid":"ex-bench","splitUuid":"nope","unitOrdinal":0}`, 404, "not_found"},
		{"archived split", `{"exerciseUuid":"ex-bench","splitUuid":"sp-arch","unitOrdinal":0}`, 422, "validation_failed"},
		{"exercise not in unit", `{"exerciseUuid":"ex-fly","splitUuid":"sp-1","unitOrdinal":0}`, 422, "validation_failed"},
		{"unit missing", `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":5}`, 422, "validation_failed"},
		{"reason too long", `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":0,"reason":"` + strings.Repeat("x", 281) + `"}`, 422, "validation_failed"},
		{"no ids", `{"unitOrdinal":0}`, 422, "validation_failed"},
		{"unknown field", `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":0,"x":1}`, 400, "bad_request"},
	}
	for _, c := range cases {
		rec := e.do("POST", "/v1/coach/propose-swap", a.Token, c.body)
		if rec.Code != c.code {
			t.Errorf("%s: %d %s", c.name, rec.Code, rec.Body.String())
			continue
		}
		expect(t, rec, c.code, c.err)
	}
	expect(t, e.do("POST", "/v1/coach/propose-swap", "", `{}`), 401, "")
}

func TestProposeSplitEndToEnd(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedRoutine(t, e, a.Token)

	rec := e.do("POST", "/v1/coach/propose-split", a.Token, `{"reason":"quero focar em peito","keepExerciseUuids":["ex-bench"]}`)
	expect(t, rec, 202, "")
	id := decode[struct{ AnalysisID string }](t, rec).AnalysisID
	eventually(t, "split done", func() bool {
		return decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")).Status == "done"
	})
	list := pending(t, e, a.Token)
	if len(list) != 1 || list[0].Kind != "split" || list[0].AnalysisID != id {
		t.Fatalf("%+v", list)
	}
	var p struct {
		ReplaceSplitUUID *string `json:"replaceSplitUuid"`
		Name             string  `json:"name"`
		Mode             string  `json:"mode"`
		RestWeekdays     []int   `json:"restWeekdays"`
		Units            []struct {
			Ordinal   int `json:"ordinal"`
			Exercises []struct {
				Ref struct {
					CatalogUUID *string `json:"catalogUuid"`
				} `json:"ref"`
			} `json:"exercises"`
		} `json:"units"`
		Changes []string `json:"changes"`
	}
	if err := json.Unmarshal(list[0].Payload, &p); err != nil || p.ReplaceSplitUUID == nil || *p.ReplaceSplitUUID != "sp-1" ||
		p.Name == "" || len(p.Units) == 0 || len(p.Changes) == 0 || p.RestWeekdays == nil {
		t.Fatalf("%s %v", list[0].Payload, err)
	}
	kept := false
	for _, u := range p.Units {
		for _, ex := range u.Exercises {
			kept = kept || (ex.Ref.CatalogUUID != nil && *ex.Ref.CatalogUUID == "ex-bench")
		}
	}
	if !kept {
		t.Fatalf("keepExerciseUuids ignored: %s", list[0].Payload)
	}
	rec = e.do("GET", "/v1/analyses?kind=propose_split", a.Token, "")
	expect(t, rec, 200, "")
	if l := decode[struct{ Analyses []item }](t, rec).Analyses; len(l) != 1 || l[0].Proposals == nil || len(*l[0].Proposals) != 1 {
		t.Fatalf("%s", rec.Body.String())
	}

	// validation
	expect(t, e.do("POST", "/v1/coach/propose-split", a.Token, `{"replaceSplitUuid":"nope"}`), 404, "not_found")
	expect(t, e.do("POST", "/v1/coach/propose-split", a.Token, `{"replaceSplitUuid":"sp-arch"}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/coach/propose-split", a.Token, `{"keepExerciseUuids":["nope"]}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/coach/propose-split", a.Token, `{"reason":"`+strings.Repeat("x", 281)+`"}`), 422, "validation_failed")
}

func TestProposalExpiresWhenRoutineChanges(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedRoutine(t, e, a.Token)
	proposeSwap(t, e, a.Token)
	if len(pending(t, e, a.Token)) != 1 {
		t.Fatal("no pending proposal")
	}
	// another split appears: the routine hash changes, the proposal expires
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-1", false)+`,`+splitJSON("sp-2", false)+`]}`), 200, "")
	if n := len(pending(t, e, a.Token)); n != 0 {
		t.Fatalf("pending = %d", n)
	}
	rec := e.do("GET", "/v1/proposals?status=expired", a.Token, "")
	expect(t, rec, 200, "")
	if l := decode[propList](t, rec).Proposals; len(l) != 1 {
		t.Fatalf("%s", rec.Body.String())
	}
}

func TestProposalExpiresWhenExerciseVanishes(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedRoutine(t, e, a.Token)
	proposeSwap(t, e, a.Token)
	if p := pending(t, e, a.Token); len(p) != 1 || !strings.Contains(string(p[0].Payload), `"catalogUuid":"ex-fly"`) {
		t.Fatalf("the fake should swap in the catalog's fly: %+v", p)
	}
	// the incoming exercise is archived in the catalog (routine hash untouched): read-time expiry
	archived := strings.Replace(exerciseJSON("ex-fly", "Crucifixo"), `"is_archived":0`, `"is_archived":1`, 1)
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+archived+`]}`), 200, "")
	if n := len(pending(t, e, a.Token)); n != 0 {
		t.Fatalf("pending = %d", n)
	}
	// accepted still goes through on an expired proposal (the app may have applied it first)
	rec := e.do("GET", "/v1/proposals?status=expired", a.Token, "")
	l := decode[propList](t, rec).Proposals
	if len(l) != 1 {
		t.Fatalf("%s", rec.Body.String())
	}
	expect(t, e.do("POST", "/v1/proposals/"+l[0].ID+"/decision", a.Token, `{"decision":"accepted"}`), 200, "")
}

func TestProposeRetryFailed(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	seedRoutine(t, e, a.Token)
	// no key yet: the analysis waits for one
	rec := e.do("POST", "/v1/coach/propose-swap", a.Token, `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":0}`)
	expect(t, rec, 202, "")
	id := decode[struct{ AnalysisID string }](t, rec).AnalysisID
	if got := decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")); got.Status != "needs_key" {
		t.Fatalf("%+v", got)
	}
	setupCoach(t, e, a.Token)
	eventually(t, "done after the key", func() bool {
		return decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")).Status == "done"
	})
	// a finished proposal is not redone
	expect(t, e.do("POST", "/v1/analyses/"+id+"/retry", a.Token, ""), 422, "validation_failed")
}

func TestProposalsIsolation(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	b := e.pairNew("B")
	setupCoach(t, e, a.Token)
	setupCoach(t, e, b.Token)
	seedRoutine(t, e, a.Token)
	aid := proposeSwap(t, e, a.Token)
	pid := pending(t, e, a.Token)[0].ID

	if len(pending(t, e, b.Token)) != 0 {
		t.Fatal("B sees A's proposal")
	}
	expect(t, e.do("POST", "/v1/proposals/"+pid+"/decision", b.Token, `{"decision":"accepted"}`), 404, "not_found")
	expect(t, e.do("GET", "/v1/analyses/"+aid, b.Token, ""), 404, "not_found")
	expect(t, e.do("POST", "/v1/coach/propose-swap", b.Token, `{"exerciseUuid":"ex-bench","splitUuid":"sp-1","unitOrdinal":0}`), 404, "not_found")
	expect(t, e.do("POST", "/v1/coach/propose-split", b.Token, `{"replaceSplitUuid":"sp-1"}`), 404, "not_found")
	expect(t, e.do("POST", "/v1/coach/propose-split", b.Token, `{"keepExerciseUuids":["ex-bench"]}`), 422, "validation_failed")
	if got := pending(t, e, a.Token); len(got) != 1 || got[0].Status != "pending" {
		t.Fatalf("A's proposal changed: %+v", got)
	}
}
