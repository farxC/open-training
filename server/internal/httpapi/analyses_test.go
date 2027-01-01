package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/coach"
	"github.com/farxC/open-training/server/internal/jobs"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/llm/fake"
)

// withRunner wires the real coach service and job runner over the fake provider.
func withRunner(t *testing.T, prov *fake.Provider) func(*Options) {
	return func(o *Options) {
		withCoach(prov, nil)(o)
		svc := &coach.Service{Store: o.Store, Vault: o.Vault, LLM: prov, Now: o.Now, Log: o.Logger}
		r := &jobs.Runner{Store: o.Store, Handle: svc.Handle, OnGiveUp: svc.GiveUp, Workers: 2, Log: o.Logger, Now: o.Now, Poll: 5 * time.Millisecond}
		ctx, cancel := context.WithCancel(context.Background())
		r.Start(ctx)
		t.Cleanup(func() { cancel(); r.Wait() })
		o.Waker = r
	}
}

func eventually(t *testing.T, what string, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if f() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timeout: %s", what)
}

type item struct {
	ID        string          `json:"id"`
	Kind      string          `json:"kind"`
	Status    string          `json:"status"`
	Stale     bool            `json:"stale"`
	Response  json.RawMessage `json:"response"`
	Detection json.RawMessage `json:"detection"`
	Error     *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
	Usage *struct {
		PromptTokens  *int    `json:"promptTokens"`
		Model         *string `json:"model"`
		PromptVersion *string `json:"promptVersion"`
		RulesVersion  int     `json:"rulesVersion"`
	} `json:"usage"`
	Proposals *[]any `json:"proposals"`
}

func setupCoach(t *testing.T, e *testEnv, token string) {
	t.Helper()
	expect(t, e.do("PUT", "/v1/me/openrouter-key", token, `{"key":"`+goodKey+`"}`), 200, "")
	expect(t, e.do("PUT", "/v1/me/settings", token, `{"model":"fake/coach-small"}`), 200, "")
}

// stalled history (4 equal weeks) plus today's session, analyzed.
func postStalledSession(t *testing.T, e *testEnv, token, prefix string) string {
	t.Helper()
	seedWeekly(t, e, token, prefix, []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	uuid := prefix + "-today"
	body := sessionBody(uuid, e.clock.Now().Format("2006-01-02"), "musculacao", 80, 6, 1, "")
	rec := e.do("POST", "/v1/sessions", token, body)
	expect(t, rec, 202, "")
	a := decode[struct{ Analysis struct{ ID, Status string } }](t, rec).Analysis
	if a.Status != "queued" {
		t.Fatalf("status = %s", a.Status)
	}
	return a.ID
}

func TestAnalysisEndToEnd(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	id := postStalledSession(t, e, a.Token, "p")

	eventually(t, "analysis done", func() bool {
		return decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")).Status == "done"
	})
	got := decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, ""))
	if got.Kind != "session" || got.Error != nil || got.Usage == nil || *got.Usage.Model != "fake/coach-small" ||
		*got.Usage.PromptVersion != "v1" || got.Usage.RulesVersion != 1 || *got.Usage.PromptTokens != 1200 ||
		got.Proposals == nil || len(*got.Proposals) != 0 || len(got.Detection) < 10 {
		t.Fatalf("%+v", got)
	}
	var resp coach.SessionAnalysis
	if err := json.Unmarshal(got.Response, &resp); err != nil || len(resp.Exercises) != 1 || resp.Exercises[0].Verdict != "estagnado" {
		t.Fatalf("%s %v", got.Response, err)
	}

	// by session: full items and an empty proposals list
	rec := e.do("GET", "/v1/analyses?session=p-today", a.Token, "")
	expect(t, rec, 200, "")
	list := decode[struct {
		Analyses  []item `json:"analyses"`
		Proposals []any  `json:"proposals"`
	}](t, rec)
	if len(list.Analyses) != 1 || list.Analyses[0].ID != id || list.Proposals == nil || len(list.Analyses[0].Response) < 10 {
		t.Fatalf("%s", rec.Body.String())
	}
	// light list: no response, no detection
	light := decode[struct{ Analyses []item }](t, e.do("GET", "/v1/analyses?limit=30", a.Token, ""))
	if len(light.Analyses) != 1 || len(light.Analyses[0].Response) != 0 || len(light.Analyses[0].Detection) != 0 || light.Analyses[0].Status != "done" {
		t.Fatalf("%+v", light)
	}
	expect(t, e.do("GET", "/v1/analyses?limit=0", a.Token, ""), 422, "validation_failed")
	expect(t, e.do("GET", "/v1/analyses?kind=propose_swap", a.Token, ""), 422, "validation_failed")

	// the context is what was sent, and never holds the key
	rec = e.do("GET", "/v1/analyses/"+id+"/context", a.Token, "")
	expect(t, rec, 200, "")
	if !strings.Contains(rec.Body.String(), "Supino reto com barra") || strings.Contains(rec.Body.String(), "SECRET") {
		t.Fatalf("%s", rec.Body.String())
	}
	for _, body := range []string{e.logs.String()} {
		if strings.Contains(body, "SECRET") {
			t.Fatal("key in the logs")
		}
	}
	// done and current: nothing to retry
	expect(t, e.do("POST", "/v1/analyses/"+id+"/retry", a.Token, ""), 422, "validation_failed")
}

