package coach

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/llm/fake"
	"github.com/farxC/open-training/server/internal/verdict"
)

func facts(t *testing.T, state string, top float64) Facts {
	t.Helper()
	f, err := FactsFromDetection(detection(state, top))
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func has(errs []string, sub string) bool {
	for _, e := range errs {
		if strings.Contains(e, sub) {
			return true
		}
	}
	return false
}

func TestValidateSession(t *testing.T) {
	f := facts(t, detect.StateStalled, 80)
	good := validSession(exUUID, "estagnado", 80)
	if _, errs := ValidateSession(good, f); len(errs) != 0 {
		t.Fatalf("valid answer rejected: %v", errs)
	}
	mut := func(old, new string) string {
		if !strings.Contains(good, old) {
			t.Fatalf("fixture has no %q", old)
		}
		return strings.Replace(good, old, new, 1)
	}
	cases := []struct {
		name, content, want string
	}{
		{"not json", "olá", "schema"},
		{"unknown field", mut(`"alerts":[]`, `"alerts":[],"extra":1`), "schema"},
		{"trailing text", good + " ok", "depois do JSON"},
		{"divergent verdict", validSession(exUUID, "progredindo", 80), `verdict deve ser "estagnado"`},
		{"foreign uuid", validSession("ex-other", "estagnado", 80), "não é um exercício desta sessão"},
		{"empty summary", mut(`"summary":"Sessão estável."`, `"summary":""`), "summary"},
		{"long summary", mut(`Sessão estável.`, strings.Repeat("a", 601)), "summary"},
		{"weight too high", validSession(exUUID, "estagnado", 100), "50% e 110%"},
		{"weight too low", validSession(exUUID, "estagnado", 30), "50% e 110%"},
		{"reps order", mut(`"repsMin":6,"repsMax":8`, `"repsMin":9,"repsMax":8`), "repsMin"},
		{"sets range", mut(`"sets":3`, `"sets":11`), "nextTarget.sets"},
		{"reps range", mut(`"repsMax":8`, `"repsMax":31`), "entre 1 e 30"},
		{"bad action kind", mut(`"kind":"nenhuma"`, `"kind":"deload"`), "suggestedActions[0]"},
		{"swap without uuid", mut(`"kind":"nenhuma","exerciseUuid":null`, `"kind":"pedir_troca_exercicio","exerciseUuid":null`), "precisa de um exerciseUuid"},
		{"swap foreign uuid", mut(`"kind":"nenhuma","exerciseUuid":null`, `"kind":"pedir_troca_exercicio","exerciseUuid":"zzz"`), "precisa de um exerciseUuid"},
		{"bad alert kind", mut(`"alerts":[]`, `"alerts":[{"kind":"descarga","message":"x"}]`), "alerts[0]"},
		{"too many cited", mut(`["80 kg x 6"]`, `["1","2","3","4","5","6","7","8","9"]`), "citedMetrics"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, errs := ValidateSession(c.content, f)
			if !has(errs, c.want) {
				t.Fatalf("want %q in %v", c.want, errs)
			}
			for _, e := range errs {
				if strings.Contains(e, "Mesma carga") || strings.Contains(e, "olá") {
					t.Fatalf("the error echoes the model's text: %q", e)
				}
			}
		})
	}
}

func TestValidateSessionDuplicateAndMissing(t *testing.T) {
	f := facts(t, detect.StateStalled, 80)
	one := validSession(exUUID, "estagnado", 80)
	var a SessionAnalysis
	_ = json.Unmarshal([]byte(one), &a)
	a.Exercises = append(a.Exercises, a.Exercises[0])
	b, _ := json.Marshal(a)
	if _, errs := ValidateSession(string(b), f); !has(errs, "aparece duas vezes") {
		t.Fatalf("%v", errs)
	}
	a.Exercises = nil
	b, _ = json.Marshal(a)
	if _, errs := ValidateSession(string(b), f); !has(errs, "falta o exercício") {
		t.Fatalf("%v", errs)
	}
}

