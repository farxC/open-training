package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/detect"
)

func fixture(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile("../../testdata/export_v9.json")
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// big raises the body limits so the fixtures fit in the default test limit.
func big(o *Options) { o.MaxBodyBytes = 1 << 20 }

func count(t *testing.T, e *testEnv, table, uid string) int { return countFor(t, e, table, uid) }

const benchCfg = `{"resistance_curve":"bell","load_type":"free","pulley_type":null,"laterality":"bilateral","rom":"full","uses_bench":1,"bench_angle_degrees":0,"grip_type":"pronated","grip_width":"medium","uses_bodyweight":0,"load_mode":null}`

func exerciseJSON(uuid, name string) string {
	return fmt.Sprintf(`{"uuid":%q,"name":%q,"muscle_groups":[{"muscle_group":"chest","counting_factor":1}],"equipment":"barbell","type":"compound","is_custom":0,"modality":"musculacao","config":%s,"is_archived":0,"parent_exercise_uuid":null,"is_default_variation":1}`, uuid, name, benchCfg)
}

// sessionBody builds a POST /v1/sessions body with one set per rir entry.
func sessionBody(uuid, date, modality string, weight float64, reps int, rir float64, extra string) string {
	set := fmt.Sprintf(`{"exercise_uuid":"ex-bench","set_number":1,"reps":%d,"weight_kg":%g,"rpe":null,"rir":%g,"failure":0}`, reps, weight, rir)
	return fmt.Sprintf(`{"session":{"uuid":%q,"date":%q,"modality":%q,"sets":[%s]},"exercises":[%s],"analyze":true%s}`,
		uuid, date, modality, set, exerciseJSON("ex-bench", "Supino reto com barra"), extra)
}

func TestBootstrapIdempotent(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	rec := e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t))
	expect(t, rec, 200, "")
	got := decode[map[string]int](t, rec)
	if got["exercises"] != 2 || got["sessions"] != 2 || got["splits"] != 1 {
		t.Fatalf("counts = %v", got)
	}
	snapshot := func() string {
		var b strings.Builder
		for _, tb := range []string{"exercises", "sessions", "session_exercises", "sets", "checkins", "splits", "analyses", "jobs"} {
			fmt.Fprintf(&b, "%s=%d ", tb, count(t, e, tb, a.UserID))
		}
		return b.String()
	}
	first := snapshot()
	if first != "exercises=2 sessions=2 session_exercises=3 sets=4 checkins=0 splits=1 analyses=0 jobs=0 " {
		t.Fatalf("after bootstrap: %s", first)
	}
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	if again := snapshot(); again != first {
		t.Fatalf("not idempotent:\n%s\n%s", first, again)
	}
	// the derived snapshot of s-2 (no "exercises" in the payload) comes from the catalog
	var cfg string
	if err := e.rawDB().QueryRow(`SELECT config_json FROM session_exercises WHERE session_uuid='s-2'`).Scan(&cfg); err != nil || !strings.Contains(cfg, `"grip_type":"pronated"`) {
		t.Fatalf("derived config: %q %v", cfg, err)
	}
	// the mirrored values survive the round trip
	var w float64
	var rir *float64
	if err := e.rawDB().QueryRow(`SELECT weight_kg, rir FROM sets WHERE session_uuid='s-1' AND exercise_uuid='ex-bench' AND set_number=1`).Scan(&w, &rir); err != nil || w != 60 || rir == nil || *rir != 3 {
		t.Fatalf("set: %v %v %v", w, rir, err)
	}
}

func TestBootstrapKeepsCheckinAndStalesAnalysis(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	checkin := `,"checkin":{"sessionRpe":8,"sleep":2,"readiness":3,"soreness":3,"stress":4,"painRegion":null,"painText":null,"notes":null}`
	rec := e.do("POST", "/v1/sessions", a.Token, sessionBody("s-1", "2026-12-22", "musculacao", 70, 6, 2, checkin))
	expect(t, rec, 202, "")
	// the bootstrap re-sends s-1 with other data: the check-in stays, the analysis goes stale
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	if n := count(t, e, "checkins", a.UserID); n != 1 {
		t.Fatalf("checkins = %d, bootstrap must not erase a check-in", n)
	}
	var stale int
	if err := e.rawDB().QueryRow(`SELECT stale FROM analyses WHERE session_uuid='s-1'`).Scan(&stale); err != nil || stale != 1 {
		t.Fatalf("stale = %d (%v)", stale, err)
	}
	// and a second bootstrap leaves it alone
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	if n := count(t, e, "checkins", a.UserID); n != 1 {
		t.Fatalf("checkins = %d", n)
	}
	if n := count(t, e, "analyses", a.UserID); n != 1 {
		t.Fatalf("bootstrap created analyses: %d", n)
	}
}

