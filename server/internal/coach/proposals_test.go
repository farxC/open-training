package coach

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/farxC/open-training/server/internal/detect"
	"github.com/farxC/open-training/server/internal/ingest"
	"github.com/farxC/open-training/server/internal/jobs"
	"github.com/farxC/open-training/server/internal/llm"
	"github.com/farxC/open-training/server/internal/llm/fake"
	"github.com/farxC/open-training/server/internal/store"
)

// ---- enums and schemas -------------------------------------------------------

func tsUnion(t *testing.T, src, name string) []string {
	t.Helper()
	m := regexp.MustCompile(`export type ` + name + ` =([^;]*);`).FindStringSubmatch(src)
	if m == nil {
		t.Fatalf("type %s not found in src/types/exercise.ts", name)
	}
	var out []string
	for _, l := range regexp.MustCompile(`"([a-z_]+)"`).FindAllStringSubmatch(m[1], -1) {
		out = append(out, l[1])
	}
	return out
}

func TestEnumsMatchApp(t *testing.T) {
	b, err := os.ReadFile("../../../src/types/exercise.ts")
	if err != nil {
		t.Skipf("the app source is not next to the server: %v", err)
	}
	src := string(b)
	for name, want := range map[string][]string{"MuscleGroup": MuscleGroups, "Equipment": Equipments, "ExerciseType": ExerciseTypes} {
		if got := tsUnion(t, src, name); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: src/types/exercise.ts has %v, enums.go has %v", name, got, want)
		}
	}
}

// checkStrict walks a schema: every object closes its properties and lists all
// of them as required (OpenRouter's strict mode), and nothing uses $ref.
func checkStrict(t *testing.T, path string, v any) {
	t.Helper()
	switch x := v.(type) {
	case map[string]any:
		if _, ok := x["$ref"]; ok {
			t.Errorf("%s: $ref", path)
		}
		if x["type"] == "object" {
			props, _ := x["properties"].(map[string]any)
			if x["additionalProperties"] != false {
				t.Errorf("%s: additionalProperties must be false", path)
			}
			var want []string
			for k := range props {
				want = append(want, k)
			}
			sort.Strings(want)
			var got []string
			for _, r := range x["required"].([]any) {
				got = append(got, r.(string))
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("%s: required %v, properties %v", path, got, want)
			}
		}
		for k, c := range x {
			checkStrict(t, path+"."+k, c)
		}
	case []any:
		for i, c := range x {
			checkStrict(t, path+"[]", c)
			_ = i
		}
	}
}

func TestProposalSchemasAreStrict(t *testing.T) {
	for name, raw := range map[string]json.RawMessage{"swap": SwapSchema(), "split": SplitSchema()} {
		var v any
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		checkStrict(t, name, v)
	}
	if !strings.Contains(string(SwapSchema()), `"catalogUuid"`) || !strings.Contains(string(SplitSchema()), `"restWeekdays"`) {
		t.Fatal("schema misses fields")
	}
}

// ---- validation --------------------------------------------------------------

func item(uuid, name, group, modality string, archived bool) store.CatalogItem {
	return store.CatalogItem{UUID: uuid, Name: name, Equipment: "barbell", Type: "compound", Modality: modality, Archived: archived,
		MuscleGroups: []ingest.MuscleGroup{{MuscleGroup: group, CountingFactor: 1}}}
}

func unit(ordinal int, label string, uuids ...string) ingest.Unit {
	u := ingest.Unit{Ordinal: ordinal, Label: label}
	for i, x := range uuids {
		u.Exercises = append(u.Exercises, ingest.UnitExercise{ExerciseUUID: x, Order: i})
	}
	return u
}

func testFacts(days *int) *ProposalFacts {
	f := &ProposalFacts{Hash: "h", Catalog: map[string]store.CatalogItem{}, ByName: map[string]string{}, DaysPerWeek: days}
	for _, it := range []store.CatalogItem{
		item("ex-bench", "Supino reto com barra", "chest", "musculacao", false),
		item("ex-incl", "Supino inclinado com halteres", "chest", "musculacao", false),
		item("ex-fly", "Crucifixo na máquina", "chest", "musculacao", false),
		item("ex-squat", "Agachamento livre", "legs", "musculacao", false),
		item("ex-old", "Supino antigo", "chest", "musculacao", true),
		item("ex-run", "Corrida leve", "cardio", "corrida", false),
	} {
		f.Catalog[it.UUID] = it
		f.ByName[nameKey(it.Name)] = it.UUID
	}
	f.Splits = []ingest.Split{{UUID: "sp-1", Name: "ABC", Mode: "cyclic", Modality: "musculacao", RestWeekdays: []int{0, 6}, Units: []ingest.Unit{
		unit(0, "A", "ex-bench", "ex-squat"), unit(1, "B", "ex-incl"),
	}}}
	return f
}

