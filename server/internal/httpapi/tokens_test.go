package httpapi

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestTokenInvalidCases(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("ok")
	fake := "otd_" + strings.Repeat("A", 43)
	cases := map[string]func(*http.Request){
		"sem cabeçalho":       func(r *http.Request) {},
		"token inexistente":   func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+fake) },
		"lixo":                func(r *http.Request) { r.Header.Set("Authorization", "Bearer abc") },
		"esquema errado":      func(r *http.Request) { r.Header.Set("Authorization", "Basic "+d.Token) },
		"token sem prefixo":   func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+strings.TrimPrefix(d.Token, "otd_")) },
		"token truncado":      func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+d.Token[:len(d.Token)-1]) },
		"só o prefixo Bearer": func(r *http.Request) { r.Header.Set("Authorization", "Bearer ") },
	}
	for name, mod := range cases {
		for _, route := range []string{"GET /v1/devices", "GET /v1/me/settings", "POST /v1/pairing-codes", "DELETE /v1/me", "DELETE /v1/devices/x", "PUT /v1/me/settings"} {
			parts := strings.SplitN(route, " ", 2)
			rec := e.do(parts[0], parts[1], "", "", mod)
			if rec.Code != 401 || errCode(t, rec) != "unauthorized" || rec.Header().Get("WWW-Authenticate") != "Bearer" {
				t.Fatalf("%s em %s: %d %s", name, route, rec.Code, rec.Body.String())
			}
		}
	}
	// o token válido continua funcionando depois de tudo isso
	expect(t, e.do("GET", "/v1/devices", d.Token, ""), 200, "")
}

func TestRevokedTokenStopsWorking(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Principal")
	code := decode[map[string]string](t, e.do("POST", "/v1/pairing-codes", a.Token, ""))["code"]
	b := e.pairWith(code, "Perdido")

	// A revoga o aparelho B.
	expect(t, e.do("DELETE", "/v1/devices/"+b.DeviceID, a.Token, ""), 204, "")
	expect(t, e.do("GET", "/v1/devices", b.Token, ""), 401, "unauthorized")
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
	// revogar de novo: 404
	expect(t, e.do("DELETE", "/v1/devices/"+b.DeviceID, a.Token, ""), 404, "not_found")
	// a lista não mostra o revogado
	if devs := decode[[]deviceDTO](t, e.do("GET", "/v1/devices", a.Token, "")); len(devs) != 1 {
		t.Fatalf("esperava 1 aparelho, veio %d", len(devs))
	}
}

func TestRevokeOwnDevice(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Eu")
	expect(t, e.do("DELETE", "/v1/devices/"+a.DeviceID, a.Token, ""), 204, "")
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 401, "unauthorized")
}

func TestRevokedByAdminStopsWorking(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Eu")
	if err := e.st.AdminRevokeDevice(t.Context(), a.DeviceID, e.clock.Now()); err != nil {
		t.Fatal(err)
	}
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 401, "unauthorized")
}

func TestLastSeenUpdatesAtMostHourly(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Eu")
	seen := func() string {
		devs := decode[[]deviceDTO](t, e.do("GET", "/v1/devices", a.Token, ""))
		if devs[0].LastSeenAt == nil {
			return ""
		}
		return *devs[0].LastSeenAt
	}
	first := seen() // o próprio GET marca o primeiro acesso; o valor lido já o inclui na 2ª leitura
	first = seen()
	if first != "2026-12-31T12:00:00Z" {
		t.Fatalf("first = %q", first)
	}
	e.clock.Advance(30 * time.Minute)
	if got := seen(); got != first {
		t.Fatalf("não deveria atualizar antes de 1 h: %q", got)
	}
	e.clock.Advance(31 * time.Minute)
	seen() // dispara a atualização
	if got := seen(); got != "2026-12-31T13:01:00Z" {
		t.Fatalf("deveria atualizar depois de 1 h: %q", got)
	}
}
