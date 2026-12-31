package config

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func key32() string { return base64.StdEncoding.EncodeToString([]byte(strings.Repeat("k", 32))) }

func TestDefaults(t *testing.T) {
	c, err := Load(env(map[string]string{"OT_MASTER_KEY": key32()}))
	if err != nil {
		t.Fatal(err)
	}
	if c.Addr != ":8080" || c.DBPath != "./data/opentraining.db" || c.Workers != 2 || c.Dev || c.LLMFake ||
		c.MaxBodyBytes != 2<<20 || c.MaxBootstrapBytes != 25<<20 || len(c.CORSOrigins) != 0 ||
		c.OpenRouterBaseURL != "https://openrouter.ai/api/v1" || len(c.MasterKey) != 32 {
		t.Fatalf("padrões inesperados: %+v", c)
	}
}

func TestMasterKeyRequiredOutsideDev(t *testing.T) {
	_, err := Load(env(nil))
	assertProblem(t, err, "OT_MASTER_KEY: obrigatória")
}

func TestInvalidValuesAreAllReportedTogether(t *testing.T) {
	_, err := Load(env(map[string]string{
		"OT_MASTER_KEY":          "isso-nao-e-base64!!",
		"OT_MASTER_KEY_PREVIOUS": base64.StdEncoding.EncodeToString([]byte("curta")),
		"OT_WORKERS":             "0",
		"OT_MAX_BODY_MB":         "abc",
		"OT_DEV":                 "talvez",
		"OT_ADDR":                "8080",
		"OT_CORS_ORIGINS":        "http://ok.example, *, http://x.example/caminho",
		"OT_OPENROUTER_BASE_URL": "ftp://x",
		"OT_PUBLIC_URL":          "nao-e-url",
	}))
	for _, want := range []string{
		"OT_MASTER_KEY: não é base64", "OT_MASTER_KEY_PREVIOUS: a chave tem 5 bytes", "OT_WORKERS", "OT_MAX_BODY_MB",
		"OT_DEV", "OT_ADDR", `"*" não é aceito`, "não é uma origem válida", "OT_OPENROUTER_BASE_URL", "OT_PUBLIC_URL",
	} {
		assertProblem(t, err, want)
	}
}

func TestMasterKeyWrongLength(t *testing.T) {
	_, err := Load(env(map[string]string{"OT_MASTER_KEY": base64.StdEncoding.EncodeToString([]byte("16 bytes only!!!"))}))
	assertProblem(t, err, "tem 16 bytes, esperado 32")
}

func TestDevGeneratesAndReusesMasterKey(t *testing.T) {
	dir := t.TempDir()
	m := map[string]string{"OT_DEV": "1", "OT_DB_PATH": filepath.Join(dir, "data", "x.db")}
	c1, err := Load(env(m))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "data", "dev-master.key")
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("arquivo da chave: %v %v", fi, err)
	}
	c2, _ := Load(env(m))
	if string(c1.MasterKey) != string(c2.MasterKey) || len(c1.MasterKey) != 32 {
		t.Fatal("a chave de dev deveria ser reutilizada")
	}
	if len(c1.CORSOrigins) != 1 || c1.CORSOrigins[0] != "http://localhost:8081" {
		t.Fatalf("CORS padrão de dev: %v", c1.CORSOrigins)
	}
	// arquivo corrompido: erro claro, sem sobrescrever
	os.WriteFile(path, []byte("lixo"), 0o600)
	_, err = Load(env(m))
	assertProblem(t, err, "dev-master.key inválido")
}