func TestAnalysesAreIsolatedBetweenUsers(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a, b := e.pairNew("A"), e.pairNew("B")
	setupCoach(t, e, a.Token)
	id := postStalledSession(t, e, a.Token, "p")
	eventually(t, "done", func() bool { return decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")).Status == "done" })

	for _, c := range [][2]string{
		{"GET", "/v1/analyses/" + id}, {"GET", "/v1/analyses/" + id + "/context"}, {"POST", "/v1/analyses/" + id + "/retry"},
	} {
		expect(t, e.do(c[0], c[1], b.Token, ""), 404, "not_found")
	}
	for _, q := range []string{"?session=p-today", "?limit=30", "?kind=explain_exercise&exercise=ex-bench&limit=1"} {
		rec := e.do("GET", "/v1/analyses"+q, b.Token, "")
		expect(t, rec, 200, "")
		if n := len(decode[struct{ Analyses []item }](t, rec).Analyses); n != 0 {
			t.Fatalf("%s leaked %d analyses", q, n)
		}
	}
	expect(t, e.do("POST", "/v1/coach/explain-exercise", b.Token, `{"exerciseUuid":"ex-bench"}`), 404, "not_found")
	// B's retry of an unknown id is the same 404
	expect(t, e.do("POST", "/v1/analyses/nope/retry", b.Token, ""), 404, "not_found")
}

func TestRetryAfterFailureAndWaiting(t *testing.T) {
	calls := 0
	prov := &fake.Provider{Handler: func(n int, key string, r llm.Request) (llm.Response, error) {
		calls++
		if n == 1 {
			return llm.Response{}, &llm.Error{Code: llm.CodeInsufficientCredit}
		}
		s, err := fake.Generate(r)
		return llm.Response{Content: s, Model: r.Model, PromptTokens: 10, CompletionTokens: 5}, err
	}}
	e := newEnv(t, big, withRunner(t, prov))
	a := e.pairNew("A")

	// no key yet: the analysis waits, and a retry keeps it waiting
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	rec := e.do("POST", "/v1/sessions", a.Token, sessionBody("p-today", e.clock.Now().Format("2006-01-02"), "musculacao", 80, 6, 1, ""))
	expect(t, rec, 202, "")
	id := decode[struct{ Analysis struct{ ID, Status string } }](t, rec).Analysis
	if id.Status != "needs_key" {
		t.Fatalf("%+v", id)
	}
	rec = e.do("POST", "/v1/analyses/"+id.ID+"/retry", a.Token, "")
	expect(t, rec, 202, "")
	if r := decode[map[string]any](t, rec); r["status"] != "needs_key" || r["analysisId"] != id.ID {
		t.Fatalf("%v", r)
	}

	// key + model resume it; the first call fails for lack of credits
	setupCoach(t, e, a.Token)
	eventually(t, "failed", func() bool {
		return decode[item](t, e.do("GET", "/v1/analyses/"+id.ID, a.Token, "")).Status == "failed"
	})
	got := decode[item](t, e.do("GET", "/v1/analyses/"+id.ID, a.Token, ""))
	if got.Error == nil || got.Error.Code != "openrouter_insufficient_credits" || got.Error.Message == "" || len(got.Response) > 4 {
		t.Fatalf("%+v", got)
	}

	// retry recomputes the detection and runs again
	rec = e.do("POST", "/v1/analyses/"+id.ID+"/retry", a.Token, "")
	expect(t, rec, 202, "")
	eventually(t, "done after retry", func() bool { return decode[item](t, e.do("GET", "/v1/analyses/"+id.ID, a.Token, "")).Status == "done" })
	if got = decode[item](t, e.do("GET", "/v1/analyses/"+id.ID, a.Token, "")); got.Error != nil || calls != 2 {
		t.Fatalf("%+v calls=%d", got, calls)
	}
}

func TestRetryOfAQueuedAnalysisIsIdempotent(t *testing.T) {
	wk := &wakeCounter{}
	e := newEnv(t, big, withCoach(&fake.Provider{}, wk)) // no runner: jobs stay queued
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	id := postStalledSession(t, e, a.Token, "p")
	if wk.n.Load() != 1 {
		t.Fatalf("wakes = %d", wk.n.Load())
	}
	for i := 0; i < 2; i++ {
		rec := e.do("POST", "/v1/analyses/"+id+"/retry", a.Token, "")
		expect(t, rec, 202, "")
		if decode[map[string]any](t, rec)["status"] != "queued" {
			t.Fatalf("%s", rec.Body.String())
		}
	}
	var n int
	_ = e.rawDB().QueryRow(`SELECT COUNT(*) FROM jobs WHERE ref_id = ?`, id).Scan(&n)
	if n != 1 {
		t.Fatalf("jobs = %d", n)
	}
}

func TestExplainExerciseRoute(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	expect(t, e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`), 503, "not_configured")

	wk := &wakeCounter{}
	e = newEnv(t, big, withCoach(&fake.Provider{}, wk))
	a = e.pairNew("A")
	setupCoach(t, e, a.Token)
	expect(t, e.do("POST", "/v1/coach/explain-exercise", a.Token, `{}`), 422, "validation_failed")
	expect(t, e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench","x":1}`), 400, "bad_request")
	expect(t, e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`), 404, "not_found")

	// an exercise trained only long ago has nothing to explain
	old := e.clock.Now().AddDate(0, 0, -100).Format("2006-01-02")
	expect(t, e.do("POST", "/v1/sessions", a.Token, strings.Replace(sessionBody("old", old, "musculacao", 80, 6, 1, ""), `"analyze":true`, `"analyze":false`, 1)), 201, "")
	expect(t, e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`), 422, "validation_failed")

	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	wk.n.Store(0)
	rec := e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`)
	expect(t, rec, 202, "")
	first := decode[map[string]string](t, rec)
	if first["status"] != "queued" || first["analysisId"] == "" || wk.n.Load() != 1 {
		t.Fatalf("%v wakes=%d", first, wk.n.Load())
	}
	// a second request while it waits reuses the same analysis
	rec = e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`)
	expect(t, rec, 202, "")
	if decode[map[string]string](t, rec)["analysisId"] != first["analysisId"] {
		t.Fatalf("not reused: %s", rec.Body.String())
	}
	// resume the screen: last explanation of the exercise
	rec = e.do("GET", "/v1/analyses?kind=explain_exercise&exercise=ex-bench&limit=1", a.Token, "")
	expect(t, rec, 200, "")
	if l := decode[struct{ Analyses []item }](t, rec).Analyses; len(l) != 1 || l[0].ID != first["analysisId"] || l[0].Kind != "explain_exercise" {
		t.Fatalf("%s", rec.Body.String())
	}
}

