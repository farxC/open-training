package jobs

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/store"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) Add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func setup(t *testing.T) (*store.Store, *clock) {
	t.Helper()
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "j.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return st, &clock{t: time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)}
}

func start(t *testing.T, r *Runner) context.CancelFunc {
	t.Helper()
	if r.Poll == 0 {
		r.Poll = 5 * time.Millisecond
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.Start(ctx)
	t.Cleanup(func() { cancel(); r.Wait() })
	return cancel
}

func eventually(t *testing.T, what string, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if f() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timeout esperando: %s", what)
}

func jobStatus(t *testing.T, st *store.Store, ref string) (status string, attempts int) {
	t.Helper()
	j, err := st.JobByRef(context.Background(), ref)
	if err != nil {
		t.Fatal(err)
	}
	return j.Status, j.Attempts
}

func TestBackoffSteps(t *testing.T) {
	for n, want := range map[int]time.Duration{0: 30 * time.Second, 1: 30 * time.Second, 2: 2 * time.Minute, 3: 10 * time.Minute, 9: 10 * time.Minute} {
		if got := Backoff(n); got != want {
			t.Errorf("Backoff(%d) = %v, want %v", n, got, want)
		}
	}
}

func TestRunsJobsAndWakes(t *testing.T) {
	st, clk := setup(t)
	var done atomic.Int32
	r := &Runner{Store: st, Workers: 1, Now: clk.Now, Poll: time.Hour, Handle: func(ctx context.Context, j store.Job) error {
		done.Add(1)
		return nil
	}}
	start(t, r) // polling is effectively off: only Wake can make the job run in time
	time.Sleep(50 * time.Millisecond)
	if err := st.EnqueueJob(context.Background(), "A", "session", "x", clk.Now()); err != nil {
		t.Fatal(err)
	}
	r.Wake()
	eventually(t, "job done", func() bool { s, _ := jobStatus(t, st, "x"); return s == "done" })
	if done.Load() != 1 {
		t.Fatalf("handler rodou %d vezes", done.Load())
	}
}

func TestRetryWithBackoffThenFail(t *testing.T) {
	st, clk := setup(t)
	var calls atomic.Int32
	r := &Runner{Store: st, Workers: 1, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		calls.Add(1)
		return errors.New("openrouter_unavailable")
	}}
	start(t, r)
	_ = st.EnqueueJob(context.Background(), "A", "session", "x", clk.Now())

	eventually(t, "1st attempt", func() bool { s, a := jobStatus(t, st, "x"); return s == "queued" && a == 1 })
	time.Sleep(50 * time.Millisecond)
	if calls.Load() != 1 {
		t.Fatal("tentou de novo antes do backoff")
	}
	clk.Add(30 * time.Second)
	eventually(t, "2nd attempt", func() bool { s, a := jobStatus(t, st, "x"); return s == "queued" && a == 2 })
	time.Sleep(50 * time.Millisecond)
	clk.Add(1 * time.Minute) // 2 min backoff not over yet
	time.Sleep(50 * time.Millisecond)
	if calls.Load() != 2 {
		t.Fatalf("calls = %d, o backoff de 2 min foi ignorado", calls.Load())
	}
	clk.Add(1 * time.Minute)
	eventually(t, "failed after 3", func() bool { s, a := jobStatus(t, st, "x"); return s == "failed" && a == 3 })
	if calls.Load() != 3 {
		t.Fatalf("calls = %d", calls.Load())
	}
}

func TestRetryInAndPermanent(t *testing.T) {
	st, clk := setup(t)
	r := &Runner{Store: st, Workers: 2, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		if j.RefID == "perm" {
			return Permanent(errors.New("ai_invalid_output"))
		}
		return RetryIn(7*time.Minute, errors.New("openrouter_rate_limited"))
	}}
	start(t, r)
	_ = st.EnqueueJob(context.Background(), "A", "session", "perm", clk.Now())
	_ = st.EnqueueJob(context.Background(), "B", "session", "rl", clk.Now())
	eventually(t, "perm failed at attempt 1", func() bool { s, a := jobStatus(t, st, "perm"); return s == "failed" && a == 1 })
	eventually(t, "rl re-queued after its first attempt", func() bool { s, a := jobStatus(t, st, "rl"); return s == "queued" && a == 1 })
	j, _ := st.JobByRef(context.Background(), "rl")
	if want := clk.Now().Add(7 * time.Minute); !j.RunAfter.Equal(want) {
		t.Fatalf("run_after = %v, want %v", j.RunAfter, want)
	}
	if j.LastError != "openrouter_rate_limited" {
		t.Fatalf("last_error = %q", j.LastError)
	}
}

