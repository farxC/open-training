package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBodyLimit(t *testing.T) {
	e := newEnv(t) // limite de 4 KiB nos testes
	d := e.pairNew("x")
	big := `{"model":"` + strings.Repeat("a", 5<<10) + `"}`

	// Content-Length acima do limite: recusado na hora
	rec := e.do("PUT", "/v1/me/settings", d.Token, big)
	expect(t, rec, 413, "payload_too_large")
	rec = e.do("POST", "/v1/pair", "", big)
	expect(t, rec, 413, "payload_too_large")

	// Sem Content-Length (chunked): cortado pelo MaxBytesReader
	req := httptest.NewRequest("PUT", "/v1/me/settings", io.NopCloser(strings.NewReader(big)))
	req.ContentLength = -1
	req.Header.Set("Authorization", "Bearer "+d.Token)
	rec = httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	expect(t, rec, 413, "payload_too_large")

	// Abaixo do limite continua funcionando
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"model":"openai/gpt-x"}`), 200, "")
}

func TestRateLimitPerDevice(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.RateLimitPerMin = 3 })
	a := e.pairNew("A") // consome 1 do IP (pair é pública)
	b := e.pairNew("B")
	for i := 0; i < 3; i++ {
		expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
	}
	rec := e.do("GET", "/v1/devices", a.Token, "")
	expect(t, rec, 429, "rate_limited")
	if rec.Header().Get("Retry-After") == "" || decode[errorBody](t, rec).Error.RetryAfterSec == nil {
		t.Fatalf("faltou Retry-After: %s", rec.Body.String())
	}
	// outro aparelho tem o próprio balde
	expect(t, e.do("GET", "/v1/devices", b.Token, ""), 200, "")
	// a janela recompõe com o tempo (3/min → 1 token a cada 20 s)
	e.clock.Advance(21 * time.Second)
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
}

func TestRateLimitPerIPWithoutToken(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.RateLimitPerMin = 3 })
	for i := 0; i < 3; i++ {
		expect(t, e.do("GET", "/v1/health", "", "", fromIP("203.0.113.5")), 200, "")
	}
	expect(t, e.do("GET", "/v1/health", "", "", fromIP("203.0.113.5")), 429, "rate_limited")
	expect(t, e.do("GET", "/v1/health", "", "", fromIP("203.0.113.6")), 200, "")
	// token inválido também gasta o balde do IP
	for i := 0; i < 3; i++ {
		expect(t, e.do("GET", "/v1/devices", "otd_"+strings.Repeat("B", 43), "", fromIP("203.0.113.9")), 401, "unauthorized")
	}
	expect(t, e.do("GET", "/v1/devices", "otd_"+strings.Repeat("B", 43), "", fromIP("203.0.113.9")), 429, "rate_limited")
}

func TestCORS(t *testing.T) {
	e := newEnv(t)
	const allowed, denied = "http://localhost:8081", "https://evil.example"

	// pré-voo permitido, sem exigir token
	rec := e.do("OPTIONS", "/v1/devices", "", "", func(r *http.Request) {
		r.Header.Set("Origin", allowed)
		r.Header.Set("Access-Control-Request-Method", "DELETE")
		r.Header.Set("Access-Control-Request-Headers", "authorization")
	})
	if rec.Code != 204 || rec.Header().Get("Access-Control-Allow-Origin") != allowed ||
		!strings.Contains(rec.Header().Get("Access-Control-Allow-Methods"), "DELETE") ||
		!strings.Contains(rec.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatalf("pré-voo permitido: %d %v", rec.Code, rec.Header())
	}

	// pré-voo de origem não permitida: sem cabeçalhos CORS
	rec = e.do("OPTIONS", "/v1/devices", "", "", func(r *http.Request) {
		r.Header.Set("Origin", denied)
		r.Header.Set("Access-Control-Request-Method", "GET")
	})
	if rec.Header().Get("Access-Control-Allow-Origin") != "" || rec.Header().Get("Access-Control-Allow-Methods") != "" {
		t.Fatalf("origem não permitida recebeu CORS: %v", rec.Header())
	}

	// requisição real: origem permitida ganha o cabeçalho; não permitida, não
	rec = e.do("GET", "/v1/health", "", "", func(r *http.Request) { r.Header.Set("Origin", allowed) })
	if rec.Header().Get("Access-Control-Allow-Origin") != allowed || rec.Header().Get("Vary") != "Origin" {
		t.Fatalf("faltou CORS: %v", rec.Header())
	}
	rec = e.do("GET", "/v1/health", "", "", func(r *http.Request) { r.Header.Set("Origin", denied) })
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("origem não permitida recebeu CORS: %v", rec.Header())
	}
	// sem Origin: sem CORS
	rec = e.do("GET", "/v1/health", "", "")
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("sem Origin não deveria haver CORS")
	}
	// nunca credenciais
	if rec.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Fatal("não deve haver Allow-Credentials")
	}
}

func TestCORSDisabledWhenNoOrigins(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.CORSOrigins = nil })
	rec := e.do("GET", "/v1/health", "", "", func(r *http.Request) { r.Header.Set("Origin", "http://localhost:8081") })
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("sem origens configuradas não deve haver CORS")
	}
}

func TestUnifiedErrorFormat(t *testing.T) {
	e := newEnv(t)
	for _, c := range []struct {
		method, path string
		status       int
		code         string
	}{
		{"GET", "/v1/nao-existe", 404, "not_found"},
		{"GET", "/", 404, "not_found"},
		{"POST", "/v1/health", 404, "not_found"},
		{"GET", "/v1/devices", 401, "unauthorized"},
	} {
		rec := e.do(c.method, c.path, "", "")
		expect(t, rec, c.status, c.code)
		eb := decode[errorBody](t, rec).Error
		if eb.Message == "" {
			t.Errorf("%s %s sem mensagem", c.method, c.path)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
			t.Errorf("%s %s content-type %q", c.method, c.path, ct)
		}
	}
	rec := e.do("GET", "/v1/health", "", "")
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("faltam cabeçalhos de segurança: %v", rec.Header())
	}
}
