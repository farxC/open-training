package httpapi

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// O log registra método, rota, status, duração e o usuário em hash curto, e
// nunca corpo, token, código de pareamento, nome do aparelho ou texto livre.
func TestLogsHaveNoSecretsOrBodies(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	d := e.pairWith(code, "Celular secreto do Rafael")
	e.do("PUT", "/v1/me/settings", d.Token, `{"limitations":"dor no ombro DIREITO muito específica","model":"vendor/modelo-x"}`)
	e.do("GET", "/v1/devices?segredo=1", d.Token, "")
	e.do("GET", "/v1/devices", "otd_"+strings.Repeat("Z", 43), "")
	e.do("POST", "/v1/pair", "", `{"code":"ZZZZ-ZZZZ","deviceName":"outro","platform":"ios"}`)

	out := e.logs.String()
	if out == "" {
		t.Fatal("nenhum log gerado")
	}
	norm, _ := normalizeForTest(code)
	for _, secret := range []string{
		d.Token, strings.TrimPrefix(d.Token, "otd_"), code, norm, "ZZZZ", strings.Repeat("Z", 43),
		"Celular secreto", "Rafael", "dor no ombro", "vendor/modelo-x", "segredo", d.UserID, d.DeviceID,
	} {
		if strings.Contains(out, secret) {
			t.Errorf("o log contém %q:\n%s", secret, out)
		}
	}

	var sawSettings, sawPair bool
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		var rec map[string]any
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatalf("linha de log inválida: %s", line)
		}
		if rec["msg"] != "request" {
			continue
		}
		for _, k := range []string{"method", "route", "status", "durationMs"} {
			if _, ok := rec[k]; !ok {
				t.Errorf("log sem %s: %s", k, line)
			}
		}
		switch rec["route"] {
		case "PUT /v1/me/settings":
			sawSettings = true
			if u, _ := rec["userId"].(string); len(u) != 8 {
				t.Errorf("userId deveria ser hash curto: %v", rec["userId"])
			}
		case "POST /v1/pair":
			sawPair = true
		}
	}
	if !sawSettings || !sawPair {
		t.Fatalf("faltaram linhas de log esperadas:\n%s", out)
	}
}