func TestExplainExerciseEndToEnd(t *testing.T) {
	e := newEnv(t, big, withRunner(t, &fake.Provider{Generate: fake.Generate}))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	rec := e.do("POST", "/v1/coach/explain-exercise", a.Token, `{"exerciseUuid":"ex-bench"}`)
	expect(t, rec, 202, "")
	id := decode[map[string]string](t, rec)["analysisId"]
	eventually(t, "done", func() bool { return decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, "")).Status == "done" })
	var x coach.ExerciseExplanation
	got := decode[item](t, e.do("GET", "/v1/analyses/"+id, a.Token, ""))
	if err := json.Unmarshal(got.Response, &x); err != nil || x.ExerciseUUID != "ex-bench" || len(x.Actions) == 0 {
		t.Fatalf("%s %v", got.Response, err)
	}
	// retry of an explanation that is done and current is refused
	expect(t, e.do("POST", "/v1/analyses/"+id+"/retry", a.Token, ""), 422, "validation_failed")
}

func TestPostSessionLatencyWithLargeHistory(t *testing.T) {
	if testing.Short() {
		t.Skip("large fixture")
	}
	e := newEnv(t, big, withCoach(&fake.Provider{}, nil))
	a := e.pairNew("A")
	setupCoach(t, e, a.Token)
	db := e.rawDB()
	defer db.Close()

	// ~2 years of history for this user, plus other users' data so the tables
	// are large: ~10k sessions by default, ~50k with OT_LARGE_TESTS=1.
	cfg := benchCfg
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	ts := e.clock.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	stmts := map[string]*sql.Stmt{}
	mustExec := func(q string, args ...any) {
		st, ok := stmts[q]
		if !ok {
			var err error
			if st, err = tx.Prepare(q); err != nil {
				t.Fatal(err)
			}
			stmts[q] = st
		}
		if _, err := st.Exec(args...); err != nil {
			t.Fatal(err)
		}
	}
	others, perUser := 20, 500
	if os.Getenv("OT_LARGE_TESTS") == "1" {
		others = 100
	}
	users := []string{a.UserID}
	for i := 0; i < others; i++ {
		u := sprintf("bulk-%d", i)
		mustExec(`INSERT INTO users (id, created_at) VALUES (?, ?)`, u, ts)
		users = append(users, u)
	}
	hash := make([]byte, 64)
	for _, u := range users {
		mustExec(`INSERT OR IGNORE INTO exercises (user_id, uuid, name, equipment, type, modality, is_custom, is_archived, config_json, muscle_groups_json, updated_at)
		          VALUES (?, 'ex-bench', 'Supino reto com barra', 'barbell', 'compound', 'musculacao', 0, 0, ?, '[]', ?)`, u, cfg, ts)
		n := perUser
		if u == a.UserID {
			n = 300
		}
		for i := 0; i < n; i++ {
			day := e.clock.Now().AddDate(0, 0, -1-(i*730/n)).Format("2006-01-02")
			s := sprintf("b%d", i)
			mustExec(`INSERT INTO sessions (user_id, uuid, date, modality, payload_hash, received_at) VALUES (?, ?, ?, 'musculacao', ?, ?)`, u, s, day, hash, ts)
			mustExec(`INSERT INTO session_exercises (user_id, session_uuid, exercise_uuid, "order", config_json, muscle_groups_json) VALUES (?, ?, 'ex-bench', 0, ?, '[]')`, u, s, cfg)
			for k := 1; k <= 4; k++ {
				mustExec(`INSERT INTO sets (user_id, session_uuid, exercise_uuid, set_number, reps, weight_kg, rir, failure) VALUES (?, ?, 'ex-bench', ?, 8, 80, 2, 0)`, u, s, k)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	body := sessionBody("latency-today", e.clock.Now().Format("2006-01-02"), "musculacao", 80, 8, 2, "")
	start := time.Now()
	rec := e.do("POST", "/v1/sessions", a.Token, body)
	took := time.Since(start)
	expect(t, rec, 202, "")
	if took > 300*time.Millisecond {
		t.Fatalf("POST /v1/sessions took %v with %d sessions in the database (limit 300 ms)", took, others*perUser+300)
	}
	t.Logf("POST /v1/sessions: %v", took)
}
