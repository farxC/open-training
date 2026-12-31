package openrouter

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/farxC/open-training/server/internal/llm"
)

const secretKey = "sk-or-v1-SUPERSECRET0123456789"

func chatReq() llm.Request {
	return llm.Request{
		Model:      "vendor/model",
		Messages:   []llm.Message{{Role: "system", Content: "sys"}, {Role: "user", Content: "oi"}},
		SchemaName: "out", Schema: json.RawMessage(`{"type":"object","properties":{"a":{"type":"string"}},"required":["a"],"additionalProperties":false}`),
		MaxTokens: 1500,
	}
}

func newClient(t *testing.T, h http.HandlerFunc, mod ...func(*Options)) (*Client, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	o := Options{BaseURL: srv.URL + "/api/v1/", PublicURL: "https://coach.example.com"}
	for _, m := range mod {
		m(&o)
	}
	return New(o), srv
}

func TestChatSendsStrictSchemaAndPrivacyHeaders(t *testing.T) {
	var got map[string]any
	var hdr http.Header
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		hdr = r.Header.Clone()
		if r.URL.Path != "/api/v1/chat/completions" || r.Method != http.MethodPost {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		_, _ = io.WriteString(w, `{"model":"vendor/model-2","choices":[{"finish_reason":"stop","message":{"content":"{\"a\":\"x\"}"}}],"usage":{"prompt_tokens":100,"completion_tokens":20,"cost":0.0123}}`)
	})
	resp, err := c.Chat(context.Background(), secretKey, chatReq())
	if err != nil {
		t.Fatal(err)
	}
	if resp.Content != `{"a":"x"}` || resp.PromptTokens != 100 || resp.CompletionTokens != 20 || resp.CostUSD != 0.0123 || resp.Model != "vendor/model-2" {
		t.Fatalf("%+v", resp)
	}
	if hdr.Get("Authorization") != "Bearer "+secretKey || hdr.Get("HTTP-Referer") != "https://coach.example.com" ||
		hdr.Get("X-OpenRouter-Title") != "open-training" || hdr.Get("X-OpenRouter-App-Visibility") != "hidden" {
		t.Fatalf("headers: %v", hdr)
	}
	rf := got["response_format"].(map[string]any)
	js := rf["json_schema"].(map[string]any)
	if rf["type"] != "json_schema" || js["strict"] != true || js["name"] != "out" {
		t.Fatalf("response_format: %v", rf)
	}
	prov := got["provider"].(map[string]any)
	if prov["require_parameters"] != true || prov["data_collection"] != "deny" {
		t.Fatalf("provider: %v", prov)
	}
	if got["temperature"] != 0.3 || got["max_tokens"] != float64(1500) || got["model"] != "vendor/model" {
		t.Fatalf("%v", got)
	}
}

func TestAllowDataCollectionDropsTheDenyFlag(t *testing.T) {
	var got map[string]any
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"{}"}}]}`)
	}, func(o *Options) { o.AllowDataCollection = true })
	if _, err := c.Chat(context.Background(), secretKey, chatReq()); err != nil {
		t.Fatal(err)
	}
	if _, has := got["provider"].(map[string]any)["data_collection"]; has {
		t.Fatalf("%v", got["provider"])
	}
}

func TestChatFallsBackToPricingWhenCostIsMissing(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/v1/models") {
			_, _ = io.WriteString(w, `{"data":[{"id":"vendor/model","name":"M","context_length":1000,"pricing":{"prompt":"0.000001","completion":"0.000002"}}]}`)
			return
		}
		_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"{}"}}],"usage":{"prompt_tokens":1000000,"completion_tokens":500000}}`)
	})
	if _, err := c.Models(context.Background()); err != nil {
		t.Fatal(err)
	}
	resp, err := c.Chat(context.Background(), secretKey, chatReq())
	if err != nil || resp.CostUSD < 1.99 || resp.CostUSD > 2.01 {
		t.Fatalf("%+v %v", resp, err)
	}
}

func TestChatErrorMapping(t *testing.T) {
	cases := []struct {
		status     int
		retryAfter string
		code       string
		retry      time.Duration
	}{
		{401, "", llm.CodeInvalidKey, 0},
		{402, "", llm.CodeInsufficientCredit, 0},
		{403, "", llm.CodeBudgetExceeded, 0},
		{429, "7", llm.CodeRateLimited, 7 * time.Second},
		{429, "99999", llm.CodeRateLimited, maxRetryAfter},
		{429, "-5", llm.CodeRateLimited, 0},
		{429, "", llm.CodeRateLimited, 0},
		{400, "", llm.CodeModelUnavailable, 0},
		{404, "", llm.CodeModelUnavailable, 0},
		{500, "", llm.CodeUnavailable, 0},
		{502, "", llm.CodeUnavailable, 0},
		{503, "", llm.CodeUnavailable, 0},
	}
	for _, tc := range cases {
		c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
			if tc.retryAfter != "" {
				w.Header().Set("Retry-After", tc.retryAfter)
			}
			w.WriteHeader(tc.status)
			// the upstream message echoes the key: it must never come out
			_, _ = io.WriteString(w, `{"error":{"message":"bad key `+secretKey+`"}}`)
		})
		_, err := c.Chat(context.Background(), secretKey, chatReq())
		le, ok := llm.AsError(err)
		if !ok || le.Code != tc.code || le.RetryAfter != tc.retry || le.Status != tc.status {
			t.Errorf("status %d: %+v", tc.status, err)
			continue
		}
		if strings.Contains(le.Error(), secretKey) || strings.Contains(le.Message, "SUPERSECRET") {
			t.Errorf("status %d leaked the key: %v", tc.status, le)
		}
	}
}