func TestBootstrapValidation(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	mut := func(from, to string) string {
		s := fixture(t)
		if !strings.Contains(s, from) {
			t.Fatalf("fixture lacks %q", from)
		}
		return strings.Replace(s, from, to, 1)
	}
	cases := map[string]string{
		"format 6":              mut(`"exportFormatVersion": 9`, `"exportFormatVersion": 6`),
		"format 10":             mut(`"exportFormatVersion": 9`, `"exportFormatVersion": 10`),
		"set of unknown exerc.": mut(`"exercise_uuid": "ex-row", "set_number": 1, "reps": 10, "weight_kg": 52.5`, `"exercise_uuid": "ghost", "set_number": 1, "reps": 10, "weight_kg": 52.5`),
		"repeated set number":   mut(`"set_number": 2`, `"set_number": 1`),
		"bad date":              mut(`"date": "2026-12-22"`, `"date": "22/12/2026"`),
		"bad modality": mut(`"modality": "musculacao",
      "sets"`, `"modality": "yoga",
      "sets"`),
		"negative weight": mut(`"weight_kg": 60`, `"weight_kg": -1`),
		"rpe above 10":    mut(`"rpe": 9`, `"rpe": 11`),
		"bad muscle":      mut(`"muscle_group": "back"`, `"muscle_group": "wings"`),
		"bad load mode":   mut(`"load_mode": null`, `"load_mode": "banana"`),
	}
	for name, body := range cases {
		rec := e.do("POST", "/v1/sync/bootstrap", a.Token, body)
		if rec.Code != 422 {
			t.Errorf("%s: status %d: %s", name, rec.Code, rec.Body.String())
		}
	}
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, `{"exportFormatVersion":9,`), 400, "bad_request")
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, `{"exportFormatVersion":"9"}`), 400, "bad_request")
	if n := count(t, e, "sessions", a.UserID); n != 0 {
		t.Fatalf("invalid payloads wrote %d sessions", n)
	}
	// older formats and unknown extra fields are fine
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, mut(`"exportFormatVersion": 9`, `"exportFormatVersion": 7, "somethingNew": {"x": 1}`)), 200, "")
	// auth required
	expect(t, e.do("POST", "/v1/sync/bootstrap", "", fixture(t)), 401, "unauthorized")
}

