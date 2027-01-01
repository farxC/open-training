package store

import (
	"context"
	"testing"
	"time"
)

func TestConsumeQuotaSlidingWindowSurvivesReopen(t *testing.T) {
	s, path := openTemp(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 3; i++ {
		ok, err := s.ConsumeQuota(ctx, "A", now.Add(time.Duration(i)*time.Minute), 3)
		if err != nil || !ok {
			t.Fatalf("a %dª deveria passar: %v %v", i+1, ok, err)
		}
	}
	if ok, _ := s.ConsumeQuota(ctx, "A", now.Add(3*time.Minute), 3); ok {
		t.Fatal("a 4ª deveria ser negada")
	}
	if ok, _ := s.ConsumeQuota(ctx, "B", now, 3); !ok {
		t.Fatal("o limite vazou entre usuários")
	}

	// Restart: a new Store on the same file still sees the window.
	s.Close()
	s2, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	if ok, _ := s2.ConsumeQuota(ctx, "A", now.Add(4*time.Minute), 3); ok {
		t.Fatal("reiniciar o processo não pode zerar o limite")
	}
	// The oldest slot leaves the window after one hour.
	if ok, _ := s2.ConsumeQuota(ctx, "A", now.Add(time.Hour+time.Second), 3); !ok {
		t.Fatal("a vaga mais antiga deveria ter saído da janela")
	}
	if ok, _ := s2.ConsumeQuota(ctx, "A", now.Add(time.Hour+2*time.Second), 3); ok {
		t.Fatal("só uma vaga abriu")
	}
}

func TestDeleteUserClearsQuotaAndPurgeDropsOldRows(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES ('A', 'x')`); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	_, _ = s.ConsumeQuota(ctx, "A", now, 5)
	_, _ = s.ConsumeQuota(ctx, "A", now.Add(-2*time.Hour), 5)
	if err := s.PurgeQuota(ctx, now); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM coach_quota`).Scan(&n)
	if n != 1 {
		t.Fatalf("purge deveria deixar 1 linha, deixou %d", n)
	}
	if _, err := s.DeleteUser(ctx, "A"); err != nil {
		t.Fatal(err)
	}
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM coach_quota`).Scan(&n)
	if n != 0 {
		t.Fatal("DELETE /v1/me deveria limpar a janela")
	}
}
