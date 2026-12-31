package auth

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/store"
)

func TestNewCodeFormat(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 500; i++ {
		c := NewCode()
		if len(c) != 9 || c[4] != '-' {
			t.Fatalf("formato: %q", c)
		}
		for _, r := range strings.ReplaceAll(c, "-", "") {
			if !strings.ContainsRune(codeAlphabet, r) {
				t.Fatalf("símbolo fora do alfabeto em %q", c)
			}
			if strings.ContainsRune("ILO01", r) {
				t.Fatalf("símbolo ambíguo %q em %q", r, c)
			}
		}
		seen[c] = true
	}
	if len(seen) < 495 {
		t.Fatalf("códigos repetidos demais: %d únicos de 500", len(seen))
	}
}

func TestNormalizeCode(t *testing.T) {
	for in, want := range map[string]string{"abcd-efgh": "ABCDEFGH", "ABCD EFGH": "ABCDEFGH", " a2b3-c4d5 ": "A2B3C4D5"} {
		if got, ok := NormalizeCode(in); !ok || got != want {
			t.Errorf("%q → %q,%v", in, got, ok)
		}
	}
	for _, in := range []string{"", "ABCD", "ABCD-EFGHJ", "ABCD-EFG0", "ABCD-EFGI", "ABCD-EFGÇ", "ABCD-EFG!"} {
		if _, ok := NormalizeCode(in); ok {
			t.Errorf("%q deveria ser rejeitado", in)
		}
	}
}

func TestTokenShapeAndHash(t *testing.T) {
	tok := NewToken()
	if !strings.HasPrefix(tok, "otd_") || len(tok) != 47 || !LooksLikeToken(tok) || tok == NewToken() {
		t.Fatalf("token inesperado: %q", tok)
	}
	want := sha256.Sum256([]byte(tok))
	if !bytes.Equal(HashToken(tok), want[:]) {
		t.Fatal("HashToken não é SHA-256 do token")
	}
}

func newService(t *testing.T) (*Service, *store.Store, *time.Time, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "a.db")
	st, err := store.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	now := time.Date(2026, 12, 31, 9, 0, 0, 0, time.UTC)
	return NewService(st, func() time.Time { return now }), st, &now, path
}

func TestOnlyHashesArePersisted(t *testing.T) {
	svc, st, _, path := newService(t)
	ctx := context.Background()
	code, _, err := svc.CreateCode(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	res, err := svc.Pair(ctx, "1.1.1.1", code, "Celular", "ios")
	if err != nil {
		t.Fatal(err)
	}
	st.Close()

	// nem o código nem o token aparecem em claro em nenhum arquivo do banco
	norm, _ := NormalizeCode(code)
	for _, suffix := range []string{"", "-wal"} {
		b, err := readIfExists(path + suffix)
		if err != nil {
			t.Fatal(err)
		}
		for _, secret := range []string{code, norm, res.Token, strings.TrimPrefix(res.Token, "otd_")} {
			if bytes.Contains(b, []byte(secret)) {
				t.Fatalf("segredo em claro no banco%s: %q", suffix, secret)
			}
		}
	}
	// e os hashes estão lá
	st2, _ := store.Open(ctx, path)
	defer st2.Close()
	if _, err := st2.DeviceByTokenHash(ctx, HashToken(res.Token)); err != nil {
		t.Fatalf("hash do token não encontrado: %v", err)
	}
}

func TestAuthenticate(t *testing.T) {
	svc, _, _, _ := newService(t)
	ctx := context.Background()
	code, _, _ := svc.CreateCode(ctx, "")
	res, err := svc.Pair(ctx, "1.1.1.1", code, "Celular", "web")
	if err != nil {
		t.Fatal(err)
	}
	p, err := svc.Authenticate(ctx, res.Token)
	if err != nil || p.UserID != res.UserID || p.DeviceID != res.DeviceID {
		t.Fatalf("p=%+v err=%v", p, err)
	}
	for _, bad := range []string{"", "x", "otd_" + strings.Repeat("A", 43), res.Token + "A"} {
		if _, err := svc.Authenticate(ctx, bad); !errors.Is(err, ErrUnauthorized) {
			t.Errorf("%q: err=%v", bad, err)
		}
	}
}

func TestAttemptLimiterWindow(t *testing.T) {
	l := NewAttemptLimiter(5, 15*time.Minute)
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		if _, ok, _ := l.Reserve("ip", t0.Add(time.Duration(i)*time.Minute)); !ok {
			t.Fatalf("bloqueado cedo demais (i=%d)", i)
		}
	}
	_, ok, wait := l.Reserve("ip", t0.Add(5*time.Minute))
	if ok || wait != 10*time.Minute {
		t.Fatalf("ok=%v wait=%v", ok, wait)
	}
	if _, ok, _ := l.Reserve("outro", t0); !ok {
		t.Fatal("outro IP bloqueado")
	}
	if _, ok, _ := l.Reserve("ip", t0.Add(15*time.Minute)); !ok {
		t.Fatal("deveria liberar quando a 1ª falha sai da janela")
	}
}