func ptr[T any](v T) *T { return &v }

const okTarget = `{"sets":3,"repsMin":8,"repsMax":12,"weightKg":null,"rir":2,"toFailure":false}`

func swapJSON(with, rationale string) string {
	return `{"replace":{"splitUuid":"sp-1","unitOrdinal":0,"exerciseUuid":"ex-bench"},"with":` + with + `,"target":` + okTarget + `,"rationale":"` + rationale + `"}`
}

var swapReq = SwapRequest{ExerciseUUID: "ex-bench", SplitUUID: "sp-1", UnitOrdinal: 0}

func hasProblem(problems []string, part string) bool {
	for _, p := range problems {
		if strings.Contains(p, part) {
			return true
		}
	}
	return false
}

func TestValidateSwap(t *testing.T) {
	f := testFacts(nil)
	newEx := func(name, extra string) string {
		return `{"new":{"name":"` + name + `","muscleGroups":[{"group":"chest","factor":1},{"group":"triceps","factor":0.5}],"equipment":"machine","type":"compound","howTo":"Empurre."` + extra + `}}`
	}
	p, errs := ValidateSwap(swapJSON(`{"catalogUuid":"ex-fly"}`, "Mais estável para o ombro."), f, swapReq)
	if len(errs) != 0 || p.With.CatalogUUID == nil || *p.With.CatalogUUID != "ex-fly" {
		t.Fatalf("catalog ref: %v", errs)
	}
	p, errs = ValidateSwap(swapJSON(newEx("Supino na máquina Hammer", ""), "Menos carga no ombro."), f, swapReq)
	if len(errs) != 0 || p.With.New == nil || p.With.New.Name != "Supino na máquina Hammer" {
		t.Fatalf("new exercise: %v", errs)
	}
	// a name the catalog has (other case, no accents, extra spaces) becomes that exercise
	p, errs = ValidateSwap(swapJSON(newEx("  CRUCIFIXO  na Maquina ", ""), "Ok."), f, swapReq)
	if len(errs) != 0 || p.With.New != nil || p.With.CatalogUUID == nil || *p.With.CatalogUUID != "ex-fly" {
		t.Fatalf("duplicate name: %+v %v", p.With, errs)
	}

	cases := []struct{ name, content, want string }{
		{"not json", `oi`, "schema"},
		{"unknown field", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"rationale"`, `"extra":1,"rationale"`, 1), "schema"},
		{"replace differs", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"unitOrdinal":0`, `"unitOrdinal":1`, 1), "replace"},
		{"archived", swapJSON(`{"catalogUuid":"ex-old"}`, "x"), "catálogo de musculação ativo"},
		{"other modality", swapJSON(`{"catalogUuid":"ex-run"}`, "x"), "catálogo de musculação ativo"},
		{"unknown", swapJSON(`{"catalogUuid":"nope"}`, "x"), "catálogo de musculação ativo"},
		{"same exercise", swapJSON(`{"catalogUuid":"ex-bench"}`, "x"), "mesmo"},
		{"in the unit", swapJSON(`{"catalogUuid":"ex-squat"}`, "x"), "mesmo"},
		{"both refs", swapJSON(`{"catalogUuid":"ex-fly","new":{"name":"Outro exercício","muscleGroups":[{"group":"chest","factor":1}],"equipment":"other","type":"compound","howTo":""}}`, "x"), "não os dois"},
		{"no ref", swapJSON(`{}`, "x"), "falta catalogUuid ou new"},
		{"short name", swapJSON(newEx("Ab", ""), "x"), "3 a 60"},
		{"bad group", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"chest"`, `"peito"`, 1), "x"), "group inválido"},
		{"bad factor", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"factor":0.5`, `"factor":0.7`, 1), "x"), "factor"},
		{"no primary", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"factor":1`, `"factor":0.5`, 1), "x"), "principal"},
		{"bad equipment", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"machine"`, `"robot"`, 1), "x"), "equipment"},
		{"long howto", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"Empurre."`, `"`+strings.Repeat("a", 401)+`"`, 1), "x"), "howTo"},
		{"deload", swapJSON(`{"catalogUuid":"ex-fly"}`, "Faça uma SEMANA LEVE antes."), "deload"},
		{"descarga", swapJSON(`{"catalogUuid":"ex-fly"}`, "Semana de descarga."), "deload"},
		{"deload in howTo", swapJSON(strings.Replace(newEx("Novo exercício", ""), `"Empurre."`, `"Faça deload."`, 1), "x"), "deload"},
		{"split change", swapJSON(`{"catalogUuid":"ex-fly"}`, "Melhor trocar de split."), "split"},
		{"empty rationale", swapJSON(`{"catalogUuid":"ex-fly"}`, ""), "rationale"},
		{"long rationale", swapJSON(`{"catalogUuid":"ex-fly"}`, strings.Repeat("a", 501)), "rationale"},
		{"sets", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"sets":3`, `"sets":11`, 1), "sets"},
		{"reps order", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"repsMin":8`, `"repsMin":13`, 1), "repsMin"},
		{"reps range", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"repsMax":12`, `"repsMax":31`, 1), "entre 1 e 30"},
		{"negative weight", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"weightKg":null`, `"weightKg":-1`, 1), "weightKg"},
		{"rir", strings.Replace(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"), `"rir":2`, `"rir":6`, 1), "rir"},
	}
	for _, c := range cases {
		if _, errs := ValidateSwap(c.content, f, swapReq); len(errs) == 0 || !hasProblem(errs, c.want) {
			t.Errorf("%s: want a problem with %q, got %v", c.name, c.want, errs)
		}
	}
}

func splitUnit(ordinal int, label string, refs ...string) string {
	var ex []string
	for _, r := range refs {
		ex = append(ex, `{"ref":{"catalogUuid":"`+r+`"},"target":`+okTarget+`}`)
	}
	return `{"ordinal":` + itoa(ordinal) + `,"label":"` + label + `","exercises":[` + strings.Join(ex, ",") + `]}`
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func splitJSON(mode string, rest string, units ...string) string {
	return `{"replaceSplitUuid":"sp-1","name":"Novo ABC","mode":"` + mode + `","restWeekdays":` + rest + `,"units":[` + strings.Join(units, ",") + `],"rationale":"Mais dias.","changes":["Adiciona um dia."]}`
}

var splitReq = SplitRequest{ReplaceSplitUUID: ptr("sp-1"), KeepExerciseUUIDs: []string{}}

func TestValidateSplit(t *testing.T) {
	f := testFacts(ptr(3))
	three := func(mode, rest string) string {
		return splitJSON(mode, rest, splitUnit(2, "C", "ex-fly"), splitUnit(0, "A", "ex-bench"), splitUnit(1, "B", "ex-squat"))
	}
	p, errs := ValidateSplit(three("cyclic", "[0,3,6,5]"), f, splitReq)
	if len(errs) != 0 || len(p.Units) != 3 || p.Units[0].Label != "A" || p.Units[2].Label != "C" {
		t.Fatalf("cyclic: %v %+v", errs, p.Units)
	}
	if _, errs = ValidateSplit(splitJSON("weekly", "[]", splitUnit(1, "A", "ex-bench"), splitUnit(3, "B", "ex-squat"), splitUnit(5, "C", "ex-fly")), f, splitReq); len(errs) != 0 {
		t.Fatalf("weekly: %v", errs)
	}
	// "novo split" is the whole point of a split proposal
	if _, errs = ValidateSplit(strings.Replace(three("cyclic", "[0,3,6,5]"), `Mais dias.`, `Um novo split com mais dias.`, 1), f, splitReq); len(errs) != 0 {
		t.Fatalf("split wording rejected: %v", errs)
	}
	// new exercises are validated and duplicates of the catalog become references
	withNew := strings.Replace(three("cyclic", "[0,3,6,5]"), `{"catalogUuid":"ex-fly"}`, `{"new":{"name":"AGACHAMENTO LIVRE","muscleGroups":[{"group":"legs","factor":1}],"equipment":"barbell","type":"compound","howTo":""}}`, 1)
	if p, errs = ValidateSplit(withNew, f, splitReq); len(errs) != 0 || p.Units[2].Exercises[0].Ref.CatalogUUID == nil || *p.Units[2].Exercises[0].Ref.CatalogUUID != "ex-squat" {
		t.Fatalf("dup new: %v", errs)
	}

	u3 := []string{splitUnit(0, "A", "ex-bench"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")}
	bad := []struct{ name, content, want string }{
		{"replace differs", strings.Replace(three("cyclic", "[0,3,6,5]"), `"sp-1"`, `"sp-9"`, 1), "replaceSplitUuid"},
		{"null replace", strings.Replace(three("cyclic", "[0,3,6,5]"), `"replaceSplitUuid":"sp-1"`, `"replaceSplitUuid":null`, 1), "replaceSplitUuid"},
		{"bad mode", three("mensal", "[]"), "mode"},
		{"weekly with rest", splitJSON("weekly", "[0]", u3...), "vazio"},
		{"weekly ordinal 7", splitJSON("weekly", "[]", splitUnit(1, "A", "ex-bench"), splitUnit(3, "B", "ex-squat"), splitUnit(7, "C", "ex-fly")), "0 a 6"},
		{"weekly count", splitJSON("weekly", "[]", splitUnit(1, "A", "ex-bench"), splitUnit(3, "B", "ex-squat")), "3 unidades"},
		{"cyclic gap", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-bench"), splitUnit(1, "B", "ex-squat"), splitUnit(3, "C", "ex-fly")), "sem buracos"},
		{"dup ordinal", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-bench"), splitUnit(0, "B", "ex-squat"), splitUnit(1, "C", "ex-fly")), "repetido"},
		{"cyclic rest vs days", three("cyclic", "[0,6]"), "restWeekdays"},
		{"cyclic more units than days", splitJSON("cyclic", "[0,3,6,5]", append(u3, splitUnit(3, "D", "ex-incl"))...), "no máximo 3"},
		{"rest dup", three("cyclic", "[0,0,6,5]"), "restWeekdays"},
		{"rest range", three("cyclic", "[0,3,6,7]"), "restWeekdays"},
		{"no units", splitJSON("cyclic", "[0,3,6,5]"), "1 a 7"},
		{"empty unit", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")), "1 a 10"},
		{"repeat in unit", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-bench", "ex-bench"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")), "repetido"},
		{"eleven exercises", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-bench", "ex-squat", "ex-incl", "ex-fly", "ex-bench2", "a", "b", "c", "d", "e", "f"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")), "1 a 10"},
		{"archived", splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-old"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")), "catálogo de musculação ativo"},
		{"deload in rationale", strings.Replace(three("cyclic", "[0,3,6,5]"), `Mais dias.`, `Inclui uma semana leve.`, 1), "deload"},
		{"deload in change", strings.Replace(three("cyclic", "[0,3,6,5]"), `Adiciona um dia.`, `Deload na quarta semana.`, 1), "deload"},
		{"no changes", strings.Replace(three("cyclic", "[0,3,6,5]"), `["Adiciona um dia."]`, `[]`, 1), "changes"},
		{"long rationale", strings.Replace(three("cyclic", "[0,3,6,5]"), `Mais dias.`, strings.Repeat("a", 601), 1), "rationale"},
		{"empty name", strings.Replace(three("cyclic", "[0,3,6,5]"), `Novo ABC`, ``, 1), "name"},
		{"target", strings.Replace(three("cyclic", "[0,3,6,5]"), `"sets":3`, `"sets":0`, 1), "sets"},
	}
	for _, c := range bad {
		if _, errs := ValidateSplit(c.content, f, splitReq); len(errs) == 0 || !hasProblem(errs, c.want) {
			t.Errorf("%s: want a problem with %q, got %v", c.name, c.want, errs)
		}
	}

	// keepExerciseUuids must come back as references
	keep := SplitRequest{ReplaceSplitUUID: ptr("sp-1"), KeepExerciseUUIDs: []string{"ex-incl"}}
	if _, errs := ValidateSplit(three("cyclic", "[0,3,6,5]"), f, keep); !hasProblem(errs, "keepExerciseUuids") {
		t.Fatalf("keep: %v", errs)
	}
	withKeep := strings.Replace(three("cyclic", "[0,3,6,5]"), `"ex-fly"`, `"ex-incl"`, 1)
	if _, errs := ValidateSplit(withKeep, f, keep); len(errs) != 0 {
		t.Fatalf("keep kept: %v", errs)
	}

	// without daysPerWeek: 1 to 7 units, cyclic no more than the training days
	free := testFacts(nil)
	if _, errs := ValidateSplit(three("cyclic", "[0,3,6,5]"), free, splitReq); len(errs) != 0 {
		t.Fatalf("free cyclic: %v", errs)
	}
	if _, errs := ValidateSplit(three("cyclic", "[0,1,2,3,4,5]"), free, splitReq); !hasProblem(errs, "mais unidades") {
		t.Fatalf("free cyclic too many: %v", errs)
	}
	// no split to replace: the answer must say null
	none := SplitRequest{KeepExerciseUUIDs: []string{}}
	if _, errs := ValidateSplit(strings.Replace(three("cyclic", "[0,3,6,5]"), `"replaceSplitUuid":"sp-1"`, `"replaceSplitUuid":null`, 1), f, none); len(errs) != 0 {
		t.Fatalf("null replace: %v", errs)
	}
}

func TestStillValid(t *testing.T) {
	f := testFacts(nil)
	swap := []byte(swapJSON(`{"catalogUuid":"ex-fly"}`, "x"))
	if !f.StillValid("swap", swap) {
		t.Fatal("a fresh swap must be valid")
	}
	f.Catalog["ex-fly"] = item("ex-fly", "Crucifixo na máquina", "chest", "musculacao", true)
	if f.StillValid("swap", swap) {
		t.Fatal("an archived replacement invalidates the swap")
	}
	f = testFacts(nil)
	f.Splits[0].Units[0].Exercises = f.Splits[0].Units[0].Exercises[1:] // the replaced exercise left the unit
	if f.StillValid("swap", swap) {
		t.Fatal("a vanished exercise invalidates the swap")
	}
	f = testFacts(nil)
	split := []byte(splitJSON("cyclic", "[0,3,6,5]", splitUnit(0, "A", "ex-bench"), splitUnit(1, "B", "ex-squat"), splitUnit(2, "C", "ex-fly")))
	if !f.StillValid("split", split) {
		t.Fatal("a fresh split must be valid")
	}
	f.Splits = nil
	if f.StillValid("split", split) {
		t.Fatal("a split that replaced a vanished split is not valid")
	}
	if f.StillValid("other", split) || f.StillValid("split", []byte(`oi`)) {
		t.Fatal("unknown kind or payload")
	}
}

// ---- service -------------------------------------------------------------------

const (
	splitTemplate = `{"uuid":"sp-1","name":"ABC","mode":"cyclic","modality":"musculacao","anchor_date":null,"rest_weekdays":[0,6],"order":0,"units":[%s]}`
	unitTemplate  = `{"ordinal":%d,"label":%q,"exercises":[%s]}`
)

func exerciseJSON(uuid, name, group, modality string, archived int) string {
	s := strings.Replace(benchEx, `"ex-bench"`, `"`+uuid+`"`, 1)
	s = strings.Replace(s, "Supino reto com barra", name, 1)
	s = strings.Replace(s, `"chest"`, `"`+group+`"`, 1)
	s = strings.Replace(s, `"modality":"musculacao"`, `"modality":"`+modality+`"`, 1)
	return strings.Replace(s, `"is_archived":0`, `"is_archived":`+itoa(archived), 1)
}

func splitWith(t *testing.T, extraInUnit1 string) ingest.Split {
	t.Helper()
	ue := func(u string, order int) string {
		return `{"exercise_uuid":"` + u + `","order":` + itoa(order) + `,"target_sets":3,"target_reps":8,"target_reps_max":10,"target_weight_kg":80}`
	}
	u1 := ue("ex-incl", 0)
	if extraInUnit1 != "" {
		u1 += "," + ue(extraInUnit1, 1)
	}
	raw := `{"uuid":"sp-1","name":"ABC","mode":"cyclic","modality":"musculacao","anchor_date":null,"rest_weekdays":[0,6],"order":0,"units":[` +
		`{"ordinal":0,"label":"A","exercises":[` + ue("ex-bench", 0) + `,` + ue("ex-squat", 1) + `]},{"ordinal":1,"label":"B","exercises":[` + u1 + `]}]}`
	var sp ingest.Split
	if err := json.Unmarshal([]byte(raw), &sp); err != nil {
		t.Fatal(err)
	}
	if err := ingest.NormalizeSplit(&sp); err != nil {
		t.Fatal(err)
	}
	return sp
}

// seedRoutine mirrors a catalog and one split, and sets days per week = 3.
func (e *env) seedRoutine() {
	e.t.Helper()
	ctx := context.Background()
	var list []ingest.Exercise
	for _, raw := range []string{
		exerciseJSON("ex-bench", "Supino reto com barra", "chest", "musculacao", 0),
		exerciseJSON("ex-incl", "Supino inclinado com halteres", "chest", "musculacao", 0),
		exerciseJSON("ex-fly", "Crucifixo na máquina", "chest", "musculacao", 0),
		exerciseJSON("ex-old", "Supino antigo", "chest", "musculacao", 1),
		exerciseJSON("ex-run", "Corrida leve", "chest", "corrida", 0),
		exerciseJSON("ex-squat", "Agachamento livre", "legs", "musculacao", 0),
	} {
		var x ingest.Exercise
		if err := json.Unmarshal([]byte(raw), &x); err != nil {
			e.t.Fatal(err)
		}
		if err := ingest.NormalizeExercise(&x); err != nil {
			e.t.Fatal(err)
		}
		list = append(list, x)
	}
	if err := e.st.PutCatalog(ctx, user, list, t0); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.PutRoutine(ctx, user, []ingest.Split{splitWith(e.t, "")}, t0); err != nil {
		e.t.Fatal(err)
	}
	st, _ := e.st.GetSettings(ctx, user)
	st.DaysPerWeek = ptr(3)
	if err := e.st.PutSettings(ctx, user, st, t0); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) swapJob(req SwapRequest) (string, store.Job) {
	e.t.Helper()
	b, _ := json.Marshal(req)
	det := detection(detect.StateStalled, 80)
	a, _, err := e.st.CreateProposalAnalysis(context.Background(), user, "propose_swap", &req.ExerciseUUID, b, det, detect.RulesVersion, func(json.RawMessage) bool { return false }, t0)
	if err != nil {
		e.t.Fatal(err)
	}
	return a.ID, e.claim()
}

func (e *env) splitJob(req SplitRequest) (string, store.Job) {
	e.t.Helper()
	b, _ := json.Marshal(req)
	a, _, err := e.st.CreateProposalAnalysis(context.Background(), user, "propose_split", nil, b, []byte(`{"rulesVersion":1,"exercises":[]}`), detect.RulesVersion, func(json.RawMessage) bool { return false }, t0)
	if err != nil {
		e.t.Fatal(err)
	}
	return a.ID, e.claim()
}

func (e *env) proposals(status string) []store.ProposalRow {
	e.t.Helper()
	rows, err := e.st.ListProposals(context.Background(), user, status)
	if err != nil {
		e.t.Fatal(err)
	}
	return rows
}

func TestSwapProposalDone(t *testing.T) {
	e := newEnv(t, nil) // the default fake generator
	e.ready()
	e.seedRoutine()
	id, job := e.swapJob(swapReq)
	if job.Kind != "propose_swap" || job.Priority != 1 {
		t.Fatalf("job = %+v", job)
	}
	if err := e.svc.Handle(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	a := e.get(id)
	if a.Status != "done" || a.Model == nil {
		t.Fatalf("%+v", a)
	}
	props := e.proposals("pending")
	hash, _ := e.st.RoutineHash(context.Background(), user)
	if len(props) != 1 || props[0].Kind != "swap" || props[0].AnalysisID != id || props[0].RoutineHash != hash {
		t.Fatalf("%+v", props)
	}
	var got SwapProposal
	if err := json.Unmarshal(props[0].Payload, &got); err != nil || got.Replace.ExerciseUUID != "ex-bench" || got.With.CatalogUUID == nil {
		t.Fatalf("%s %v", props[0].Payload, err)
	}
	if !reflect.DeepEqual(a.Response, props[0].Payload) {
		t.Fatalf("response %s != payload %s", a.Response, props[0].Payload)
	}
	// request keeps what was asked and gets the call parameters
	for _, want := range []string{`"exerciseUuid":"ex-bench"`, `"promptVersion":"v1"`, `"schema":"swap_proposal"`, `"maxTokens":800`} {
		if !strings.Contains(string(a.Request), want) {
			t.Fatalf("request_json %s misses %s", a.Request, want)
		}
	}
	calls := e.prov.Calls()
	if len(calls) != 1 || calls[0].Req.SchemaName != "swap_proposal" || calls[0].Req.MaxTokens != 800 {
		t.Fatalf("calls = %+v", calls)
	}
	if !strings.Contains(calls[0].Req.Messages[0].Content, "Nunca sugira deload") && !strings.Contains(strings.ToLower(calls[0].Req.Messages[0].Content), "deload") {
		t.Fatal("the system prompt must forbid deload")
	}
	// the catalog sent: same muscle groups only, no archived, no other modality,
	// not the replaced exercise nor one already in its unit
	var c ProposalContext
	if err := json.Unmarshal(a.Context, &c); err != nil {
		t.Fatal(err)
	}
	var uuids []string
	for _, it := range c.Catalog {
		uuids = append(uuids, it.UUID)
	}
	sort.Strings(uuids)
	if !reflect.DeepEqual(uuids, []string{"ex-fly", "ex-incl"}) {
		t.Fatalf("catalog = %v", uuids)
	}
	if len(c.Routine) != 1 || c.Routine[0].UUID != "sp-1" || c.Athlete.DaysPerWeek == nil {
		t.Fatalf("%+v", c)
	}
	// the request is in the context, data only
	if !strings.Contains(string(a.Context), `"request":{"exerciseUuid":"ex-bench"`) {
		t.Fatalf("context: %s", a.Context)
	}
}

func TestSplitProposalDone(t *testing.T) {
	e := newEnv(t, nil)
	e.ready()
	e.seedRoutine()
	id, job := e.splitJob(SplitRequest{ReplaceSplitUUID: ptr("sp-1"), Reason: "quero mais um dia", KeepExerciseUUIDs: []string{"ex-squat"}})
	if err := e.svc.Handle(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	a := e.get(id)
	if a.Status != "done" {
		t.Fatalf("%+v", a)
	}
	props := e.proposals("pending")
	if len(props) != 1 || props[0].Kind != "split" {
		t.Fatalf("%+v", props)
	}
	f, err := LoadProposalFacts(context.Background(), e.st, user)
	if err != nil {
		t.Fatal(err)
	}
	if _, errs := ValidateSplit(string(props[0].Payload), f, SplitRequest{ReplaceSplitUUID: ptr("sp-1"), KeepExerciseUUIDs: []string{"ex-squat"}}); len(errs) != 0 {
		t.Fatalf("stored payload does not revalidate: %v\n%s", errs, props[0].Payload)
	}
	calls := e.prov.Calls()
	if len(calls) != 1 || calls[0].Req.SchemaName != "split_proposal" || calls[0].Req.MaxTokens != 3000 {
		t.Fatalf("calls = %+v", calls)
	}
	var c ProposalContext
	if err := json.Unmarshal(a.Context, &c); err != nil {
		t.Fatal(err)
	}
	have := map[string]bool{}
	for _, it := range c.Catalog {
		have[it.UUID] = true
	}
	if !have["ex-squat"] || !have["ex-fly"] || have["ex-old"] || have["ex-run"] {
		t.Fatalf("catalog = %v", have)
	}
	if !strings.Contains(string(a.Context), "quero mais um dia") {
		t.Fatal("the reason must reach the model, as data")
	}
	// never a split-change signal in the prompts of the other use cases
	if strings.Contains(systemPrompt("session"), "split") && !strings.Contains(systemPrompt("session"), "Nunca sugira trocar de split") {
		t.Fatal("session prompt must keep the no-split rule")
	}
}

func TestProposalCorrectionThenDone(t *testing.T) {
	bad := swapJSON(`{"catalogUuid":"ex-fly"}`, "Faça uma semana leve.")
	good := swapJSON(`{"catalogUuid":"ex-fly"}`, "Mais estável.")
	e := newEnv(t, func(n int, key string, r llm.Request) (llm.Response, error) {
		if n == 1 {
			return ok(bad), nil
		}
		return ok(good), nil
	})
	e.ready()
	e.seedRoutine()
	id, job := e.swapJob(swapReq)
	if err := e.svc.Handle(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	calls := e.prov.Calls()
	if e.get(id).Status != "done" || len(calls) != 2 || len(e.proposals("pending")) != 1 {
		t.Fatalf("%+v calls=%d", e.get(id), len(calls))
	}
	last := calls[1].Req.Messages[len(calls[1].Req.Messages)-1].Content
	if !strings.Contains(last, "deload") {
		t.Fatalf("the correction must name the problem: %s", last)
	}
	if strings.Contains(last, "semana leve") {
		t.Fatal("the correction must not repeat the model's text")
	}
}

func TestProposalInvalidTwiceFails(t *testing.T) {
	bad := swapJSON(`{"catalogUuid":"ex-fly"}`, "Semana de descarga.")
	e := newEnv(t, func(n int, key string, r llm.Request) (llm.Response, error) { return ok(bad), nil })
	e.ready()
	e.seedRoutine()
	id, job := e.swapJob(swapReq)
	if err := e.svc.Handle(context.Background(), job); err == nil {
		t.Fatal("want a permanent error")
	}
	a := e.get(id)
	if a.Status != "failed" || a.ErrorCode == nil || *a.ErrorCode != CodeInvalidOutput || len(e.prov.Calls()) != 2 || len(e.proposals("pending")) != 0 {
		t.Fatalf("%+v calls=%d", a, len(e.prov.Calls()))
	}
}

func TestProposalRoutineChangedDuringCallIsStale(t *testing.T) {
	e := newEnv(t, nil)
	e.prov.Handler = func(n int, key string, r llm.Request) (llm.Response, error) {
		// the person edits the routine while the model thinks
		if err := e.st.PutRoutine(context.Background(), user, []ingest.Split{splitWith(t, "ex-fly")}, t0); err != nil {
			t.Error(err)
		}
		c, err := fake.Generate(r)
		if err != nil {
			t.Error(err)
		}
		return ok(c), nil
	}
	e.ready()
	e.seedRoutine()
	id, job := e.swapJob(swapReq)
	if err := e.svc.Handle(context.Background(), job); err != nil {
		t.Fatal(err) // stale closes the analysis; the job itself is done
	}
	a := e.get(id)
	if a.Status != "failed" || *a.ErrorCode != CodeStale || a.ErrorMessage == nil || !strings.Contains(*a.ErrorMessage, "rotina") || len(e.proposals("pending")) != 0 {
		t.Fatalf("%+v", a)
	}
	if a.PromptTokens == nil {
		t.Fatal("the model call was paid for: keep its usage")
	}
}

func TestProposalWhoseItemVanishedNeverCallsTheModel(t *testing.T) {
	e := newEnv(t, nil)
	e.ready()
	e.seedRoutine()
	id, job := e.swapJob(swapReq)
	if err := e.st.PutRoutine(context.Background(), user, nil, t0); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.Handle(context.Background(), job); err != nil {
		t.Fatal(err) // stale closes the analysis; the job itself is done
	}
	if a := e.get(id); a.Status != "failed" || *a.ErrorCode != CodeStale || len(e.prov.Calls()) != 0 {
		t.Fatalf("%+v calls=%d", a, len(e.prov.Calls()))
	}
}

func TestProposalWaitsForKeyAndSpendsQuotaOnce(t *testing.T) {
	e := newEnv(t, nil)
	e.seedRoutine()
	// no key, no model: the analysis waits and costs nothing
	a, _, err := e.st.CreateProposalAnalysis(context.Background(), user, "propose_split", nil, []byte(`{"replaceSplitUuid":"sp-1","keepExerciseUuids":[]}`), []byte(`{"rulesVersion":1,"exercises":[]}`), detect.RulesVersion, func(json.RawMessage) bool { return false }, t0)
	if err != nil || a.Status != "needs_key" && a.Status != "needs_model" {
		t.Fatalf("%+v %v", a, err)
	}
	if len(e.prov.Calls()) != 0 {
		t.Fatal("no call without a key")
	}
	e.ready()
	n, err := e.st.ResumePending(context.Background(), user, t0)
	if err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	job := e.claim()
	if job.Kind != "propose_split" {
		t.Fatalf("%+v", job)
	}
	if err := e.svc.Handle(context.Background(), job); err != nil || e.get(a.ID).Status != "done" {
		t.Fatalf("%v %+v", err, e.get(a.ID))
	}
}

func TestProposalHourlyLimit(t *testing.T) {
	e := newEnv(t, nil)
	e.ready()
	e.seedRoutine()
	e.lim = jobs.NewUserLimiter(1)
	e.svc.Limiter = e.lim
	id1, j1 := e.swapJob(swapReq)
	if err := e.svc.Handle(context.Background(), j1); err != nil || e.get(id1).Status != "done" {
		t.Fatalf("%v %+v", err, e.get(id1))
	}
	if err := e.st.FinishJob(context.Background(), j1, t0); err != nil {
		t.Fatal(err)
	}
	id2, j2 := e.splitJob(SplitRequest{ReplaceSplitUUID: ptr("sp-1"), KeepExerciseUUIDs: []string{}})
	if err := e.svc.Handle(context.Background(), j2); err == nil {
		t.Fatal("expected a permanent error")
	}
	if a := e.get(id2); a.Status != "failed" || *a.ErrorCode != CodeRateLimited || len(e.prov.Calls()) != 1 {
		t.Fatalf("%+v calls=%d", a, len(e.prov.Calls()))
	}
}

func TestRequestWithMetaKeepsTheRequest(t *testing.T) {
	got := requestWithMeta(json.RawMessage(`{"exerciseUuid":"x","model":"old"}`), map[string]any{"model": "m", "schema": "s"})
	var m map[string]any
	if err := json.Unmarshal(got, &m); err != nil || m["exerciseUuid"] != "x" || m["model"] != "m" || m["schema"] != "s" {
		t.Fatalf("%s %v", got, err)
	}
	if string(requestWithMeta(nil, map[string]any{"a": 1})) != `{"a":1}` {
		t.Fatal("no request")
	}
}
