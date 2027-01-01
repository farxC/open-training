// Package httpapi holds the HTTP layer of the Coach API: routes, the single
// error format, body limits, CORS, rate limiting and access logging.
package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/keyvault"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/store"
)

// Options configures a Server.
type Options struct {
	Store             *store.Store
	Auth              *auth.Service
	Logger            *slog.Logger
	CORSOrigins       []string
	TrustedProxies    []netip.Prefix // see clientIP
	MaxBodyBytes      int64
	MaxBootstrapBytes int64 // limit of POST /v1/sync/bootstrap (default 25 MB)
	RateLimitPerMin   int   // per device (or per IP when unauthenticated); default 120
	BootstrapPerHour  int   // POST /v1/sync/bootstrap per device, on top of RateLimitPerMin; default 6
	Version           string
	RulesVersion      int
	Now               func() time.Time

	// Coach (F3). All optional: without Vault/LLM the key and model routes
	// answer 503 not_configured.
	Vault *keyvault.Vault
	LLM   llm.Provider
	Waker Waker
}

// Waker nudges the job workers after new work is queued.
type Waker interface{ Wake() }

// Server is the HTTP API.
type Server struct {
	store        *store.Store
	auth         *auth.Service
	log          *slog.Logger
	corsOrigins  []string
	proxies      []netip.Prefix
	maxBody      int64
	maxBootstrap int64
	version      string
	rulesVersion int
	now          func() time.Time
	devLimit     *keyedLimiter
	ipLimit      *keyedLimiter
	bootLimit    *keyedLimiter
	vault        *keyvault.Vault
	llm          llm.Provider
	waker        Waker
}

// New builds a Server; call Handler to serve it.
func New(o Options) *Server {
	if o.Logger == nil {
		o.Logger = slog.New(slog.DiscardHandler)
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	if o.RateLimitPerMin <= 0 {
		o.RateLimitPerMin = 120
	}
	if o.BootstrapPerHour <= 0 {
		o.BootstrapPerHour = 6
	}
	if o.MaxBodyBytes <= 0 {
		o.MaxBodyBytes = 2 << 20
	}
	if o.MaxBootstrapBytes <= 0 {
		o.MaxBootstrapBytes = 25 << 20
	}
	if o.RulesVersion <= 0 {
		o.RulesVersion = detect.RulesVersion
	}
	return &Server{
		store: o.Store, auth: o.Auth, log: o.Logger,
		corsOrigins: o.CORSOrigins, proxies: o.TrustedProxies, maxBody: o.MaxBodyBytes, maxBootstrap: o.MaxBootstrapBytes,
		version: o.Version, rulesVersion: o.RulesVersion, now: o.Now,
		vault: o.Vault, llm: o.LLM, waker: o.Waker,
		devLimit:  newKeyedLimiter(o.RateLimitPerMin),
		ipLimit:   newKeyedLimiter(o.RateLimitPerMin),
		bootLimit: newKeyedLimiterPer(o.BootstrapPerHour, time.Hour),
	}
}

type handlerFunc func(w http.ResponseWriter, r *http.Request, p auth.Principal)

// Handler returns the full handler chain.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /v1/health", s.public(s.maxBody, s.handleHealth))
	mux.HandleFunc("POST /v1/pair", s.public(s.maxBody, s.handlePair))

	mux.HandleFunc("POST /v1/pairing-codes", s.private(s.maxBody, s.handleCreatePairingCode))
	mux.HandleFunc("GET /v1/devices", s.private(s.maxBody, s.handleListDevices))
	mux.HandleFunc("DELETE /v1/devices/{id}", s.private(s.maxBody, s.handleRevokeDevice))
	mux.HandleFunc("GET /v1/me/settings", s.private(s.maxBody, s.handleGetSettings))
	mux.HandleFunc("PUT /v1/me/settings", s.private(s.maxBody, s.handlePutSettings))
	mux.HandleFunc("DELETE /v1/me", s.private(s.maxBody, s.handleDeleteMe))
	mux.HandleFunc("GET /v1/me/openrouter-key", s.private(s.maxBody, s.handleGetKey))
	mux.HandleFunc("PUT /v1/me/openrouter-key", s.private(s.maxBody, s.handlePutKey))
	mux.HandleFunc("DELETE /v1/me/openrouter-key", s.private(s.maxBody, s.handleDeleteKey))
	mux.HandleFunc("POST /v1/me/openrouter-key/test", s.private(s.maxBody, s.handleTestKey))
	mux.HandleFunc("GET /v1/coach/models", s.private(s.maxBody, s.handleModels))

	mux.HandleFunc("POST /v1/sync/bootstrap", s.private(s.maxBootstrap, s.handleBootstrap))
	mux.HandleFunc("PUT /v1/catalog", s.private(s.maxBody, s.handlePutCatalog))
	mux.HandleFunc("PUT /v1/routine", s.private(s.maxBody, s.handlePutRoutine))
	mux.HandleFunc("POST /v1/sessions", s.private(s.maxBody, s.handlePostSession))
	mux.HandleFunc("GET /v1/analyses", s.private(s.maxBody, s.handleListAnalyses))
	mux.HandleFunc("GET /v1/analyses/{id}", s.private(s.maxBody, s.handleGetAnalysis))
	mux.HandleFunc("GET /v1/analyses/{id}/context", s.private(s.maxBody, s.handleAnalysisContext))
	mux.HandleFunc("POST /v1/analyses/{id}/retry", s.private(s.maxBody, s.handleRetryAnalysis))
	mux.HandleFunc("POST /v1/coach/explain-exercise", s.private(s.maxBody, s.handleExplainExercise))
	mux.HandleFunc("POST /v1/coach/propose-swap", s.private(s.maxBody, s.handleProposeSwap))
	mux.HandleFunc("POST /v1/coach/propose-split", s.private(s.maxBody, s.handleProposeSplit))
	mux.HandleFunc("GET /v1/proposals", s.private(s.maxBody, s.handleListProposals))
	mux.HandleFunc("POST /v1/proposals/{id}/decision", s.private(s.maxBody, s.handleDecideProposal))
	mux.HandleFunc("GET /v1/exercises/status", s.private(s.maxBody, s.handleExercisesStatus))
	mux.HandleFunc("GET /v1/exercises/{uuid}/status", s.private(s.maxBody, s.handleExerciseStatus))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { notFound(w) })

	return s.withLogging(withHeaders(s.withCORS(mux)))
}

