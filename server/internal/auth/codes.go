// Package auth implements device pairing and device tokens (design §4).
// There are no accounts: a one-time pairing code turns into a revocable
// device token, and the database only ever sees SHA-256 hashes of both.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"math/big"
	"strings"
)

// codeAlphabet is base32-style without look-alike symbols: no I, L, O, 0 or 1.
// That leaves 31 symbols; characters are drawn uniformly with crypto/rand,
// so 8 characters carry about 39.6 bits.
const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

const (
	codeLen     = 8
	tokenPrefix = "otd_"
)

// NewCode returns a fresh pairing code, e.g. "ABCD-EFGH".
func NewCode() string {
	max := big.NewInt(int64(len(codeAlphabet)))
	var b strings.Builder
	for i := 0; i < codeLen; i++ {
		if i == codeLen/2 {
			b.WriteByte('-')
		}
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			panic(err) // crypto/rand failing is unrecoverable
		}
		b.WriteByte(codeAlphabet[n.Int64()])
	}
	return b.String()
}

// NormalizeCode upper-cases the code and drops dashes and spaces. It reports
// false when the result is not a well-formed code.
func NormalizeCode(code string) (string, bool) {
	var b strings.Builder
	for _, r := range strings.ToUpper(code) {
		if r == '-' || r == ' ' {
			continue
		}
		if r > 127 || !strings.ContainsRune(codeAlphabet, r) {
			return "", false
		}
		b.WriteRune(r)
	}
	n := b.String()
	return n, len(n) == codeLen
}

// HashCode is the SHA-256 of a normalized code: the only form stored.
func HashCode(normalized string) []byte {
	h := sha256.Sum256([]byte(normalized))
	return h[:]
}

// NewToken returns a device token (otd_ + 32 random bytes, base64url).
func NewToken() string {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return tokenPrefix + base64.RawURLEncoding.EncodeToString(b[:])
}

// HashToken is the SHA-256 of the full token: the only form stored.
func HashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// LooksLikeToken is a cheap shape check that avoids a lookup for junk.
func LooksLikeToken(t string) bool {
	return strings.HasPrefix(t, tokenPrefix) && len(t) == len(tokenPrefix)+43
}
