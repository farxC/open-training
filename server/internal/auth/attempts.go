package auth

import (
	"sync"
	"time"
)

// AttemptLimiter blocks an IP after too many wrong pairing codes
// (5 per 15 minutes by default). It is in memory by design: a restart only
// resets the window, and the codes themselves expire in 15 minutes.
type AttemptLimiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	fails  map[string][]time.Time
}

// NewAttemptLimiter creates a limiter.
func NewAttemptLimiter(max int, window time.Duration) *AttemptLimiter {
	return &AttemptLimiter{max: max, window: window, fails: map[string][]time.Time{}}
}

// Blocked reports whether the IP already used up its wrong attempts and, if
// so, how long until the oldest one leaves the window.
func (l *AttemptLimiter) Blocked(ip string, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	f := l.prune(ip, now)
	if len(f) < l.max {
		return false, 0
	}
	return true, f[0].Add(l.window).Sub(now)
}

// Fail records one wrong attempt.
func (l *AttemptLimiter) Fail(ip string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.fails) > 4096 { // bound memory under a flood of distinct IPs
		for k := range l.fails {
			l.prune(k, now)
		}
	}
	l.fails[ip] = append(l.prune(ip, now), now)
}

func (l *AttemptLimiter) prune(ip string, now time.Time) []time.Time {
	f := l.fails[ip]
	i := 0
	for i < len(f) && !f[i].Add(l.window).After(now) {
		i++
	}
	f = f[i:]
	if len(f) == 0 {
		delete(l.fails, ip)
		return nil
	}
	l.fails[ip] = f
	return f
}
