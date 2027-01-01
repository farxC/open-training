package coach

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/farxC/open-training/server/internal/ingest"
	"github.com/farxC/open-training/server/internal/store"
)

// Schema names, token caps and limits of the proposal use cases (design §12,
// §13).
const (
	schemaSwap       = "swap_proposal"
	schemaSplit      = "split_proposal"
	maxTokensSwap    = 800
	maxTokensSplit   = 3000
	maxReasonRunes   = 280
	swapCatalogCap   = 150
	splitCatalogCap  = 250
	maxNewExercises  = 10
	maxUnitExercises = 10
	maxHowTo         = 400
	maxRationaleSwap = 500
	maxRationaleSpl  = 600
)

// SwapRequest is what the person asked for in POST /v1/coach/propose-swap. It
// is stored as the analysis' request_json and echoed to the model.
type SwapRequest struct {
	ExerciseUUID string `json:"exerciseUuid"`
	SplitUUID    string `json:"splitUuid"`
	UnitOrdinal  int    `json:"unitOrdinal"`
	Reason       string `json:"reason,omitempty"`
}

// SplitRequest is what the person asked for in POST /v1/coach/propose-split.
// ReplaceSplitUUID is already resolved: null only when the routine has no
// split to replace.
type SplitRequest struct {
	ReplaceSplitUUID  *string  `json:"replaceSplitUuid"`
	Reason            string   `json:"reason,omitempty"`
	KeepExerciseUUIDs []string `json:"keepExerciseUuids"`
}

// Target is the goal of the first session of a proposed exercise.
type Target struct {
	Sets      int      `json:"sets"`
	RepsMin   int      `json:"repsMin"`
	RepsMax   int      `json:"repsMax"`
	WeightKg  *float64 `json:"weightKg"`
	RIR       *int     `json:"rir"`
	ToFailure bool     `json:"toFailure"`
}

type NewMuscle struct {
	Group  string  `json:"group"`
	Factor float64 `json:"factor"`
}

// NewExercise is an exercise that does not exist in the catalog yet.
type NewExercise struct {
	Name         string      `json:"name"`
	MuscleGroups []NewMuscle `json:"muscleGroups"`
	Equipment    string      `json:"equipment"`
	Type         string      `json:"type"`
	HowTo        string      `json:"howTo"`
}

// ExerciseRef is exactly one of catalogUuid or new.
type ExerciseRef struct {
	CatalogUUID *string      `json:"catalogUuid,omitempty"`
	New         *NewExercise `json:"new,omitempty"`
}

type SwapReplace struct {
	SplitUUID    string `json:"splitUuid"`
	UnitOrdinal  int    `json:"unitOrdinal"`
	ExerciseUUID string `json:"exerciseUuid"`
}

// SwapProposal is the model's answer for propose_swap.
type SwapProposal struct {
	Replace   SwapReplace `json:"replace"`
	With      ExerciseRef `json:"with"`
	Target    Target      `json:"target"`
	Rationale string      `json:"rationale"`
}

type SplitExercise struct {
	Ref    ExerciseRef `json:"ref"`
	Target Target      `json:"target"`
}

type SplitUnit struct {
	Ordinal   int             `json:"ordinal"`
	Label     string          `json:"label"`
	Exercises []SplitExercise `json:"exercises"`
}

// SplitProposal is the model's answer for propose_split.
type SplitProposal struct {
	ReplaceSplitUUID *string     `json:"replaceSplitUuid"`
	Name             string      `json:"name"`
	Mode             string      `json:"mode"`
	RestWeekdays     []int       `json:"restWeekdays"`
	Units            []SplitUnit `json:"units"`
	Rationale        string      `json:"rationale"`
	Changes          []string    `json:"changes"`
}

// ---- schemas -------------------------------------------------------------

func sObj(props map[string]any) map[string]any {
	req := make([]string, 0, len(props))
	for k := range props {
		req = append(req, k)
	}
	sort.Strings(req)
	return map[string]any{"type": "object", "properties": props, "required": req, "additionalProperties": false}
}

func sEnum(vals []string) map[string]any { return map[string]any{"type": "string", "enum": vals} }
func sArr(items any) map[string]any      { return map[string]any{"type": "array", "items": items} }
func sType(t ...string) map[string]any {
	if len(t) == 1 {
		return map[string]any{"type": t[0]}
	}
	return map[string]any{"type": t}
}