func TestWeightCheckSkippedWithoutReference(t *testing.T) {
	f := facts(t, detect.StateStalled, 0)
	if _, errs := ValidateSession(validSession(exUUID, "estagnado", 500), f); len(errs) != 0 {
		t.Fatalf("%v", errs)
	}
}

func TestForbiddenTerms(t *testing.T) {
	f := facts(t, detect.StateStalled, 80)
	phrases := []string{
		"Faça um deload esta semana", "DELOAD", "De Load na próxima", "uma semana de DESCARGA", "Semana Leve", "semana lêve",
		"reduzir volume para recuperar", "Reduzir o volume para recuperar",
		"Trocar de split", "trocar o SPLIT", "mudar de split", "mudar o split", "um novo split", "outro split",
		"trocar a divisão", "mudar a divisão", "trocar de divisão", "nova divisão de treino",
	}
	for _, p := range phrases {
		for field, build := range map[string]func(string) string{
			"summary": func(s string) string {
				return strings.Replace(validSession(exUUID, "estagnado", 80), "Sessão estável.", s, 1)
			},
			"comment": func(s string) string {
				return strings.Replace(validSession(exUUID, "estagnado", 80), "Mesma carga de 80 kg por 6.", s, 1)
			},
			"reason": func(s string) string {
				return strings.Replace(validSession(exUUID, "estagnado", 80), "Sem troca.", s, 1)
			},
			"cited": func(s string) string {
				return strings.Replace(validSession(exUUID, "estagnado", 80), "80 kg x 6", s, 1)
			},
		} {
			if _, errs := ValidateSession(build(p), f); !has(errs, "deload") {
				t.Errorf("%q in %s was accepted: %v", p, field, errs)
			}
		}
	}
	// plain words that merely look similar stay allowed
	for _, ok := range []string{"A carga descarregou bem", "Mantenha o split atual", "Reduza o descanso entre séries"} {
		s := strings.Replace(validSession(exUUID, "estagnado", 80), "Sessão estável.", ok, 1)
		if _, errs := ValidateSession(s, f); len(errs) != 0 {
			t.Errorf("%q rejected: %v", ok, errs)
		}
	}
}

func TestValidateExplain(t *testing.T) {
	good := `{"exerciseUuid":"ex-bench","likelyCauses":["Esforço alto."],"actions":[{"title":"Mais reserva","detail":"Deixe 2 reps na reserva.","kind":"mais_reserva"}],"citedMetrics":["80 kg x 6"]}`
	if _, errs := ValidateExplain(good, exUUID); len(errs) != 0 {
		t.Fatalf("%v", errs)
	}
	mut := func(o, n string) string { return strings.Replace(good, o, n, 1) }
	cases := map[string]string{
		"exerciseUuid":  mut(`"exerciseUuid":"ex-bench"`, `"exerciseUuid":"ex-x"`),
		"likelyCauses":  mut(`["Esforço alto."]`, `[]`),
		"kind inválido": mut(`mais_reserva`, `descarga`),
		"actions deve":  mut(`"actions":[{"title":"Mais reserva","detail":"Deixe 2 reps na reserva.","kind":"mais_reserva"}]`, `"actions":[]`),
		"deload":        mut(`Esforço alto.`, `Precisa de uma semana leve.`),
		"schema":        mut(`"citedMetrics":["80 kg x 6"]`, `"citedMetrics":["80 kg x 6"],"z":1`),
	}
	for want, c := range cases {
		if _, errs := ValidateExplain(c, exUUID); !has(errs, want) {
			t.Errorf("want %q in %v", want, errs)
		}
	}
}

func TestNormalizeStripsAccents(t *testing.T) {
	if got := normalize("  Semana   LÊVE, Divisão çñ "); got != "semana leve, divisao cn" {
		t.Fatalf("%q", got)
	}
}

