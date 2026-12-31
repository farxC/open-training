package httpapi

import (
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// keyedLimiter is an in-memory token bucket per key (device id or IP):
// perMinute requests per minute, with a burst of the same size.
type keyedLimiter struct {
	mu        sync.Mutex
	limit     rate.Limit
	burst     int
	m         map[string]*limiterEntry
	lastSweep time.Time
}

type limiterEntry struct {
	l    *rate.Limiter
	seen time.Time
}

func newKeyedLimiter(perMinute int) *keyedLimiter {
	return &keyedLimiter{
		limit: rate.Limit(float64(perMinute) / 60),
		burst: perMinute,
		m:     map[string]*limiterEntry{},
	}
}

// allow takes one token for key; when none is left it returns how long to wait.
func (k *keyedLimiter) allow(key string, now time.Time) (bool, time.Duration) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if now.Sub(k.lastSweep) > 5*time.Minute {
		for key, e := range k.m {
			if now.Sub(e.seen) > 10*time.Minute {
				delete(k.m, key)
			}
		}
		k.lastSweep = now
	}
	e := k.m[key]
	if e == nil {
		e = &limiterEntry{l: rate.NewLimiter(k.limit, k.burst)}
		k.m[key] = e
	}
	e.seen = now
	r := e.l.ReserveN(now, 1)
	if !r.OK() {
		return false, time.Minute
	}
	if d := r.DelayFrom(now); d > 0 {
		r.CancelAt(now)
		return false, d
	}
	return true, 0
}