func targetSchema() map[string]any {
	return sObj(map[string]any{
		"sets": sType("integer"), "repsMin": sType("integer"), "repsMax": sType("integer"),
		"weightKg": sType("number", "null"), "rir": sType("integer", "null"), "toFailure": sType("boolean"),
	})
}

func refSchema() map[string]any {
	newEx := sObj(map[string]any{
		"name": sType("string"),
		"muscleGroups": sArr(sObj(map[string]any{
			"group": sEnum(MuscleGroups), "factor": map[string]any{"type": "number", "enum": []float64{0.5, 1}},
		})),
		"equipment": sEnum(Equipments), "type": sEnum(ExerciseTypes), "howTo": sType("string"),
	})
	return map[string]any{"anyOf": []any{
		sObj(map[string]any{"catalogUuid": sType("string")}),
		sObj(map[string]any{"new": newEx}),
	}}
}

func toSchema(m map[string]any) json.RawMessage {
	b, err := json.Marshal(m)
	if err != nil {
		panic("coach: schema: " + err.Error())
	}
	return b
}

// SwapSchema is the strict JSON schema of SwapProposal.
func SwapSchema() json.RawMessage {
	return toSchema(sObj(map[string]any{
		"replace": sObj(map[string]any{
			"splitUuid": sType("string"), "unitOrdinal": sType("integer"), "exerciseUuid": sType("string"),
		}),
		"with": refSchema(), "target": targetSchema(), "rationale": sType("string"),
	}))
}

// SplitSchema is the strict JSON schema of SplitProposal.
func SplitSchema() json.RawMessage {
	unit := sObj(map[string]any{
		"ordinal": sType("integer"), "label": sType("string"),
		"exercises": sArr(sObj(map[string]any{"ref": refSchema(), "target": targetSchema()})),
	})
	return toSchema(sObj(map[string]any{
		"replaceSplitUuid": sType("string", "null"), "name": sType("string"),
		"mode": sEnum([]string{"weekly", "cyclic"}), "restWeekdays": sArr(sType("integer")),
		"units": sArr(unit), "rationale": sType("string"), "changes": sArr(sType("string")),
	}))
}

// ---- facts ---------------------------------------------------------------

// ProposalFacts is what a proposal is checked against: the mirrored catalog
// and routine at the moment the context was built.
type ProposalFacts struct {
	// Hash is the routine hash read before the rest, so a change after it is
	// caught when the proposal is stored.
	Hash        string
	Catalog     map[string]store.CatalogItem
	ByName      map[string]string // normalized name -> uuid
	Splits      []ingest.Split    // not archived, by order then uuid
	DaysPerWeek *int
}

// LoadProposalFacts reads the mirror. The routine hash comes first: anything
// that changes afterwards makes the stored hash stale, never the reverse.
func LoadProposalFacts(ctx context.Context, st *store.Store, userID string) (*ProposalFacts, error) {
	h, err := st.RoutineHash(ctx, userID)
	if err != nil {
		return nil, err
	}
	items, err := st.CatalogList(ctx, userID)
	if err != nil {
		return nil, err
	}
	splits, err := st.Splits(ctx, userID)
	if err != nil {
		return nil, err
	}
	settings, err := st.GetSettings(ctx, userID)
	if err != nil {
		return nil, err
	}
	f := &ProposalFacts{Hash: h, Catalog: make(map[string]store.CatalogItem, len(items)), ByName: map[string]string{}, Splits: splits, DaysPerWeek: settings.DaysPerWeek}
	for _, it := range items {
		f.Catalog[it.UUID] = it
		k := nameKey(it.Name)
		if prev, dup := f.ByName[k]; !dup || (f.Catalog[prev].Archived && !it.Archived) {
			f.ByName[k] = it.UUID
		}
	}
	sort.SliceStable(f.Splits, func(i, j int) bool {
		if f.Splits[i].Order != f.Splits[j].Order {
			return f.Splits[i].Order < f.Splits[j].Order
		}
		return f.Splits[i].UUID < f.Splits[j].UUID
	})
	return f, nil
}

func nameKey(s string) string { return normalize(strings.Join(strings.Fields(s), " ")) }

// Eligible reports whether the catalog item can be proposed: it exists, is
// strength training and is not archived.
func (f *ProposalFacts) Eligible(uuid string) (store.CatalogItem, bool) {
	it, ok := f.Catalog[uuid]
	return it, ok && !it.Archived && it.Modality == "musculacao"
}