func TestBootstrapBodyLimitAndReadDeadline(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.MaxBodyBytes = 1 << 10; o.MaxBootstrapBytes = 8 << 10 })
	a := e.pairNew("A")
	// the regular limit does not apply to the bootstrap
	rec := e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t))
	if rec.Code != 200 {
		t.Fatalf("fixture (%d bytes) under the bootstrap limit: %d %s", len(fixture(t)), rec.Code, rec.Body.String())
	}
	// but its own limit does, with the unified error
	pad := strings.Replace(fixture(t), `"trainingPrograms": []`, `"trainingPrograms": ["`+strings.Repeat("x", 9<<10)+`"]`, 1)
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, pad), 413, "payload_too_large")
	// streamed body (no Content-Length) is cut as well
	req := httptest.NewRequest("POST", "/v1/sync/bootstrap", io_ReaderOnly(strings.NewReader(pad)))
	req.ContentLength = -1
	req.Header.Set("Authorization", "Bearer "+a.Token)
	r2 := httptest.NewRecorder()
	e.h.ServeHTTP(r2, req)
	expect(t, r2, 413, "payload_too_large")
	// other routes keep the small limit
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[],"pad":"`+strings.Repeat("x", 2<<10)+`"}`), 413, "payload_too_large")

	// S3: the handler extends the read (and write) deadline of the connection
	dr := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	req = httptest.NewRequest("POST", "/v1/sync/bootstrap", strings.NewReader(fixture(t)))
	req.Header.Set("Authorization", "Bearer "+a.Token)
	before := time.Now()
	e.h.ServeHTTP(dr, req)
	if dr.Code != 200 {
		t.Fatalf("status %d", dr.Code)
	}
	if dr.read.IsZero() || dr.read.Sub(before) < time.Minute {
		t.Fatalf("read deadline not extended: %v", dr.read.Sub(before))
	}
	if dr.write.IsZero() {
		t.Fatalf("write deadline not extended")
	}
}

type readerOnly struct{ r *strings.Reader }

func (r readerOnly) Read(p []byte) (int, error) { return r.r.Read(p) }

func io_ReaderOnly(r *strings.Reader) readerOnly { return readerOnly{r} }

type deadlineRecorder struct {
	*httptest.ResponseRecorder
	read, write time.Time
}

func (d *deadlineRecorder) SetReadDeadline(t time.Time) error  { d.read = t; return nil }
func (d *deadlineRecorder) SetWriteDeadline(t time.Time) error { d.write = t; return nil }

func TestCatalogUpsert(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	body := `{"exercises":[` + exerciseJSON("ex-bench", "Supino") + `,` + exerciseJSON("ex-2", "Crucifixo") + `]}`
	rec := e.do("PUT", "/v1/catalog", a.Token, body)
	expect(t, rec, 200, "")
	if decode[map[string]int](t, rec)["exercises"] != 2 {
		t.Fatal(rec.Body.String())
	}
	expect(t, e.do("PUT", "/v1/catalog", a.Token, body), 200, "")
	if n := count(t, e, "exercises", a.UserID); n != 2 {
		t.Fatalf("exercises = %d", n)
	}
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+exerciseJSON("ex-bench", "Supino reto")+`]}`), 200, "")
	var name string
	e.rawDB().QueryRow(`SELECT name FROM exercises WHERE uuid='ex-bench'`).Scan(&name)
	if name != "Supino reto" {
		t.Fatalf("not updated: %q", name)
	}
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+exerciseJSON("ex-bench", "A")+`,`+exerciseJSON("ex-bench", "B")+`]}`), 422, "validation_failed")
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+exerciseJSON("bad uuid!", "A")+`]}`), 422, "validation_failed")
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+exerciseJSON("x", "  ")+`]}`), 422, "validation_failed")
}

func splitJSON(uuid string, archived bool) string {
	return fmt.Sprintf(`{"uuid":%q,"name":"Treino","mode":"cyclic","modality":"musculacao","anchor_date":null,"rest_weekdays":[],"order":0,"archived":%v,"units":[{"ordinal":0,"label":"A","exercises":[{"exercise_uuid":"ex-bench","order":0,"target_sets":3,"target_reps":8,"target_reps_max":null,"target_weight_kg":null}]}]}`, uuid, archived)
}

func TestRoutineReplaceAndProposalExpiry(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-1", false)+`,`+splitJSON("sp-2", false)+`]}`), 200, "")
	if n := count(t, e, "splits", a.UserID); n != 2 {
		t.Fatalf("splits = %d", n)
	}
	// a proposal made against this exact routine, one made against another
	hash, err := e.st.RoutineHash(t.Context(), a.UserID)
	if err != nil {
		t.Fatal(err)
	}
	db := e.rawDB()
	for _, q := range []string{
		`INSERT INTO analyses (id,user_id,kind,status,rules_version,created_at) VALUES ('an1','%[1]s','propose_swap','done',1,'2026-12-31T00:00:00.000Z')`,
		fmt.Sprintf(`INSERT INTO proposals (id,user_id,analysis_id,kind,payload_json,status,routine_hash,created_at,decided_at) VALUES ('p-same','%%[1]s','an1','swap','{}','pending','%s','2026-12-31T00:00:00.000Z',NULL)`, hash),
		`INSERT INTO proposals (id,user_id,analysis_id,kind,payload_json,status,routine_hash,created_at,decided_at) VALUES ('p-old','%[1]s','an1','swap','{}','pending','other','2026-12-31T00:00:00.000Z',NULL)`,
	} {
		if _, err := db.Exec(strings.ReplaceAll(q, "%[1]s", a.UserID)); err != nil {
			t.Fatal(err)
		}
	}
	// same routine again: nothing changes; the stale proposal (other hash) expires
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-1", false)+`,`+splitJSON("sp-2", false)+`]}`), 200, "")
	status := func(id string) string {
		var s string
		db.QueryRow(`SELECT status FROM proposals WHERE id=?`, id).Scan(&s)
		return s
	}
	if status("p-same") != "pending" || status("p-old") != "expired" {
		t.Fatalf("p-same=%s p-old=%s", status("p-same"), status("p-old"))
	}
	// the routine changes (sp-2 gone, sp-1 archived): the remaining proposal expires too
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-1", true)+`]}`), 200, "")
	if n := count(t, e, "splits", a.UserID); n != 1 {
		t.Fatalf("splits = %d, the mirror must be replaced", n)
	}
	var archived int
	db.QueryRow(`SELECT archived FROM splits WHERE uuid='sp-1'`).Scan(&archived)
	if archived != 1 || status("p-same") != "expired" {
		t.Fatalf("archived=%d p-same=%s", archived, status("p-same"))
	}
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-1", false)+`,`+splitJSON("sp-1", false)+`]}`), 422, "validation_failed")
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[]}`), 200, "")
	if n := count(t, e, "splits", a.UserID); n != 0 {
		t.Fatalf("empty routine left %d splits", n)
	}
}