func TestPanicFailsTheJobNotTheWorker(t *testing.T) {
	st, clk := setup(t)
	var ok atomic.Bool
	r := &Runner{Store: st, Workers: 1, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		if j.RefID == "boom" {
			panic("kaboom")
		}
		ok.Store(true)
		return nil
	}}
	start(t, r)
	_ = st.EnqueueJob(context.Background(), "A", "session", "boom", clk.Now())
	_ = st.EnqueueJob(context.Background(), "B", "session", "fine", clk.Now())
	eventually(t, "boom failed, fine done", func() bool {
		a, _ := jobStatus(t, st, "boom")
		b, _ := jobStatus(t, st, "fine")
		return a == "failed" && b == "done" && ok.Load()
	})
}

func TestOneJobPerUserAcrossWorkers(t *testing.T) {
	st, clk := setup(t)
	var mu sync.Mutex
	running := map[string]int{}
	maxPer := map[string]int{}
	var maxTotal, total int
	var finished atomic.Int32
	r := &Runner{Store: st, Workers: 4, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		mu.Lock()
		running[j.UserID]++
		total++
		if running[j.UserID] > maxPer[j.UserID] {
			maxPer[j.UserID] = running[j.UserID]
		}
		if total > maxTotal {
			maxTotal = total
		}
		mu.Unlock()
		time.Sleep(15 * time.Millisecond)
		mu.Lock()
		running[j.UserID]--
		total--
		mu.Unlock()
		finished.Add(1)
		return nil
	}}
	for i := 0; i < 6; i++ {
		for _, u := range []string{"A", "B"} {
			_ = st.EnqueueJob(context.Background(), u, "explain_exercise", u+string(rune('0'+i)), clk.Now())
		}
	}
	start(t, r)
	eventually(t, "12 jobs", func() bool { return finished.Load() == 12 })
	mu.Lock()
	defer mu.Unlock()
	if maxPer["A"] != 1 || maxPer["B"] != 1 {
		t.Fatalf("mais de um job por usuário ao mesmo tempo: %v", maxPer)
	}
	if maxTotal != 2 {
		t.Fatalf("os dois usuários deveriam rodar em paralelo, máximo simultâneo = %d", maxTotal)
	}
}

func TestShutdownReleasesTheRunningJob(t *testing.T) {
	st, clk := setup(t)
	started := make(chan struct{})
	r := &Runner{Store: st, Workers: 1, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		close(started)
		<-ctx.Done()
		return ctx.Err()
	}}
	cancel := start(t, r)
	_ = st.EnqueueJob(context.Background(), "A", "session", "x", clk.Now())
	<-started
	cancel()
	r.Wait()
	s, a := jobStatus(t, st, "x")
	if s != "queued" || a != 0 {
		t.Fatalf("status=%s attempts=%d: um desligamento não deveria gastar tentativa", s, a)
	}
}

func TestRecoversStuckJobsOnStart(t *testing.T) {
	st, clk := setup(t)
	ctx := context.Background()
	_ = st.EnqueueJob(ctx, "A", "session", "x", clk.Now())
	if j, _ := st.ClaimJob(ctx, clk.Now()); j == nil { // "crash": claimed and never finished
		t.Fatal("claim")
	}
	clk.Add(6 * time.Minute)
	var ran atomic.Bool
	r := &Runner{Store: st, Workers: 1, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		ran.Store(true)
		return nil
	}}
	start(t, r)
	eventually(t, "recovered and done", func() bool { s, _ := jobStatus(t, st, "x"); return s == "done" && ran.Load() })
}