// Split returns a non-archived split of the mirror.
func (f *ProposalFacts) Split(uuid string) (ingest.Split, bool) {
	for _, s := range f.Splits {
		if s.UUID == uuid {
			return s, true
		}
	}
	return ingest.Split{}, false
}

func unitHas(sp ingest.Split, ordinal int, exerciseUUID string) (ingest.Unit, bool) {
	for _, u := range sp.Units {
		if u.Ordinal != ordinal {
			continue
		}
		for _, e := range u.Exercises {
			if e.ExerciseUUID == exerciseUUID {
				return u, true
			}
		}
		return u, false
	}
	return ingest.Unit{}, false
}

// SwapRequestOK tells whether the swap still points at something that exists.
func (f *ProposalFacts) SwapRequestOK(r SwapRequest) bool {
	sp, ok := f.Split(r.SplitUUID)
	if !ok {
		return false
	}
	_, has := unitHas(sp, r.UnitOrdinal, r.ExerciseUUID)
	return has
}

// SplitRequestOK tells whether the split request still points at things that exist.
func (f *ProposalFacts) SplitRequestOK(r SplitRequest) bool {
	if r.ReplaceSplitUUID != nil {
		if _, ok := f.Split(*r.ReplaceSplitUUID); !ok {
			return false
		}
	}
	for _, u := range r.KeepExerciseUUIDs {
		if _, ok := f.Eligible(u); !ok {
			return false
		}
	}
	return true
}

// StillValid tells whether a stored, pending proposal still points at items
// that exist: the split and exercise of a swap, the replaced split of a split
// proposal, and every catalog exercise it uses.
func (f *ProposalFacts) StillValid(kind string, payload json.RawMessage) bool {
	switch kind {
	case "swap":
		var p SwapProposal
		if json.Unmarshal(payload, &p) != nil {
			return false
		}
		if !f.SwapRequestOK(SwapRequest{SplitUUID: p.Replace.SplitUUID, UnitOrdinal: p.Replace.UnitOrdinal, ExerciseUUID: p.Replace.ExerciseUUID}) {
			return false
		}
		return f.refOK(p.With)
	case "split":
		var p SplitProposal
		if json.Unmarshal(payload, &p) != nil {
			return false
		}
		if p.ReplaceSplitUUID != nil {
			if _, ok := f.Split(*p.ReplaceSplitUUID); !ok {
				return false
			}
		}
		for _, u := range p.Units {
			for _, e := range u.Exercises {
				if !f.refOK(e.Ref) {
					return false
				}
			}
		}
		return true
	}
	return false
}

func (f *ProposalFacts) refOK(r ExerciseRef) bool {
	if r.CatalogUUID == nil {
		return true
	}
	_, ok := f.Eligible(*r.CatalogUUID)
	return ok
}

// ---- context -------------------------------------------------------------

type CatalogCtx struct {
	UUID         string      `json:"uuid"`
	Name         string      `json:"name"`
	MuscleGroups []NewMuscle `json:"muscleGroups"`
	Equipment    string      `json:"equipment"`
	Type         string      `json:"type"`
	ParentUUID   *string     `json:"parentUuid,omitempty"`
}

type SplitCtx struct {
	UUID         string    `json:"uuid"`
	Name         string    `json:"name"`
	Mode         string    `json:"mode"`
	RestWeekdays []int     `json:"restWeekdays"`
	Units        []UnitCtx `json:"units"`
}

type UnitCtx struct {
	Ordinal   int               `json:"ordinal"`
	Label     string            `json:"label"`
	Exercises []UnitExerciseCtx `json:"exercises"`
}

type UnitExerciseCtx struct {
	UUID     string   `json:"uuid"`
	Name     string   `json:"name"`
	Sets     *int     `json:"sets,omitempty"`
	Reps     *int     `json:"reps,omitempty"`
	RepsMax  *int     `json:"repsMax,omitempty"`
	WeightKg *float64 `json:"weightKg,omitempty"`
}

// ProposalContext is the JSON the model reads for a swap or split proposal.
type ProposalContext struct {
	Athlete         Athlete         `json:"athlete"`
	Request         any             `json:"request"`
	Detection       json.RawMessage `json:"detection"`
	Routine         []SplitCtx      `json:"routine"`
	ExerciseHistory []ExposureCtx   `json:"exerciseHistory,omitempty"`
	Catalog         []CatalogCtx    `json:"catalog"`
}