type sessionResp struct {
	SessionUUID string `json:"sessionUuid"`
	Analysis    *struct {
		ID        string          `json:"id"`
		Status    string          `json:"status"`
		Stale     bool            `json:"stale"`
		Detection json.RawMessage `json:"detection"`
	} `json:"analysis"`
}

func TestPostSessionNewSameAndChanged(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	body := sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"routineRef":{"splitUuid":"sp-1","unitOrdinal":2},"checkin":{"sessionRpe":8,"sleep":2,"readiness":3,"soreness":3,"stress":4,"painRegion":null,"painText":null,"notes":null}`)

	rec := e.do("POST", "/v1/sessions", a.Token, body)
	expect(t, rec, 202, "")
	first := decode[sessionResp](t, rec)
	if first.SessionUUID != "s-1" || first.Analysis == nil || first.Analysis.Status != "needs_key" || first.Analysis.Stale {
		t.Fatalf("%+v", first)
	}
	var det detect.Output
	if err := json.Unmarshal(first.Analysis.Detection, &det); err != nil || det.RulesVersion != detect.RulesVersion || len(det.Exercises) != 1 || det.Exercises[0].ExerciseUUID != "ex-bench" {
		t.Fatalf("detection: %s (%v)", first.Analysis.Detection, err)
	}
	if det.Exercises[0].State != detect.StateInsufficient {
		t.Fatalf("one session cannot be anything else: %s", det.Exercises[0].State)
	}
	var splitUUID string
	var ordinal int
	e.rawDB().QueryRow(`SELECT split_uuid, unit_ordinal FROM sessions WHERE uuid='s-1'`).Scan(&splitUUID, &ordinal)
	if splitUUID != "sp-1" || ordinal != 2 || count(t, e, "checkins", a.UserID) != 1 {
		t.Fatalf("routineRef/checkin not stored: %q %d", splitUUID, ordinal)
	}
	if n := count(t, e, "jobs", a.UserID); n != 0 {
		t.Fatalf("needs_key must not queue a job: %d", n)
	}

	// same payload: 200, same analysis, nothing duplicated
	rec = e.do("POST", "/v1/sessions", a.Token, body)
	expect(t, rec, 200, "")
	same := decode[sessionResp](t, rec)
	if same.Analysis == nil || same.Analysis.ID != first.Analysis.ID || same.Analysis.Stale {
		t.Fatalf("%+v", same)
	}
	if count(t, e, "analyses", a.UserID) != 1 || count(t, e, "sets", a.UserID) != 1 || count(t, e, "sessions", a.UserID) != 1 {
		t.Fatal("duplicated rows")
	}

	// the check-in is part of the hash: a changed check-in updates and stales, without re-analysing
	changed := strings.Replace(body, `"readiness":3`, `"readiness":1`, 1)
	rec = e.do("POST", "/v1/sessions", a.Token, changed)
	expect(t, rec, 200, "")
	upd := decode[sessionResp](t, rec)
	if upd.Analysis == nil || upd.Analysis.ID != first.Analysis.ID || !upd.Analysis.Stale {
		t.Fatalf("%+v", upd)
	}
	var readiness int
	e.rawDB().QueryRow(`SELECT readiness FROM checkins WHERE session_uuid='s-1'`).Scan(&readiness)
	if readiness != 1 || count(t, e, "analyses", a.UserID) != 1 {
		t.Fatalf("readiness=%d analyses=%d", readiness, count(t, e, "analyses", a.UserID))
	}
	// changed sets replace the old ones
	rec = e.do("POST", "/v1/sessions", a.Token, sessionBody("s-1", "2026-12-30", "musculacao", 82.5, 6, 2, ""))
	expect(t, rec, 200, "")
	var w float64
	e.rawDB().QueryRow(`SELECT weight_kg FROM sets WHERE session_uuid='s-1'`).Scan(&w)
	if w != 82.5 || count(t, e, "sets", a.UserID) != 1 || count(t, e, "checkins", a.UserID) != 0 {
		t.Fatalf("weight=%v sets=%d checkins=%d", w, count(t, e, "sets", a.UserID), count(t, e, "checkins", a.UserID))
	}
}

func TestPostSessionAnalysisStatus(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	db := e.rawDB()
	post := func(uuid string) sessionResp {
		rec := e.do("POST", "/v1/sessions", a.Token, sessionBody(uuid, "2026-12-30", "musculacao", 80, 6, 2, ""))
		expect(t, rec, 202, "")
		return decode[sessionResp](t, rec)
	}
	if got := post("s-a").Analysis.Status; got != "needs_key" {
		t.Fatalf("no key: %s", got)
	}
	if _, err := db.Exec(`INSERT INTO openrouter_keys (user_id,ciphertext,nonce,key_version,last4,created_at) VALUES (?,x'01',x'02',1,'abcd','2026-12-31T00:00:00.000Z')`, a.UserID); err != nil {
		t.Fatal(err)
	}
	if got := post("s-b").Analysis.Status; got != "needs_model" {
		t.Fatalf("key, no model: %s", got)
	}
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, `{"model":"openai/gpt-5-mini"}`), 200, "")
	if got := post("s-c").Analysis.Status; got != "queued" {
		t.Fatalf("key and model: %s", got)
	}
	// choosing the model also resumed the two earlier analyses (F3): 3 jobs
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM jobs WHERE user_id=? AND kind='analyze_session' AND priority=0 AND status='queued'`, a.UserID).Scan(&n); err != nil || n != 3 {
		t.Fatalf("jobs: %d %v", n, err)
	}
	if n := count(t, e, "jobs", a.UserID); n != 3 {
		t.Fatalf("jobs = %d", n)
	}

	// analyze=false and non-strength sessions: stored, no analysis
	off := strings.Replace(sessionBody("s-d", "2026-12-30", "musculacao", 80, 6, 2, ""), `"analyze":true`, `"analyze":false`, 1)
	rec := e.do("POST", "/v1/sessions", a.Token, off)
	expect(t, rec, 201, "")
	if decode[sessionResp](t, rec).Analysis != nil {
		t.Fatal("analysis created with analyze=false")
	}
	// re-sent with analyze=true: now it gets the analysis, once
	on := sessionBody("s-d", "2026-12-30", "musculacao", 80, 6, 2, "")
	rec = e.do("POST", "/v1/sessions", a.Token, on)
	expect(t, rec, 200, "")
	if decode[sessionResp](t, rec).Analysis == nil {
		t.Fatal("expected the missing analysis to be created")
	}
	expect(t, e.do("POST", "/v1/sessions", a.Token, on), 200, "")
	if n := count(t, e, "analyses", a.UserID); n != 4 {
		t.Fatalf("analyses = %d, want 4", n)
	}
	run := strings.Replace(sessionBody("s-e", "2026-12-30", "corrida", 80, 6, 2, ""), `"modality":"corrida","sets"`, `"modality":"corrida","sets"`, 1)
	rec = e.do("POST", "/v1/sessions", a.Token, run)
	expect(t, rec, 201, "")
	if decode[sessionResp](t, rec).Analysis != nil {
		t.Fatal("running sessions are not analysed")
	}
}

