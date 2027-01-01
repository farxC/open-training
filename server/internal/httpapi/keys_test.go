package httpapi

import (
	"bytes"
	"crypto/rand"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/keyvault"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/llm/fake"
	"github.com/farxC/open-training/server/internal/secrets"
)

const goodKey = "sk-or-v1-0123456789abcdefSECRETwxyz"

type wakeCounter struct{ n atomic.Int32 }

func (w *wakeCounter) Wake() { w.n.Add(1) }

// withCoach wires a vault (real AES box), a fake provider and a wake counter.
func withCoach(prov *fake.Provider, wk *wakeCounter) func(*Options) {
	return func(o *Options) {
		master := make([]byte, 32)
		_, _ = rand.Read(master)
		box, err := secrets.New(master, nil)
		if err != nil {
			panic(err)
		}
		o.Vault = &keyvault.Vault{Store: o.Store, Box: box}
		o.LLM = prov
		if wk != nil {
			o.Waker = wk
		}
	}
}

func TestKeyRoutesNeedTheCoachConfigured(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("x")
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`), 503, "not_configured")
	expect(t, e.do("POST", "/v1/me/openrouter-key/test", d.Token, ""), 503, "not_configured")
	expect(t, e.do("GET", "/v1/coach/models", d.Token, ""), 503, "not_configured")
	// GET and DELETE only touch the table: they work without a provider
	expect(t, e.do("GET", "/v1/me/openrouter-key", d.Token, ""), 200, "")
	expect(t, e.do("DELETE", "/v1/me/openrouter-key", d.Token, ""), 204, "")
	expect(t, e.do("GET", "/v1/me/openrouter-key", "", ""), 401, "unauthorized")
}

func TestPutGetDeleteKeyNeverExposesIt(t *testing.T) {
	e := newEnv(t, withCoach(&fake.Provider{}, nil))
	d := e.pairNew("x")

	empty := decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, ""))
	if empty.Configured || empty.Last4 != nil {
		t.Fatalf("%+v", empty)
	}

	rec := e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"  `+goodKey+`  "}`)
	expect(t, rec, 200, "")
	if strings.Contains(rec.Body.String(), goodKey) || strings.Contains(rec.Body.String(), "SECRET") {
		t.Fatalf("a chave voltou na resposta: %s", rec.Body.String())
	}
	got := decode[keyStatusDTO](t, rec)
	if !got.Configured || *got.Last4 != "wxyz" || *got.Status != "ok" || got.LastCheckedAt == nil {
		t.Fatalf("%+v", got)
	}
	again := decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, ""))
	if *again.Last4 != "wxyz" {
		t.Fatalf("%+v", again)
	}

	// at rest: ciphertext only, version set, no plaintext anywhere in the file
	var ct []byte
	var ver int64
	if err := e.rawDB().QueryRow(`SELECT ciphertext, key_version FROM openrouter_keys WHERE user_id = ?`, d.UserID).Scan(&ct, &ver); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(ct, []byte("SECRET")) || ver <= 0 {
		t.Fatalf("ciphertext %x version %d", ct, ver)
	}
	_ = e.rawDB().QueryRow(`PRAGMA wal_checkpoint(TRUNCATE)`)

	// never in the logs
	if strings.Contains(e.logs.String(), "SECRET") || strings.Contains(e.logs.String(), goodKey) {
		t.Fatalf("a chave apareceu no log: %s", e.logs.String())
	}

	expect(t, e.do("DELETE", "/v1/me/openrouter-key", d.Token, ""), 204, "")
	expect(t, e.do("DELETE", "/v1/me/openrouter-key", d.Token, ""), 204, "")
	if decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, "")).Configured {
		t.Fatal("a chave continua salva")
	}
}