// The Go enums and the embedded strict schemas must say the same thing.
func TestSchemasMatchGoEnums(t *testing.T) {
	var s struct {
		Properties struct {
			Exercises struct {
				Items struct {
					Properties struct {
						Verdict struct {
							Enum []string `json:"enum"`
						} `json:"verdict"`
					} `json:"properties"`
				} `json:"items"`
			} `json:"exercises"`
			Alerts struct {
				Items struct {
					Properties struct {
						Kind struct {
							Enum []string `json:"enum"`
						} `json:"kind"`
					} `json:"properties"`
				} `json:"items"`
			} `json:"alerts"`
			SuggestedActions struct {
				Items struct {
					Properties struct {
						Kind struct {
							Enum []string `json:"enum"`
						} `json:"kind"`
					} `json:"properties"`
				} `json:"items"`
			} `json:"suggestedActions"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(SessionSchema(), &s); err != nil {
		t.Fatal(err)
	}
	same := func(name string, a, b []string) {
		t.Helper()
		if strings.Join(a, ",") != strings.Join(b, ",") {
			t.Errorf("%s: schema %v != go %v", name, a, b)
		}
	}
	same("verdict", s.Properties.Exercises.Items.Properties.Verdict.Enum, verdict.Verdicts())
	same("alert kind", s.Properties.Alerts.Items.Properties.Kind.Enum, verdict.AlertKinds())
	same("session action kind", s.Properties.SuggestedActions.Items.Properties.Kind.Enum, verdict.SessionActionKinds())

	var x struct {
		Properties struct {
			Actions struct {
				Items struct {
					Properties struct {
						Kind struct {
							Enum []string `json:"enum"`
						} `json:"kind"`
					} `json:"properties"`
				} `json:"items"`
			} `json:"actions"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(ExplainSchema(), &x); err != nil {
		t.Fatal(err)
	}
	same("explain action kind", x.Properties.Actions.Items.Properties.Kind.Enum, verdict.ExplainActionKinds())

	// every detect state has a verdict, and the system prompt lists them all
	states := []string{detect.StateInsufficient, detect.StateProgressing, detect.StateConsolidating, detect.StateStalled,
		detect.StateStalledReserve, detect.StateStalledEffortRise, detect.StateStalledEffortUnkn, detect.StateRegressing}
	prompt := systemPrompt("session")
	for _, st := range states {
		v, ok := verdict.ForState(st)
		if !ok || !strings.Contains(prompt, st+" → "+v) {
			t.Errorf("state %s / verdict %q missing from the prompt or the map", st, v)
		}
	}
}

func TestFakeGeneratorAnswersAreValid(t *testing.T) {
	for _, st := range []string{detect.StateProgressing, detect.StateStalledReserve, detect.StateInsufficient} {
		det := detection(st, 80)
		ctx, _ := json.Marshal(map[string]json.RawMessage{"detection": det})
		req := llm.Request{SchemaName: schemaSession, Messages: []llm.Message{{Role: "system", Content: "s"}, {Role: "user", Content: userMessage(ctx)}}}
		out, err := fake.Generate(req)
		if err != nil {
			t.Fatal(err)
		}
		f, _ := FactsFromDetection(det)
		if _, errs := ValidateSession(out, f); len(errs) != 0 {
			t.Errorf("%s: %v\n%s", st, errs, out)
		}
	}
}

func TestContextTrimsOldestFirst(t *testing.T) {
	c := &Context{Detection: detection(detect.StateStalled, 80)}
	for i := 0; i < 3000; i++ {
		c.LastWeek = append(c.LastWeek, WeekExercise{Date: "2026-12-01", UUID: "e", Name: strings.Repeat("n", 20), Sets: i})
	}
	c.Checkins = []CheckinCtx{{Date: "d1"}, {Date: "d2"}}
	out, err := finish(c)
	if err != nil {
		t.Fatal(err)
	}
	if estimateTokens(out) > MaxContextTokens {
		t.Fatalf("tokens = %d", estimateTokens(out))
	}
	if len(c.LastWeek) == 0 || c.LastWeek[len(c.LastWeek)-1].Sets != 2999 || len(c.Checkins) != 2 {
		t.Fatalf("trim kept the wrong end: lastWeek=%d", len(c.LastWeek))
	}
}