func TestAttemptLimiterReleaseGivesTheAttemptBack(t *testing.T) {
	l := NewAttemptLimiter(2, time.Minute)
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	s1, _, _ := l.Reserve("ip", t0)
	l.Reserve("ip", t0) // mesma hora: Release tira só uma
	if _, ok, _ := l.Reserve("ip", t0); ok {
		t.Fatal("deveria estar no limite")
	}
	l.Release("ip", s1)
	if _, ok, _ := l.Reserve("ip", t0); !ok {
		t.Fatal("Release deveria devolver a tentativa")
	}
	if _, ok, _ := l.Reserve("ip", t0); ok {
		t.Fatal("Release devolveu mais de uma tentativa")
	}
}

func TestAttemptLimiterConcurrentReserveHonoursTheLimit(t *testing.T) {
	l := NewAttemptLimiter(5, time.Minute)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	var wg sync.WaitGroup
	var granted atomic.Int32
	for i := 0; i < 200; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, ok, _ := l.Reserve("ip", now); ok {
				granted.Add(1)
			}
		}()
	}
	wg.Wait()
	if granted.Load() != 5 {
		t.Fatalf("%d tentativas liberadas, esperado 5", granted.Load())
	}
}

func TestPairConcurrentWrongCodesAreLimited(t *testing.T) {
	svc, _, _, _ := newService(t)
	var wg sync.WaitGroup
	var invalid, blocked atomic.Int32
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := svc.Pair(context.Background(), "203.0.113.9", "AAAA-AAAA", "x", "ios")
			switch {
			case errors.Is(err, ErrInvalidCode):
				invalid.Add(1)
			case errors.Is(err, ErrTooManyAttempts):
				blocked.Add(1)
			default:
				t.Errorf("err inesperado: %v", err)
			}
		}()
	}
	wg.Wait()
	if invalid.Load() != 5 || blocked.Load() != 35 {
		t.Fatalf("invalid=%d blocked=%d, esperado 5 e 35", invalid.Load(), blocked.Load())
	}
}

func TestSuccessfulPairingDoesNotUseUpAnAttempt(t *testing.T) {
	svc, _, _, _ := newService(t)
	ctx := context.Background()
	for i := 0; i < 20; i++ {
		code, _, err := svc.CreateCode(ctx, "")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.Pair(ctx, "203.0.113.10", code, "x", "ios"); err != nil {
			t.Fatalf("pareamento %d: %v", i, err)
		}
	}
}

func TestCreateCodeForExistingUser(t *testing.T) {
	svc, _, _, _ := newService(t)
	ctx := context.Background()
	c1, _, _ := svc.CreateCode(ctx, "")
	first, err := svc.Pair(ctx, "ip", c1, "A", "android")
	if err != nil {
		t.Fatal(err)
	}
	c2, exp, _ := svc.CreateCode(ctx, first.UserID)
	if want := time.Date(2026, 12, 31, 9, 15, 0, 0, time.UTC); !exp.Equal(want) {
		t.Fatalf("expira em %v, esperado %v", exp, want)
	}
	second, err := svc.Pair(ctx, "ip", c2, "B", "web")
	if err != nil || second.UserID != first.UserID {
		t.Fatalf("second=%+v err=%v", second, err)
	}
}

func readIfExists(path string) ([]byte, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return b, err
}
