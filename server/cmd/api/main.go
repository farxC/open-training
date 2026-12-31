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
	"github.com/farxC/open-training/server/internal/config"
	"github.com/farxC/open-training/server/internal/httpapi"
	"github.com/farxC/open-training/server/internal/store"
)

// rulesVersion mirrors detect.RulesVersion (design §7); the detect package
// arrives in F2.
const rulesVersion = 1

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

	api := httpapi.New(httpapi.Options{
		Store: st, Auth: svc, Logger: log,
		CORSOrigins: cfg.CORSOrigins, TrustedProxies: cfg.TrustedProxies, MaxBodyBytes: cfg.MaxBodyBytes,
		Version: version, RulesVersion: rulesVersion,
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
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
