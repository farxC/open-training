package main

import (
	"bytes"
	"context"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/store"
)

func TestDevBootPrintsPairingCodeOnlyWithoutUsers(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "d.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := auth.NewService(st, nil)

	var out bytes.Buffer
	if err := printDevPairing(ctx, st, svc, ":8080", &out); err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`: ([A-Z2-9]{4}-[A-Z2-9]{4})\n`).FindStringSubmatch(out.String())
	if m == nil || !strings.Contains(out.String(), "http://localhost:8080") {
		t.Fatalf("saída inesperada: %q", out.String())
	}
	// o código impresso realmente pareia um aparelho
	if _, err := svc.Pair(ctx, "127.0.0.1", m[1], "Dev", "web"); err != nil {
		t.Fatalf("código impresso não funcionou: %v", err)
	}

	// agora há um usuário: não imprime mais nada
	out.Reset()
	if err := printDevPairing(ctx, st, svc, ":8080", &out); err != nil || out.Len() != 0 {
		t.Fatalf("não deveria imprimir com usuários: %q (%v)", out.String(), err)
	}
}
