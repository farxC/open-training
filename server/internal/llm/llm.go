// Package llm is the seam between the Coach and a language-model provider.
// The only real provider is OpenRouter (package openrouter); tests and
// OT_LLM_FAKE=1 use package fake.
package llm

import (
	"context"
	"encoding/json"
	"errors"
	"time"
)

// Error codes the API surfaces (design §13). The messages are fixed pt-BR
// texts: the provider's own error text is never stored or returned, because it
// can echo parts of the request.
const (
	CodeInvalidKey         = "openrouter_invalid_key"
	CodeInsufficientCredit = "openrouter_insufficient_credits"
	CodeBudgetExceeded     = "openrouter_budget_exceeded"
	CodeRateLimited        = "openrouter_rate_limited"
	CodeUnavailable        = "openrouter_unavailable"
	CodeModelUnavailable   = "openrouter_model_unavailable"
)

// Error is a provider failure with a stable code.
type Error struct {
	Code       string
	Message    string
	Status     int           // upstream HTTP status, 0 for transport errors
	RetryAfter time.Duration // set on rate limits when the provider says so
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

// Retryable reports whether trying the same call later can work.
func (e *Error) Retryable() bool {
	return e.Code == CodeRateLimited || e.Code == CodeUnavailable
}

// Message is one chat message.
type Message struct {
	Role    string `json:"role"` // system | user | assistant
	Content string `json:"content"`
}

// Request is one structured-output call.
type Request struct {
	Model      string
	Messages   []Message
	SchemaName string
	Schema     json.RawMessage
	MaxTokens  int
}

// Response is the model's answer plus what it cost.
type Response struct {
	Content          string
	Model            string
	FinishReason     string
	PromptTokens     int
	CompletionTokens int
	CostUSD          float64
}

// Model is an entry of the model picker.
type Model struct {
	ID                 string  `json:"id"`
	Name               string  `json:"name"`
	ContextLength      int     `json:"contextLength"`
	PromptUSDPer1M     float64 `json:"promptPricePerMTok"`
	CompletionUSDPer1M float64 `json:"completionPricePerMTok"`
}

// KeyInfo is what the provider says about an API key.
type KeyInfo struct {
	Label          string   `json:"label"`
	Limit          *float64 `json:"limit"`
	LimitRemaining *float64 `json:"limitRemaining"`
	Usage          float64  `json:"usage"`
	IsFreeTier     bool     `json:"isFreeTier"`
}

// Provider talks to a model host. key is the user's plaintext API key; it
// lives only in the caller's memory for the duration of the call.
type Provider interface {
	Chat(ctx context.Context, key string, req Request) (Response, error)
	Models(ctx context.Context) ([]Model, error)
	CheckKey(ctx context.Context, key string) (KeyInfo, error)
}

// AsError extracts an *Error from err.
func AsError(err error) (*Error, bool) {
	var e *Error
	if errors.As(err, &e) {
		return e, true
	}
	return nil, false
}
