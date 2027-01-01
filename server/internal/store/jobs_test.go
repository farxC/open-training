package store

import (
	"context"
	"testing"
	"time"
)

func TestClaimOrderPriorityAndOnePerUser(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	// explain for A (prio 1) queued first, then A's session (prio 0), then B's explain
	must(s.EnqueueJob(ctx, "A", "explain_exercise", "a-explain", t0))
	must(s.EnqueueJob(ctx, "A", "session", "a-session", t0.Add(time.Second)))
	must(s.EnqueueJob(ctx, "B", "explain_exercise", "b-explain", t0.Add(2*time.Second)))
	// duplicate enqueue is ignored
	must(s.EnqueueJob(ctx, "B", "explain_exercise", "b-explain", t0.Add(3*time.Second)))

	now := t0.Add(time.Minute)
	j1, err := s.ClaimJob(ctx, now)
	if err != nil || j1 == nil || j1.RefID != "a-session" || j1.Kind != "analyze_session" || j1.Priority != 0 || j1.Attempts != 1 {
		t.Fatalf("1: %+v %v", j1, err)
	}
	// A is busy: the next one must be B's, even though A's explain is older
	j2, _ := s.ClaimJob(ctx, now)
	if j2 == nil || j2.RefID != "b-explain" {
		t.Fatalf("2: %+v", j2)
	}
	if j3, _ := s.ClaimJob(ctx, now); j3 != nil {
		t.Fatalf("3: nada deveria estar pronto, veio %+v", j3)
	}
	must(s.FinishJob(ctx, j1.ID, now))
	j4, _ := s.ClaimJob(ctx, now)
	if j4 == nil || j4.RefID != "a-explain" {
		t.Fatalf("4: %+v", j4)
	}
}

func TestRetryReleaseFailAndRunAfter(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	_ = s.EnqueueJob(ctx, "A", "session", "x", t0)
	j, _ := s.ClaimJob(ctx, t0)
	if err := s.RetryJob(ctx, j.ID, t0.Add(30*time.Second), "openrouter_unavailable", t0); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.ClaimJob(ctx, t0.Add(29*time.Second)); got != nil {
		t.Fatal("rodou antes do run_after")
	}
	j, _ = s.ClaimJob(ctx, t0.Add(30*time.Second))
	if j == nil || j.Attempts != 2 {
		t.Fatalf("%+v", j)
	}
	// shutdown: the interrupted run does not count
	if err := s.ReleaseJob(ctx, j.ID, t0.Add(31*time.Second)); err != nil {
		t.Fatal(err)
	}
	j, _ = s.ClaimJob(ctx, t0.Add(31*time.Second))
	if j == nil || j.Attempts != 2 {
		t.Fatalf("attempts = %+v", j)
	}
	if err := s.FailJob(ctx, j.ID, "ai_invalid_output", t0); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.ClaimJob(ctx, t0.Add(time.Hour)); got != nil {
		t.Fatal("job falho foi reivindicado")
	}
	// a failed job does not block a new one for the same analysis
	if err := s.EnqueueJob(ctx, "A", "session", "x", t0); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.ClaimJob(ctx, t0.Add(time.Hour)); got == nil {
		t.Fatal("não reenfileirou")
	}
}

func TestRecoverStuck(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	_ = s.EnqueueJob(ctx, "A", "session", "fresh", t0)
	_ = s.EnqueueJob(ctx, "B", "session", "stuck", t0)
	_ = s.EnqueueJob(ctx, "C", "session", "exhausted", t0)
	for range 3 {
		if j, _ := s.ClaimJob(ctx, t0); j == nil {
			t.Fatal("claim")
		}
	}
	// make C's job have used all 3 attempts
	if _, err := s.db.Exec(`UPDATE jobs SET attempts = 3 WHERE ref_id = 'exhausted'`); err != nil {
		t.Fatal(err)
	}
	// "fresh" was locked later, so it is still within the window
	if _, err := s.db.Exec(`UPDATE jobs SET locked_at = ? WHERE ref_id = 'fresh'`, FormatTime(t0.Add(4*time.Minute))); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES ('C', 'x')`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO analyses (id, user_id, kind, session_uuid, status, stale, rules_version, created_at)
	                        VALUES ('exhausted', 'C', 'session', 's', 'running', 0, 1, 'x')`); err != nil {
		t.Fatal(err)
	}
	n, err := s.RecoverStuck(ctx, t0.Add(6*time.Minute), 5*time.Minute, 3)
	if err != nil || n != 2 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	status := func(ref string) string {
		var st string
		_ = s.db.QueryRow(`SELECT status FROM jobs WHERE ref_id = ?`, ref).Scan(&st)
		return st
	}
	if status("fresh") != "running" || status("stuck") != "queued" || status("exhausted") != "failed" {
		t.Fatalf("%s %s %s", status("fresh"), status("stuck"), status("exhausted"))
	}
	// the analysis of a job that gave up does not wait forever
	var as, code string
	if err := s.db.QueryRow(`SELECT status, error_code FROM analyses WHERE id = 'exhausted'`).Scan(&as, &code); err != nil || as != "failed" || code != "internal" {
		t.Fatalf("analysis: %s %s %v", as, code, err)
	}
}