func TestPostSessionValidation(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	good := sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, "")
	for name, body := range map[string]string{
		"unknown exercise":      strings.Replace(good, `"exercise_uuid":"ex-bench"`, `"exercise_uuid":"ghost"`, 1),
		"no exercises sent":     strings.Replace(good, exerciseJSON("ex-bench", "Supino reto com barra"), "", 1),
		"bad date":              strings.Replace(good, `"2026-12-30"`, `"hoje"`, 1),
		"rpe of the session 11": sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"sessionRpe":11}`),
		"sleep 0":               sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"sleep":0}`),
		"pain text too long":    sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"painText":"`+strings.Repeat("a", 281)+`"}`),
		"notes too long":        sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"notes":"`+strings.Repeat("a", 501)+`"}`),
		"bad routineRef":        sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"routineRef":{"splitUuid":"","unitOrdinal":0}`),
		"uuid with spaces":      strings.Replace(good, `"uuid":"s-1"`, `"uuid":"s 1"`, 1),
		"reps way too high":     sessionBody("s-1", "2026-12-30", "musculacao", 80, 99999, 2, ""),
	} {
		if rec := e.do("POST", "/v1/sessions", a.Token, body); rec.Code != 422 {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body.String())
		}
	}
	if count(t, e, "sessions", a.UserID) != 0 || count(t, e, "exercises", a.UserID) != 0 {
		t.Fatal("rejected requests left data behind")
	}
	// empty check-in is the same as none
	rec := e.do("POST", "/v1/sessions", a.Token, sessionBody("s-1", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"sessionRpe":null,"notes":"  "}`))
	expect(t, rec, 202, "")
	if count(t, e, "checkins", a.UserID) != 0 {
		t.Fatal("empty check-in stored")
	}
	expect(t, e.do("POST", "/v1/sessions", "", good), 401, "unauthorized")
	expect(t, e.do("POST", "/v1/sessions", a.Token, `{"session":`), 400, "bad_request")
}

