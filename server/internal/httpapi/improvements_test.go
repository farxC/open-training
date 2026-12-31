package httpapi

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

// D3: the GET body can be sent back to PUT unchanged.
func TestSettingsGetBodyCanBePutBack(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, `{"goal":"forca","daysPerWeek":4}`), 200, "")
	rec := e.do("GET", "/v1/me/settings", a.Token, "")
	expect(t, rec, 200, "")
	got := rec.Body.String()
	if !strings.Contains(got, `"updatedAt":"`) {
		t.Fatalf("GET sem updatedAt: %s", got)
	}
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, got), 200, "")
	// também com updatedAt nulo (usuário que nunca salvou)
	b := e.pairNew("B")
	rec = e.do("GET", "/v1/me/settings", b.Token, "")
	expect(t, e.do("PUT", "/v1/me/settings", b.Token, rec.Body.String()), 200, "")
}

func TestUnknownFieldIsNamedInTheError(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("A")
	rec := e.do("PUT", "/v1/me/settings", a.Token, `{"goal":"forca","nope":1}`)
	expect(t, rec, 400, "bad_request")
	if m := decode[errorBody](t, rec).Error.Message; !strings.Contains(m, "nope") {
		t.Fatalf("mensagem não cita o campo: %q", m)
	}
}

// D1: a burst of simultaneous wrong codes from one IP gets 5 answers, not 60.
func TestPairConcurrentWrongCodesAreLimited(t *testing.T) {
	e := newEnv(t)
	var wg sync.WaitGroup
	var bad, limited atomic.Int32
	for i := 0; i < 60; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := e.do("POST", "/v1/pair", "", `{"code":"AAAA-AAAA","deviceName":"x","platform":"ios"}`, fromIP("198.51.100.20"))
			switch rec.Code {
			case http.StatusBadRequest:
				bad.Add(1)
			case http.StatusTooManyRequests:
				limited.Add(1)
			default:
				t.Errorf("status %d: %s", rec.Code, rec.Body.String())
			}
		}()
	}
	wg.Wait()
	if bad.Load() != 5 || limited.Load() != 55 {
		t.Fatalf("400=%d 429=%d, esperado 5 e 55", bad.Load(), limited.Load())
	}
}

func proxied(peer string, xff ...string) func(*http.Request) {
	return func(r *http.Request) {
		r.RemoteAddr = peer + ":4000"
		for _, v := range xff {
			r.Header.Add("X-Forwarded-For", v)
		}
	}
}

func clientIPOf(s *Server, mod func(*http.Request)) string {
	r := httptest.NewRequest("GET", "/v1/health", nil)
	mod(r)
	return s.clientIP(r)
}

// D2
func TestClientIPTrustedProxies(t *testing.T) {
	trusted := []netip.Prefix{netip.MustParsePrefix("10.0.0.0/8"), netip.MustParsePrefix("127.0.0.1/32")}
	s := &Server{proxies: trusted}
	plain := &Server{}

	cases := []struct {
		name string
		s    *Server
		mod  func(*http.Request)
		want string
	}{
		{"sem proxy configurado ignora o cabeçalho", plain, proxied("198.51.100.1", "1.2.3.4"), "198.51.100.1"},
		{"peer fora da lista ignora o cabeçalho", s, proxied("198.51.100.1", "1.2.3.4"), "198.51.100.1"},
		{"proxy confiável: usa o cliente do cabeçalho", s, proxied("127.0.0.1", "203.0.113.5"), "203.0.113.5"},
		{"cliente forjou entradas à esquerda: vale a mais à direita não confiável", s,
			proxied("127.0.0.1", "9.9.9.9, 203.0.113.5, 10.1.2.3"), "203.0.113.5"},
		{"várias linhas de cabeçalho", s, proxied("127.0.0.1", "9.9.9.9", "203.0.113.5"), "203.0.113.5"},
		{"sem cabeçalho cai no peer", s, proxied("127.0.0.1"), "127.0.0.1"},
		{"entrada ilegível para a cadeia", s, proxied("127.0.0.1", "203.0.113.5, lixo"), "127.0.0.1"},
		{"IPv6 agrupa por /64", plain, proxied("[2001:db8:1:2:aaaa:bbbb:cccc:dddd]"), "2001:db8:1:2::/64"},
	}
	for _, c := range cases {
		if got := clientIPOf(c.s, c.mod); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
	// dois endereços do mesmo /64 dividem o balde
	a := clientIPOf(plain, func(r *http.Request) { r.RemoteAddr = "[2001:db8:1:2::1]:1" })
	b := clientIPOf(plain, func(r *http.Request) { r.RemoteAddr = "[2001:db8:1:2:ffff::9]:1" })
	if a != b {
		t.Errorf("mesmo /64 deveria ter a mesma chave: %q vs %q", a, b)
	}
}

// Behind a trusted proxy, wrong codes from one client don't block the others.
func TestTrustedProxyKeepsClientsApart(t *testing.T) {
	e := newEnv(t, func(o *Options) { o.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")} })
	for i := 0; i < 5; i++ {
		expect(t, e.do("POST", "/v1/pair", "", `{"code":"AAAA-AAAA","deviceName":"x","platform":"ios"}`, proxied("127.0.0.1", "203.0.113.50")), 400, "pairing_invalid")
	}
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"AAAA-AAAA","deviceName":"x","platform":"ios"}`, proxied("127.0.0.1", "203.0.113.50")), 429, "rate_limited")
	// outro cliente atrás do mesmo proxy segue livre
	a := e.pairNew("dono") // usa o IP direto do proxy sem cabeçalho (httptest padrão)
	if a.Token == "" {
		t.Fatal("pareamento do dono falhou")
	}
	code, _, _ := e.svc.CreateCode(t.Context(), "")
	expect(t, e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"y","platform":"ios"}`, proxied("127.0.0.1", "203.0.113.51")), 201, "")
}
