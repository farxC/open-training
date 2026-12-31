package httpapi

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"time"
)

// Error codes of the single error format (design §8).
const (
	codeBadRequest       = "bad_request"
	codeUnauthorized     = "unauthorized"
	codeNotFound         = "not_found"
	codePayloadTooLarge  = "payload_too_large"
	codeRateLimited      = "rate_limited"
	codePairingInvalid   = "pairing_invalid"
	codeValidationFailed = "validation_failed"
	codeInternal         = "internal"
	codeNotConfigured    = "not_configured"
)

type errorBody struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code          string `json:"code"`
	Message       string `json:"message"`
	RetryAfterSec *int   `json:"retryAfterSec"`
}

// writeError sends {"error":{"code","message","retryAfterSec"}}. A positive
// retryAfter also sets the Retry-After header.
func writeError(w http.ResponseWriter, status int, code, message string, retryAfter time.Duration) {
	d := errorDetail{Code: code, Message: message}
	if retryAfter > 0 {
		secs := int(math.Ceil(retryAfter.Seconds()))
		d.RetryAfterSec = &secs
		w.Header().Set("Retry-After", strconv.Itoa(secs))
	}
	writeJSON(w, status, errorBody{Error: d})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func notFound(w http.ResponseWriter) {
	writeError(w, http.StatusNotFound, codeNotFound, "Recurso não encontrado.", 0)
}

func internalError(w http.ResponseWriter) {
	writeError(w, http.StatusInternalServerError, codeInternal, "Erro interno. Tente novamente.", 0)
}

func validationFailed(w http.ResponseWriter, msg string) {
	writeError(w, http.StatusUnprocessableEntity, codeValidationFailed, msg, 0)
}