// seedWeekly posts one session per week for the exercise, oldest first.
func seedWeekly(t *testing.T, e *testEnv, token, prefix string, sets []struct {
	w    float64
	reps int
	rir  float64
}) {
	t.Helper()
	now := e.clock.Now()
	for i, s := range sets {
		date := now.AddDate(0, 0, -7*(len(sets)-1-i)).Format("2006-01-02")
		body := sessionBody(fmt.Sprintf("%s-%d", prefix, i), date, "musculacao", s.w, s.reps, s.rir, "")
		body = strings.Replace(body, `"analyze":true`, `"analyze":false`, 1)
		if rec := e.do("POST", "/v1/sessions", token, body); rec.Code != 201 {
			t.Fatalf("seed %d: %d %s", i, rec.Code, rec.Body.String())
		}
	}
}

type wset = struct {
	w    float64
	reps int
	rir  float64
}

func TestExerciseStatusRoutes(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})

	rec := e.do("GET", "/v1/exercises/ex-bench/status", a.Token, "")
	expect(t, rec, 200, "")
	out := decode[detect.Output](t, rec)
	if out.RulesVersion != detect.RulesVersion || len(out.Exercises) != 1 {
		t.Fatalf("%s", rec.Body.String())
	}
	r := out.Exercises[0]
	if r.State != detect.StateStalled || r.DefaultAction != detect.ActionIncreaseReserve || r.Window.Exposures != 4 || r.Name != "Supino reto com barra" {
		t.Fatalf("%s", rec.Body.String())
	}

	rec = e.do("GET", "/v1/exercises/status", a.Token, "")
	expect(t, rec, 200, "")
	batch := decode[[]exerciseStatusDTO](t, rec)
	if len(batch) != 1 || batch[0].ExerciseUUID != "ex-bench" || batch[0].State != detect.StateStalled || len(batch[0].Evidence) != 3 ||
		batch[0].LastDate != e.clock.Now().Format("2006-01-02") || batch[0].DefaultAction != detect.ActionIncreaseReserve {
		t.Fatalf("%s", rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"exerciseUuid"`) || !strings.Contains(rec.Body.String(), `"configChanged":false`) {
		t.Fatalf("shape: %s", rec.Body.String())
	}

	// an exercise with no recent sessions is not in the batch, but has a status of its own
	expect(t, e.do("PUT", "/v1/catalog", a.Token, `{"exercises":[`+exerciseJSON("ex-idle", "Parado")+`]}`), 200, "")
	idle := decode[detect.Output](t, e.do("GET", "/v1/exercises/ex-idle/status", a.Token, ""))
	if idle.Exercises[0].State != detect.StateInsufficient {
		t.Fatalf("%+v", idle)
	}
	if n := len(decode[[]exerciseStatusDTO](t, e.do("GET", "/v1/exercises/status", a.Token, ""))); n != 1 {
		t.Fatalf("batch has %d", n)
	}
	// an old session (older than 42 days) leaves the batch
	e.clock.Advance(60 * 24 * time.Hour)
	if n := len(decode[[]exerciseStatusDTO](t, e.do("GET", "/v1/exercises/status", a.Token, ""))); n != 0 {
		t.Fatalf("batch has %d after 60 days", n)
	}
	expect(t, e.do("GET", "/v1/exercises/nope/status", a.Token, ""), 404, "not_found")
	expect(t, e.do("GET", "/v1/exercises/ex-bench/status", "", ""), 401, "unauthorized")
}

func TestTrainingYearsStretchesTheMinimumSpan(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	// 4 weekly exposures: span 21 days
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	state := func() string {
		return decode[detect.Output](t, e.do("GET", "/v1/exercises/ex-bench/status", a.Token, "")).Exercises[0].State
	}
	if s := state(); s != detect.StateStalled {
		t.Fatalf("without training date: %s", s)
	}
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, `{"trainingStartDate":"2020-01-01"}`), 200, "")
	if s := state(); s != detect.StateInsufficient {
		t.Fatalf("5+ years of training needs 28 days: %s", s)
	}
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, `{"trainingStartDate":"2026-06-01"}`), 200, "")
	if s := state(); s != detect.StateStalled {
		t.Fatalf("under 2 years: %s", s)
	}
}

func TestConfigChangeShowsInStatus(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	// a sixth session with another grip (the snapshot in the session says so)
	now := e.clock.Now().AddDate(0, 0, 7).Format("2006-01-02")
	e.clock.Advance(7 * 24 * time.Hour)
	body := strings.Replace(sessionBody("p-5", now, "musculacao", 80, 6, 1, ""), `"grip_type":"pronated"`, `"grip_type":"supinated"`, 2)
	body = strings.Replace(body, `"analyze":true`, `"analyze":false`, 1)
	expect(t, e.do("POST", "/v1/sessions", a.Token, body), 201, "")
	r := decode[detect.Output](t, e.do("GET", "/v1/exercises/ex-bench/status", a.Token, "")).Exercises[0]
	if !r.Window.ConfigChanged || r.Window.Exposures != 1 || r.State != detect.StateInsufficient {
		t.Fatalf("%+v", r.Window)
	}
	batch := decode[[]exerciseStatusDTO](t, e.do("GET", "/v1/exercises/status", a.Token, ""))
	if len(batch) != 1 || !batch[0].ConfigChanged {
		t.Fatalf("%+v", batch)
	}
}

func TestIngestIsolationBetweenUsers(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	b := e.pairNew("B")
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	seedWeekly(t, e, a.Token, "p", []wset{{80, 6, 1}, {80, 6, 1}, {80, 6, 1}, {80, 6, 1}})
	expect(t, e.do("PUT", "/v1/routine", a.Token, `{"splits":[`+splitJSON("sp-A", false)+`]}`), 200, "")

	// B sees nothing of A
	expect(t, e.do("GET", "/v1/exercises/ex-bench/status", b.Token, ""), 404, "not_found")
	expect(t, e.do("GET", "/v1/exercises/ex-row/status", b.Token, ""), 404, "not_found")
	if n := len(decode[[]exerciseStatusDTO](t, e.do("GET", "/v1/exercises/status", b.Token, ""))); n != 0 {
		t.Fatalf("B sees %d exercises of A", n)
	}
	// B cannot use A's catalog: a session citing A's exercise without sending it is refused
	own := strings.Replace(sessionBody("s-x", "2026-12-30", "musculacao", 80, 6, 2, ""), exerciseJSON("ex-bench", "Supino reto com barra"), "", 1)
	expect(t, e.do("POST", "/v1/sessions", b.Token, own), 422, "validation_failed")
	// B may reuse A's uuids for its own rows: separate rows, A untouched
	before := count(t, e, "sessions", a.UserID)
	expect(t, e.do("POST", "/v1/sessions", b.Token, sessionBody("s-1", "2026-12-30", "musculacao", 10, 5, 2, "")), 202, "")
	expect(t, e.do("PUT", "/v1/catalog", b.Token, `{"exercises":[`+exerciseJSON("ex-row", "Remada do B")+`]}`), 200, "")
	expect(t, e.do("PUT", "/v1/routine", b.Token, `{"splits":[]}`), 200, "")
	var name string
	e.rawDB().QueryRow(`SELECT name FROM exercises WHERE user_id=? AND uuid='ex-row'`, a.UserID).Scan(&name)
	var w float64
	e.rawDB().QueryRow(`SELECT weight_kg FROM sets WHERE user_id=? AND session_uuid='s-1' AND exercise_uuid='ex-bench'`, a.UserID).Scan(&w)
	if name != "Remada curvada" || w != 60 || count(t, e, "sessions", a.UserID) != before || count(t, e, "splits", a.UserID) != 1 {
		t.Fatalf("B changed A: %q %v %d splits=%d", name, w, count(t, e, "sessions", a.UserID), count(t, e, "splits", a.UserID))
	}
	if count(t, e, "analyses", a.UserID) != 0 || count(t, e, "analyses", b.UserID) != 1 {
		t.Fatalf("analyses leaked: A=%d B=%d", count(t, e, "analyses", a.UserID), count(t, e, "analyses", b.UserID))
	}
	// A's own status still works, and DELETE /v1/me of B leaves A complete
	expect(t, e.do("DELETE", "/v1/me", b.Token, ""), 204, "")
	for _, tb := range []string{"exercises", "sessions", "session_exercises", "sets", "splits"} {
		if count(t, e, tb, b.UserID) != 0 {
			t.Errorf("%s left rows of B", tb)
		}
		if count(t, e, tb, a.UserID) == 0 {
			t.Errorf("%s lost rows of A", tb)
		}
	}
	expect(t, e.do("GET", "/v1/exercises/ex-bench/status", a.Token, ""), 200, "")
	// DELETE /v1/me of A removes what the new routes wrote
	expect(t, e.do("DELETE", "/v1/me", a.Token, ""), 204, "")
	for _, tb := range domainTables {
		if tb == "pairing_codes" {
			continue // codes that created a user carry no user_id
		}
		var n int
		if err := e.rawDB().QueryRow(`SELECT COUNT(*) FROM ` + tb).Scan(&n); err != nil || n != 0 {
			t.Errorf("%s has %d rows after both users were deleted (%v)", tb, n, err)
		}
	}
}

func TestHealthRulesVersionFromDetect(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.RulesVersion = 0 })
	rec := e.do("GET", "/v1/health", "", "")
	expect(t, rec, 200, "")
	if v := decode[map[string]any](t, rec)["rulesVersion"]; v != float64(detect.RulesVersion) {
		t.Fatalf("rulesVersion = %v", v)
	}
}

// D3: a misspelt check-in field must be refused, not dropped in silence.
func TestPostSessionRefusesUnknownCheckinFields(t *testing.T) {
	e := newEnv(t, big)
	a := e.pairNew("A")
	rec := e.do("POST", "/v1/sessions", a.Token, sessionBody("s-d3", "2026-12-30", "musculacao", 80, 6, 2, `,"checkin":{"sessionRpe":8}`))
	expect(t, rec, 202, "") // the documented camelCase name is accepted
	for _, c := range []struct{ extra, want string }{
		{`,"checkin":{"session_rpe":8}`, "checkin: session_rpe"},
		{`,"routineRef":{"split":"x"}`, "routineRef: split"},
		{`,"analyse":true`, "analyse"},
		{`,"checkin":{"sleep":"bom"}`, "em checkin"},
	} {
		rec := e.do("POST", "/v1/sessions", a.Token, sessionBody("s-d3b", "2026-12-30", "musculacao", 80, 6, 2, c.extra))
		expect(t, rec, 400, "bad_request")
		if !strings.Contains(rec.Body.String(), strings.Split(c.want, ": ")[len(strings.Split(c.want, ": "))-1]) {
			t.Fatalf("%s: %s", c.extra, rec.Body.String())
		}
	}
	// the session itself stays lenient (app export types grow)
	expect(t, e.do("POST", "/v1/sessions", a.Token, strings.Replace(sessionBody("s-d3c", "2026-12-30", "musculacao", 80, 6, 2, ""), `"modality"`, `"fitImport":{"x":1},"modality"`, 1)), 202, "")
}

// The bootstrap re-sends the whole history (up to 25 MB): it has its own,
// much lower hourly limit per device (F2 review S1).
func TestBootstrapHasItsOwnHourlyLimit(t *testing.T) {
	e := newEnv(t, big, func(o *Options) { o.BootstrapPerHour = 3 })
	a := e.pairNew("A")
	b := e.pairNew("B")
	for i := 0; i < 3; i++ {
		expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	}
	rec := e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t))
	expect(t, rec, 429, "rate_limited")
	var body struct {
		Error struct {
			RetryAfterSec *int `json:"retryAfterSec"`
		} `json:"error"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body.Error.RetryAfterSec == nil || *body.Error.RetryAfterSec <= 0 {
		t.Fatalf("faltou retryAfterSec: %s", rec.Body.String())
	}
	// other routes of the same device keep working; another device has its own budget
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
	expect(t, e.do("POST", "/v1/sync/bootstrap", b.Token, fixture(t)), 200, "")
	// one slot comes back every 20 minutes
	e.clock.Advance(21 * time.Minute)
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 200, "")
	expect(t, e.do("POST", "/v1/sync/bootstrap", a.Token, fixture(t)), 429, "rate_limited")
}