func TestPutKeyValidatesBeforeSaving(t *testing.T) {
	prov := &fake.Provider{}
	e := newEnv(t, withCoach(prov, nil))
	d := e.pairNew("x")
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`), 200, "")

	for name, body := range map[string]string{
		"curta":      `{"key":"sk-or-1"}`,
		"com espaço": `{"key":"sk-or-v1-abc def ghi jkl mno"}`,
		"não ASCII":  `{"key":"sk-or-v1-ação-ação-ação-ação"}`,
		"vazia":      `{"key":""}`,
		"gigante":    `{"key":"` + strings.Repeat("a", 300) + `"}`,
	} {
		rec := e.do("PUT", "/v1/me/openrouter-key", d.Token, body)
		if rec.Code != 422 || errCode(t, rec) != "validation_failed" {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body.String())
		}
	}
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`","extra":1}`), 400, "bad_request")

	// the provider refuses: 422 and the previous (working) key stays
	prov.KeyCheck = func(string) (llm.KeyInfo, error) {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeInvalidKey, Message: "A chave do OpenRouter foi recusada. Confira se ela está correta e ativa."}
	}
	rec := e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"sk-or-v1-NEWBADKEY0000000000"}`)
	expect(t, rec, 422, "openrouter_invalid_key")
	if strings.Contains(rec.Body.String(), "NEWBADKEY") {
		t.Fatalf("eco da chave: %s", rec.Body.String())
	}
	if last := decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, "")).Last4; *last != "wxyz" {
		t.Fatalf("a chave boa foi substituída: %s", *last)
	}

	// rate limit and outage map to 429 (with Retry-After) and 502
	prov.KeyCheck = func(string) (llm.KeyInfo, error) {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeRateLimited, Message: "limite", RetryAfter: 12 * time.Second}
	}
	rec = e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`)
	expect(t, rec, 429, "openrouter_rate_limited")
	if rec.Header().Get("Retry-After") != "12" {
		t.Fatalf("Retry-After = %q", rec.Header().Get("Retry-After"))
	}
	prov.KeyCheck = func(string) (llm.KeyInfo, error) {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeUnavailable, Message: "fora do ar"}
	}
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`), 502, "openrouter_unavailable")
}

func TestTestKeyRecordsStatus(t *testing.T) {
	prov := &fake.Provider{}
	e := newEnv(t, withCoach(prov, nil))
	d := e.pairNew("x")
	expect(t, e.do("POST", "/v1/me/openrouter-key/test", d.Token, ""), 404, "not_found")
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`), 200, "")

	rec := e.do("POST", "/v1/me/openrouter-key/test", d.Token, "")
	expect(t, rec, 200, "")
	info := decode[map[string]any](t, rec)
	if _, has := info["label"]; has {
		t.Fatalf("test response must not carry the provider label (masked key): %v", info)
	}
	if info["limitRemaining"] == nil || info["usage"] == nil || info["isFreeTier"] == nil {
		t.Fatalf("%v", info)
	}

	var seen string
	prov.KeyCheck = func(k string) (llm.KeyInfo, error) {
		seen = k
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeInsufficientCredit, Message: "sem créditos"}
	}
	expect(t, e.do("POST", "/v1/me/openrouter-key/test", d.Token, ""), 422, "openrouter_insufficient_credits")
	if seen != goodKey {
		t.Fatalf("o teste deveria usar a chave salva, usou %q", seen)
	}
	if st := *decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, "")).Status; st != "no_credits" {
		t.Fatalf("status = %s", st)
	}
	// an outage says nothing about the key: status unchanged
	prov.KeyCheck = func(string) (llm.KeyInfo, error) {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeUnavailable, Message: "fora"}
	}
	expect(t, e.do("POST", "/v1/me/openrouter-key/test", d.Token, ""), 502, "openrouter_unavailable")
	if st := *decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", d.Token, "")).Status; st != "no_credits" {
		t.Fatalf("status = %s", st)
	}
	if strings.Contains(e.logs.String(), "SECRET") {
		t.Fatal("a chave apareceu no log")
	}
}

