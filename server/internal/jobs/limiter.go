package jobs

import (
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// UserLimiter caps how many analyses one user can trigger per hour. It lives
// in memory, so a restart resets it (accepted: the cap protects the user's
// OpenRouter credit from a client bug, it is not a security boundary).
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
