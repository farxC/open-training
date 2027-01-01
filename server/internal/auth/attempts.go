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

// Reserve counts one attempt for the IP before the code is checked, under a
// single lock, so concurrent requests cannot all slip past the limit. When
// the IP already used up its attempts it returns ok=false and how long until
// the oldest one leaves the window. Call Release with the returned stamp when
// the attempt turns out not to be a wrong code (success or bad device data).
func (l *AttemptLimiter) Reserve(ip string, now time.Time) (stamp time.Time, ok bool, wait time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.fails) > 4096 { // bound memory under a flood of distinct IPs
		for k := range l.fails {
			l.prune(k, now)
		}
	}
	f := l.prune(ip, now)
	if len(f) >= l.max {
		return time.Time{}, false, f[0].Add(l.window).Sub(now)
	}
	l.fails[ip] = append(f, now)
	return now, true, 0
}

// Release gives back an attempt reserved with the given stamp.
func (l *AttemptLimiter) Release(ip string, stamp time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	f := l.fails[ip]
	for i := len(f) - 1; i >= 0; i-- {
		if f[i].Equal(stamp) {
			f = append(f[:i:i], f[i+1:]...)
			break
		}
	}
	if len(f) == 0 {
		delete(l.fails, ip)
		return
	}
	l.fails[ip] = f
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
