// Package openrouter is the OpenRouter client (design §12-13): strict JSON
// schema output, fixed error mapping, the user's key only in the
// Authorization header.
package openrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/farxC/open-training/server/internal/llm"
)

const (
	maxChatBody   = 4 << 20
	maxModelsBody = 16 << 20
	maxRetryAfter = 10 * time.Minute
	temperature   = 0.3
)

// Options configures a Client. BaseURL comes only from the server config (never
// from a request), so a user cannot point the server at an internal address.
type Options struct {
	BaseURL             string
	PublicURL           string        // sent as HTTP-Referer
	Timeout             time.Duration // per Chat call; default 90 s
	AllowDataCollection bool          // false: provider.data_collection = "deny"
	ModelsTTL           time.Duration // default 1 h
	HTTPClient          *http.Client  // tests
	Now                 func() time.Time
}

// Client implements llm.Provider.
type Client struct {
	base    string
	referer string
	timeout time.Duration
	allow   bool
	ttl     time.Duration
	hc      *http.Client
	now     func() time.Time

	mu       sync.Mutex
	models   []llm.Model
	modelsAt time.Time
}

// New builds a Client.
func New(o Options) *Client {
	if o.Timeout <= 0 {
		o.Timeout = 90 * time.Second
	}
	if o.ModelsTTL <= 0 {
		o.ModelsTTL = time.Hour
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	hc := o.HTTPClient
	if hc == nil {
		hc = &http.Client{}
	}
	// Never follow redirects: the Authorization header must not leave the
	// configured host.
	hcCopy := *hc
	hcCopy.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Client{
		base: strings.TrimRight(o.BaseURL, "/"), referer: o.PublicURL, timeout: o.Timeout,
		allow: o.AllowDataCollection, ttl: o.ModelsTTL, hc: &hcCopy, now: o.Now,
	}
}

func unavailable() *llm.Error {
	return &llm.Error{Code: llm.CodeUnavailable, Message: "O OpenRouter está indisponível agora. Tente novamente em instantes."}
}

func (c *Client) newRequest(ctx context.Context, method, path, key string, body []byte) (*http.Request, error) {
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return nil, err
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	if c.referer != "" {
		req.Header.Set("HTTP-Referer", c.referer)
	}
	req.Header.Set("X-OpenRouter-Title", "open-training")
	req.Header.Set("X-OpenRouter-App-Visibility", "hidden")
	return req, nil
}

// do runs the request and returns the (size-limited) body of a 2xx answer, or
// an *llm.Error. The upstream error text is dropped on purpose.
func (c *Client) do(req *http.Request, limit int64) ([]byte, *llm.Error) {
	resp, err := c.hc.Do(req)
	if err != nil {
		return nil, unavailable()
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		return nil, mapStatus(resp.StatusCode, resp.Header.Get("Retry-After"), c.now())
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, unavailable()
	}
	return data, nil
}

func mapStatus(status int, retryAfter string, now time.Time) *llm.Error {
	e := &llm.Error{Status: status}
	switch status {
	case 401:
		e.Code, e.Message = llm.CodeInvalidKey, "A chave do OpenRouter foi recusada. Confira se ela está correta e ativa."
	case 402:
		e.Code, e.Message = llm.CodeInsufficientCredit, "A conta do OpenRouter está sem créditos."
	case 403:
		e.Code, e.Message = llm.CodeBudgetExceeded, "O limite de gasto da chave do OpenRouter foi atingido."
	case 429:
		e.Code, e.Message = llm.CodeRateLimited, "O OpenRouter limitou as requisições. Tente novamente em instantes."
		e.RetryAfter = parseRetryAfter(retryAfter, now)
	case 400, 404:
		e.Code, e.Message = llm.CodeModelUnavailable, "O modelo escolhido não está disponível para esta chave ou não aceita saída estruturada. Escolha outro modelo."
	default:
		u := unavailable()
		u.Status = status
		return u
	}
	return e
}

func parseRetryAfter(v string, now time.Time) time.Duration {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0
	}
	var d time.Duration
	if secs, err := strconv.ParseFloat(v, 64); err == nil {
		if secs < 0 || math.IsNaN(secs) || math.IsInf(secs, 0) {
			return 0
		}
		d = time.Duration(secs * float64(time.Second))
	} else if t, err := http.ParseTime(v); err == nil {
		d = t.Sub(now)
	}
	if d < 0 {
		return 0
	}
	if d > maxRetryAfter {
		d = maxRetryAfter
	}
	return d
}

