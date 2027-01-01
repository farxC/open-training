package store

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/ingest"
)

var pnow = time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)

func proposalStore(t *testing.T) *Store {
	t.Helper()
	s, _ := openTemp(t)
	for _, id := range []string{"a", "b"} {
		if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES (?, ?)`, id, FormatTime(pnow)); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

func never(json.RawMessage) bool { return false }

// newProposal creates a swap analysis and finishes it with a pending proposal.
func newProposal(t *testing.T, s *Store, user, exercise string) ProposalRow {
	t.Helper()
	ctx := context.Background()
	a, created, err := s.CreateProposalAnalysis(ctx, user, "propose_swap", &exercise, []byte(`{"exerciseUuid":"`+exercise+`"}`), []byte(`{}`), 1, never, pnow)
	if err != nil || !created {
		t.Fatalf("%v %v", created, err)
	}
	if err := s.SetAnalysisStatus(ctx, user, a.ID, "running"); err != nil {
		t.Fatal(err)
	}
	h, _ := s.RoutineHash(ctx, user)
	p, err := s.FinishProposal(ctx, user, a.ID, "swap", []byte(`{"n":"`+exercise+`"}`), h, Usage{Model: "m", PromptTokens: 1}, pnow)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCreateProposalAnalysisDedupesAndQueues(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	ex := "e1"
	same := func(raw json.RawMessage) bool { return string(raw) == `{"k":1}` }
	a1, created, err := s.CreateProposalAnalysis(ctx, "a", "propose_swap", &ex, []byte(`{"k":1}`), []byte(`{}`), 1, same, pnow)
	if err != nil || !created || a1.Kind != "propose_swap" || a1.ExerciseUUID == nil {
		t.Fatalf("%+v %v %v", a1, created, err)
	}
	// without a key the analysis waits; no job yet
	if a1.Status != "needs_key" && a1.Status != "needs_model" {
		t.Fatalf("status = %s", a1.Status)
	}
	// another kind never matches
	a3, created, err := s.CreateProposalAnalysis(ctx, "a", "propose_split", nil, []byte(`{"k":1}`), []byte(`{}`), 1, same, pnow)
	if err != nil || !created || a3.ID == a1.ID {
		t.Fatalf("%+v %v %v", a3, created, err)
	}
	// a queued job carries the priority below the session analysis
	if _, err := s.db.Exec(`INSERT INTO openrouter_keys (user_id,ciphertext,nonce,key_version,last4,created_at) VALUES ('b',x'01',x'02',1,'abcd',?)`, FormatTime(pnow)); err != nil {
		t.Fatal(err)
	}
	m := "m"
	if err := s.PutSettings(ctx, "b", Settings{Model: &m}, pnow); err != nil {
		t.Fatal(err)
	}
	b1, created, err := s.CreateProposalAnalysis(ctx, "b", "propose_split", nil, []byte(`{"k":1}`), []byte(`{}`), 1, same, pnow)
	if err != nil || !created || b1.Status != "queued" {
		t.Fatalf("%+v %v %v", b1, created, err)
	}
	b2, created, err := s.CreateProposalAnalysis(ctx, "b", "propose_split", nil, []byte(`{"k":1}`), []byte(`{}`), 1, same, pnow)
	if err != nil || created || b2.ID != b1.ID {
		t.Fatalf("%+v %v %v", b2, created, err)
	}
	job, err := s.ClaimJob(ctx, pnow)
	if err != nil || job == nil || job.Kind != "propose_split" || job.Priority != 1 || job.RefID != b1.ID {
		t.Fatalf("%+v %v", job, err)
	}
}

func TestFinishProposalChecksTheRoutineHash(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	ex := "e1"
	a, _, err := s.CreateProposalAnalysis(ctx, "a", "propose_swap", &ex, []byte(`{}`), []byte(`{}`), 1, never, pnow)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetAnalysisStatus(ctx, "a", a.ID, "running"); err != nil {
		t.Fatal(err)
	}
	h, _ := s.RoutineHash(ctx, "a")
	// the routine moves after the context was built
	if err := s.PutRoutine(ctx, "a", []ingest.Split{{UUID: "sp", Name: "X", Mode: "cyclic", Modality: "musculacao"}}, pnow); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishProposal(ctx, "a", a.ID, "swap", []byte(`{}`), h, Usage{}, pnow); !errors.Is(err, ErrRoutineChanged) {
		t.Fatalf("err = %v", err)
	}
	var n int
	s.db.QueryRow(`SELECT COUNT(*) FROM proposals`).Scan(&n)
	if got, _ := s.GetAnalysis(ctx, "a", a.ID); n != 0 || got.Status == "done" {
		t.Fatalf("nothing may be written: proposals=%d status=%s", n, got.Status)
	}
	h2, _ := s.RoutineHash(ctx, "a")
	if _, err := s.FinishProposal(ctx, "a", a.ID, "swap", []byte(`{}`), h2, Usage{}, pnow); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishProposal(ctx, "a", a.ID, "swap", []byte(`{}`), h2, Usage{}, pnow); !errors.Is(err, ErrAnalysisClosed) {
		t.Fatalf("a second result must be dropped: %v", err)
	}
}

func TestDecideProposalTransitions(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	at := pnow.Add(time.Minute)
	decide := func(id, d string, applied string) (ProposalRow, error) {
		var raw json.RawMessage
		if applied != "" {
			raw = json.RawMessage(applied)
		}
		return s.DecideProposal(ctx, "a", id, d, raw, at)
	}
	p := newProposal(t, s, "a", "e1")
	if _, err := decide(p.ID, "reverted", ""); !errors.Is(err, ErrBadTransition) {
		t.Fatalf("pending cannot be reverted: %v", err)
	}
	got, err := decide(p.ID, "accepted", `{"appliedSplitUuid":"sp-9"}`)
	if err != nil || got.Status != "accepted" || got.DecidedAt == nil || string(got.Applied) != `{"appliedSplitUuid":"sp-9"}` {
		t.Fatalf("%+v %v", got, err)
	}
	// delivered twice: same answer, nothing changes
	if again, err := decide(p.ID, "accepted", ""); err != nil || again.Status != "accepted" || string(again.Applied) != string(got.Applied) {
		t.Fatalf("%+v %v", again, err)
	}
	if _, err := decide(p.ID, "rejected", ""); !errors.Is(err, ErrBadTransition) {
		t.Fatalf("accepted cannot be rejected: %v", err)
	}
	rev, err := decide(p.ID, "reverted", "")
	if err != nil || rev.Status != "reverted" || string(rev.Applied) != string(got.Applied) {
		t.Fatalf("%+v %v", rev, err)
	}
	if _, err := decide(p.ID, "accepted", ""); !errors.Is(err, ErrBadTransition) {
		t.Fatalf("reverted is final: %v", err)
	}
	r := newProposal(t, s, "a", "e2")
	if got, err := decide(r.ID, "rejected", ""); err != nil || got.Status != "rejected" {
		t.Fatalf("%+v %v", got, err)
	}
	// a proposal that expired before the decision arrived can still be accepted or rejected
	x := newProposal(t, s, "a", "e3")
	s.db.Exec(`UPDATE proposals SET status='expired' WHERE id=?`, x.ID)
	if got, err := decide(x.ID, "accepted", ""); err != nil || got.Status != "accepted" {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := decide("nope", "accepted", ""); !errors.Is(err, ErrNotFound) {
		t.Fatalf("%v", err)
	}
}

func TestProposalsAreScopedByUser(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	p := newProposal(t, s, "a", "e1")
	if _, err := s.GetProposal(ctx, "b", p.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("b reads a's proposal: %v", err)
	}
	if _, err := s.DecideProposal(ctx, "b", p.ID, "rejected", nil, pnow); !errors.Is(err, ErrNotFound) {
		t.Fatalf("b decides a's proposal: %v", err)
	}
	if rows, _ := s.ListProposals(ctx, "b", "pending"); len(rows) != 0 {
		t.Fatalf("b lists %d", len(rows))
	}
	if m, _ := s.ProposalsForAnalyses(ctx, "b", []string{p.AnalysisID}); len(m) != 0 {
		t.Fatalf("b sees %v", m)
	}
	if n, err := s.ExpirePending(ctx, "b", pnow, func(ProposalRow) (bool, error) { return true, nil }); err != nil || n != 0 {
		t.Fatalf("b expires a's: %d %v", n, err)
	}
	if got, _ := s.GetProposal(ctx, "a", p.ID); got.Status != "pending" {
		t.Fatalf("status = %s", got.Status)
	}
	if m, _ := s.ProposalsForAnalyses(ctx, "a", []string{p.AnalysisID, "other"}); len(m[p.AnalysisID]) != 1 {
		t.Fatalf("%v", m)
	}
}

func TestExpirePending(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	keep, vanished, oldHash := newProposal(t, s, "a", "keep"), newProposal(t, s, "a", "vanished"), newProposal(t, s, "a", "oldhash")
	s.db.Exec(`UPDATE proposals SET routine_hash='other' WHERE id=?`, oldHash.ID)
	calls := 0
	n, err := s.ExpirePending(ctx, "a", pnow.Add(time.Hour), func(p ProposalRow) (bool, error) {
		calls++
		return string(p.Payload) == `{"n":"vanished"}`, nil
	})
	if err != nil || n != 2 || calls != 2 { // the changed hash expires without asking
		t.Fatalf("n=%d calls=%d err=%v", n, calls, err)
	}
	status := func(id string) string { p, _ := s.GetProposal(ctx, "a", id); return p.Status }
	if status(keep.ID) != "pending" || status(vanished.ID) != "expired" || status(oldHash.ID) != "expired" {
		t.Fatalf("%s %s %s", status(keep.ID), status(vanished.ID), status(oldHash.ID))
	}
	if p, _ := s.GetProposal(ctx, "a", vanished.ID); p.DecidedAt == nil {
		t.Fatal("expiration is a closing moment")
	}
	// decided proposals are never expired
	if _, err := s.DecideProposal(ctx, "a", keep.ID, "accepted", nil, pnow); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.ExpirePending(ctx, "a", pnow, func(ProposalRow) (bool, error) { return true, nil }); n != 0 {
		t.Fatalf("n = %d", n)
	}
	// and the list answers by status
	if rows, _ := s.ListProposals(ctx, "a", "expired"); len(rows) != 2 {
		t.Fatalf("expired = %d", len(rows))
	}
}

func TestCatalogListAndSplitByUUID(t *testing.T) {
	s := proposalStore(t)
	ctx := context.Background()
	if _, err := s.SplitByUUID(ctx, "a", "sp"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if err := s.PutRoutine(ctx, "a", []ingest.Split{{UUID: "sp", Name: "X", Mode: "cyclic", Modality: "musculacao", Archived: true}}, pnow); err != nil {
		t.Fatal(err)
	}
	sp, err := s.SplitByUUID(ctx, "a", "sp")
	if err != nil || !sp.Archived || sp.Name != "X" {
		t.Fatalf("%+v %v", sp, err)
	}
	if _, err := s.SplitByUUID(ctx, "b", "sp"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("b reads a's split: %v", err)
	}
	if items, err := s.CatalogList(ctx, "b"); err != nil || len(items) != 0 {
		t.Fatalf("%v %v", items, err)
	}
}
