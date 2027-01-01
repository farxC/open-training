package coach

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/verdict"
)

// Facts are what the model's answer is checked against: the detection stored
// with the analysis, never the model's own claims.
type Facts struct {
	// Exercises in the order of the detection, by uuid.
	Order []string
	State map[string]string
	// LastTop is the last top load of each exercise (0 = no reference).
	LastTop map[string]float64
	// Assisted marks exercises whose load is assistance: lower is progress, so
	// the 50-110% band around the last load does not apply.
	Assisted map[string]bool
}

// FactsFromDetection reads the stored detection JSON.
func FactsFromDetection(raw json.RawMessage) (Facts, error) {
	var out detect.Output
	if err := json.Unmarshal(raw, &out); err != nil {
		return Facts{}, fmt.Errorf("detecção ilegível: %w", err)
	}
	f := Facts{State: map[string]string{}, LastTop: map[string]float64{}, Assisted: map[string]bool{}}
	for _, e := range out.Exercises {
		f.Order = append(f.Order, e.ExerciseUUID)
		f.State[e.ExerciseUUID] = e.State
		f.Assisted[e.ExerciseUUID] = e.LoadMode == detect.LoadModeAssisted
		if n := len(e.Evidence); n > 0 {
			f.LastTop[e.ExerciseUUID] = e.Evidence[n-1].TopLoad
		}
	}
	return f, nil
}

const (
	maxSummary = 600
	maxText    = 500 // comments, reasons, alert messages
	maxCited   = 8
	maxCitedLn = 160
	maxErrors  = 12
)

type collector struct{ errs []string }

func (c *collector) add(format string, a ...any) {
	if len(c.errs) < maxErrors {
		c.errs = append(c.errs, fmt.Sprintf(format, a...))
	}
}

func decodeStrictJSON(content string, dst any) error {
	dec := json.NewDecoder(strings.NewReader(content))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("o JSON não segue o schema (%v)", err)
	}
	if dec.More() {
		return fmt.Errorf("há texto depois do JSON")
	}
	return nil
}

