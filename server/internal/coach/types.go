// Package coach builds the context sent to the model, calls it through
// llm.Provider and validates what comes back (design §10-§13).
package coach

import (
	"embed"
	"encoding/json"
)

// PromptVersion names the prompt set in prompts/. It is stored in
// analyses.request_json so an old analysis can be traced to its prompt.
const PromptVersion = "v1"

//go:embed prompts/v1/*.md
var promptFS embed.FS

//go:embed schemas/*.json
var schemaFS embed.FS

const (
	schemaSession = "session_analysis"
	schemaExplain = "explain_exercise"
)

func mustRead(fs embed.FS, name string) []byte {
	b, err := fs.ReadFile(name)
	if err != nil {
		panic("coach: missing embedded file " + name)
	}
	return b
}

// SessionSchema is the strict JSON schema of the session analysis.
func SessionSchema() json.RawMessage { return mustRead(schemaFS, "schemas/session_analysis.json") }

// ExplainSchema is the strict JSON schema of the exercise explanation.
func ExplainSchema() json.RawMessage { return mustRead(schemaFS, "schemas/explain_exercise.json") }

func systemPrompt(useCase string) string {
	return string(mustRead(promptFS, "prompts/"+PromptVersion+"/system.md")) + "\n" +
		string(mustRead(promptFS, "prompts/"+PromptVersion+"/"+useCase+".md"))
}

// SessionAnalysis is the model's answer for a session (design §12).
type SessionAnalysis struct {
	Summary          string            `json:"summary"`
	Exercises        []ExerciseVerdict `json:"exercises"`
	Alerts           []Alert           `json:"alerts"`
	SuggestedActions []SuggestedAction `json:"suggestedActions"`
}

type ExerciseVerdict struct {
	ExerciseUUID  string        `json:"exerciseUuid"`
	Verdict       string        `json:"verdict"`
	EffortReading EffortReading `json:"effortReading"`
	Comment       string        `json:"comment"`
	NextTarget    *NextTarget   `json:"nextTarget"`
	CitedMetrics  []string      `json:"citedMetrics"`
}

type EffortReading struct {
	RirTop      *float64 `json:"rirTop"`
	NearFailure bool     `json:"nearFailure"`
	FailureSets int      `json:"failureSets"`
	Comment     string   `json:"comment"`
}

type NextTarget struct {
	Sets     int      `json:"sets"`
	RepsMin  int      `json:"repsMin"`
	RepsMax  int      `json:"repsMax"`
	WeightKg *float64 `json:"weightKg"`
}

type Alert struct {
	Kind    string `json:"kind"`
	Message string `json:"message"`
}

type SuggestedAction struct {
	Kind         string  `json:"kind"`
	ExerciseUUID *string `json:"exerciseUuid"`
	Reason       string  `json:"reason"`
}

// ExerciseExplanation is the model's answer for explain_exercise.
type ExerciseExplanation struct {
	ExerciseUUID string          `json:"exerciseUuid"`
	LikelyCauses []string        `json:"likelyCauses"`
	Actions      []ExplainAction `json:"actions"`
	CitedMetrics []string        `json:"citedMetrics"`
}

type ExplainAction struct {
	Title  string `json:"title"`
	Detail string `json:"detail"`
	Kind   string `json:"kind"`
}
