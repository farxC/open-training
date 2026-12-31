// Package fake is an in-memory llm.Provider for tests and for OT_LLM_FAKE=1.
// It never touches the network.
package fake

import (
	"context"
	"sync"

	"github.com/farxC/open-training/server/internal/llm"
)

// Call is one recorded Chat call.
type Call struct {
	Key string
	Req llm.Request
}

// Provider is scripted by Handler. With a nil Handler, Chat uses Generate.
type Provider struct {
	// Handler answers Chat. Return (resp, nil) or (zero, *llm.Error).
	Handler func(n int, key string, r llm.Request) (llm.Response, error)
	// Generate builds the JSON content when Handler is nil (OT_LLM_FAKE).
	Generate func(r llm.Request) (string, error)
	// KeyCheck overrides CheckKey; default accepts any key except "invalid".
	KeyCheck func(key string) (llm.KeyInfo, error)
	// ModelList overrides Models.
	ModelList []llm.Model

	mu    sync.Mutex
	calls []Call
}

// Calls returns a copy of the recorded Chat calls.
func (p *Provider) Calls() []Call {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]Call(nil), p.calls...)
}

// Chat implements llm.Provider.
func (p *Provider) Chat(ctx context.Context, key string, r llm.Request) (llm.Response, error) {
	if err := ctx.Err(); err != nil {
		return llm.Response{}, err
	}
	p.mu.Lock()
	p.calls = append(p.calls, Call{Key: key, Req: r})
	n := len(p.calls)
	p.mu.Unlock()
	if p.Handler != nil {
		return p.Handler(n, key, r)
	}
	if p.Generate == nil {
		return llm.Response{}, &llm.Error{Code: llm.CodeUnavailable, Message: "O provedor de teste não tem gerador."}
	}
	content, err := p.Generate(r)
	if err != nil {
		return llm.Response{}, err
	}
	return llm.Response{Content: content, Model: r.Model, FinishReason: "stop", PromptTokens: 1200, CompletionTokens: 300, CostUSD: 0.0004}, nil
}

// Models implements llm.Provider.
func (p *Provider) Models(context.Context) ([]llm.Model, error) {
	if p.ModelList != nil {
		return p.ModelList, nil
	}
	return []llm.Model{
		{ID: "fake/coach-small", Name: "Fake Coach Small", ContextLength: 32000, PromptUSDPer1M: 0.1, CompletionUSDPer1M: 0.4},
		{ID: "fake/coach-large", Name: "Fake Coach Large", ContextLength: 128000, PromptUSDPer1M: 1, CompletionUSDPer1M: 4},
	}, nil
}

// CheckKey implements llm.Provider.
func (p *Provider) CheckKey(_ context.Context, key string) (llm.KeyInfo, error) {
	if p.KeyCheck != nil {
		return p.KeyCheck(key)
	}
	if key == "" || key == "invalid" {
		return llm.KeyInfo{}, &llm.Error{Code: llm.CodeInvalidKey, Message: "A chave do OpenRouter foi recusada. Confira se ela está correta e ativa."}
	}
	rem := 4.2
	return llm.KeyInfo{Label: "sk-or-v1-fak...key", LimitRemaining: &rem, Usage: 0.8}, nil
}