// ValidateSession checks a session analysis. It returns the parsed value and
// the list of problems (empty = valid). The problems are written to be sent
// back to the model; they never repeat the model's own text.
func ValidateSession(content string, f Facts) (SessionAnalysis, []string) {
	var a SessionAnalysis
	if err := decodeStrictJSON(content, &a); err != nil {
		return a, []string{err.Error()}
	}
	c := &collector{}
	var texts []string

	if n := utf8.RuneCountInString(a.Summary); n == 0 || n > maxSummary {
		c.add("summary deve ter de 1 a %d caracteres (tem %d)", maxSummary, n)
	}
	texts = append(texts, a.Summary)

	want := map[string]bool{}
	for _, u := range f.Order {
		want[u] = true
	}
	seen := map[string]bool{}
	for i, e := range a.Exercises {
		if !want[e.ExerciseUUID] {
			c.add("exercises[%d]: exerciseUuid %q não é um exercício desta sessão", i, e.ExerciseUUID)
			continue
		}
		if seen[e.ExerciseUUID] {
			c.add("exercises[%d]: exerciseUuid %q aparece duas vezes", i, e.ExerciseUUID)
			continue
		}
		seen[e.ExerciseUUID] = true
		wantVerdict, _ := verdict.ForState(f.State[e.ExerciseUUID])
		if e.Verdict != wantVerdict {
			c.add("exercício %s: verdict deve ser %q, porque detection.state é %q", e.ExerciseUUID, wantVerdict, f.State[e.ExerciseUUID])
		}
		if e.EffortReading.FailureSets < 0 || e.EffortReading.FailureSets > 100 {
			c.add("exercício %s: effortReading.failureSets fora da faixa", e.ExerciseUUID)
		}
		checkText(c, "comment", e.Comment, maxText, false)
		checkText(c, "effortReading.comment", e.EffortReading.Comment, maxText, true)
		texts = append(texts, e.Comment, e.EffortReading.Comment)
		if t := e.NextTarget; t != nil {
			switch {
			case t.Sets < 1 || t.Sets > 10:
				c.add("exercício %s: nextTarget.sets deve estar entre 1 e 10", e.ExerciseUUID)
			case t.RepsMin < 1 || t.RepsMin > 30 || t.RepsMax < 1 || t.RepsMax > 30:
				c.add("exercício %s: nextTarget.repsMin e repsMax devem estar entre 1 e 30", e.ExerciseUUID)
			case t.RepsMin > t.RepsMax:
				c.add("exercício %s: nextTarget.repsMin não pode ser maior que repsMax", e.ExerciseUUID)
			}
			if t.WeightKg != nil {
				if *t.WeightKg < 0 {
					c.add("exercício %s: nextTarget.weightKg não pode ser negativo", e.ExerciseUUID)
				} else if ref := f.LastTop[e.ExerciseUUID]; ref > 0 && !f.Assisted[e.ExerciseUUID] && (*t.WeightKg < 0.5*ref || *t.WeightKg > max(1.1*ref, ref+2.5)) {
					// +2.5 kg is the smallest plate step: with light loads 110% alone
					// would reject the smallest real increase (10 → 12.5 kg).
					c.add("exercício %s: nextTarget.weightKg deve ficar entre 50%% e 110%% (ou +2,5 kg) da última carga de topo (%.1f kg)", e.ExerciseUUID, ref)
				}
			}
		}
		checkCited(c, e.ExerciseUUID, e.CitedMetrics)
		texts = append(texts, e.CitedMetrics...)
	}
	for _, u := range f.Order {
		if !seen[u] {
			c.add("falta o exercício %s em exercises", u)
		}
	}

	kinds := toSet(verdict.AlertKinds())
	for i, al := range a.Alerts {
		if !kinds[al.Kind] {
			c.add("alerts[%d]: kind inválido", i)
		}
		checkText(c, fmt.Sprintf("alerts[%d].message", i), al.Message, maxText, false)
		texts = append(texts, al.Message)
	}
	if len(a.Alerts) > 10 {
		c.add("alerts tem itens demais (máximo 10)")
	}

	actionKinds := toSet(verdict.SessionActionKinds())
	for i, sa := range a.SuggestedActions {
		if !actionKinds[sa.Kind] {
			c.add("suggestedActions[%d]: kind deve ser pedir_troca_exercicio ou nenhuma", i)
			continue
		}
		switch {
		case sa.Kind == "pedir_troca_exercicio" && (sa.ExerciseUUID == nil || !want[*sa.ExerciseUUID]):
			c.add("suggestedActions[%d]: pedir_troca_exercicio precisa de um exerciseUuid desta sessão", i)
		case sa.Kind == "nenhuma" && sa.ExerciseUUID != nil:
			c.add("suggestedActions[%d]: nenhuma deve ter exerciseUuid null", i)
		}
		checkText(c, fmt.Sprintf("suggestedActions[%d].reason", i), sa.Reason, maxText, sa.Kind == "nenhuma")
		texts = append(texts, sa.Reason)
	}
	if len(a.SuggestedActions) > 5 {
		c.add("suggestedActions tem itens demais (máximo 5)")
	}

	checkForbidden(c, texts)
	return a, c.errs
}

// ValidateExplain checks an exercise explanation for exerciseUUID.
func ValidateExplain(content, exerciseUUID string) (ExerciseExplanation, []string) {
	var x ExerciseExplanation
	if err := decodeStrictJSON(content, &x); err != nil {
		return x, []string{err.Error()}
	}
	c := &collector{}
	var texts []string
	if x.ExerciseUUID != exerciseUUID {
		c.add("exerciseUuid deve ser %q", exerciseUUID)
	}
	if n := len(x.LikelyCauses); n < 1 || n > 5 {
		c.add("likelyCauses deve ter de 1 a 5 itens (tem %d)", n)
	}
	for i, s := range x.LikelyCauses {
		checkText(c, fmt.Sprintf("likelyCauses[%d]", i), s, maxText, false)
		texts = append(texts, s)
	}
	if n := len(x.Actions); n < 1 || n > 5 {
		c.add("actions deve ter de 1 a 5 itens (tem %d)", n)
	}
	kinds := toSet(verdict.ExplainActionKinds())
	for i, a := range x.Actions {
		if !kinds[a.Kind] {
			c.add("actions[%d]: kind inválido", i)
		}
		checkText(c, fmt.Sprintf("actions[%d].title", i), a.Title, 120, false)
		checkText(c, fmt.Sprintf("actions[%d].detail", i), a.Detail, 2*maxText, false)
		texts = append(texts, a.Title, a.Detail)
	}
	checkCited(c, exerciseUUID, x.CitedMetrics)
	texts = append(texts, x.CitedMetrics...)
	checkForbidden(c, texts)
	return x, c.errs
}

