// Package verdict holds the closed vocabularies shared by the Coach, its
// validator and the fake model: what the AI may call a detection state, and
// the enums of its output.
package verdict

import "github.com/farxC/open-training/server/internal/detect"

// forState maps detect states (design §7) to the AI verdicts (§12). The
// verdict of an exercise must be exactly this: the model explains the state,
// it does not reclassify it.
var forState = map[string]string{
	detect.StateProgressing:       "progredindo",
	detect.StateConsolidating:     "consolidando",
	detect.StateStalled:           "estagnado",
	detect.StateStalledReserve:    "estagnado_com_margem",
	detect.StateStalledEffortRise: "estagnado_esforco",
	detect.StateStalledEffortUnkn: "estagnado_sem_esforco_registrado",
	detect.StateRegressing:        "regredindo",
	detect.StateInsufficient:      "dados_insuficientes",
}

// ForState returns the verdict for a detect state.
func ForState(state string) (string, bool) {
	v, ok := forState[state]
	return v, ok
}

// Verdicts lists every verdict (the enum of the session schema).
func Verdicts() []string {
	return []string{"progredindo", "consolidando", "estagnado", "estagnado_com_margem", "estagnado_esforco",
		"estagnado_sem_esforco_registrado", "regredindo", "dados_insuficientes"}
}

// AlertKinds is the enum of SessionAnalysis.alerts[].kind.
func AlertKinds() []string {
	return []string{"fadiga", "dor", "sono", "aderencia", "falha_frequente", "esforco_baixo", "esforco_nao_registrado"}
}

// SessionActionKinds is the enum of SessionAnalysis.suggestedActions[].kind.
// There is no split or deload action by design (D7).
func SessionActionKinds() []string { return []string{"pedir_troca_exercicio", "nenhuma"} }

// ExplainActionKinds is the enum of ExerciseExplanation.actions[].kind.
func ExplainActionKinds() []string {
	return []string{"mais_reserva", "microcarga", "faixa_reps", "variacao", "tecnica"}
}
