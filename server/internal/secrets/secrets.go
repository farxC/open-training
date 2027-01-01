// Package secrets seals the users' OpenRouter keys with AES-256-GCM (design
// §15). The nonce is random (12 bytes) and the user id is the additional
// authenticated data, so a ciphertext copied to another user's row does not
// open. Each key carries a version, the fingerprint of the master key that
// sealed it, so a rotation can tell which rows still use the previous key.
package secrets

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
)

const keyLen = 32

var (
	// ErrUnknownVersion means the row was sealed by a master key that is
	// neither OT_MASTER_KEY nor OT_MASTER_KEY_PREVIOUS.
	ErrUnknownVersion = errors.New("secrets: chave mestra desconhecida para esta versão")
	// ErrDecrypt means the ciphertext does not open (wrong key, wrong user or damaged).
	ErrDecrypt = errors.New("secrets: não foi possível decifrar")
)

type ring struct {
	version int64
	aead    cipher.AEAD
}

// Box seals with the current master key and opens with the current or the
// previous one.
type Box struct {
	current  ring
	previous *ring
}

// New builds a Box. previous may be nil.
func New(current, previous []byte) (*Box, error) {
	cur, err := newRing(current)
	if err != nil {
		return nil, fmt.Errorf("chave mestra: %w", err)
	}
	b := &Box{current: cur}
	if len(previous) > 0 {
		prev, err := newRing(previous)
		if err != nil {
			return nil, fmt.Errorf("chave mestra anterior: %w", err)
		}
		if prev.version == cur.version {
			return nil, errors.New("a chave mestra anterior é igual à atual")
		}
		b.previous = &prev
	}
	return b, nil
}

func newRing(key []byte) (ring, error) {
	if len(key) != keyLen {
		return ring{}, fmt.Errorf("tem %d bytes, esperado %d", len(key), keyLen)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return ring{}, err
	}
	aead, err := cipher.NewGCM(block) // 12-byte nonce
	if err != nil {
		return ring{}, err
	}
	return ring{version: fingerprint(key), aead: aead}, nil
}

// fingerprint is a positive 31-bit identifier derived from the key (it does
// not let anyone recover it).
func fingerprint(key []byte) int64 {
	sum := sha256.Sum256(append([]byte("open-training/master-key-id/v1\x00"), key...))
	v := int64(binary.BigEndian.Uint32(sum[:4]) & 0x7fffffff)
	if v == 0 {
		v = 1
	}
	return v
}

// CurrentVersion is the version new ciphertexts get.
func (b *Box) CurrentVersion() int64 { return b.current.version }

// NeedsRotation reports whether a row sealed with this version should be
// re-sealed with the current key.
func (b *Box) NeedsRotation(version int64) bool { return version != b.current.version }

// Seal encrypts plaintext for the user.
func (b *Box) Seal(userID string, plaintext []byte) (ciphertext, nonce []byte, version int64, err error) {
	nonce = make([]byte, b.current.aead.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return nil, nil, 0, err
	}
	return b.current.aead.Seal(nil, nonce, plaintext, []byte(userID)), nonce, b.current.version, nil
}

// Open decrypts a ciphertext sealed for the user with the given version.
func (b *Box) Open(userID string, ciphertext, nonce []byte, version int64) ([]byte, error) {
	r, ok := b.ring(version)
	if !ok {
		return nil, ErrUnknownVersion
	}
	if len(nonce) != r.aead.NonceSize() {
		return nil, ErrDecrypt
	}
	pt, err := r.aead.Open(nil, nonce, ciphertext, []byte(userID))
	if err != nil {
		return nil, ErrDecrypt
	}
	return pt, nil
}

func (b *Box) ring(version int64) (ring, bool) {
	switch {
	case version == b.current.version:
		return b.current, true
	case b.previous != nil && version == b.previous.version:
		return *b.previous, true
	}
	return ring{}, false
}