// public wraps a route that needs no token (still limited per IP).
func (s *Server) public(limit int64, h handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.limitBody(w, r, limit) {
			return
		}
		if ok, wait := s.ipLimit.allow(s.clientIP(r), s.now()); !ok {
			tooManyRequests(w, wait)
			return
		}
		h(w, r, auth.Principal{})
	}
}

// private wraps a route that needs a device token (limited per device).
func (s *Server) private(limit int64, h handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.limitBody(w, r, limit) {
			return
		}
		p, err := s.auth.Authenticate(r.Context(), bearerToken(r))
		if err != nil {
			if ok, wait := s.ipLimit.allow(s.clientIP(r), s.now()); !ok {
				tooManyRequests(w, wait)
				return
			}
			if errors.Is(err, auth.ErrUnauthorized) {
				w.Header().Set("WWW-Authenticate", "Bearer")
				writeError(w, http.StatusUnauthorized, codeUnauthorized, "Aparelho não autorizado. Pareie novamente.", 0)
				return
			}
			s.log.Error("authenticate", slog.String("error", err.Error()))
			internalError(w)
			return
		}
		if info, _ := r.Context().Value(ctxKey{}).(*reqInfo); info != nil {
			info.userID = p.UserID
		}
		if ok, wait := s.devLimit.allow(p.DeviceID, s.now()); !ok {
			tooManyRequests(w, wait)
			return
		}
		h(w, r, p)
	}
}

// limitBody enforces the body limit: an oversized Content-Length is refused
// at once, and streamed bodies are cut by MaxBytesReader.
func (s *Server) limitBody(w http.ResponseWriter, r *http.Request, limit int64) bool {
	if r.ContentLength > limit {
		writeError(w, http.StatusRequestEntityTooLarge, codePayloadTooLarge, "O corpo da requisição é grande demais.", 0)
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	return true
}

func tooManyRequests(w http.ResponseWriter, wait time.Duration) {
	writeError(w, http.StatusTooManyRequests, codeRateLimited, "Muitas requisições. Aguarde um pouco.", wait)
}