func (f *ProposalFacts) splitCtx(sp ingest.Split) SplitCtx {
	out := SplitCtx{UUID: sp.UUID, Name: sp.Name, Mode: sp.Mode, RestWeekdays: append([]int{}, sp.RestWeekdays...), Units: []UnitCtx{}}
	for _, u := range sp.Units {
		uc := UnitCtx{Ordinal: u.Ordinal, Label: u.Label, Exercises: []UnitExerciseCtx{}}
		for _, e := range u.Exercises {
			uc.Exercises = append(uc.Exercises, UnitExerciseCtx{
				UUID: e.ExerciseUUID, Name: f.Catalog[e.ExerciseUUID].Name, Sets: e.TargetSets, Reps: e.TargetReps, RepsMax: e.TargetRepsMax, WeightKg: e.TargetWeightKg,
			})
		}
		out.Units = append(out.Units, uc)
	}
	return out
}

func catalogCtx(it store.CatalogItem) CatalogCtx {
	c := CatalogCtx{UUID: it.UUID, Name: it.Name, Equipment: it.Equipment, Type: it.Type, ParentUUID: it.ParentUUID, MuscleGroups: []NewMuscle{}}
	for _, m := range it.MuscleGroups {
		c.MuscleGroups = append(c.MuscleGroups, NewMuscle{Group: m.MuscleGroup, Factor: m.CountingFactor})
	}
	return c
}

func finishProposalContext(c *ProposalContext) ([]byte, error) {
	for {
		b, err := marshalAny(c)
		if err != nil {
			return nil, err
		}
		est := estimateTokens(b)
		if est <= MaxContextTokens {
			return b, nil
		}
		switch {
		case len(c.ExerciseHistory) > 1:
			c.ExerciseHistory = c.ExerciseHistory[len(c.ExerciseHistory)/2:]
		case len(c.Catalog) > 20:
			c.Catalog = c.Catalog[:len(c.Catalog)*3/4]
		default:
			return b, nil
		}
	}
}

// Swap builds the context of a swap proposal: the split of the request, the
// history of the exercise and the catalog limited to its muscle groups.
func (b *Builder) Swap(ctx context.Context, userID string, req SwapRequest, detection json.RawMessage, f *ProposalFacts) ([]byte, error) {
	now := b.Now()
	athlete, _, err := b.athlete(ctx, userID, now)
	if err != nil {
		return nil, err
	}
	sp, ok := f.Split(req.SplitUUID)
	if !ok {
		return nil, store.ErrNotFound
	}
	unit, _ := unitHas(sp, req.UnitOrdinal, req.ExerciseUUID)
	inUnit := map[string]bool{}
	for _, e := range unit.Exercises {
		inUnit[e.ExerciseUUID] = true
	}
	groups := map[string]bool{}
	for _, m := range f.Catalog[req.ExerciseUUID].MuscleGroups {
		groups[m.MuscleGroup] = true
	}
	req.Reason = clip(req.Reason, maxReasonRunes)
	c := &ProposalContext{Athlete: athlete, Request: req, Detection: detection, Routine: []SplitCtx{f.splitCtx(sp)}, Catalog: []CatalogCtx{}}

	since := now.AddDate(0, 0, -42).UTC().Format("2006-01-02")
	rows, err := b.Store.Exposures(ctx, userID, req.ExerciseUUID, since)
	if err != nil {
		return nil, err
	}
	if len(rows) > historyExposures {
		rows = rows[len(rows)-historyExposures:]
	}
	for _, r := range rows {
		c.ExerciseHistory = append(c.ExerciseHistory, ExposureCtx{UUID: r.ExerciseUUID, Name: r.Name, Date: dayOf(r.Date), Sets: setsCtx(r.Sets)})
	}

	uuids := make([]string, 0, len(f.Catalog))
	for u := range f.Catalog {
		uuids = append(uuids, u)
	}
	sort.Slice(uuids, func(i, j int) bool {
		a, b := f.Catalog[uuids[i]], f.Catalog[uuids[j]]
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.UUID < b.UUID
	})
	for _, u := range uuids {
		it, ok := f.Eligible(u)
		if !ok || u == req.ExerciseUUID || inUnit[u] {
			continue
		}
		shares := false
		for _, m := range it.MuscleGroups {
			if groups[m.MuscleGroup] {
				shares = true
				break
			}
		}
		if shares && len(c.Catalog) < swapCatalogCap {
			c.Catalog = append(c.Catalog, catalogCtx(it))
		}
	}
	return finishProposalContext(c)
}

