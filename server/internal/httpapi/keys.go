package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/keyvault"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/store"
)

// The OpenRouter key never appears in a log line, an error or a response: only
// its last four characters. Handlers below never log the request body.

type keyStatusDTO struct {
	Configured    bool    `json:"configured"`
	Last4         *string `json:"last4"`
	Status        *string `json:"status"`
	LastCheckedAt *string `json:"lastCheckedAt"`
}

func (s *Server) coachConfigured(w http.ResponseWriter) bool {
	if s.vault == nil || s.llm == nil {
		writeError(w, http.StatusServiceUnavailable, codeNotConfigured, "O Coach não está configurado neste servidor.", 0)
		return false
	}
	return true
}

// wake nudges the workers after queueing work.
func (s *Server) wake() {
	if s.waker != nil {
		s.waker.Wake()
	}
}

// resumePending re-queues the analyses that were waiting for a key or model.
func (s *Server) resumePending(r *http.Request, userID string) {
	n, err := s.store.ResumePending(r.Context(), userID, s.now())
	if err != nil {
		s.log.Error("resume pending", slog.String("error", err.Error()))
		return
	}
	if n > 0 {
		s.wake()
	}
}

// writeLLMError turns a provider error into the single error format.
// Statuses (documented deviation from §8, which only fixed the codes):
// invalid key / credits / budget → 422, rate limited → 429, otherwise 502.
func (s *Server) writeLLMError(w http.ResponseWriter, err error) {
	le, ok := llm.AsError(err)
	if !ok {
		s.log.Error("llm", slog.String("error", "unexpected"))
		internalError(w)
		return
	}
	status := http.StatusBadGateway
	switch le.Code {
	case llm.CodeInvalidKey, llm.CodeInsufficientCredit, llm.CodeBudgetExceeded, llm.CodeModelUnavailable:
		status = http.StatusUnprocessableEntity
	case llm.CodeRateLimited:
		status = http.StatusTooManyRequests
	}
	writeError(w, status, le.Code, le.Message, le.RetryAfter)
}

// validKeyShape is a sanity check, not a format guarantee: printable ASCII,
// no spaces, a plausible length.
func validKeyShape(k string) bool {
	if len(k) < 16 || len(k) > 256 {
		return false
	}
	for _, r := range k {
		if r > unicode.MaxASCII || !unicode.IsPrint(r) || r == ' ' {
			return false
		}
	}
	return true
}

func keyStatusFromError(err error) string {
	le, ok := llm.AsError(err)
	if !ok {
		return ""
	}
	switch le.Code {
	case llm.CodeInvalidKey:
		return "invalid"
	case llm.CodeInsufficientCredit:
		return "no_credits"
	case llm.CodeBudgetExceeded:
		return "budget_exceeded"
	}
	return "" // rate limit / outage say nothing about the key
}

func (s *Server) handleGetKey(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	row, err := s.store.GetKey(r.Context(), p.UserID)
	if errors.Is(err, store.ErrNoKey) {
		writeJSON(w, http.StatusOK, keyStatusDTO{})
		return
	}
	if err != nil {
		s.fail(w, "get key", err)
		return
	}
	dto := keyStatusDTO{Configured: true, Last4: &row.Last4, Status: row.LastStatus}
	if row.LastCheckedAt != nil {
		v := row.LastCheckedAt.UTC().Format(time.RFC3339)
		dto.LastCheckedAt = &v
	}
	writeJSON(w, http.StatusOK, dto)
}

func (s *Server) handlePutKey(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	var in struct {
		Key string `json:"key"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	key := strings.TrimSpace(in.Key)
	if !validKeyShape(key) {
		validationFailed(w, "A chave do OpenRouter parece inválida (esperado algo como sk-or-v1-…).")
		return
	}
	// Validate before saving: a typo never replaces a working key.
	if _, err := s.llm.CheckKey(r.Context(), key); err != nil {
		s.writeLLMError(w, err)
		return
	}
	now := s.now()
	last4, err := s.vault.Put(r.Context(), p.UserID, key, "ok", now)
	if err != nil {
		s.fail(w, "put key", err)
		return
	}
	s.resumePending(r, p.UserID)
	at := now.UTC().Format(time.RFC3339)
	ok := "ok"
	writeJSON(w, http.StatusOK, keyStatusDTO{Configured: true, Last4: &last4, Status: &ok, LastCheckedAt: &at})
}

func (s *Server) handleDeleteKey(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if _, err := s.store.DeleteKey(r.Context(), p.UserID); err != nil {
		s.fail(w, "delete key", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleTestKey(w http.ResponseWriter, r *http.Request, p auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	key, err := s.vault.Open(r.Context(), p.UserID)
	if errors.Is(err, keyvault.ErrNoKey) {
		writeError(w, http.StatusNotFound, codeNotFound, "Nenhuma chave do OpenRouter salva.", 0)
		return
	}
	if err != nil {
		s.log.Error("open key", slog.String("error", err.Error()))
		writeError(w, http.StatusInternalServerError, codeInternal, "Não foi possível ler a chave salva. Salve a chave de novo.", 0)
		return
	}
	info, err := s.llm.CheckKey(r.Context(), key)
	if err != nil {
		if st := keyStatusFromError(err); st != "" {
			_ = s.store.SetKeyStatus(r.Context(), p.UserID, st, s.now())
		}
		s.writeLLMError(w, err)
		return
	}
	_ = s.store.SetKeyStatus(r.Context(), p.UserID, "ok", s.now())
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleModels(w http.ResponseWriter, r *http.Request, _ auth.Principal) {
	if !s.coachConfigured(w) {
		return
	}
	ms, err := s.llm.Models(r.Context())
	if err != nil {
		s.writeLLMError(w, err)
		return
	}
	if ms == nil {
		ms = []llm.Model{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": ms})
}
