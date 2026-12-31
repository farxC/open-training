package httpapi

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestHealth(t *testing.T) {
	e := newEnv(t)
	rec := e.do("GET", "/v1/health", "", "")
	expect(t, rec, 200, "")
	m := decode[map[string]any](t, rec)
	if m["status"] != "ok" || m["version"] != "test" || m["rulesVersion"] != float64(1) {
		t.Fatalf("health inesperado: %v", m)
	}
}

func TestPairNewUserAndUseToken(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("Pixel de teste")
	if !strings.HasPrefix(d.Token, "otd_") || d.DeviceID == "" || d.UserID == "" {
		t.Fatalf("pareamento incompleto: %+v", d)
	}
	rec := e.do("GET", "/v1/devices", d.Token, "")
	expect(t, rec, 200, "")
	devs := decode[[]deviceDTO](t, rec)
	if len(devs) != 1 || devs[0].ID != d.DeviceID || !devs[0].Current || devs[0].Name != "Pixel de teste" || devs[0].Platform != "android" {
		t.Fatalf("lista de aparelhos inesperada: %+v", devs)
	}
}

func TestPairCodeFormats(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	// minúsculas, sem traço e com espaços são aceitos
	loose := strings.ToLower(strings.ReplaceAll(code, "-", " "))
	e.pairWith(loose, "A")
}

func TestPairCodeExpired(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	e.clock.Advance(15*time.Minute + time.Second)
	rec := e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"x","platform":"ios"}`)
	expect(t, rec, 400, "pairing_invalid")
}

func TestPairCodeValidUntilExpiry(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	e.clock.Advance(14*time.Minute + 59*time.Second)
	e.pairWith(code, "ainda vale")
}

func TestPairCodeReused(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	e.pairWith(code, "primeiro")
	rec := e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"segundo","platform":"ios"}`)
	expect(t, rec, 400, "pairing_invalid")
}

func TestPairCodeConcurrentUseOnlyOnce(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"x","platform":"web"}`)
			if rec.Code == http.StatusCreated {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if ok != 1 {
		t.Fatalf("%d pareamentos com o mesmo código, esperado 1", ok)
	}
}

func TestPairWrongAttemptsBlockIP(t *testing.T) {
	e := newEnv(t)
	good, _, _ := e.svc.CreateCode(context.Background(), "")
	for i := 0; i < 5; i++ {
		rec := e.do("POST", "/v1/pair", "", `{"code":"AAAA-AAAA","deviceName":"x","platform":"ios"}`, fromIP("198.51.100.7"))
		expect(t, rec, 400, "pairing_invalid")
	}
	// 6ª tentativa: bloqueada mesmo com o código certo.
	rec := e.do("POST", "/v1/pair", "", `{"code":"`+good+`","deviceName":"x","platform":"ios"}`, fromIP("198.51.100.7"))
	expect(t, rec, 429, "rate_limited")
	if rec.Header().Get("Retry-After") == "" || decode[errorBody](t, rec).Error.RetryAfterSec == nil {
		t.Fatalf("faltou Retry-After: %s", rec.Body.String())
	}
	// Outro IP não é afetado.
	rec = e.do("POST", "/v1/pair", "", `{"code":"`+good+`","deviceName":"x","platform":"ios"}`, fromIP("198.51.100.8"))
	expect(t, rec, 201, "")
	// Depois da janela de 15 min o IP volta a poder tentar.
	e.clock.Advance(15*time.Minute + time.Second)
	code2, _, _ := e.svc.CreateCode(context.Background(), "")
	rec = e.do("POST", "/v1/pair", "", `{"code":"`+code2+`","deviceName":"x","platform":"ios"}`, fromIP("198.51.100.7"))
	expect(t, rec, 201, "")
}

func TestPairMalformedCodeCountsAsAttempt(t *testing.T) {
	e := newEnv(t)
	for i := 0; i < 5; i++ {
		expect(t, e.do("POST", "/v1/pair", "", `{"code":"curto","deviceName":"x","platform":"ios"}`), 400, "pairing_invalid")
	}
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"curto","deviceName":"x","platform":"ios"}`), 429, "rate_limited")
}

func TestPairValidatesDeviceBeforeBurningCode(t *testing.T) {
	e := newEnv(t)
	code, _, _ := e.svc.CreateCode(context.Background(), "")
	for _, body := range []string{
		`{"code":"` + code + `","deviceName":"","platform":"ios"}`,
		`{"code":"` + code + `","deviceName":"ok","platform":"palm"}`,
		`{"code":"` + code + `","deviceName":"` + strings.Repeat("a", 61) + `","platform":"ios"}`,
	} {
		expect(t, e.do("POST", "/v1/pair", "", body), 422, "validation_failed")
	}
	e.pairWith(code, "agora sim") // o código continua válido
}

func TestPairBadBodies(t *testing.T) {
	e := newEnv(t)
	expect(t, e.do("POST", "/v1/pair", "", ``), 400, "bad_request")
	expect(t, e.do("POST", "/v1/pair", "", `{not json`), 400, "bad_request")
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"x","deviceName":"a","platform":"ios","extra":1}`), 400, "bad_request")
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"x","deviceName":"a","platform":"ios"} {"a":1}`), 400, "bad_request")
}

func TestPairingCodeForSecondDevice(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Celular")
	rec := e.do("POST", "/v1/pairing-codes", a.Token, "")
	expect(t, rec, 201, "")
	out := decode[map[string]string](t, rec)
	if len(out["code"]) != 9 || out["code"][4] != '-' || out["expiresAt"] != "2026-12-31T12:15:00Z" {
		t.Fatalf("código inesperado: %v", out)
	}
	b := e.pairWith(out["code"], "Navegador")
	if b.UserID != a.UserID || b.DeviceID == a.DeviceID {
		t.Fatalf("segundo aparelho deveria ser do mesmo usuário: %+v %+v", a, b)
	}
	devs := decode[[]deviceDTO](t, e.do("GET", "/v1/devices", a.Token, ""))
	if len(devs) != 2 {
		t.Fatalf("esperava 2 aparelhos, veio %d", len(devs))
	}
}

func TestPairingCodeForDeletedUserIsInvalid(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Celular")
	rec := e.do("POST", "/v1/pairing-codes", a.Token, "")
	code := decode[map[string]string](t, rec)["code"]
	expect(t, e.do("DELETE", "/v1/me", a.Token, ""), 204, "")
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"x","platform":"ios"}`), 400, "pairing_invalid")
}
