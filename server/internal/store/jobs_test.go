package store

import (
	"context"
	"errors"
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
	must(s.FinishJob(ctx, *j1, now))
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
	if err := s.RetryJob(ctx, *j, t0.Add(30*time.Second), "openrouter_unavailable", t0); err != nil {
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
	if err := s.ReleaseJob(ctx, *j, t0.Add(31*time.Second)); err != nil {
		t.Fatal(err)
	}
	j, _ = s.ClaimJob(ctx, t0.Add(31*time.Second))
	if j == nil || j.Attempts != 2 {
		t.Fatalf("attempts = %+v", j)
	}
	if err := s.FailJob(ctx, *j, "ai_invalid_output", t0); err != nil {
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

func TestStaleClaimCannotOverwriteANewerRun(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	_ = s.EnqueueJob(ctx, "A", "session", "x", t0)
	j1, _ := s.ClaimJob(ctx, t0)
	// the first run is slow (or the machine slept); recovery re-queues it and another worker claims it
	if n, err := s.RecoverStuck(ctx, t0.Add(6*time.Minute), 5*time.Minute, 3); err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	j2, _ := s.ClaimJob(ctx, t0.Add(6*time.Minute))
	if j2 == nil || j2.Attempts != 2 {
		t.Fatalf("%+v", j2)
	}
	now := t0.Add(7 * time.Minute)
	for name, err := range map[string]error{
		"finish":  s.FinishJob(ctx, *j1, now),
		"retry":   s.RetryJob(ctx, *j1, now, "x", now),
		"fail":    s.FailJob(ctx, *j1, "x", now),
		"release": s.ReleaseJob(ctx, *j1, now),
	} {
		if !errors.Is(err, ErrLeaseLost) {
			t.Fatalf("%s by the old run: %v", name, err)
		}
	}
	if st, _ := s.JobByRef(ctx, "x"); st.Status != "running" || st.Attempts != 2 {
		t.Fatalf("%+v", st)
	}
	if err := s.FinishJob(ctx, *j2, now); err != nil {
		t.Fatal(err)
	}
	if st, _ := s.JobByRef(ctx, "x"); st.Status != "done" {
		t.Fatalf("%+v", st)
	}
}

func TestRecoverStuckSkipsJobsThisProcessIsRunning(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	_ = s.EnqueueJob(ctx, "A", "session", "live", t0)
	_ = s.EnqueueJob(ctx, "B", "session", "dead", t0)
	a, _ := s.ClaimJob(ctx, t0)
	b, _ := s.ClaimJob(ctx, t0)
	live, dead := a, b
	if a.RefID != "live" {
		live, dead = b, a
	}
	n, err := s.RecoverStuck(ctx, t0.Add(time.Hour), 5*time.Minute, 3, live.ID)
	if err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	if st, _ := s.JobByRef(ctx, "live"); st.Status != "running" {
		t.Fatalf("live job was touched: %+v", st)
	}
	if st, _ := s.JobByRef(ctx, dead.RefID); st.Status != "queued" {
		t.Fatalf("%+v", st)
	}
	// even out of attempts, a live job is not failed and its analysis is not closed
	if _, err := s.db.Exec(`UPDATE jobs SET attempts = 3 WHERE id = ?`, live.ID); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.RecoverStuck(ctx, t0.Add(time.Hour), 5*time.Minute, 3, live.ID); n != 0 {
		t.Fatalf("n=%d", n)
	}
}

func TestClosedAnalysisIgnoresLateWrites(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES ('C', 'x')`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`INSERT INTO analyses (id, user_id, kind, session_uuid, status, error_code, stale, rules_version, created_at)
	                        VALUES ('a1', 'C', 'session', 's', 'failed', 'internal', 0, 1, 'x')`); err != nil {
		t.Fatal(err)
	}
	if err := s.FinishAnalysis(ctx, "C", "a1", []byte(`{}`), Usage{}, now); !errors.Is(err, ErrAnalysisClosed) {
		t.Fatalf("finish: %v", err)
	}
	if err := s.FailAnalysis(ctx, "C", "a1", "x", "y", nil, now); !errors.Is(err, ErrAnalysisClosed) {
		t.Fatalf("fail: %v", err)
	}
	if err := s.StartAnalysis(ctx, "C", "a1", []byte(`{}`), []byte(`{}`), "m"); !errors.Is(err, ErrAnalysisClosed) {
		t.Fatalf("start: %v", err)
	}
	_ = s.SetAnalysisStatus(ctx, "C", "a1", "queued")
	var st, code string
	_ = s.db.QueryRow(`SELECT status, error_code FROM analyses WHERE id = 'a1'`).Scan(&st, &code)
	if st != "failed" || code != "internal" {
		t.Fatalf("a closed analysis changed: %s %s", st, code)
	}
}