// Split builds the context of a split proposal: every current split and the
// whole eligible catalog (the exercises of the routine come first when the
// cap cuts it).
func (b *Builder) Split(ctx context.Context, userID string, req SplitRequest, detection json.RawMessage, f *ProposalFacts) ([]byte, error) {
	now := b.Now()
	athlete, _, err := b.athlete(ctx, userID, now)
	if err != nil {
		return nil, err
	}
	req.Reason = clip(req.Reason, maxReasonRunes)
	if req.KeepExerciseUUIDs == nil {
		req.KeepExerciseUUIDs = []string{}
	}
	c := &ProposalContext{Athlete: athlete, Request: req, Detection: detection, Routine: []SplitCtx{}, Catalog: []CatalogCtx{}}
	inRoutine := map[string]bool{}
	for _, sp := range f.Splits {
		c.Routine = append(c.Routine, f.splitCtx(sp))
		for _, u := range sp.Units {
			for _, e := range u.Exercises {
				inRoutine[e.ExerciseUUID] = true
			}
		}
	}
	for _, u := range req.KeepExerciseUUIDs {
		inRoutine[u] = true
	}
	var items []store.CatalogItem
	for u := range f.Catalog {
		if it, ok := f.Eligible(u); ok {
			items = append(items, it)
		}
	}
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if inRoutine[a.UUID] != inRoutine[b.UUID] {
			return inRoutine[a.UUID]
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.UUID < b.UUID
	})
	if len(items) > splitCatalogCap {
		items = items[:splitCatalogCap]
	}
	for _, it := range items {
		c.Catalog = append(c.Catalog, catalogCtx(it))
	}
	return finishProposalContext(c)
}

func marshalAny(v any) ([]byte, error) {
	b := canonical(v)
	if len(b) == 0 {
		return nil, fmt.Errorf("coach: context not serializable")
	}
	return b, nil
}

// ---- validation ----------------------------------------------------------

func checkTarget(c *collector, where string, t Target) {
	switch {
	case t.Sets < 1 || t.Sets > 10:
		c.add("%s: target.sets deve estar entre 1 e 10", where)
	case t.RepsMin < 1 || t.RepsMin > 30 || t.RepsMax < 1 || t.RepsMax > 30:
		c.add("%s: target.repsMin e repsMax devem estar entre 1 e 30", where)
	case t.RepsMin > t.RepsMax:
		c.add("%s: target.repsMin não pode ser maior que repsMax", where)
	}
	if t.WeightKg != nil && (*t.WeightKg < 0 || *t.WeightKg > 1000) {
		c.add("%s: target.weightKg deve estar entre 0 e 1000 (ou null)", where)
	}
	if t.RIR != nil && (*t.RIR < 0 || *t.RIR > 5) {
		c.add("%s: target.rir deve estar entre 0 e 5 (ou null)", where)
	}
}