func TestUserLimiter(t *testing.T) {
	l := NewUserLimiter(30)
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 30; i++ {
		if !l.Allow("A", now) {
			t.Fatalf("negou a %dª", i+1)
		}
	}
	if l.Allow("A", now) {
		t.Fatal("a 31ª deveria ser negada")
	}
	if !l.Allow("B", now) {
		t.Fatal("limite vazou entre usuários")
	}
	if !l.Allow("A", now.Add(2*time.Minute+time.Second)) {
		t.Fatal("deveria liberar 1 vaga a cada 2 min")
	}
}

func TestOnGiveUpRunsOnlyWhenTheJobEndsForGood(t *testing.T) {
	st, clk := setup(t)
	var mu sync.Mutex
	gave := map[string]bool{}
	r := &Runner{Store: st, Workers: 3, Now: clk.Now,
		OnGiveUp: func(_ context.Context, j store.Job, _ error) { mu.Lock(); gave[j.RefID] = true; mu.Unlock() },
		Handle: func(ctx context.Context, j store.Job) error {
			switch j.RefID {
			case "ok":
				return nil
			case "perm":
				return Permanent(errors.New("x"))
			case "panic":
				panic("boom")
			}
			return RetryIn(time.Hour, errors.New("later")) // retried, not given up
		}}
	start(t, r)
	for i, ref := range []string{"ok", "perm", "panic", "retry"} {
		_ = st.EnqueueJob(context.Background(), string(rune('A'+i)), "session", ref, clk.Now())
	}
	eventually(t, "jobs settled", func() bool {
		a, _ := jobStatus(t, st, "perm")
		b, _ := jobStatus(t, st, "panic")
		c, _ := jobStatus(t, st, "retry")
		d, _ := jobStatus(t, st, "ok")
		return a == "failed" && b == "failed" && c == "queued" && d == "done"
	})
	mu.Lock()
	defer mu.Unlock()
	if !gave["perm"] || !gave["panic"] || gave["ok"] || gave["retry"] {
		t.Fatalf("gave up: %v", gave)
	}
}

func TestRecoveryLeavesALiveJobAlone(t *testing.T) {
	st, clk := setup(t)
	ctx := context.Background()
	_ = st.EnqueueJob(ctx, "A", "session", "slow", clk.Now())
	var calls atomic.Int32
	entered, release := make(chan struct{}), make(chan struct{})
	r := &Runner{Store: st, Workers: 2, Now: clk.Now, Handle: func(ctx context.Context, j store.Job) error {
		calls.Add(1)
		entered <- struct{}{}
		<-release
		return nil
	}}
	start(t, r)
	<-entered
	// the machine slept: the wall clock is far past StuckAfter while the call is still alive
	clk.Add(time.Hour)
	r.recover(ctx)
	time.Sleep(50 * time.Millisecond)
	if s, _ := jobStatus(t, st, "slow"); s != "running" || calls.Load() != 1 {
		t.Fatalf("status=%s calls=%d: a live job must not be recovered or run twice", s, calls.Load())
	}
	close(release)
	eventually(t, "done", func() bool { s, _ := jobStatus(t, st, "slow"); return s == "done" })
	if calls.Load() != 1 {
		t.Fatalf("calls=%d", calls.Load())
	}
}

func TestQuotaLimiterPersistsAcrossInstances(t *testing.T) {
	st, _ := setup(t)
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	l := &QuotaLimiter{Store: st, PerHour: 2}
	if !l.Allow("A", now) || !l.Allow("A", now) {
		t.Fatal("as duas primeiras deveriam passar")
	}
	l2 := &QuotaLimiter{Store: st, PerHour: 2} // "restart": new limiter, same database
	if l2.Allow("A", now.Add(time.Minute)) {
		t.Fatal("o limite precisa sobreviver ao reinício")
	}
	if !l2.Allow("A", now.Add(time.Hour+time.Second)) {
		t.Fatal("deveria liberar depois de 1 h")
	}
}
