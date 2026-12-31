package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/store"
)

var fixedNow = func() time.Time { return time.Date(2026, 12, 31, 10, 30, 0, 0, time.UTC) }

func runCLI(t *testing.T, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, func(string) string { return "" }, fixedNow, &out, &errb)
	return code, out.String(), errb.String()
}

var codeRe = regexp.MustCompile(`: ([A-Z2-9]{4}-[A-Z2-9]{4})\n`)

func TestPairDevicesRevokeBackup(t *testing.T) {
	db := filepath.Join(t.TempDir(), "cli", "o.db")
	ctx := context.Background()

	// pair --new-user cria o banco se preciso e imprime um código que pareia
	code, out, errs := runCLI(t, "pair", "--new-user", "--db", db)
	if code != 0 {
		t.Fatalf("pair: %d %s", code, errs)
	}
	m := codeRe.FindStringSubmatch(out)
	if m == nil {
		t.Fatalf("sem código na saída: %q", out)
	}
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	svc := auth.NewService(st, fixedNow)
	res, err := svc.Pair(ctx, "127.0.0.1", m[1], "Celular", "android")
	if err != nil {
		t.Fatalf("código do otctl não funcionou: %v", err)
	}

	// pair --user liga outro aparelho ao mesmo usuário
	code, out, errs = runCLI(t, "pair", "--user", res.UserID, "--db", db)
	if code != 0 {
		t.Fatalf("pair --user: %d %s", code, errs)
	}
	res2, err := svc.Pair(ctx, "127.0.0.1", codeRe.FindStringSubmatch(out)[1], "Tablet", "ios")
	if err != nil || res2.UserID != res.UserID {
		t.Fatalf("res2=%+v err=%v", res2, err)
	}

	// devices list mostra os dois
	code, out, _ = runCLI(t, "devices", "list", "--db", db)
	if code != 0 || !strings.Contains(out, res.DeviceID) || !strings.Contains(out, res2.DeviceID) ||
		!strings.Contains(out, "Celular (android)") || strings.Contains(out, "revogado") {
		t.Fatalf("list: %d %q", code, out)
	}

	// revoke: o token deixa de valer e a lista marca revogado
	code, _, errs = runCLI(t, "devices", "revoke", "--db", db, res.DeviceID)
	if code != 0 {
		t.Fatalf("revoke: %d %s", code, errs)
	}
	if _, err := svc.Authenticate(ctx, res.Token); err == nil {
		t.Fatal("token revogado ainda autentica")
	}
	if _, err := svc.Authenticate(ctx, res2.Token); err != nil {
		t.Fatalf("o outro aparelho deveria continuar: %v", err)
	}
	_, out, _ = runCLI(t, "devices", "list", "--db", db, "--user", res.UserID)
	if !strings.Contains(out, "revogado") {
		t.Fatalf("lista sem 'revogado': %q", out)
	}
	if code, _, errs = runCLI(t, "devices", "revoke", "--db", db, res.DeviceID); code != 1 || !strings.Contains(errs, "não encontrado") {
		t.Fatalf("revogar de novo: %d %q", code, errs)
	}
	st.Close()

	// backup grava uma cópia legível com o nome datado
	bdir := filepath.Join(t.TempDir(), "bk")
	code, out, errs = runCLI(t, "backup", "--db", db, "--out", bdir)
	if code != 0 {
		t.Fatalf("backup: %d %s", code, errs)
	}
	dest := filepath.Join(bdir, "opentraining-20261231-103000.db")
	if !strings.Contains(out, dest) {
		t.Fatalf("saída do backup: %q", out)
	}
	cp, err := store.Open(ctx, dest)
	if err != nil {
		t.Fatal(err)
	}
	defer cp.Close()
	if n, _ := cp.CountUsers(ctx); n != 1 {
		t.Fatalf("cópia com %d usuários", n)
	}
}

func TestBackupDefaultDirIsNextToDB(t *testing.T) {
	dir := t.TempDir()
	db := filepath.Join(dir, "o.db")
	runCLI(t, "pair", "--new-user", "--db", db)
	if code, _, errs := runCLI(t, "backup", "--db", db); code != 0 {
		t.Fatalf("%d %s", code, errs)
	}
	if _, err := os.Stat(filepath.Join(dir, "backups", "opentraining-20261231-103000.db")); err != nil {
		t.Fatal(err)
	}
}

func TestErrors(t *testing.T) {
	db := filepath.Join(t.TempDir(), "missing.db")
	for name, tc := range map[string]struct {
		args []string
		code int
		want string
	}{
		"sem comando":          {nil, 2, "uso: otctl"},
		"comando desconhecido": {[]string{"x"}, 2, "desconhecido"},
		"pair sem opção":       {[]string{"pair", "--db", db}, 1, "--new-user ou --user"},
		"pair com as duas":     {[]string{"pair", "--new-user", "--user", "u", "--db", db}, 1, "--new-user ou --user"},
		"banco inexistente":    {[]string{"devices", "list", "--db", db}, 1, "banco não encontrado"},
		"backup sem banco":     {[]string{"backup", "--db", db}, 1, "banco não encontrado"},
		"revoke sem id":        {[]string{"devices", "revoke", "--db", db}, 1, "use: devices revoke"},
	} {
		code, out, errs := runCLI(t, tc.args...)
		if code != tc.code || !strings.Contains(out+errs, tc.want) {
			t.Errorf("%s: code=%d out=%q err=%q", name, code, out, errs)
		}
	}
	if _, err := os.Stat(db); err == nil {
		t.Error("um comando de leitura não deveria criar o banco")
	}
	// usuário inexistente
	good := filepath.Join(t.TempDir(), "g.db")
	if code, _, errs := runCLI(t, "pair", "--user", "fantasma", "--db", good); code != 1 || !strings.Contains(errs, "não existe") {
		t.Errorf("usuário inexistente: %d %q", code, errs)
	}
}