// refResult is what a checked ExerciseRef points to: "c:<uuid>" for a catalog
// exercise, "n:<normalized name>" for a new one, "" when invalid.
func (f *ProposalFacts) checkRef(c *collector, where string, r *ExerciseRef, texts *[]string) string {
	switch {
	case r.CatalogUUID != nil && r.New != nil:
		c.add("%s: use catalogUuid ou new, não os dois", where)
		return ""
	case r.CatalogUUID == nil && r.New == nil:
		c.add("%s: falta catalogUuid ou new", where)
		return ""
	case r.CatalogUUID != nil:
		if _, ok := f.Eligible(*r.CatalogUUID); !ok {
			c.add("%s: catalogUuid %q não está no catálogo de musculação ativo", where, *r.CatalogUUID)
			return ""
		}
		return "c:" + *r.CatalogUUID
	}
	n := r.New
	n.Name = strings.Join(strings.Fields(n.Name), " ")
	if l := utf8.RuneCountInString(n.Name); l < 3 || l > 60 {
		c.add("%s: new.name deve ter de 3 a 60 caracteres (tem %d)", where, l)
		return ""
	}
	*texts = append(*texts, n.Name, n.HowTo)
	if uuid, dup := f.ByName[nameKey(n.Name)]; dup {
		if _, ok := f.Eligible(uuid); !ok {
			c.add("%s: já existe um exercício (arquivado ou de outra modalidade) com o nome de new.name; escolha outro nome", where)
			return ""
		}
		// A name the catalog already has is that exercise (design §13).
		*r = ExerciseRef{CatalogUUID: &uuid}
		return "c:" + uuid
	}
	ok := true
	if len(n.MuscleGroups) < 1 || len(n.MuscleGroups) > 6 {
		c.add("%s: new.muscleGroups deve ter de 1 a 6 itens", where)
		ok = false
	}
	seen, primary := map[string]bool{}, false
	enum := toSet(MuscleGroups)
	for _, m := range n.MuscleGroups {
		switch {
		case !enum[m.Group]:
			c.add("%s: new.muscleGroups tem um group inválido", where)
			ok = false
		case seen[m.Group]:
			c.add("%s: new.muscleGroups repete um group", where)
			ok = false
		case m.Factor != 1 && m.Factor != 0.5:
			c.add("%s: new.muscleGroups.factor deve ser 1 ou 0.5", where)
			ok = false
		}
		seen[m.Group] = true
		primary = primary || m.Factor == 1
	}
	if len(n.MuscleGroups) > 0 && !primary {
		c.add("%s: new.muscleGroups precisa de ao menos um grupo principal (factor 1)", where)
		ok = false
	}
	if !toSet(Equipments)[n.Equipment] {
		c.add("%s: new.equipment inválido", where)
		ok = false
	}
	if !toSet(ExerciseTypes)[n.Type] {
		c.add("%s: new.type inválido", where)
		ok = false
	}
	if utf8.RuneCountInString(n.HowTo) > maxHowTo {
		c.add("%s: new.howTo passa de %d caracteres", where, maxHowTo)
		ok = false
	}
	if !ok {
		return ""
	}
	if n.MuscleGroups == nil {
		n.MuscleGroups = []NewMuscle{}
	}
	return "n:" + nameKey(n.Name)
}

// ValidateSwap checks a swap proposal against the request and the mirror.
// Problems are written to be sent back to the model.
func ValidateSwap(content string, f *ProposalFacts, req SwapRequest) (SwapProposal, []string) {
	var p SwapProposal
	if err := decodeStrictJSON(content, &p); err != nil {
		return p, []string{err.Error()}
	}
	c := &collector{}
	var texts []string
	if p.Replace.SplitUUID != req.SplitUUID || p.Replace.UnitOrdinal != req.UnitOrdinal || p.Replace.ExerciseUUID != req.ExerciseUUID {
		c.add("replace deve repetir exatamente splitUuid, unitOrdinal e exerciseUuid do pedido")
	}
	key := f.checkRef(c, "with", &p.With, &texts)
	if key != "" {
		if sp, ok := f.Split(req.SplitUUID); ok {
			unit, _ := unitHas(sp, req.UnitOrdinal, req.ExerciseUUID)
			for _, e := range unit.Exercises {
				if key == "c:"+e.ExerciseUUID {
					c.add("with: o exercício novo não pode ser o mesmo nem um que já está na unidade")
					break
				}
			}
		}
	}
	checkTarget(c, "swap", p.Target)
	checkText(c, "rationale", p.Rationale, maxRationaleSwap, false)
	texts = append(texts, p.Rationale)
	checkForbidden(c, texts)
	return p, c.errs
}

