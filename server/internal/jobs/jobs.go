// Package jobs runs the Coach's background work: a small worker pool over the
// jobs table. At most one job per user runs at a time, the analysis of a
// session goes before anything else, and a job interrupted by a crash is
// recovered after five minutes.
package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"

	"github.com/farxC/open-training/server/internal/store"
)

const (
	// MaxAttempts is how many times a job runs before it is failed for good.
	MaxAttempts = 3
	// StuckAfter is how long a job may stay running before it is recovered.
	StuckAfter = 5 * time.Minute
)

var backoff = [...]time.Duration{30 * time.Second, 2 * time.Minute, 10 * time.Minute}

// Backoff is the wait before attempt n+1 after attempt n (1-based) failed:
// 30 s, 2 min, 10 min.
func Backoff(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	if attempt > len(backoff) {
		attempt = len(backoff)
	}
	return backoff[attempt-1]
}

type retryError struct {
	after time.Duration
	err   error
}

func (e *retryError) Error() string { return e.err.Error() }
func (e *retryError) Unwrap() error { return e.err }

type permanentError struct{ err error }

func (e *permanentError) Error() string { return e.err.Error() }
func (e *permanentError) Unwrap() error { return e.err }

// RetryIn makes the runner re-queue the job after d instead of the default
// backoff (e.g. a provider's Retry-After). The attempt still counts.
func RetryIn(d time.Duration, err error) error { return &retryError{after: d, err: err} }

// Permanent makes the runner fail the job without another attempt.
func Permanent(err error) error { return &permanentError{err: err} }

// Handler does the work of one job. nil = done; Permanent(err) = failed for
// good; any other error = retry (with Backoff, or RetryIn). A handler that
// gives up on its last attempt (job.Attempts >= MaxAttempts) should record
// the failure on its own record and return Permanent. The error text is
// stored in jobs.last_error, so it must not contain secrets or provider text.
type Handler func(ctx context.Context, job store.Job) error

// Runner is the worker pool.
type Runner struct {
	Store   *store.Store
	Handle  Handler
	Workers int
	Log     *slog.Logger
	Now     func() time.Time
	Poll    time.Duration // default 1 s
	// OnGiveUp, if set, is called after a job is failed for good (permanent
	// error, panic or attempts exhausted) so the owner can close what the job
	// was working on. It must be idempotent.
	OnGiveUp func(ctx context.Context, job store.Job, err error)

	wakes []chan struct{}
	wg    sync.WaitGroup

	mu      sync.Mutex
	running map[string]struct{} // ids of the jobs this process is running
}

func (r *Runner) track(id string, on bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.running == nil {
		r.running = map[string]struct{}{}
	}
	if on {
		r.running[id] = struct{}{}
	} else {
		delete(r.running, id)
	}
}

func (r *Runner) runningIDs() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	ids := make([]string, 0, len(r.running))
	for id := range r.running {
		ids = append(ids, id)
	}
	return ids
}

// Wake tells idle workers to look for work now instead of at the next poll.
func (r *Runner) Wake() {
	for _, c := range r.wakes {
		select {
		case c <- struct{}{}:
		default:
		}
	}
}

// Start launches the workers and the recovery loop. They stop when ctx ends;
// Wait blocks until they have.
func (r *Runner) Start(ctx context.Context) {
	if r.Workers < 1 {
		r.Workers = 1
	}
	if r.Log == nil {
		r.Log = slog.New(slog.DiscardHandler)
	}
	if r.Now == nil {
		r.Now = time.Now
	}
	if r.Poll <= 0 {
		r.Poll = time.Second
	}
	r.wakes = make([]chan struct{}, r.Workers)
	for i := range r.wakes {
		r.wakes[i] = make(chan struct{}, 1)
	}
	r.recover(ctx) // before the first claim, so a crashed run is not starved
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				r.recover(ctx)
			}
		}
	}()
	for i := 0; i < r.Workers; i++ {
		r.wg.Add(1)
		go r.worker(ctx, r.wakes[i])
	}
}

// Wait blocks until every worker has stopped.
func (r *Runner) Wait() { r.wg.Wait() }

func (r *Runner) recover(ctx context.Context) {
	n, err := r.Store.RecoverStuck(ctx, r.Now(), StuckAfter, MaxAttempts, r.runningIDs()...)
	if err != nil && ctx.Err() == nil {
		r.Log.Error("jobs: recover stuck", slog.String("error", err.Error()))
	}
	if n > 0 {
		r.Log.Warn("jobs: recovered stuck jobs", slog.Int("count", n))
	}
}

func (r *Runner) worker(ctx context.Context, wake <-chan struct{}) {
	defer r.wg.Done()
	for ctx.Err() == nil {
		job, err := r.Store.ClaimJob(ctx, r.Now())
		if err != nil {
			if ctx.Err() == nil {
				r.Log.Error("jobs: claim", slog.String("error", err.Error()))
			}
		}
		if err == nil && job != nil {
			r.run(ctx, *job)
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-wake:
		case <-time.After(r.Poll):
		}
	}
}

func (r *Runner) run(ctx context.Context, job store.Job) {
	r.track(job.ID, true)
	defer r.track(job.ID, false)
	err := r.call(ctx, job)
	// The store calls below use a context that survives the shutdown signal.
	sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	now := r.Now()
	var perm *permanentError
	var retry *retryError
	switch {
	case err == nil:
		r.check(job, r.Store.FinishJob(sctx, job, now))
	case ctx.Err() != nil:
		// shutting down: hand the job back untouched
		r.check(job, r.Store.ReleaseJob(sctx, job, now))
	case errors.As(err, &perm):
		if r.check(job, r.Store.FailJob(sctx, job, short(err), now)) {
			r.giveUp(sctx, job, err)
		}
	case job.Attempts >= MaxAttempts:
		if r.check(job, r.Store.FailJob(sctx, job, short(err), now)) {
			r.giveUp(sctx, job, err)
		}
	default:
		wait := Backoff(job.Attempts)
		if errors.As(err, &retry) && retry.after > 0 {
			wait = retry.after
		}
		r.check(job, r.Store.RetryJob(sctx, job, now.Add(wait), short(err), now))
	}
}

func (r *Runner) giveUp(ctx context.Context, job store.Job, err error) {
	if r.OnGiveUp != nil {
		r.OnGiveUp(ctx, job, err)
	}
}

func (r *Runner) call(ctx context.Context, job store.Job) (err error) {
	defer func() {
		if rec := recover(); rec != nil {
			r.Log.Error("jobs: panic", slog.String("kind", job.Kind), slog.Any("panic", rec), slog.String("stack", string(debug.Stack())))
			err = Permanent(fmt.Errorf("panic"))
		}
	}()
	return r.Handle(ctx, job)
}

// check logs a failed job update and reports whether the update applied. A
// lost lease (the job was recovered and claimed again) is not an error of this
// run: its result is dropped and the newer run owns the job.
func (r *Runner) check(job store.Job, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrLeaseLost):
		r.Log.Warn("jobs: lease lost, result dropped", slog.String("job", job.ID), slog.String("kind", job.Kind))
	default:
		r.Log.Error("jobs: update job", slog.String("error", err.Error()))
	}
	return false
}

func short(err error) string {
	s := err.Error()
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}
