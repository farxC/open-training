package httpapi

import (
	"strings"
	"testing"
)

func TestSettingsDefaultsAndRoundTrip(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("x")

	rec := e.do("GET", "/v1/me/settings", d.Token, "")
	expect(t, rec, 200, "")
	raw := decode[map[string]any](t, rec)
	for _, k := range []string{"model", "goal", "daysPerWeek", "sessionMinutes", "limitations", "birthYear", "trainingStartDate", "updatedAt"} {
		v, ok := raw[k]
		if !ok || v != nil {
			t.Fatalf("campo %s deveria vir null, veio %v (presente=%v)", k, v, ok)
		}
	}

	body := `{"model":"anthropic/claude-x","goal":"hipertrofia","daysPerWeek":4,"sessionMinutes":75,"limitations":"  joelho  ","birthYear":1994,"trainingStartDate":"2021-03-01"}`
	rec = e.do("PUT", "/v1/me/settings", d.Token, body)
	expect(t, rec, 200, "")
	s := decode[settingsResponse](t, rec)
	if *s.Model != "anthropic/claude-x" || *s.Goal != "hipertrofia" || *s.DaysPerWeek != 4 || *s.SessionMinutes != 75 ||
		*s.Limitations != "joelho" || *s.BirthYear != 1994 || *s.TrainingStartDate != "2021-03-01" || *s.UpdatedAt != "2026-12-31T12:00:00Z" {
		t.Fatalf("resposta do PUT inesperada: %+v", s)
	}
	again := decode[settingsResponse](t, e.do("GET", "/v1/me/settings", d.Token, ""))
	if *again.Limitations != "joelho" || *again.Model != "anthropic/claude-x" {
		t.Fatalf("GET não devolveu o que foi salvo: %+v", again)
	}

	// PUT substitui tudo: campos ausentes viram null
	rec = e.do("PUT", "/v1/me/settings", d.Token, `{"goal":"manutencao","limitations":""}`)
	expect(t, rec, 200, "")
	s = decode[settingsResponse](t, rec)
	if *s.Goal != "manutencao" || s.Model != nil || s.DaysPerWeek != nil || s.Limitations != nil || s.BirthYear != nil {
		t.Fatalf("PUT deveria substituir: %+v", s)
	}
}

func TestSettingsValidation(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("x")
	for name, body := range map[string]string{
		"goal inválido":       `{"goal":"emagrecer"}`,
		"dias 0":              `{"daysPerWeek":0}`,
		"dias 8":              `{"daysPerWeek":8}`,
		"minutos 14":          `{"sessionMinutes":14}`,
		"minutos 241":         `{"sessionMinutes":241}`,
		"limitações > 500":    `{"limitations":"` + strings.Repeat("ã", 501) + `"}`,
		"ano 1899":            `{"birthYear":1899}`,
		"ano futuro":          `{"birthYear":2027}`,
		"data malformada":     `{"trainingStartDate":"01/03/2021"}`,
		"data no futuro":      `{"trainingStartDate":"2027-06-01"}`,
		"modelo com controle": `{"model":"a\u0000b"}`,
		"modelo longo":        `{"model":"` + strings.Repeat("m", 201) + `"}`,
	} {
		rec := e.do("PUT", "/v1/me/settings", d.Token, body)
		if rec.Code != 422 || errCode(t, rec) != "validation_failed" {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body.String())
		}
	}
	// limites exatos passam
	expect(t, e.do("PUT", "/v1/me/settings", d.Token,
		`{"daysPerWeek":7,"sessionMinutes":15,"birthYear":1900,"limitations":"`+strings.Repeat("ã", 500)+`"}`), 200, "")
	// tipo errado e campo desconhecido são bad_request
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"daysPerWeek":"quatro"}`), 400, "bad_request")
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"apiKey":"x"}`), 400, "bad_request")
}

func TestDeleteMe(t *testing.T) {
	e := newEnv(t)
	d := e.pairNew("x")
	expect(t, e.do("PUT", "/v1/me/settings", d.Token, `{"goal":"forca"}`), 200, "")
	expect(t, e.do("DELETE", "/v1/me", d.Token, ""), 204, "")
	expect(t, e.do("GET", "/v1/me/settings", d.Token, ""), 401, "unauthorized")
	db := e.rawDB()
	for _, table := range []string{"users", "devices", "user_settings"} {
		var n int
		if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&n); err != nil || n != 0 {
			t.Fatalf("%s: %d linhas (%v)", table, n, err)
		}
	}
}
