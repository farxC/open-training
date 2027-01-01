package httpapi

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/store"
)

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type testEnv struct {
	t     *testing.T
	st    *store.Store
	svc   *auth.Service
	clock *fakeClock
	h     http.Handler
	logs  *bytes.Buffer
	path  string
}

func newEnv(t *testing.T, mods ...func(*Options)) *testEnv {
	t.Helper()
	path := filepath.Join(t.TempDir(), "t.db")
	st, err := store.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	clock := &fakeClock{t: time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)}
	svc := auth.NewService(st, clock.Now)
	logs := &bytes.Buffer{}
	o := Options{
		Store: st, Auth: svc, Logger: slog.New(slog.NewJSONHandler(logs, nil)),
		CORSOrigins: []string{"http://localhost:8081"}, MaxBodyBytes: 4 << 10,
		Version: "test", RulesVersion: 1, Now: clock.Now, BootstrapPerHour: 1000, // validation tests post many bootstraps
	}
	for _, m := range mods {
		m(&o)
	}
	return &testEnv{t: t, st: st, svc: svc, clock: clock, h: New(o).Handler(), logs: logs, path: path}
}

// do performs a request. body may be "" for none.
func (e *testEnv) do(method, path, token, body string, mods ...func(*http.Request)) *httptest.ResponseRecorder {
	e.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rd)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for _, m := range mods {
		m(req)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func fromIP(ip string) func(*http.Request) {
	return func(r *http.Request) { r.RemoteAddr = ip + ":4000" }
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("resposta não é JSON válido (%d): %s", rec.Code, rec.Body.String())
	}
	return v
}

type pairedDevice struct{ Token, DeviceID, UserID string }

// pairNew creates a new user through a pairing code and the real /v1/pair route.
func (e *testEnv) pairNew(name string) pairedDevice {
	e.t.Helper()
	code, _, err := e.svc.CreateCode(context.Background(), "")
	if err != nil {
		e.t.Fatal(err)
	}
	return e.pairWith(code, name)
}

func (e *testEnv) pairWith(code, name string) pairedDevice {
	e.t.Helper()
	rec := e.do("POST", "/v1/pair", "", `{"code":"`+code+`","deviceName":"`+name+`","platform":"android"}`)
	if rec.Code != http.StatusCreated {
		e.t.Fatalf("pair: %d %s", rec.Code, rec.Body.String())
	}
	m := decode[map[string]string](e.t, rec)
	return pairedDevice{Token: m["deviceToken"], DeviceID: m["deviceId"], UserID: m["userId"]}
}

func errCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	return decode[errorBody](t, rec).Error.Code
}

func expect(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, esperado %d; corpo: %s", rec.Code, status, rec.Body.String())
	}
	if code != "" && errCode(t, rec) != code {
		t.Fatalf("código de erro = %q, esperado %q; corpo: %s", errCode(t, rec), code, rec.Body.String())
	}
}

func sprintf(format string, a ...any) string { return fmt.Sprintf(format, a...) }

// rawDB opens a second handle on the test database for direct assertions.
func (e *testEnv) rawDB() *sql.DB {
	e.t.Helper()
	db, err := sql.Open("sqlite", e.path+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		e.t.Fatal(err)
	}
	e.t.Cleanup(func() { db.Close() })
	return db
}

func normalizeForTest(code string) (string, bool) { return auth.NormalizeCode(code) }
