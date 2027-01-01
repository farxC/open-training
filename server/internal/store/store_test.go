package store

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"testing"
	"time"
)

func openTemp(t *testing.T) (*Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "sub", "t.db")
	s, err := Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s, path
}

func TestOpenAppliesPragmasAndSchema(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()

	var mode string
	if err := s.db.QueryRowContext(ctx, `PRAGMA journal_mode`).Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal_mode = %q (%v)", mode, err)
	}
	var fk, busy int
	s.db.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk)
	s.db.QueryRowContext(ctx, `PRAGMA busy_timeout`).Scan(&busy)
	if fk != 1 || busy != 5000 {
		t.Fatalf("foreign_keys=%d busy_timeout=%d", fk, busy)
	}

	for _, table := range []string{
		"users", "devices", "pairing_codes", "user_settings", "openrouter_keys", "exercises", "sessions",
		"session_exercises", "sets", "checkins", "splits", "jobs", "analyses", "proposals", "schema_migrations",
	} {
		var n int
		if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&n); err != nil || n != 1 {
			t.Errorf("tabela %s ausente", table)
		}
	}
	for table, col := range map[string]string{"jobs": "priority", "proposals": "routine_hash", "analyses": "stale", "checkins": "session_rpe"} {
		if !hasColumn(t, s.db, table, col) {
			t.Errorf("coluna %s.%s ausente", table, col)
		}
	}
}

func hasColumn(t *testing.T, db *sql.DB, table, col string) bool {
	t.Helper()
	rows, err := db.Query(`SELECT name FROM pragma_table_info(?)`, table)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var n string
		rows.Scan(&n)
		if n == col {
			return true
		}
	}
	return false
}

func TestMigrationsAreIdempotent(t *testing.T) {
	s, path := openTemp(t)
	ctx := context.Background()
	if _, err := s.db.ExecContext(ctx, `INSERT INTO users (id, created_at) VALUES ('u1', ?)`, FormatTime(time.Now())); err != nil {
		t.Fatal(err)
	}
	s.Close()

	s2, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	var users, migrations int
	s2.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&users)
	s2.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&migrations)
	if users != 1 || migrations != embeddedMigrations(t) {
		t.Fatalf("users=%d migrations=%d", users, migrations)
	}
}

func TestDatabaseFilesArePrivate(t *testing.T) {
	// as pastas do banco já existentes e abertas (0755) não podem vazar o WAL
	old := syscall.Umask(0o022)
	defer syscall.Umask(old)
	PrivateUmask()
	s, path := openTemp(t)
	if _, err := s.db.Exec(`INSERT INTO users (id, created_at) VALUES ('u1', 'x')`); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{path, path + "-wal", path + "-shm"} {
		fi, err := os.Stat(f)
		if err != nil {
			t.Fatalf("%s: %v", f, err)
		}
		if fi.Mode().Perm() != 0o600 {
			t.Errorf("%s: permissões %v, esperado 0600", filepath.Base(f), fi.Mode().Perm())
		}
	}
}