// ValidateSplit checks a split proposal against the request and the mirror.
// The units come back sorted by ordinal.
func ValidateSplit(content string, f *ProposalFacts, req SplitRequest) (SplitProposal, []string) {
	var p SplitProposal
	if err := decodeStrictJSON(content, &p); err != nil {
		return p, []string{err.Error()}
	}
	c := &collector{}
	var texts []string
	if (p.ReplaceSplitUUID == nil) != (req.ReplaceSplitUUID == nil) || (p.ReplaceSplitUUID != nil && *p.ReplaceSplitUUID != *req.ReplaceSplitUUID) {
		c.add("replaceSplitUuid deve repetir o valor do pedido")
	}
	p.Name = strings.Join(strings.Fields(p.Name), " ")
	checkText(c, "name", p.Name, 60, false)
	texts = append(texts, p.Name)
	if p.Mode != "weekly" && p.Mode != "cyclic" {
		c.add("mode deve ser weekly ou cyclic")
	}
	if p.RestWeekdays == nil {
		p.RestWeekdays = []int{}
	}
	rest := map[int]bool{}
	for _, d := range p.RestWeekdays {
		if d < 0 || d > 6 || rest[d] {
			c.add("restWeekdays deve ter dias únicos de 0 (domingo) a 6 (sábado)")
			break
		}
		rest[d] = true
	}
	if p.Mode == "weekly" && len(p.RestWeekdays) > 0 {
		c.add("restWeekdays deve ser vazio quando mode é weekly")
	}

	n := len(p.Units)
	if n < 1 || n > 7 {
		c.add("units deve ter de 1 a 7 unidades (tem %d)", n)
	}
	if f.DaysPerWeek != nil {
		switch {
		case p.Mode == "weekly" && n != *f.DaysPerWeek:
			c.add("weekly deve ter %d unidades, os dias de treino por semana da pessoa (tem %d)", *f.DaysPerWeek, n)
		case p.Mode == "cyclic" && 7-len(rest) != *f.DaysPerWeek:
			c.add("cyclic deve ter restWeekdays com %d dias, para sobrar %d dias de treino por semana", 7-*f.DaysPerWeek, *f.DaysPerWeek)
		case p.Mode == "cyclic" && n > *f.DaysPerWeek:
			c.add("cyclic deve ter no máximo %d unidades (tem %d)", *f.DaysPerWeek, n)
		}
	} else if p.Mode == "cyclic" && n > 7-len(rest) {
		c.add("cyclic não pode ter mais unidades que dias de treino por semana (%d)", 7-len(rest))
	}

	ordinals := map[int]bool{}
	newKeys := map[string]bool{}
	used := map[string]bool{}
	for i := range p.Units {
		u := &p.Units[i]
		where := fmt.Sprintf("units[%d]", i)
		switch {
		case ordinals[u.Ordinal]:
			c.add("%s: ordinal %d repetido", where, u.Ordinal)
		case p.Mode == "weekly" && (u.Ordinal < 0 || u.Ordinal > 6):
			c.add("%s: em weekly o ordinal é o dia da semana, de 0 a 6", where)
		case p.Mode == "cyclic" && (u.Ordinal < 0 || u.Ordinal >= n):
			c.add("%s: em cyclic os ordinais vão de 0 a %d, sem buracos", where, n-1)
		}
		ordinals[u.Ordinal] = true
		u.Label = strings.Join(strings.Fields(u.Label), " ")
		checkText(c, where+".label", u.Label, 40, false)
		texts = append(texts, u.Label)
		if k := len(u.Exercises); k < 1 || k > maxUnitExercises {
			c.add("%s: deve ter de 1 a %d exercícios (tem %d)", where, maxUnitExercises, k)
		}
		inUnit := map[string]bool{}
		for j := range u.Exercises {
			e := &u.Exercises[j]
			ew := fmt.Sprintf("%s.exercises[%d]", where, j)
			key := f.checkRef(c, ew+".ref", &e.Ref, &texts)
			if key != "" {
				if inUnit[key] {
					c.add("%s: exercício repetido na unidade", ew)
				}
				inUnit[key] = true
				used[key] = true
				if strings.HasPrefix(key, "n:") {
					newKeys[key] = true
				}
			}
			checkTarget(c, ew, e.Target)
		}
	}
	if len(newKeys) > maxNewExercises {
		c.add("há exercícios novos demais (máximo %d); use o catálogo", maxNewExercises)
	}
	for _, u := range req.KeepExerciseUUIDs {
		if !used["c:"+u] {
			c.add("o exercício %s está em keepExerciseUuids e precisa aparecer em alguma unidade, como catalogUuid", u)
		}
	}
	sort.SliceStable(p.Units, func(i, j int) bool { return p.Units[i].Ordinal < p.Units[j].Ordinal })

	if k := len(p.Changes); k < 1 || k > 10 {
		c.add("changes deve ter de 1 a 10 itens (tem %d)", k)
	}
	for i, s := range p.Changes {
		checkText(c, fmt.Sprintf("changes[%d]", i), s, 200, false)
		texts = append(texts, s)
	}
	checkText(c, "rationale", p.Rationale, maxRationaleSpl, false)
	texts = append(texts, p.Rationale)
	checkDeload(c, texts)
	return p, c.errs
}

// CodeStaleProposal is the message of a proposal whose routine moved.
const staleProposalMessage = "A rotina ou o catálogo mudaram antes da proposta ficar pronta. Peça a proposta de novo."
