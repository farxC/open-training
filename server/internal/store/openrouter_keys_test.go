package store

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestKeyCrudAndRotationHelpers(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	for _, u := range []string{"a", "b"} {
		if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES (?, ?)`, u, FormatTime(now)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.GetKey(ctx, "a"); !errors.Is(err, ErrNoKey) {
		t.Fatalf("%v", err)
	}
	if err := s.PutKey(ctx, "a", []byte{1}, []byte{2}, 7, "wxyz", "ok", now); err != nil {
		t.Fatal(err)
	}
	if err := s.PutKey(ctx, "b", []byte{3}, []byte{4}, 9, "1234", "ok", now); err != nil {
		t.Fatal(err)
	}
	k, err := s.GetKey(ctx, "a")
	if err != nil || k.Last4 != "wxyz" || k.KeyVersion != 7 || k.LastStatus == nil || *k.LastStatus != "ok" {
		t.Fatalf("%+v %v", k, err)
	}
	if err := s.SetKeyStatus(ctx, "a", "invalid", now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if k, _ = s.GetKey(ctx, "a"); *k.LastStatus != "invalid" || !k.LastCheckedAt.Equal(now.Add(time.Hour)) {
		t.Fatalf("%+v", k)
	}

	rows, err := s.KeysToRotate(ctx, 9, "", 10)
	if err != nil || len(rows) != 1 || rows[0].UserID != "a" {
		t.Fatalf("%+v %v", rows, err)
	}
	// stale version: the swap is refused
	if ok, _ := s.ReplaceKeyCiphertext(ctx, "a", 1, []byte{9}, []byte{9}, 9); ok {
		t.Fatal("replaced a row that had another version")
	}
	if ok, err := s.ReplaceKeyCiphertext(ctx, "a", 7, []byte{9}, []byte{8}, 9); err != nil || !ok {
		t.Fatalf("%v %v", ok, err)
	}
	if rows, _ = s.KeysToRotate(ctx, 9, "", 10); len(rows) != 0 {
		t.Fatalf("%+v", rows)
	}

	if ok, err := s.DeleteKey(ctx, "a"); err != nil || !ok {
		t.Fatalf("%v %v", ok, err)
	}
	if ok, _ := s.DeleteKey(ctx, "a"); ok {
		t.Fatal("deleted twice")
	}
}

func TestKeysToRotateWalksPastRowsItCannotOpen(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	for _, u := range []string{"a", "b", "c", "d", "e"} {
		if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES (?, ?)`, u, FormatTime(now)); err != nil {
			t.Fatal(err)
		}
		if err := s.PutKey(ctx, u, []byte{1}, []byte{2}, 1, "wxyz", "ok", now); err != nil {
			t.Fatal(err)
		}
	}
	var got []string
	cursor := ""
	for {
		rows, err := s.KeysToRotate(ctx, 2, cursor, 2)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) == 0 {
			break
		}
		for _, r := range rows {
			got = append(got, r.UserID)
			cursor = r.UserID
		}
	}
	if strings.Join(got, "") != "abcde" {
		t.Fatalf("%v", got)
	}
}