func TestKeysAreIsolatedBetweenUsers(t *testing.T) {
	e := newEnv(t, withCoach(&fake.Provider{}, nil))
	a, b := e.pairNew("a"), e.pairNew("b")
	expect(t, e.do("PUT", "/v1/me/openrouter-key", a.Token, `{"key":"`+goodKey+`"}`), 200, "")
	if decode[keyStatusDTO](t, e.do("GET", "/v1/me/openrouter-key", b.Token, "")).Configured {
		t.Fatal("B vê a chave de A")
	}
	expect(t, e.do("POST", "/v1/me/openrouter-key/test", b.Token, ""), 404, "not_found")

	// a row copied to another user does not open (AAD = user id)
	if _, err := e.rawDB().Exec(`UPDATE openrouter_keys SET user_id = ? WHERE user_id = ?`, b.UserID, a.UserID); err != nil {
		t.Fatal(err)
	}
	rec := e.do("POST", "/v1/me/openrouter-key/test", b.Token, "")
	expect(t, rec, 500, "internal")
	if strings.Contains(rec.Body.String(), "SECRET") {
		t.Fatal("vazou")
	}
}

func TestModelsRoute(t *testing.T) {
	prov := &fake.Provider{}
	e := newEnv(t, withCoach(prov, nil))
	d := e.pairNew("x")
	rec := e.do("GET", "/v1/coach/models", d.Token, "")
	expect(t, rec, 200, "")
	m := decode[[]llm.Model](t, rec) // a plain array, as in the design (§8)
	if len(m) != 2 || m[0].ID != "fake/coach-small" || m[0].PromptUSDPer1M != 0.1 {
		t.Fatalf("%+v", m)
	}
	if !strings.Contains(rec.Body.String(), `"promptPricePerMTok"`) || !strings.Contains(rec.Body.String(), `"completionPricePerMTok"`) {
		t.Fatalf("%s", rec.Body.String())
	}
	prov.ModelList = []llm.Model(nil)
	expect(t, e.do("GET", "/v1/coach/models", "", ""), 401, "unauthorized")
}

func TestSavingKeyAndModelResumesWaitingAnalyses(t *testing.T) {
	wk := &wakeCounter{}
	e := newEnv(t, withCoach(&fake.Provider{}, wk))
	d := e.pairNew("x")
	db := e.rawDB()
	now := e.clock.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	old := e.clock.Now().Add(-8 * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	ins := func(id, kind, status, created string) {
		t.Helper()
		if _, err := db.Exec(`INSERT INTO analyses (id,user_id,kind,session_uuid,status,stale,rules_version,created_at) VALUES (?,?,?,?,?,0,1,?)`,
			id, d.UserID, kind, "s-"+id, status, created); err != nil {
			t.Fatal(err)
		}
	}
	ins("a1", "session", "needs_key", now)
	ins("a2", "explain_exercise", "needs_key", now)
	ins("a3", "session", "needs_key", old) // older than 7 days: stays
	status := func(id string) string {
		var s string
		_ = db.QueryRow(`SELECT status FROM analyses WHERE id = ?`, id).Scan(&s)
		return s
	}

	// key without a model: needs_key becomes needs_model, nothing queued
	expect(t, e.do("PUT", "/v1/me/openrouter-key", d.Token, `{"key":"`+goodKey+`"}`), 200, "")
	if status("a1") != "needs_model" || status("a2") != "needs_model" || status("a3") != "needs_key" || wk.n.Load() != 0 {
		t.Fatalf("%s %s %s wakes=%d", status("a1"), status("a2"), status("a3"), wk.n.Load())
	}
	// model chosen: queued, with jobs of the right kind and priority
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"model":"fake/coach-small"}`), 200, "")
	if status("a1") != "queued" || status("a2") != "queued" || status("a3") != "needs_key" || wk.n.Load() != 1 {
		t.Fatalf("%s %s %s wakes=%d", status("a1"), status("a2"), status("a3"), wk.n.Load())
	}
	rows, err := db.Query(`SELECT ref_id, kind, priority FROM jobs WHERE user_id = ? ORDER BY ref_id`, d.UserID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var ref, kind string
		var prio int
		_ = rows.Scan(&ref, &kind, &prio)
		got = append(got, sprintf("%s:%s:%d", ref, kind, prio))
	}
	if strings.Join(got, ",") != "a1:analyze_session:0,a2:explain_exercise:1" {
		t.Fatalf("%v", got)
	}
	// saving again does not duplicate jobs
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"model":"fake/coach-small"}`), 200, "")
	var n int
	_ = db.QueryRow(`SELECT COUNT(*) FROM jobs`).Scan(&n)
	if n != 2 {
		t.Fatalf("jobs = %d", n)
	}
}