func TestExplicitEnvWinsInDev(t *testing.T) {
	dir := t.TempDir()
	c, err := Load(env(map[string]string{
		"OT_DEV": "1", "OT_DB_PATH": filepath.Join(dir, "x.db"), "OT_MASTER_KEY": key32(),
		"OT_CORS_ORIGINS": "https://app.example.com,http://localhost:19006", "OT_WORKERS": "4", "OT_MAX_BODY_MB": "3",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "dev-master.key")); err == nil {
		t.Fatal("não deveria gerar chave de dev quando OT_MASTER_KEY existe")
	}
	if len(c.CORSOrigins) != 2 || c.Workers != 4 || c.MaxBodyBytes != 3<<20 {
		t.Fatalf("%+v", c)
	}
}

func TestTrustedProxies(t *testing.T) {
	c, err := Load(env(map[string]string{"OT_MASTER_KEY": key32(), "OT_TRUSTED_PROXIES": "10.0.0.0/8, 127.0.0.1 ,::1,172.18.0.5/16"}))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range c.TrustedProxies {
		got = append(got, p.String())
	}
	if strings.Join(got, " ") != "10.0.0.0/8 127.0.0.1/32 ::1/128 172.18.0.0/16" {
		t.Fatalf("proxies: %v", got)
	}
	_, err = Load(env(map[string]string{"OT_MASTER_KEY": key32(), "OT_TRUSTED_PROXIES": "10.0.0.0/99,banana"}))
	assertProblem(t, err, "OT_TRUSTED_PROXIES")
	assertProblem(t, err, `"banana"`)
	c, _ = Load(env(map[string]string{"OT_MASTER_KEY": key32()}))
	if len(c.TrustedProxies) != 0 {
		t.Fatal("sem OT_TRUSTED_PROXIES nenhum proxy deve ser confiável")
	}
}

func TestDevRefusedWithHTTPSPublicURL(t *testing.T) {
	_, err := Load(env(map[string]string{"OT_DEV": "1", "OT_DB_PATH": filepath.Join(t.TempDir(), "x.db"), "OT_PUBLIC_URL": "https://coach.example.com"}))
	assertProblem(t, err, "OT_DEV=1 não pode ser usado com OT_PUBLIC_URL https")
}

func TestDevKeyIsNotOverwrittenOnReadError(t *testing.T) {
	dir := t.TempDir()
	m := map[string]string{"OT_DEV": "1", "OT_DB_PATH": filepath.Join(dir, "x.db")}
	path := filepath.Join(dir, "dev-master.key")
	// um diretório no lugar do arquivo: ler falha com erro que não é "não existe"
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	_, err := Load(env(m))
	assertProblem(t, err, "não foi possível ler")
	if fi, err := os.Stat(path); err != nil || !fi.IsDir() {
		t.Fatalf("o caminho da chave foi alterado: %v %v", fi, err)
	}
}

func assertProblem(t *testing.T, err error, substr string) {
	t.Helper()
	var ce *Error
	if !errors.As(err, &ce) {
		t.Fatalf("esperava *config.Error, veio %v", err)
	}
	if !strings.Contains(err.Error(), substr) {
		t.Fatalf("mensagem não contém %q:\n%s", substr, err.Error())
	}
}

func TestMasterKeysForOtctl(t *testing.T) {
	cur, prev, err := MasterKeys(env(map[string]string{"OT_MASTER_KEY": key32()}), "x.db")
	if err != nil || len(cur) != 32 || prev != nil {
		t.Fatalf("%v %v %v", cur, prev, err)
	}
	if _, _, err := MasterKeys(env(nil), "x.db"); err == nil {
		t.Fatal("sem chave deveria falhar")
	}
	if _, _, err := MasterKeys(env(map[string]string{"OT_MASTER_KEY": key32(), "OT_MASTER_KEY_PREVIOUS": "curta"}), "x.db"); err == nil {
		t.Fatal("chave anterior inválida aceita")
	}
	// dev without a file does not create one
	dir := t.TempDir()
	if _, _, err := MasterKeys(env(map[string]string{"OT_DEV": "1"}), filepath.Join(dir, "o.db")); err == nil {
		t.Fatal("dev sem arquivo deveria falhar")
	}
	if _, err := os.Stat(filepath.Join(dir, devKeyFile)); err == nil {
		t.Fatal("criou a chave dev")
	}
}

func TestAllowDataCollectionDefaultsOff(t *testing.T) {
	c, _ := Load(env(map[string]string{"OT_MASTER_KEY": key32()}))
	if c.AllowDataCollection {
		t.Fatal("deve começar desligado")
	}
	c, err := Load(env(map[string]string{"OT_MASTER_KEY": key32(), "OT_OPENROUTER_ALLOW_DATA_COLLECTION": "1"}))
	if err != nil || !c.AllowDataCollection {
		t.Fatalf("%v %+v", err, c)
	}
}