func checkText(c *collector, field, s string, max int, allowEmpty bool) {
	n := utf8.RuneCountInString(s)
	if n > max || (n == 0 && !allowEmpty) {
		c.add("%s deve ter de %d a %d caracteres (tem %d)", field, map[bool]int{true: 0, false: 1}[allowEmpty], max, n)
	}
}

func checkCited(c *collector, who string, cited []string) {
	if len(cited) > maxCited {
		c.add("%s: citedMetrics tem itens demais (máximo %d)", who, maxCited)
	}
	for _, m := range cited {
		if utf8.RuneCountInString(m) > maxCitedLn {
			c.add("%s: um item de citedMetrics passa de %d caracteres", who, maxCitedLn)
			break
		}
	}
}

func toSet(l []string) map[string]bool {
	m := make(map[string]bool, len(l))
	for _, s := range l {
		m[s] = true
	}
	return m
}

// forbiddenDeload are phrases (accent- and case-insensitive) that the product
// never suggests: deload under any name. forbiddenSplit are the phrases that
// change the split, which a session analysis or a swap never suggests (design
// D7); a split proposal, asked for explicitly, may talk about splits.
var forbiddenDeload = []string{
	"deload", "de-load", "de load", "descarga", "semana leve", "semana mais leve",
	"reduzir volume para recuperar", "reduzir o volume para recuperar", "reduzir volume pra recuperar",
	"reduza o volume para recuperar", "reduza volume para recuperar", "diminuir o volume para recuperar",
}

var forbiddenSplit = []string{
	"trocar de split", "trocar o split", "mudar de split", "mudar o split", "novo split", "outro split",
	"trocar de divisao", "trocar a divisao", "mudar de divisao", "mudar a divisao", "nova divisao de treino",
}

var forbidden = append(append([]string{}, forbiddenDeload...), forbiddenSplit...)

func checkForbidden(c *collector, texts []string) {
	for _, t := range texts {
		if p := forbiddenIn(t); p != "" {
			c.add("o texto não pode sugerir deload (nem com outro nome) nem trocar de split; remova esse trecho")
			return
		}
	}
}

// checkDeload is checkForbidden for a split proposal: only deload is banned.
func checkDeload(c *collector, texts []string) {
	for _, t := range texts {
		if containsAny(normalize(t), forbiddenDeload) != "" {
			c.add("o texto não pode sugerir deload (nem com outro nome: semana leve, semana de descarga); remova esse trecho")
			return
		}
	}
}

func forbiddenIn(s string) string { return containsAny(normalize(s), forbidden) }

func containsAny(normalized string, list []string) string {
	for _, p := range list {
		if strings.Contains(normalized, p) {
			return p
		}
	}
	return ""
}

var accents = strings.NewReplacer(
	"á", "a", "à", "a", "â", "a", "ã", "a", "ä", "a", "é", "e", "è", "e", "ê", "e", "ë", "e",
	"í", "i", "ì", "i", "î", "i", "ï", "i", "ó", "o", "ò", "o", "ô", "o", "õ", "o", "ö", "o",
	"ú", "u", "ù", "u", "û", "u", "ü", "u", "ç", "c", "ñ", "n",
)

// normalize lowercases, strips accents and collapses whitespace.
func normalize(s string) string {
	s = accents.Replace(strings.ToLower(s))
	return strings.Join(strings.Fields(s), " ")
}

// canonical re-encodes a validated value so what is stored has a fixed shape.
func canonical(v any) []byte {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return bytes.TrimSpace(buf.Bytes())
}
