// Package store owns the SQLite database: connection setup (WAL), embedded
// migrations and the repositories. Every repository function that touches
// user data takes the user id as its first argument and filters by it; the
// few cross-user functions are prefixed Admin and are for otctl only.
package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"modernc.org/sqlite" // pure-Go SQLite driver (no cgo)
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// ErrNotFound is returned when a row does not exist for the given user.
var ErrNotFound = errors.New("store: not found")

// Store wraps the *sql.DB.
type Store struct{ db *sql.DB }

// timeLayout is fixed-width UTC, so string comparison in SQL matches time order.
const timeLayout = "2006-01-02T15:04:05.000Z"

// FormatTime renders t in the storage format.
func FormatTime(t time.Time) string { return t.UTC().Format(timeLayout) }

// ParseTime reads a stored timestamp.
func ParseTime(s string) (time.Time, error) { return time.Parse(timeLayout, s) }

// Open opens (creating it if needed) the database at path, applies the
// pragmas of design §6 and runs the embedded migrations.
func Open(ctx context.Context, path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, fmt.Errorf("criar diretório do banco: %w", err)
		}
	}
	q := url.Values{}
	// busy_timeout goes first: switching to WAL on a fresh file needs a lock,
	// and a second process opening at the same time must wait, not fail.
	for _, p := range []string{"busy_timeout(5000)", "journal_mode(WAL)", "foreign_keys(1)", "secure_delete(1)", "synchronous(NORMAL)"} {
		q.Add("_pragma", p)
	}
	q.Set("_txlock", "immediate")
	dsn := path + "?" + q.Encode()

	// Two processes opening a brand-new file together (api and otctl) can
	// still get SQLITE_BUSY while the first one switches to WAL, which SQLite
	// reports at once instead of waiting; retry for a few seconds.
	var s *Store
	for attempt := 0; ; attempt++ {
		db, err := sql.Open("sqlite", dsn)
		if err != nil {
			return nil, err
		}
		s = &Store{db: db}
		err = s.Ping(ctx)
		if err == nil {
			err = s.migrate(ctx)
		}
		if err == nil {
			break
		}
		db.Close()
		if attempt >= 40 || !isBusy(err) || ctx.Err() != nil {
			return nil, fmt.Errorf("abrir banco %s: %w", path, err)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	// The -wal and -shm files are created by SQLite with the process umask
	// (see PrivateUmask); tighten them too in case the umask was not set.
	for _, f := range []string{path, path + "-wal", path + "-shm"} {
		if _, err := os.Stat(f); err == nil {
			_ = os.Chmod(f, 0o600)
		}
	}
	return s, nil
}

// isBusy recognises SQLITE_BUSY/SQLITE_LOCKED by the driver's result code (the
// primary code is the low byte of the extended one); the message is only a
// fallback for errors wrapped by database/sql.
func isBusy(err error) bool {
	var se *sqlite.Error
	if errors.As(err, &se) {
		c := se.Code() & 0xff
		return c == 5 || c == 6 // SQLITE_BUSY, SQLITE_LOCKED
	}
	msg := err.Error()
	return strings.Contains(msg, "SQLITE_BUSY") || strings.Contains(msg, "database is locked")
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Ping checks the connection.
func (s *Store) Ping(ctx context.Context) error { return s.db.PingContext(ctx) }

func (s *Store) migrate(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx,
		`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`); err != nil {
		return err
	}
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)
	for _, name := range names {
		version, err := strconv.Atoi(strings.SplitN(name, "_", 2)[0])
		if err != nil {
			return fmt.Errorf("migração %q: nome deve começar com o número da versão", name)
		}
		body, err := migrationFS.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		// The "already applied?" check lives inside the immediate
		// transaction, so two processes opening a fresh database together
		// (api and otctl) apply each migration exactly once.
		if err := s.inTx(ctx, func(tx *sql.Tx) error {
			var done int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM schema_migrations WHERE version = ?`, version).Scan(&done); err != nil {
				return err
			}
			if done > 0 {
				return nil
			}
			if _, err := tx.ExecContext(ctx, string(body)); err != nil {
				return err
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
				version, name, FormatTime(time.Now()))
			return err
		}); err != nil {
			return fmt.Errorf("migração %s: %w", name, err)
		}
	}
	return nil
}

func (s *Store) inTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

// Backup writes a consistent copy of the database to dest using VACUUM INTO.
// dest must not exist; the copy gets mode 0600.
func (s *Store) Backup(ctx context.Context, dest string) error {
	if _, err := os.Stat(dest); err == nil {
		return fmt.Errorf("o arquivo %s já existe", dest)
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, `VACUUM INTO '`+strings.ReplaceAll(dest, `'`, `''`)+`'`); err != nil {
		return err
	}
	return os.Chmod(dest, 0o600)
}

// NewID returns a random UUID v4.
func NewID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err) // crypto/rand failing is unrecoverable
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}
