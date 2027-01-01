package jobs

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"golang.org/x/time/rate"

	"github.com/farxC/open-training/server/internal/store"
)

// UserLimiter is the in-memory hourly cap (a restart resets it). The server
// uses QuotaLimiter, which persists the window; this one stays for tests.
type UserLimiter struct {
	mu      sync.Mutex
	perHour int
	m       map[string]*entry
}

type entry struct {
	lim  *rate.Limiter
	seen time.Time
}

// NewUserLimiter allows perHour calls per user per hour (burst = perHour).
func NewUserLimiter(perHour int) *UserLimiter {
	return &UserLimiter{perHour: perHour, m: map[string]*entry{}}
}

// Allow consumes one slot for the user at now.
func (l *UserLimiter) Allow(userID string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.m) > 1024 {
		for k, e := range l.m {
			if now.Sub(e.seen) > time.Hour {
				delete(l.m, k)
			}
		}
	}
	e := l.m[userID]
	if e == nil {
		e = &entry{lim: rate.NewLimiter(rate.Every(time.Hour/time.Duration(l.perHour)), l.perHour)}
		l.m[userID] = e
	}
	e.seen = now
	return e.lim.AllowN(now, 1)
}

// QuotaLimiter is the persisted counterpart of UserLimiter: the same
// per-user hourly cap, kept in the database so a restart does not reset it.
type QuotaLimiter struct {
	Store   *store.Store
	PerHour int
	Log     *slog.Logger
}

// Allow consumes one slot for the user at now. A database error lets the call
// through (and is logged): the cap protects the user's credit from a client
// bug, and a broken database fails the job on its own a moment later.
func (l *QuotaLimiter) Allow(userID string, now time.Time) bool {
	ok, err := l.Store.ConsumeQuota(context.Background(), userID, now, l.PerHour)
	if err != nil {
		if l.Log != nil {
			l.Log.Warn("coach quota", slog.String("error", err.Error()))
		}
		return true
	}
	return ok
}
