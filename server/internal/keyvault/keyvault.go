// Package keyvault joins the sealed-key table and the master-key box: the one
// place where an OpenRouter key is sealed or opened.
package keyvault

import (
	"context"
	"errors"
	"time"

	"github.com/farxC/open-training/server/internal/secrets"
	"github.com/farxC/open-training/server/internal/store"
)

// ErrNoKey means the user has no key saved.
var ErrNoKey = store.ErrNoKey

// Vault stores and opens users' OpenRouter keys.
type Vault struct {
	Store *store.Store
	Box   *secrets.Box
}

// Put seals the key and replaces the user's row. status is the result of the
// check that preceded it (normally "ok").
func (v *Vault) Put(ctx context.Context, userID, plaintext, status string, now time.Time) (last4 string, err error) {
	ct, nonce, ver, err := v.Box.Seal(userID, []byte(plaintext))
	if err != nil {
		return "", err
	}
	last4 = Last4(plaintext)
	return last4, v.Store.PutKey(ctx, userID, ct, nonce, ver, last4, status, now)
}

// Open returns the plaintext key. The caller must keep it in memory only for
// the call that needs it. It returns ErrNoKey when there is none and a
// generic error when the row cannot be decrypted (wrong master key).
func (v *Vault) Open(ctx context.Context, userID string) (string, error) {
	row, err := v.Store.GetKey(ctx, userID)
	if err != nil {
		return "", err
	}
	pt, err := v.Box.Open(userID, row.Ciphertext, row.Nonce, row.KeyVersion)
	if err != nil {
		if errors.Is(err, secrets.ErrUnknownVersion) {
			return "", errors.New("a chave salva foi cifrada com outra chave mestra (veja OT_MASTER_KEY_PREVIOUS e otctl rotate-key)")
		}
		return "", errors.New("não foi possível decifrar a chave salva")
	}
	return string(pt), nil
}

// Last4 is the only part of a key that is ever shown.
func Last4(key string) string {
	r := []rune(key)
	if len(r) <= 4 {
		return "••••"
	}
	return string(r[len(r)-4:])
}
