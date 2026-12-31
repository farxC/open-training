// Command otctl is the admin CLI of the Coach API: pairing codes, devices
// and backups. It talks to the SQLite file directly, so run it on the host
// that owns the database.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/farxC/open-training/server/internal/auth"
	"github.com/farxC/open-training/server/internal/config"
	"github.com/farxC/open-training/server/internal/store"
)

const usage = `uso: otctl <comando> [opções]

comandos:
  pair --new-user            gera um código de pareamento que cria um usuário novo
  pair --user <id>           gera um código para ligar outro aparelho a um usuário
  devices list [--user <id>] lista os aparelhos (inclui revogados)
  devices revoke <id>        revoga o token de um aparelho
  backup [--out <pasta>]     copia o banco com VACUUM INTO (padrão: <pasta do banco>/backups)

todas as opções aceitam --db <arquivo> (padrão: OT_DB_PATH ou ./data/opentraining.db)
`

func main() {
	store.PrivateUmask()
	os.Exit(run(os.Args[1:], os.Getenv, time.Now, os.Stdout, os.Stderr))
}

func run(args []string, getenv func(string) string, now func() time.Time, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprint(stderr, usage)
		return 2
	}
	ctx := context.Background()
	var err error
	switch args[0] {
	case "pair":
		err = cmdPair(ctx, args[1:], getenv, now, stdout)
	case "devices":
		err = cmdDevices(ctx, args[1:], getenv, now, stdout)
	case "backup":
		err = cmdBackup(ctx, args[1:], getenv, now, stdout)
	case "help", "-h", "--help":
		fmt.Fprint(stdout, usage)
		return 0
	default:
		fmt.Fprintf(stderr, "comando desconhecido: %q\n\n%s", args[0], usage)
		return 2
	}
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		fmt.Fprintln(stderr, "erro:", err)
		return 1
	}
	return 0
}

func newFlags(name string, getenv func(string) string) (*flag.FlagSet, *string) {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	db := fs.String("db", config.DefaultDBPath(getenv), "arquivo do banco")
	return fs, db
}

// openExisting opens a database that must already exist (avoids creating an
// empty one because of a typo in --db).
func openExisting(ctx context.Context, path string) (*store.Store, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("banco não encontrado em %s (use --db ou OT_DB_PATH)", path)
	}
	return store.Open(ctx, path)
}

func cmdPair(ctx context.Context, args []string, getenv func(string) string, now func() time.Time, out io.Writer) error {
	fs, db := newFlags("pair", getenv)
	newUser := fs.Bool("new-user", false, "")
	userID := fs.String("user", "", "")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *newUser == (*userID != "") {
		return errors.New("informe --new-user ou --user <id> (um dos dois)")
	}
	st, err := store.Open(ctx, *db)
	if err != nil {
		return err
	}
	defer st.Close()
	if *userID != "" {
		ok, err := st.UserExists(ctx, *userID)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("usuário %s não existe", *userID)
		}
	}
	code, expires, err := auth.NewService(st, now).CreateCode(ctx, *userID)
	if err != nil {
		return err
	}
	dbPath, absErr := filepath.Abs(*db)
	if absErr != nil {
		dbPath = *db
	}
	fmt.Fprintf(out, "Código de pareamento: %s\nUso único, válido até %s (15 min).\nBanco: %s (confira se é o mesmo da API)\n",
		code, expires.Local().Format("15:04:05"), dbPath)
	return nil
}

func cmdDevices(ctx context.Context, args []string, getenv func(string) string, now func() time.Time, out io.Writer) error {
	if len(args) == 0 {
		return errors.New("use: devices list | devices revoke <id>")
	}
	fs, db := newFlags("devices "+args[0], getenv)
	switch args[0] {
	case "list":
		userID := fs.String("user", "", "")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		st, err := openExisting(ctx, *db)
		if err != nil {
			return err
		}
		defer st.Close()
		devs, err := st.AdminListDevices(ctx, *userID)
		if err != nil {
			return err
		}
		if len(devs) == 0 {
			fmt.Fprintln(out, "Nenhum aparelho.")
			return nil
		}
		for _, d := range devs {
			state := "ativo"
			if d.RevokedAt != nil {
				state = "revogado"
			}
			seen := "nunca"
			if d.LastSeenAt != nil {
				seen = d.LastSeenAt.UTC().Format(time.RFC3339)
			}
			fmt.Fprintf(out, "%s\tusuário %s\t%s (%s)\t%s\tcriado %s\tvisto %s\n",
				d.ID, d.UserID, d.Name, d.Platform, state, d.CreatedAt.UTC().Format(time.RFC3339), seen)
		}
		return nil
	case "revoke":
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if fs.NArg() != 1 {
			return errors.New("use: devices revoke <id>")
		}
		st, err := openExisting(ctx, *db)
		if err != nil {
			return err
		}
		defer st.Close()
		if err := st.AdminRevokeDevice(ctx, fs.Arg(0), now()); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return fmt.Errorf("aparelho %s não encontrado (ou já revogado)", fs.Arg(0))
			}
			return err
		}
		fmt.Fprintf(out, "Aparelho %s revogado.\n", fs.Arg(0))
		return nil
	}
	return fmt.Errorf("subcomando desconhecido: devices %s", args[0])
}

func cmdBackup(ctx context.Context, args []string, getenv func(string) string, now func() time.Time, out io.Writer) error {
	fs, db := newFlags("backup", getenv)
	dir := fs.String("out", "", "")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *dir == "" {
		*dir = filepath.Join(filepath.Dir(*db), "backups")
	}
	st, err := openExisting(ctx, *db)
	if err != nil {
		return err
	}
	defer st.Close()
	dest := filepath.Join(*dir, "opentraining-"+now().Format("20060102-150405")+".db")
	if err := st.Backup(ctx, dest); err != nil {
		return err
	}
	fmt.Fprintf(out, "Backup gravado em %s\n", dest)
	return nil
}
