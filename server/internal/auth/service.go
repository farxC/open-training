package auth

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/store"
)

const (
	// CodeTTL is how long a pairing code stays valid.
	CodeTTL = 15 * time.Minute
	// touchEvery is the minimum interval between last_seen_at updates.
	touchEvery = time.Hour
)

var (
	// ErrInvalidCode: unknown, expired, used or malformed code.
	ErrInvalidCode = errors.New("auth: invalid pairing code")
	// ErrUnauthorized: missing, unknown or revoked token.
	ErrUnauthorized = errors.New("auth: unauthorized")
	// ErrTooManyAttempts: the IP is blocked; see BlockedError.
	ErrTooManyAttempts = errors.New("auth: too many wrong pairing attempts")
	// ErrBadDevice: invalid device name or platform.
	ErrBadDevice = errors.New("auth: invalid device")
)

// BlockedError carries the wait time of a blocked IP.
type BlockedError struct{ RetryAfter time.Duration }

func (e *BlockedError) Error() string { return ErrTooManyAttempts.Error() }
func (e *BlockedError) Unwrap() error { return ErrTooManyAttempts }

// Principal is an authenticated device and its user.
type Principal struct{ UserID, DeviceID string }

// Service ties codes, tokens and the store together.
type Service struct {
	store    *store.Store
	attempts *AttemptLimiter
	now      func() time.Time
}

// NewService builds a Service. now may be nil (uses time.Now).
func NewService(s *store.Store, now func() time.Time) *Service {
	if now == nil {
		now = time.Now
	}
	return &Service{store: s, attempts: NewAttemptLimiter(5, 15*time.Minute), now: now}
}

// CreateCode makes a pairing code valid for 15 minutes. userID == "" creates
// a code that makes a new user when used; otherwise it links a new device to
// that user.
func (s *Service) CreateCode(ctx context.Context, userID string) (code string, expires time.Time, err error) {
	now := s.now()
	expires = now.Add(CodeTTL)
	code = NewCode()
	norm, _ := NormalizeCode(code)
	if err = s.store.InsertPairingCode(ctx, HashCode(norm), userID, now, expires); err != nil {
		return "", time.Time{}, err
	}
	return code, expires, nil
}

// PairResult is what the device receives once.
type PairResult struct{ Token, DeviceID, UserID string }

// Pair redeems a code from the given client IP. Wrong, expired and reused
// codes are indistinguishable and count towards the IP's attempt limit.
func (s *Service) Pair(ctx context.Context, ip, code, deviceName, platform string) (PairResult, error) {
	now := s.now()
	// The attempt is counted before touching the database (see Reserve) and
	// given back unless the code turns out to be wrong.
	stamp, ok, wait := s.attempts.Reserve(ip, now)
	if !ok {
		return PairResult{}, &BlockedError{RetryAfter: wait}
	}
	wrongCode := false
	defer func() {
		if !wrongCode {
			s.attempts.Release(ip, stamp)
		}
	}()
	name := strings.TrimSpace(deviceName)
	if n := utf8.RuneCountInString(name); n < 1 || n > 60 || (platform != "ios" && platform != "android" && platform != "web") {
		return PairResult{}, ErrBadDevice
	}
	norm, ok := NormalizeCode(code)
	if !ok {
		wrongCode = true
		return PairResult{}, ErrInvalidCode
	}
	token := NewToken()
	paired, err := s.store.RedeemPairingCode(ctx, HashCode(norm), now,
		store.NewDevice{Name: name, Platform: platform, TokenHash: HashToken(token)})
	if errors.Is(err, store.ErrPairingInvalid) {
		wrongCode = true
		return PairResult{}, ErrInvalidCode
	}
	if err != nil {
		return PairResult{}, err
	}
	return PairResult{Token: token, DeviceID: paired.DeviceID, UserID: paired.UserID}, nil
}

// Authenticate resolves a bearer token to its device and user.
func (s *Service) Authenticate(ctx context.Context, token string) (Principal, error) {
	if !LooksLikeToken(token) {
		return Principal{}, ErrUnauthorized
	}
	d, err := s.store.DeviceByTokenHash(ctx, HashToken(token))
	if errors.Is(err, store.ErrNotFound) {
		return Principal{}, ErrUnauthorized
	}
	if err != nil {
		return Principal{}, err
	}
	now := s.now()
	if d.LastSeenAt == nil || now.Sub(*d.LastSeenAt) >= touchEvery {
		_ = s.store.TouchDevice(ctx, d.UserID, d.ID, now, now.Add(-touchEvery))
	}
	return Principal{UserID: d.UserID, DeviceID: d.ID}, nil
}