func TestChatBadPayloads(t *testing.T) {
	for name, body := range map[string]string{
		"not json":       `<html>oops</html>`,
		"error in 200":   `{"error":{"message":"upstream failed"}}`,
		"no choices":     `{"choices":[]}`,
		"truncated json": `{"choices":[{"message":`,
	} {
		c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, body) })
		_, err := c.Chat(context.Background(), secretKey, chatReq())
		if le, ok := llm.AsError(err); !ok || le.Code != llm.CodeUnavailable {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestChatGiantBodyIsRefused(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"choices":[{"message":{"content":"`)
		chunk := strings.Repeat("a", 1<<20)
		for i := 0; i < 6; i++ {
			_, _ = io.WriteString(w, chunk)
		}
		_, _ = io.WriteString(w, `"}}]}`)
	})
	_, err := c.Chat(context.Background(), secretKey, chatReq())
	if le, ok := llm.AsError(err); !ok || le.Code != llm.CodeUnavailable {
		t.Fatalf("%v", err)
	}
}

func TestChatTimeout(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(3 * time.Second):
		}
	}, func(o *Options) { o.Timeout = 150 * time.Millisecond })
	start := time.Now()
	_, err := c.Chat(context.Background(), secretKey, chatReq())
	if le, ok := llm.AsError(err); !ok || le.Code != llm.CodeUnavailable {
		t.Fatalf("%v", err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("timeout not honored")
	}
}

func TestChatDoesNotFollowRedirectsWithTheKey(t *testing.T) {
	var leaked atomic.Bool
	evil := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			leaked.Store(true)
		}
	}))
	defer evil.Close()
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, evil.URL, http.StatusTemporaryRedirect)
	})
	_, err := c.Chat(context.Background(), secretKey, chatReq())
	if le, ok := llm.AsError(err); !ok || le.Code != llm.CodeUnavailable {
		t.Fatalf("%v", err)
	}
	if leaked.Load() {
		t.Fatal("the key followed a redirect")
	}
}

func TestChatNeedsAKey(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) { t.Error("must not call upstream") })
	if _, err := c.Chat(context.Background(), "", chatReq()); err == nil {
		t.Fatal("ok sem chave")
	}
}

func TestModelsAreFilteredCachedAndConverted(t *testing.T) {
	var hits atomic.Int32
	now := time.Date(2026, 12, 31, 10, 0, 0, 0, time.UTC)
	fail := atomic.Bool{}
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Header.Get("Authorization") != "" {
			t.Error("the public model list must not carry a key")
		}
		if r.URL.Query().Get("supported_parameters") != "structured_outputs" {
			t.Errorf("query: %s", r.URL.RawQuery)
		}
		if fail.Load() {
			w.WriteHeader(500)
			return
		}
		_, _ = io.WriteString(w, `{"data":[
		 {"id":"b/zeta","name":"Zeta","context_length":8000,"pricing":{"prompt":"0.0000025","completion":"0.00001"}},
		 {"id":"a/alpha","name":"Alpha","context_length":128000,"pricing":{"prompt":"0","completion":"-1"}},
		 {"id":"","name":"x"}]}`)
	}, func(o *Options) { o.Now = func() time.Time { return now } })
	ms, err := c.Models(context.Background())
	if err != nil || len(ms) != 2 || ms[0].ID != "a/alpha" || ms[1].PromptUSDPer1M != 2.5 || ms[1].CompletionUSDPer1M != 10 || ms[0].CompletionUSDPer1M != 0 {
		t.Fatalf("%+v %v", ms, err)
	}
	if _, err := c.Models(context.Background()); err != nil || hits.Load() != 1 {
		t.Fatalf("cache: %d hits", hits.Load())
	}
	// after the TTL a failing refresh still serves the old list
	now = now.Add(2 * time.Hour)
	fail.Store(true)
	ms, err = c.Models(context.Background())
	if err != nil || len(ms) != 2 || hits.Load() != 2 {
		t.Fatalf("stale: %+v %v hits=%d", ms, err, hits.Load())
	}
}

func TestModelsErrorWithoutCache(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) })
	if _, err := c.Models(context.Background()); err == nil {
		t.Fatal("deveria falhar")
	}
}

func TestCheckKey(t *testing.T) {
	c, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/key" || r.Header.Get("Authorization") != "Bearer "+secretKey {
			w.WriteHeader(401)
			return
		}
		_, _ = io.WriteString(w, `{"data":{"label":"sk-or-v1-abc...xyz","limit":10,"limit_remaining":7.5,"usage":2.5,"is_free_tier":false}}`)
	})
	ki, err := c.CheckKey(context.Background(), secretKey)
	if err != nil || ki.Label != "sk-or-v1-abc...xyz" || *ki.LimitRemaining != 7.5 || ki.Usage != 2.5 || ki.IsFreeTier {
		t.Fatalf("%+v %v", ki, err)
	}
	if _, err := c.CheckKey(context.Background(), "wrong"); err == nil {
		t.Fatal("chave errada aceita")
	} else if le, _ := llm.AsError(err); le == nil || le.Code != llm.CodeInvalidKey {
		t.Fatalf("%v", err)
	}
}
