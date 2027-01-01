// Command api runs the Coach HTTP API.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/coach"
	"github.com/farxC/open-training/server/internal/config"
	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/httpapi"
	"github.com/farxC/open-training/server/internal/jobs"
	"github.com/farxC/open-training/server/internal/keyvault"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/llm/fake"
	"github.com/farxC/open-training/server/internal/llm/openrouter"
	"github.com/farxC/open-training/server/internal/secrets"
	"github.com/farxC/open-training/server/internal/store"
)

var version = "dev"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	store.PrivateUmask()
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}

	var handler slog.Handler = slog.NewJSONHandler(os.Stderr, nil)
	if cfg.Dev {
		handler = slog.NewTextHandler(os.Stderr, nil)
	}
	log := slog.New(handler)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, err := store.Open(ctx, cfg.DBPath)
	if err != nil {
		return err
	}
	defer st.Close()

	svc := auth.NewService(st, nil)
	if cfg.Dev {
		if err := printDevPairing(ctx, st, svc, cfg.Addr, os.Stdout); err != nil {
			return err
		}
	}
	go purgeLoop(ctx, st, log)

	box, err := secrets.New(cfg.MasterKey, cfg.MasterKeyPrevious)
	if err != nil {
		return err
	}
	vault := &keyvault.Vault{Store: st, Box: box}
	provider := newProvider(cfg)
	if cfg.LLMFake {
		log.Warn("OT_LLM_FAKE=1: respostas de IA simuladas, nenhuma chamada ao OpenRouter")
	}

	service := &coach.Service{
		Store: st, Vault: vault, LLM: provider, Limiter: &jobs.QuotaLimiter{Store: st, PerHour: coach.AnalysesPerHour, Log: log}, Log: log,
	}
	runner := &jobs.Runner{Store: st, Handle: service.Handle, OnGiveUp: service.GiveUp, Workers: cfg.Workers, Log: log}
	runCtx, cancelRun := context.WithCancel(ctx)
	defer func() { cancelRun(); runner.Wait() }()
	runner.Start(runCtx) // before the listener: handlers call runner.Wake

	api := httpapi.New(httpapi.Options{
		Vault: vault, LLM: provider, Waker: runner,
		Store: st, Auth: svc, Logger: log,
		CORSOrigins: cfg.CORSOrigins, TrustedProxies: cfg.TrustedProxies, MaxBodyBytes: cfg.MaxBodyBytes,
		Version: version, RulesVersion: detect.RulesVersion,
		MaxBootstrapBytes: cfg.MaxBootstrapBytes,
	})
	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("api listening", slog.String("addr", cfg.Addr), slog.String("version", version), slog.Bool("dev", cfg.Dev))

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// newProvider picks the model provider: the in-memory fake (OT_LLM_FAKE=1) or
// OpenRouter at the base URL from the server configuration.
func newProvider(cfg config.Config) llm.Provider {
	if cfg.LLMFake {
		return &fake.Provider{Generate: fake.Generate}
	}
	return openrouter.New(openrouter.Options{
		BaseURL: cfg.OpenRouterBaseURL, PublicURL: cfg.PublicURL, AllowDataCollection: cfg.AllowDataCollection,
	})
}

// printDevPairing prints a pairing code when the database has no users yet,
// so a fresh dev setup can pair the app without running otctl.
func printDevPairing(ctx context.Context, st *store.Store, svc *auth.Service, addr string, w io.Writer) error {
	n, err := st.CountUsers(ctx)
	if err != nil || n > 0 {
		return err
	}
	code, _, err := svc.CreateCode(ctx, "")
	if err != nil {
		return err
	}
	url := "http://localhost" + addr
	if !strings.HasPrefix(addr, ":") {
		url = "http://" + addr
	}
	fmt.Fprintf(w, "\nBanco sem usuários. Código de pareamento (uso único, vale 15 min): %s\nNo app, informe a URL %s e este código.\n\n", code, url)
	return nil
}

func purgeLoop(ctx context.Context, st *store.Store, log *slog.Logger) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		if err := st.PurgePairingCodes(ctx, time.Now().Add(-24*time.Hour)); err != nil && ctx.Err() == nil {
			log.Warn("purge pairing codes", slog.String("error", err.Error()))
		}
		if err := st.PurgeQuota(ctx, time.Now()); err != nil && ctx.Err() == nil {
			log.Warn("purge coach quota", slog.String("error", err.Error()))
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
