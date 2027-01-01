package fake

import (
	"encoding/json"
	"errors"
	"strings"

	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/verdict"
)

// Generate is the default generator of OT_LLM_FAKE=1: it reads the JSON
// context out of the user message and answers with a valid, plainly marked
// simulated response. It follows the same rules the validator enforces, so a
// full run works without a key or the network.
func Generate(r llm.Request) (string, error) {
	switch r.SchemaName {
	case "swap_proposal":
		return swapAnswer(contextJSON(r))
	case "split_proposal":
		return splitAnswer(contextJSON(r))
	}
	var ctx struct {
		Detection json.RawMessage `json:"detection"`
	}
	if err := json.Unmarshal(contextJSON(r), &ctx); err != nil {
		return "", errors.New("fake: no JSON context in the request")
	}
	var det detect.Output
	if err := json.Unmarshal(ctx.Detection, &det); err != nil {
		return "", errors.New("fake: no detection in the context")
	}
	switch r.SchemaName {
	case "session_analysis":
		return sessionAnswer(det)
	case "explain_exercise":
		return explainAnswer(det)
	}
	return "", errors.New("fake: unknown schema " + r.SchemaName)
}

func contextJSON(r llm.Request) []byte {
	for i := len(r.Messages) - 1; i >= 0; i-- {
		m := r.Messages[i]
		if m.Role != "user" {
			continue
		}
		start := strings.Index(m.Content, "<contexto>\n")
		end := strings.LastIndex(m.Content, "\n</contexto>")
		if start >= 0 && end > start {
			return []byte(m.Content[start+len("<contexto>\n") : end])
		}
	}
	return nil
}

func sessionAnswer(det detect.Output) (string, error) {
	type effort struct {
		RirTop      *float64 `json:"rirTop"`
		NearFailure bool     `json:"nearFailure"`
		FailureSets int      `json:"failureSets"`
		Comment     string   `json:"comment"`
	}
	type target struct {
		Sets     int      `json:"sets"`
		RepsMin  int      `json:"repsMin"`
		RepsMax  int      `json:"repsMax"`
		WeightKg *float64 `json:"weightKg"`
	}
	type ex struct {
		ExerciseUUID  string   `json:"exerciseUuid"`
		Verdict       string   `json:"verdict"`
		EffortReading effort   `json:"effortReading"`
		Comment       string   `json:"comment"`
		NextTarget    *target  `json:"nextTarget"`
		CitedMetrics  []string `json:"citedMetrics"`
	}
	out := struct {
		Summary          string           `json:"summary"`
		Exercises        []ex             `json:"exercises"`
		Alerts           []any            `json:"alerts"`
		SuggestedActions []map[string]any `json:"suggestedActions"`
	}{
		Summary: "Análise simulada (modo de teste): os veredictos vêm das regras do servidor; nenhum modelo real foi consultado.",
		Alerts:  []any{},
		SuggestedActions: []map[string]any{
			{"kind": "nenhuma", "exerciseUuid": nil, "reason": "Resposta simulada, sem sugestão."},
		},
	}
	for _, e := range det.Exercises {
		v, _ := verdict.ForState(e.State)
		item := ex{
			ExerciseUUID:  e.ExerciseUUID,
			Verdict:       v,
			EffortReading: effort{Comment: "Leitura simulada do esforço."},
			Comment:       "Comentário simulado para " + e.Name + ".",
			CitedMetrics:  []string{},
		}
		if n := len(e.Evidence); n > 0 {
			last := e.Evidence[n-1]
			item.EffortReading.RirTop, item.EffortReading.FailureSets = last.RirTop, last.FailureSets
			t := target{Sets: 3, RepsMin: 6, RepsMax: 8}
			if last.TopLoad > 0 {
				w := last.TopLoad
				t.WeightKg = &w
			}
			item.NextTarget = &t
		}
		out.Exercises = append(out.Exercises, item)
	}
	if out.Exercises == nil {
		out.Exercises = []ex{}
	}
	b, err := json.Marshal(out)
	return string(b), err
}

func explainAnswer(det detect.Output) (string, error) {
	if len(det.Exercises) == 0 {
		return "", errors.New("fake: no exercise in the detection")
	}
	out := map[string]any{
		"exerciseUuid": det.Exercises[0].ExerciseUUID,
		"likelyCauses": []string{"Explicação simulada (modo de teste): nenhum modelo real foi consultado."},
		"actions": []map[string]string{
			{"title": "Mais repetições na reserva", "detail": "Mantenha a carga e deixe 2 a 3 repetições na reserva.", "kind": "mais_reserva"},
		},
		"citedMetrics": []string{},
	}
	b, err := json.Marshal(out)
	return string(b), err
}