// Every table with a user_id column must be wiped by DeleteUser: a table added
// by a future migration and forgotten in userScopedTables fails here.
func TestUserScopedTablesCoverEveryUserIDTable(t *testing.T) {
	s, _ := openTemp(t)
	rows, err := s.db.Query(`SELECT m.name FROM sqlite_master m, pragma_table_info(m.name) c
		WHERE m.type = 'table' AND c.name = 'user_id' ORDER BY m.name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	listed := map[string]bool{}
	for _, n := range userScopedTables {
		listed[n] = true
	}
	found := 0
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		found++
		if !listed[name] {
			t.Errorf("a tabela %q tem user_id mas não está em userScopedTables: DELETE /v1/me não apagaria os dados dela", name)
		}
		delete(listed, name)
	}
	for name := range listed {
		t.Errorf("userScopedTables lista %q, que não tem coluna user_id", name)
	}
	if found == 0 {
		t.Fatal("nenhuma tabela com user_id encontrada: consulta quebrada?")
	}
}

func TestConcurrentOpenOnFreshDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "t.db")
	var wg sync.WaitGroup
	errs := make(chan error, 6)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s, err := Open(context.Background(), path)
			if err == nil {
				err = s.Close()
			}
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Errorf("Open concorrente falhou: %v", err)
		}
	}
	s, err := Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&n); err != nil || n != embeddedMigrations(t) {
		t.Fatalf("schema_migrations = %d (%v), esperado %d", n, err, embeddedMigrations(t))
	}
}

func TestSecureDeleteIsOn(t *testing.T) {
	s, _ := openTemp(t)
	var v int
	if err := s.db.QueryRow(`PRAGMA secure_delete`).Scan(&v); err != nil || v != 1 {
		t.Fatalf("secure_delete = %d (%v)", v, err)
	}
}

func TestRedeemPairingCodeIsAtomic(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Now()
	hash := []byte("hash-of-code-0123456789abcdef!!!")
	if err := s.InsertPairingCode(ctx, hash, "", now, now.Add(15*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RedeemPairingCode(ctx, hash, now, NewDevice{Name: "a", Platform: "ios", TokenHash: []byte("t1")}); err != nil {
		t.Fatal(err)
	}
	// segundo uso falha e não deixa usuário/aparelho órfão
	if _, err := s.RedeemPairingCode(ctx, hash, now, NewDevice{Name: "b", Platform: "ios", TokenHash: []byte("t2")}); err != ErrPairingInvalid {
		t.Fatalf("err = %v", err)
	}
	var users, devices int
	s.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&users)
	s.db.QueryRow(`SELECT COUNT(*) FROM devices`).Scan(&devices)
	if users != 1 || devices != 1 {
		t.Fatalf("users=%d devices=%d", users, devices)
	}
}

func TestTokenHashMustBeUnique(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Now()
	for i, h := range [][]byte{[]byte("code-a"), []byte("code-b")} {
		if err := s.InsertPairingCode(ctx, h, "", now, now.Add(time.Minute)); err != nil {
			t.Fatal(err)
		}
		_, err := s.RedeemPairingCode(ctx, h, now, NewDevice{Name: "x", Platform: "web", TokenHash: []byte("same")})
		if (i == 0) != (err == nil) {
			t.Fatalf("i=%d err=%v", i, err)
		}
	}
}

func TestBackupVacuumInto(t *testing.T) {
	s, path := openTemp(t)
	ctx := context.Background()
	if _, err := s.db.ExecContext(ctx, `INSERT INTO users (id, created_at) VALUES ('u1', ?)`, FormatTime(time.Now())); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(filepath.Dir(path), "backups", "it's a copy.db") // aspas no nome
	if err := s.Backup(ctx, dest); err != nil {
		t.Fatal(err)
	}
	if err := s.Backup(ctx, dest); err == nil {
		t.Fatal("backup não deveria sobrescrever um arquivo existente")
	}
	fi, _ := os.Stat(dest)
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("permissões da cópia = %v", fi.Mode().Perm())
	}
	copyDB, err := Open(ctx, dest)
	if err != nil {
		t.Fatal(err)
	}
	defer copyDB.Close()
	if n, _ := copyDB.CountUsers(ctx); n != 1 {
		t.Fatalf("cópia tem %d usuários", n)
	}
}

func TestSettingsScopedByUser(t *testing.T) {
	s, _ := openTemp(t)
	ctx := context.Background()
	now := time.Now()
	for _, id := range []string{"a", "b"} {
		s.db.ExecContext(ctx, `INSERT INTO users (id, created_at) VALUES (?, ?)`, id, FormatTime(now))
	}
	goal := "forca"
	if err := s.PutSettings(ctx, "a", Settings{Goal: &goal}, now); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetSettings(ctx, "b")
	if got.Goal != nil || got.UpdatedAt != nil {
		t.Fatalf("b leu configurações de a: %+v", got)
	}
	got, _ = s.GetSettings(ctx, "a")
	if got.Goal == nil || *got.Goal != "forca" || got.UpdatedAt == nil {
		t.Fatalf("a: %+v", got)
	}
}

func TestNewIDIsUUIDv4(t *testing.T) {
	id := NewID()
	if len(id) != 36 || id[14] != '4' || id == NewID() {
		t.Fatalf("id inesperado: %s", id)
	}
}

// embeddedMigrations is how many migration files ship in the binary, so the
// idempotence tests do not break each time a migration is added.
func embeddedMigrations(t *testing.T) int {
	t.Helper()
	entries, err := migrationFS.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	return len(entries)
}
