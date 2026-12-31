// Package config reads the OT_* environment variables (design §5) and fails
// the boot with a clear, complete message when something is missing or wrong.
package config

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config is the validated runtime configuration.
type Config struct {
	Addr              string
	DBPath            string
	MasterKey         []byte // 32 bytes; used from F3 on (OpenRouter key encryption)
	MasterKeyPrevious []byte // optional, key rotation
	CORSOrigins       []string
	PublicURL         string
	OpenRouterBaseURL string
	LLMFake           bool
	Workers           int
	MaxBodyBytes      int64
	MaxBootstrapBytes int64
	Dev               bool
}

const (
	defaultAddr       = ":8080"
	defaultDBPath     = "./data/opentraining.db"
	defaultOpenRouter = "https://openrouter.ai/api/v1"
	defaultDevCORS    = "http://localhost:8081"
	masterKeyLen      = 32
	devKeyFile        = "dev-master.key"
)

// Error lists every problem found, one per line.
type Error struct{ Problems []string }

func (e *Error) Error() string {
	return "configuração inválida:\n  - " + strings.Join(e.Problems, "\n  - ")
}

// DefaultDBPath returns OT_DB_PATH or the default; otctl uses it without
// needing the rest of the server configuration.
func DefaultDBPath(getenv func(string) string) string {
	if v := strings.TrimSpace(getenv("OT_DB_PATH")); v != "" {
		return v
	}
	return defaultDBPath
}

// Load validates the environment. In dev mode a missing OT_MASTER_KEY is
// replaced by a key generated next to the database (dev-master.key, mode 0600).
func Load(getenv func(string) string) (Config, error) {
	var probs []string
	bad := func(format string, a ...any) { probs = append(probs, fmt.Sprintf(format, a...)) }
	get := func(k string) string { return strings.TrimSpace(getenv(k)) }

	var c Config
	var err error

	if c.Dev, err = parseBool(get("OT_DEV")); err != nil {
		bad("OT_DEV: %v", err)
	}
	if c.LLMFake, err = parseBool(get("OT_LLM_FAKE")); err != nil {
		bad("OT_LLM_FAKE: %v", err)
	}

	c.Addr = orDefault(get("OT_ADDR"), defaultAddr)
	if !strings.Contains(c.Addr, ":") {
		bad("OT_ADDR: %q não é um endereço válido (use host:porta ou :porta)", c.Addr)
	}
	c.DBPath = DefaultDBPath(getenv)

	if c.Workers, err = parseInt(get("OT_WORKERS"), 2, 1, 32); err != nil {
		bad("OT_WORKERS: %v", err)
	}
	if mb, err := parseInt(get("OT_MAX_BODY_MB"), 2, 1, 1024); err != nil {
		bad("OT_MAX_BODY_MB: %v", err)
	} else {
		c.MaxBodyBytes = int64(mb) << 20
	}
	if mb, err := parseInt(get("OT_MAX_BOOTSTRAP_MB"), 25, 1, 1024); err != nil {
		bad("OT_MAX_BOOTSTRAP_MB: %v", err)
	} else {
		c.MaxBootstrapBytes = int64(mb) << 20
	}

	c.OpenRouterBaseURL = strings.TrimRight(orDefault(get("OT_OPENROUTER_BASE_URL"), defaultOpenRouter), "/")
	if err := checkURL(c.OpenRouterBaseURL, true); err != nil {
		bad("OT_OPENROUTER_BASE_URL: %v", err)
	}
	if c.PublicURL = get("OT_PUBLIC_URL"); c.PublicURL != "" {
		if err := checkURL(c.PublicURL, true); err != nil {
			bad("OT_PUBLIC_URL: %v", err)
		}
	}

	corsRaw := get("OT_CORS_ORIGINS")
	if corsRaw == "" && c.Dev {
		corsRaw = defaultDevCORS
	}
	for _, o := range strings.Split(corsRaw, ",") {
		o = strings.TrimSpace(o)
		if o == "" {
			continue
		}
		if err := checkOrigin(o); err != nil {
			bad("OT_CORS_ORIGINS: %v", err)
			continue
		}
		c.CORSOrigins = append(c.CORSOrigins, o)
	}

	if prev := get("OT_MASTER_KEY_PREVIOUS"); prev != "" {
		if c.MasterKeyPrevious, err = decodeKey(prev); err != nil {
			bad("OT_MASTER_KEY_PREVIOUS: %v", err)
		}
	}
	masterRaw := get("OT_MASTER_KEY")
	if masterRaw != "" {
		if c.MasterKey, err = decodeKey(masterRaw); err != nil {
			bad("OT_MASTER_KEY: %v", err)
		}
	} else if !c.Dev {
		bad("OT_MASTER_KEY: obrigatória (32 bytes em base64). Gere uma com: openssl rand -base64 32")
	}

	if len(probs) > 0 {
		return Config{}, &Error{Problems: probs}
	}

	if masterRaw == "" && c.Dev {
		key, err := devMasterKey(filepath.Join(filepath.Dir(c.DBPath), devKeyFile))
		if err != nil {
			return Config{}, &Error{Problems: []string{"OT_MASTER_KEY: " + err.Error()}}
		}
		c.MasterKey = key
	}
	return c, nil
}

func orDefault(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

func parseBool(v string) (bool, error) {
	switch strings.ToLower(v) {
	case "", "0", "false":
		return false, nil
	case "1", "true":
		return true, nil
	}
	return false, fmt.Errorf("valor %q inválido (use 0 ou 1)", v)
}

func parseInt(v string, def, lo, hi int) (int, error) {
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < lo || n > hi {
		return 0, fmt.Errorf("valor %q inválido (inteiro de %d a %d)", v, lo, hi)
	}
	return n, nil
}

func checkURL(v string, httpOnly bool) error {
	u, err := url.Parse(v)
	if err != nil || u.Host == "" || (httpOnly && u.Scheme != "http" && u.Scheme != "https") {
		return fmt.Errorf("%q não é uma URL http(s) válida", v)
	}
	return nil
}

func checkOrigin(v string) error {
	if v == "*" {
		return errors.New(`"*" não é aceito: liste as origens permitidas (ex.: http://localhost:8081)`)
	}
	u, err := url.Parse(v)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return fmt.Errorf("%q não é uma origem válida (esperado esquema://host[:porta], sem caminho)", v)
	}
	if u.Path == "/" {
		return fmt.Errorf("%q: remova a barra final da origem", v)
	}
	return nil
}

func decodeKey(v string) ([]byte, error) {
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if b, err := enc.DecodeString(v); err == nil {
			if len(b) != masterKeyLen {
				return nil, fmt.Errorf("a chave tem %d bytes, esperado %d (gere com: openssl rand -base64 32)", len(b), masterKeyLen)
			}
			return b, nil
		}
	}
	return nil, errors.New("não é base64 válido (gere com: openssl rand -base64 32)")
}

func devMasterKey(path string) ([]byte, error) {
	if b, err := os.ReadFile(path); err == nil {
		key, derr := decodeKey(strings.TrimSpace(string(b)))
		if derr != nil {
			return nil, fmt.Errorf("arquivo %s inválido: %v", path, derr)
		}
		return key, nil
	}
	key := make([]byte, masterKeyLen)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("não foi possível criar %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(base64.StdEncoding.EncodeToString(key)+"\n"), 0o600); err != nil {
		return nil, fmt.Errorf("não foi possível gravar %s: %v", path, err)
	}
	return key, nil
}
