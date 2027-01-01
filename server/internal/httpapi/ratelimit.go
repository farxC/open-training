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
	idle      time.Duration // how long an untouched bucket is kept (it must outlast a full refill)
	m         map[string]*limiterEntry
	lastSweep time.Time
}

type limiterEntry struct {
	l    *rate.Limiter
	seen time.Time
}

func newKeyedLimiter(perMinute int) *keyedLimiter {
	return newKeyedLimiterPer(perMinute, time.Minute)
}

// newKeyedLimiterPer allows n requests per window, with a burst of n.
func newKeyedLimiterPer(n int, window time.Duration) *keyedLimiter {
	return &keyedLimiter{
		limit: rate.Limit(float64(n) / window.Seconds()),
		burst: n,
		idle:  max(10*time.Minute, window),
		m:     map[string]*limiterEntry{},
	}
}

// allow takes one token for key; when none is left it returns how long to wait.
func (k *keyedLimiter) allow(key string, now time.Time) (bool, time.Duration) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if now.Sub(k.lastSweep) > 5*time.Minute {
		for key, e := range k.m {
			if now.Sub(e.seen) > k.idle {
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