// Chat implements llm.Provider.
func (c *Client) Chat(ctx context.Context, key string, r llm.Request) (llm.Response, error) {
	if key == "" {
		return llm.Response{}, &llm.Error{Code: llm.CodeInvalidKey, Message: "Nenhuma chave do OpenRouter foi informada."}
	}
	provider := map[string]any{"require_parameters": true}
	if !c.allow {
		provider["data_collection"] = "deny"
	}
	payload := map[string]any{
		"model":       r.Model,
		"messages":    r.Messages,
		"temperature": temperature,
		"max_tokens":  r.MaxTokens,
		"response_format": map[string]any{
			"type": "json_schema",
			"json_schema": map[string]any{
				"name": r.SchemaName, "strict": true, "schema": json.RawMessage(r.Schema),
			},
		},
		"provider": provider,
		"usage":    map[string]any{"include": true},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return llm.Response{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	req, err := c.newRequest(ctx, http.MethodPost, "/chat/completions", key, body)
	if err != nil {
		return llm.Response{}, unavailable()
	}
	data, lerr := c.do(req, maxChatBody)
	if lerr != nil {
		return llm.Response{}, lerr
	}
	var out struct {
		Model   string    `json:"model"`
		Error   *struct{} `json:"error"`
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int      `json:"prompt_tokens"`
			CompletionTokens int      `json:"completion_tokens"`
			Cost             *float64 `json:"cost"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(data, &out); err != nil || out.Error != nil || len(out.Choices) == 0 {
		// OpenRouter sometimes answers 200 with an error object, or garbage.
		return llm.Response{}, unavailable()
	}
	resp := llm.Response{
		Content: out.Choices[0].Message.Content, FinishReason: out.Choices[0].FinishReason, Model: out.Model,
		PromptTokens: out.Usage.PromptTokens, CompletionTokens: out.Usage.CompletionTokens,
	}
	if resp.Model == "" {
		resp.Model = r.Model
	}
	if out.Usage.Cost != nil {
		resp.CostUSD = *out.Usage.Cost
	} else {
		resp.CostUSD = c.estimateCost(r.Model, resp.PromptTokens, resp.CompletionTokens)
	}
	return resp, nil
}

// estimateCost uses the cached price list when the provider did not report a cost.
func (c *Client) estimateCost(model string, prompt, completion int) float64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, m := range c.models {
		if m.ID == model {
			return (float64(prompt)*m.PromptUSDPer1M + float64(completion)*m.CompletionUSDPer1M) / 1e6
		}
	}
	return 0
}

// Models lists the models that support structured outputs. The list is
// public (no key), cached for an hour; if a refresh fails the old copy is
// served.
func (c *Client) Models(ctx context.Context) ([]llm.Model, error) {
	c.mu.Lock()
	if c.models != nil && c.now().Sub(c.modelsAt) < c.ttl {
		out := append([]llm.Model(nil), c.models...)
		c.mu.Unlock()
		return out, nil
	}
	stale := c.models
	c.mu.Unlock()

	fetch := func() ([]llm.Model, error) {
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		req, err := c.newRequest(ctx, http.MethodGet, "/models?supported_parameters=structured_outputs", "", nil)
		if err != nil {
			return nil, unavailable()
		}
		data, lerr := c.do(req, maxModelsBody)
		if lerr != nil {
			return nil, lerr
		}
		var raw struct {
			Data []struct {
				ID            string `json:"id"`
				Name          string `json:"name"`
				ContextLength int    `json:"context_length"`
				Pricing       struct {
					Prompt     string `json:"prompt"`
					Completion string `json:"completion"`
				} `json:"pricing"`
			} `json:"data"`
		}
		if err := json.Unmarshal(data, &raw); err != nil {
			return nil, unavailable()
		}
		out := make([]llm.Model, 0, len(raw.Data))
		for _, m := range raw.Data {
			if m.ID == "" {
				continue
			}
			name := m.Name
			if name == "" {
				name = m.ID
			}
			out = append(out, llm.Model{
				ID: m.ID, Name: name, ContextLength: m.ContextLength,
				PromptUSDPer1M: perMillion(m.Pricing.Prompt), CompletionUSDPer1M: perMillion(m.Pricing.Completion),
			})
		}
		sort.Slice(out, func(i, j int) bool {
			return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
		})
		return out, nil
	}
	out, err := fetch()
	if err != nil {
		if stale != nil {
			return append([]llm.Model(nil), stale...), nil
		}
		return nil, err
	}
	c.mu.Lock()
	c.models, c.modelsAt = out, c.now()
	c.mu.Unlock()
	return append([]llm.Model(nil), out...), nil
}

// perMillion converts OpenRouter's USD-per-token string to USD per 1M tokens.
func perMillion(v string) float64 {
	f, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
	if err != nil || f < 0 || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0
	}
	return math.Round(f*1e6*1e6) / 1e6
}

// CheckKey calls GET /key, which validates the key without spending credits.
func (c *Client) CheckKey(ctx context.Context, key string) (llm.KeyInfo, error) {
	if key == "" {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeInvalidKey, Message: "Nenhuma chave do OpenRouter foi informada."}
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := c.newRequest(ctx, http.MethodGet, "/key", key, nil)
	if err != nil {
		return llm.KeyInfo{}, unavailable()
	}
	data, lerr := c.do(req, 1<<20)
	if lerr != nil {
		return llm.KeyInfo{}, lerr
	}
	var raw struct {
		Data struct {
			Label          string   `json:"label"`
			Limit          *float64 `json:"limit"`
			LimitRemaining *float64 `json:"limit_remaining"`
			Usage          float64  `json:"usage"`
			IsFreeTier     bool     `json:"is_free_tier"`
		} `json:"data"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return llm.KeyInfo{}, unavailable()
	}
	d := raw.Data
	return llm.KeyInfo{Label: d.Label, Limit: d.Limit, LimitRemaining: d.LimitRemaining, Usage: d.Usage, IsFreeTier: d.IsFreeTier}, nil
}
