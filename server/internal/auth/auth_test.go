package auth

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"os"
	"path/filepath"
	"strings"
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
		if b, _ := l.Blocked("ip", t0); b {
			t.Fatalf("bloqueado cedo demais (i=%d)", i)
		}
		l.Fail("ip", t0.Add(time.Duration(i)*time.Minute))
	}
	b, wait := l.Blocked("ip", t0.Add(5*time.Minute))
	if !b || wait != 10*time.Minute {
		t.Fatalf("blocked=%v wait=%v", b, wait)
	}
	if b, _ := l.Blocked("outro", t0); b {
		t.Fatal("outro IP bloqueado")
	}
	if b, _ := l.Blocked("ip", t0.Add(15*time.Minute)); b {
		t.Fatal("deveria liberar quando a 1ª falha sai da janela")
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
