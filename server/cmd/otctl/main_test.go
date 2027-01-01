package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/secrets"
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

func TestRotateKey(t *testing.T) {
	ctx := context.Background()
	db := filepath.Join(t.TempDir(), "r.db")
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	oldKey, newKey := bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)
	enc := func(b []byte) string { return base64.StdEncoding.EncodeToString(b) }
	oldBox, _ := secrets.New(oldKey, nil)
	svc := auth.NewService(st, fixedNow)
	var users []string
	for i := 0; i < 2; i++ {
		code, _, err := svc.CreateCode(ctx, "")
		if err != nil {
			t.Fatal(err)
		}
		res, err := svc.Pair(ctx, "127.0.0.1", code, "Celular", "android")
		if err != nil {
			t.Fatal(err)
		}
		users = append(users, res.UserID)
	}
	for _, u := range users {
		ct, nonce, v, _ := oldBox.Seal(u, []byte("sk-or-"+u))
		if err := st.PutKey(ctx, u, ct, nonce, v, "abcd", "ok", fixedNow()); err != nil {
			t.Fatal(err)
		}
	}
	st.Close()

	run2 := func(env map[string]string) (int, string) {
		var out, errb bytes.Buffer
		c := run([]string{"rotate-key", "--db", db}, func(k string) string { return env[k] }, fixedNow, &out, &errb)
		return c, out.String() + errb.String()
	}

	// without the previous key the old rows do not open: error, nothing lost
	if c, o := run2(map[string]string{"OT_MASTER_KEY": enc(newKey)}); c == 0 || !strings.Contains(o, "com erro: 2") {
		t.Fatalf("esperava falha: %d %s", c, o)
	}
	c, o := run2(map[string]string{"OT_MASTER_KEY": enc(newKey), "OT_MASTER_KEY_PREVIOUS": enc(oldKey)})
	if c != 0 || !strings.Contains(o, "recifradas: 2") {
		t.Fatalf("%d %s", c, o)
	}
	// second run is a no-op
	if c, o := run2(map[string]string{"OT_MASTER_KEY": enc(newKey), "OT_MASTER_KEY_PREVIOUS": enc(oldKey)}); c != 0 || !strings.Contains(o, "recifradas: 0") {
		t.Fatalf("%d %s", c, o)
	}
	// the new key alone now reads both
	st, _ = store.Open(ctx, db)
	defer st.Close()
	newBox, _ := secrets.New(newKey, nil)
	for _, u := range users {
		row, err := st.GetKey(ctx, u)
		if err != nil {
			t.Fatal(err)
		}
		pt, err := newBox.Open(u, row.Ciphertext, row.Nonce, row.KeyVersion)
		if err != nil || string(pt) != "sk-or-"+u {
			t.Fatalf("%s: %q %v", u, pt, err)
		}
	}
}

func TestRotateKeyWalksPastManyUnreadableKeys(t *testing.T) {
	ctx := context.Background()
	db := filepath.Join(t.TempDir(), "r.db")
	st, err := store.Open(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	oldKey, lostKey, newKey := bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{3}, 32), bytes.Repeat([]byte{2}, 32)
	enc := func(b []byte) string { return base64.StdEncoding.EncodeToString(b) }
	oldBox, _ := secrets.New(oldKey, nil)
	lostBox, _ := secrets.New(lostKey, nil)
	svc := auth.NewService(st, fixedNow)
	var good string
	for i := 0; i < 103; i++ {
		code, _, err := svc.CreateCode(ctx, "")
		if err != nil {
			t.Fatal(err)
		}
		res, err := svc.Pair(ctx, fmt.Sprintf("10.0.%d.%d", i/200, i%200+1), code, "Celular", "android")
		if err != nil {
			t.Fatal(err)
		}
		box := lostBox // sealed with a key nobody has any more
		if i == 102 {
			box, good = oldBox, res.UserID
		}
		ct, nonce, v, _ := box.Seal(res.UserID, []byte("sk-or-"+res.UserID))
		if err := st.PutKey(ctx, res.UserID, ct, nonce, v, "abcd", "ok", fixedNow()); err != nil {
			t.Fatal(err)
		}
	}
	st.Close()
	env := map[string]string{"OT_MASTER_KEY": enc(newKey), "OT_MASTER_KEY_PREVIOUS": enc(oldKey)}
	var out, errb bytes.Buffer
	c := run([]string{"rotate-key", "--db", db}, func(k string) string { return env[k] }, fixedNow, &out, &errb)
	o := out.String() + errb.String()
	// 103 rows, 102 unreadable: every readable one is rotated, whatever its position
	if c == 0 || !strings.Contains(o, "recifradas: 1") || !strings.Contains(o, "com erro: 102") {
		t.Fatalf("%d %s", c, o[len(o)-200:])
	}
	st, _ = store.Open(ctx, db)
	defer st.Close()
	newBox, _ := secrets.New(newKey, nil)
	row, err := st.GetKey(ctx, good)
	if err != nil {
		t.Fatal(err)
	}
	if pt, err := newBox.Open(good, row.Ciphertext, row.Nonce, row.KeyVersion); err != nil || string(pt) != "sk-or-"+good {
		t.Fatalf("%q %v", pt, err)
	}
}
