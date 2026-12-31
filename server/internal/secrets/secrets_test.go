package secrets

import (
	"bytes"
	"crypto/rand"
	"errors"
	"testing"
)

func key(t *testing.T) []byte {
	t.Helper()
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		t.Fatal(err)
	}
	return k
}

func TestRoundTrip(t *testing.T) {
	b, err := New(key(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	secret := []byte("sk-or-v1-abcdef0123456789")
	ct, nonce, v, err := b.Seal("user-1", secret)
	if err != nil {
		t.Fatal(err)
	}
	if len(nonce) != 12 || v != b.CurrentVersion() || v <= 0 {
		t.Fatalf("nonce %d version %d", len(nonce), v)
	}
	if bytes.Contains(ct, secret) {
		t.Fatal("ciphertext contains the plaintext")
	}
	got, err := b.Open("user-1", ct, nonce, v)
	if err != nil || !bytes.Equal(got, secret) {
		t.Fatalf("open: %q %v", got, err)
	}
	// two seals of the same value differ (random nonce)
	ct2, nonce2, _, _ := b.Seal("user-1", secret)
	if bytes.Equal(ct, ct2) || bytes.Equal(nonce, nonce2) {
		t.Fatal("nonce reused")
	}
}

func TestWrongUserWrongKeyAndDamage(t *testing.T) {
	b, _ := New(key(t), nil)
	ct, nonce, v, _ := b.Seal("user-1", []byte("secret"))

	if _, err := b.Open("user-2", ct, nonce, v); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("another user's row must not open: %v", err)
	}
	other, _ := New(key(t), nil)
	if _, err := other.Open("user-1", ct, nonce, v); !errors.Is(err, ErrUnknownVersion) {
		t.Fatalf("another master key: %v", err)
	}
	ct[0] ^= 1
	if _, err := b.Open("user-1", ct, nonce, v); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("damaged: %v", err)
	}
	if _, err := b.Open("user-1", ct, nonce[:5], v); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("short nonce: %v", err)
	}
}

func TestRotation(t *testing.T) {
	oldKey, newKey := key(t), key(t)
	oldBox, _ := New(oldKey, nil)
	ct, nonce, v, _ := oldBox.Seal("u", []byte("secret"))

	rotated, err := New(newKey, oldKey)
	if err != nil {
		t.Fatal(err)
	}
	if !rotated.NeedsRotation(v) || rotated.NeedsRotation(rotated.CurrentVersion()) {
		t.Fatal("NeedsRotation")
	}
	pt, err := rotated.Open("u", ct, nonce, v) // still opens through the previous key
	if err != nil || string(pt) != "secret" {
		t.Fatalf("%q %v", pt, err)
	}
	ct2, nonce2, v2, _ := rotated.Seal("u", pt)
	if v2 != rotated.CurrentVersion() {
		t.Fatal("resealed with the wrong version")
	}
	if got, err := rotated.Open("u", ct2, nonce2, v2); err != nil || string(got) != "secret" {
		t.Fatalf("%q %v", got, err)
	}
	// without the previous key the old row is unreadable
	noPrev, _ := New(newKey, nil)
	if _, err := noPrev.Open("u", ct, nonce, v); !errors.Is(err, ErrUnknownVersion) {
		t.Fatalf("%v", err)
	}
}

func TestNewValidates(t *testing.T) {
	if _, err := New(make([]byte, 16), nil); err == nil {
		t.Fatal("short key accepted")
	}
	k := key(t)
	if _, err := New(k, k); err == nil {
		t.Fatal("previous equal to current accepted")
	}
	if _, err := New(k, make([]byte, 5)); err == nil {
		t.Fatal("bad previous accepted")
	}
}
