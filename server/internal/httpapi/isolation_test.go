package httpapi

import (
	"context"
	"database/sql"
	"strings"
	"testing"
)

// Dois usuários, todas as rotas da F1: um nunca enxerga nem altera o outro.
// Rotas com id (DELETE /v1/devices/{id}) devolvem 404 para o id alheio; as
// demais operam só sobre o dono do token, e o teste confere que o outro
// usuário permanece intacto.
func TestIsolationBetweenUsers(t *testing.T) {
	e := newEnv(t)
	a := e.pairNew("Aparelho A")
	b := e.pairNew("Aparelho B")
	if a.UserID == b.UserID {
		t.Fatal("deveriam ser usuários diferentes")
	}

	// settings: cada um vê só o seu
	expect(t, e.do("PUT", "/v1/me/settings", a.Token, `{"goal":"forca","daysPerWeek":5,"limitations":"ombro direito"}`), 200, "")
	sb := decode[settingsResponse](t, e.do("GET", "/v1/me/settings", b.Token, ""))
	if sb.Goal != nil || sb.DaysPerWeek != nil || sb.Limitations != nil || sb.UpdatedAt != nil {
		t.Fatalf("B enxergou configurações de A: %+v", sb)
	}
	expect(t, e.do("PUT", "/v1/me/settings", b.Token, `{"goal":"hipertrofia"}`), 200, "")
	sa := decode[settingsResponse](t, e.do("GET", "/v1/me/settings", a.Token, ""))
	if sa.Goal == nil || *sa.Goal != "forca" || sa.DaysPerWeek == nil || *sa.DaysPerWeek != 5 {
		t.Fatalf("PUT de B alterou A: %+v", sa)
	}

	// devices: listas separadas; revogar id alheio dá 404 e não revoga
	da := decode[[]deviceDTO](t, e.do("GET", "/v1/devices", a.Token, ""))
	db := decode[[]deviceDTO](t, e.do("GET", "/v1/devices", b.Token, ""))
	if len(da) != 1 || da[0].ID != a.DeviceID || len(db) != 1 || db[0].ID != b.DeviceID {
		t.Fatalf("listas misturadas: %+v / %+v", da, db)
	}
	expect(t, e.do("DELETE", "/v1/devices/"+a.DeviceID, b.Token, ""), 404, "not_found")
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
	expect(t, e.do("DELETE", "/v1/devices/"+strings.Repeat("0", 8), b.Token, ""), 404, "not_found")

	// pairing-codes: o código de B liga o novo aparelho a B, nunca a A
	code := decode[map[string]string](t, e.do("POST", "/v1/pairing-codes", b.Token, ""))["code"]
	b2 := e.pairWith(code, "Segundo de B")
	if b2.UserID != b.UserID {
		t.Fatalf("código de B criou aparelho de %s", b2.UserID)
	}
	if n := len(decode[[]deviceDTO](t, e.do("GET", "/v1/devices", a.Token, ""))); n != 1 {
		t.Fatalf("A passou a ter %d aparelhos", n)
	}

	// dados de domínio de A (para provar que DELETE /v1/me de B não toca)
	seedDomain(t, e, a.UserID)
	seedDomain(t, e, b.UserID)

	// DELETE /v1/me: B some por inteiro, A fica intacta
	expect(t, e.do("DELETE", "/v1/me", b.Token, ""), 204, "")
	expect(t, e.do("GET", "/v1/devices", b.Token, ""), 401, "unauthorized")
	expect(t, e.do("GET", "/v1/devices", b2.Token, ""), 401, "unauthorized")
	expect(t, e.do("GET", "/v1/devices", a.Token, ""), 200, "")
	sa = decode[settingsResponse](t, e.do("GET", "/v1/me/settings", a.Token, ""))
	if sa.Goal == nil || *sa.Goal != "forca" {
		t.Fatalf("A perdeu configurações: %+v", sa)
	}
	for _, table := range domainTables {
		if n := countFor(t, e, table, b.UserID); n != 0 {
			t.Errorf("sobraram %d linhas de B em %s", n, table)
		}
		if n := countFor(t, e, table, a.UserID); n == 0 {
			t.Errorf("A perdeu as linhas de %s", table)
		}
	}
	var users int
	if err := dbOf(e).QueryRow(`SELECT COUNT(*) FROM users`).Scan(&users); err != nil || users != 1 {
		t.Fatalf("users = %d (%v), esperado 1", users, err)
	}
}

var domainTables = []string{"exercises", "sessions", "session_exercises", "sets", "checkins", "splits", "jobs", "analyses", "proposals", "openrouter_keys", "pairing_codes"}

func dbOf(e *testEnv) *sql.DB { return e.rawDB() }

func countFor(t *testing.T, e *testEnv, table, uid string) int {
	t.Helper()
	var n int
	if err := dbOf(e).QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE user_id = ?`, uid).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// seedDomain inserts one row in every domain table for the user.
func seedDomain(t *testing.T, e *testEnv, uid string) {
	t.Helper()
	db := dbOf(e)
	stmts := []string{
		`INSERT INTO exercises VALUES ('%[1]s','ex1','Supino','barbell','compound','strength',0,0,NULL,'{}','[]','2026-12-31T00:00:00.000Z')`,
		`INSERT INTO sessions VALUES ('%[1]s','s1','2026-12-30',NULL,NULL,3600,NULL,NULL,'musculacao',NULL,NULL,x'00','2026-12-31T00:00:00.000Z')`,
		`INSERT INTO session_exercises VALUES ('%[1]s','s1','ex1',0,'{}','[]')`,
		`INSERT INTO sets VALUES ('%[1]s','s1','ex1',1,8,80,NULL,2,0,NULL,NULL,NULL,NULL)`,
		`INSERT INTO checkins VALUES ('%[1]s','s1',8,3,3,3,3,NULL,NULL,NULL,'2026-12-31T00:00:00.000Z')`,
		`INSERT INTO splits VALUES ('%[1]s','sp1','{}',0,'2026-12-31T00:00:00.000Z')`,
		`INSERT INTO jobs (id,user_id,kind,ref_id,status,run_after,created_at,updated_at) VALUES ('j-%[1]s','%[1]s','analyze_session','s1','queued','2026-12-31T00:00:00.000Z','2026-12-31T00:00:00.000Z','2026-12-31T00:00:00.000Z')`,
		`INSERT INTO analyses (id,user_id,kind,status,rules_version,created_at) VALUES ('a-%[1]s','%[1]s','session','done',1,'2026-12-31T00:00:00.000Z')`,
		`INSERT INTO openrouter_keys (user_id,ciphertext,nonce,key_version,last4,created_at) VALUES ('%[1]s',x'01',x'02',1,'abcd','2026-12-31T00:00:00.000Z')`,
		`INSERT INTO pairing_codes (code_hash,user_id,created_at,expires_at) VALUES (CAST('pc-%[1]s' AS BLOB),'%[1]s','2026-12-31T00:00:00.000Z','2026-12-31T00:15:00.000Z')`,
		`INSERT INTO proposals (id,user_id,analysis_id,kind,payload_json,status,routine_hash,created_at,decided_at) VALUES ('p-%[1]s','%[1]s','a-%[1]s','swap','{}','pending','h','2026-12-31T00:00:00.000Z',NULL)`,
	}
	for _, s := range stmts {
		if _, err := db.ExecContext(context.Background(), sprintf(s, uid)); err != nil {
			t.Fatalf("seed: %v\n%s", err, s)
		}
	}
}
