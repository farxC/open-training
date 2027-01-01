package keyvault

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/secrets"
	"github.com/farxC/open-training/server/internal/store"
)

var rawDB *sql.DB

func setup(t *testing.T, mk byte) (*Vault, *store.Store) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "k.db")
	st, err := store.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if rawDB, err = sql.Open("sqlite", path); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rawDB.Close() })
	box, err := secrets.New(bytes.Repeat([]byte{mk}, 32), nil)
	if err != nil {
		t.Fatal(err)
	}
	return &Vault{Store: st, Box: box}, st
}

func addUser(t *testing.T, st *store.Store, id string) {
	t.Helper()
	if _, err := rawDB.Exec(`INSERT INTO users (id, created_at) VALUES (?, ?)`, id, store.FormatTime(time.Now())); err != nil {
		t.Fatal(err)
	}
}

func TestPutOpenAndLast4(t *testing.T) {
	ctx := context.Background()
	v, st := setup(t, 1)
	addUser(t, st, "u1")
	if _, err := v.Open(ctx, "u1"); !errors.Is(err, ErrNoKey) {
		t.Fatalf("%v", err)
	}
	last4, err := v.Put(ctx, "u1", "sk-or-v1-secretWXYZ", "ok", time.Now())
	if err != nil || last4 != "WXYZ" {
		t.Fatalf("%q %v", last4, err)
	}
	got, err := v.Open(ctx, "u1")
	if err != nil || got != "sk-or-v1-secretWXYZ" {
		t.Fatalf("%q %v", got, err)
	}
	row, _ := st.GetKey(ctx, "u1")
	if bytes.Contains(row.Ciphertext, []byte("secret")) {
		t.Fatal("the key is stored in plain text")
	}
	if Last4("ab") != "••••" || Last4("") != "••••" {
		t.Fatal("short keys must be masked entirely")
	}
}

func TestOpenWithAnotherMasterKeyFailsWithoutLeaking(t *testing.T) {
	ctx := context.Background()
	v, st := setup(t, 1)
	addUser(t, st, "u1")
	if _, err := v.Put(ctx, "u1", "sk-or-v1-secretWXYZ", "ok", time.Now()); err != nil {
		t.Fatal(err)
	}
	other, _ := secrets.New(bytes.Repeat([]byte{9}, 32), nil)
	v2 := &Vault{Store: st, Box: other}
	_, err := v2.Open(ctx, "u1")
	if err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("%v", err)
	}
}

func TestAKeySealedForOneUserDoesNotOpenForAnother(t *testing.T) {
	ctx := context.Background()
	v, st := setup(t, 1)
	addUser(t, st, "u1")
	addUser(t, st, "u2")
	if _, err := v.Put(ctx, "u1", "sk-or-v1-secretWXYZ", "ok", time.Now()); err != nil {
		t.Fatal(err)
	}
	row, _ := st.GetKey(ctx, "u1")
	// copy u1's sealed row to u2: the user id is bound as AAD, so it must not open
	if err := st.PutKey(ctx, "u2", row.Ciphertext, row.Nonce, row.KeyVersion, row.Last4, "ok", time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Open(ctx, "u2"); err == nil {
		t.Fatal("a sealed key must not open for another user")
	}
}
