import { listCatalogForCoach, listRoutineSnapshot } from "../db/queries";
import {
  EQUIPMENT_VALUES,
  EXERCISE_TYPE_VALUES,
  MUSCLE_GROUP_VALUES,
  isNewRef,
  type ExerciseRef,
  type ProposalTarget,
  type SplitProposal,
  type SwapProposal,
} from "./proposalTypes";

// Design §13, checked again in the app before anything is applied: the server
// may be wrong, old or tampered with, and a proposal can go stale while it waits.

export function normalizeName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const DELOAD_TERMS = ["deload", "de-load", "de load", "descarga", "semana leve", "semana mais leve"];

export function mentionsDeload(text: string): boolean {
  const n = normalizeName(text);
  return DELOAD_TERMS.some((t) => n.includes(t));
}

export interface ValidationOk<T> {
  ok: true;
  /** The proposal with duplicate "new" exercises turned into references to the existing ones. */
  proposal: T;
  /** Exercises that were already in the catalog (shown as an amber note). */
  reused: { name: string; catalogUuid: string }[];
}
export interface ValidationFail {
  ok: false;
  errors: string[];
  /**
   * Why the proposal cannot be applied: the routine or catalog moved since it
   * was made ("routine_changed") or the proposal itself breaks a rule ("invalid").
   */
  reason: "routine_changed" | "invalid";
}

/** Error messages plus whether any of them means "the routine or catalog moved". */
interface Issues {
  errors: string[];
  stale: boolean;
}
const newIssues = (): Issues => ({ errors: [], stale: false });
const fail = (i: Issues): ValidationFail => ({ ok: false, errors: i.errors, reason: i.stale ? "routine_changed" : "invalid" });
export type ValidationResult<T> = ValidationOk<T> | ValidationFail;

/** Same limits as the server's proposal validation. */
export const MAX_NEW_EXERCISES = 10;
/** Same ceiling the server uses for `weightKg`. */
export const MAX_TARGET_WEIGHT_KG = 1000;

function validTarget(t: ProposalTarget | undefined, where: string, errors: string[]): void {
  if (!t) {
    errors.push(`${where}: alvo ausente`);
    return;
  }
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (!int(t.sets, 1, 10)) errors.push(`${where}: séries fora de 1 a 10`);
  if (!int(t.repsMin, 1, 30) || !int(t.repsMax, 1, 30)) errors.push(`${where}: repetições fora de 1 a 30`);
  else if (t.repsMin > t.repsMax) errors.push(`${where}: repetições mínimas maiores que as máximas`);
  if (
    t.weightKg != null &&
    !(typeof t.weightKg === "number" && Number.isFinite(t.weightKg) && t.weightKg >= 0 && t.weightKg <= MAX_TARGET_WEIGHT_KG)
  )
    errors.push(`${where}: carga fora de 0 a ${MAX_TARGET_WEIGHT_KG} kg`);
  if (t.rir != null && !int(t.rir, 0, 5)) errors.push(`${where}: RIR fora de 0 a 5`);
  if (typeof t.toFailure !== "boolean") errors.push(`${where}: "até a falha" inválido`);
}

type Catalog = ReturnType<typeof buildCatalog>;

function buildCatalog() {
  const all = listCatalogForCoach();
  return {
    byUuid: new Map(all.map((e) => [e.uuid, e])),
    byName: new Map(all.map((e) => [normalizeName(e.name), e])),
  };
}

/** Resolves a reference: catalog entry must be active strength; a duplicate "new" becomes a reference. */
function checkRef(
  ref: ExerciseRef,
  where: string,
  cat: Catalog,
  issues: Issues,
  reused: { name: string; catalogUuid: string }[]
): ExerciseRef {
  const errors = issues.errors;
  if (!ref || typeof ref !== "object") {
    errors.push(`${where}: exercício ausente`);
    return ref;
  }
  if (!isNewRef(ref)) {
    const e = cat.byUuid.get(ref.catalogUuid);
    if (!e) {
      errors.push(`${where}: exercício não existe no catálogo`);
      issues.stale = true;
    } else if (e.modality !== "musculacao") errors.push(`${where}: "${e.name}" não é de musculação`);
    else if (e.is_archived) {
      errors.push(`${where}: "${e.name}" está arquivado`);
      issues.stale = true;
    }
    return ref;
  }
  const n = ref.new;
  const name = (n.name ?? "").trim();
  if (name.length < 3 || name.length > 60) errors.push(`${where}: o nome do exercício novo precisa ter de 3 a 60 caracteres`);
  if (typeof n.howTo !== "string" || n.howTo.length > 400) errors.push(`${where}: "como fazer" passa de 400 caracteres`);
  if (!EQUIPMENT_VALUES.includes(n.equipment)) errors.push(`${where}: equipamento inválido`);
  if (!EXERCISE_TYPE_VALUES.includes(n.type)) errors.push(`${where}: tipo de exercício inválido`);
  if (!Array.isArray(n.muscleGroups) || n.muscleGroups.length === 0) errors.push(`${where}: sem grupo muscular`);
  else {
    if (n.muscleGroups.length > 6) errors.push(`${where}: mais de 6 grupos musculares`);
    const seen = new Set<string>();
    for (const g of n.muscleGroups) {
      if (!MUSCLE_GROUP_VALUES.includes(g.group) || (g.factor !== 0.5 && g.factor !== 1))
        errors.push(`${where}: grupo muscular inválido`);
      if (seen.has(g.group)) errors.push(`${where}: grupo muscular repetido`);
      seen.add(g.group);
    }
    if (!n.muscleGroups.some((g) => g.factor === 1)) errors.push(`${where}: falta um grupo principal`);
  }
  if (mentionsDeload(`${name} ${n.howTo ?? ""}`)) errors.push(`${where}: texto menciona deload`);
  const dup = name ? cat.byName.get(normalizeName(name)) : undefined;
  if (dup) {
    if (dup.modality !== "musculacao" || dup.is_archived) {
      errors.push(`${where}: já existe um exercício chamado "${dup.name}" que não pode ser usado`);
      return ref;
    }
    reused.push({ name: dup.name, catalogUuid: dup.uuid });
    return { catalogUuid: dup.uuid };
  }
  return ref;
}

export function validateSwap(p: SwapProposal): ValidationResult<SwapProposal> {
  const issues = newIssues();
  const { errors } = issues;
  const reused: { name: string; catalogUuid: string }[] = [];
  const cat = buildCatalog();
  const rows = listRoutineSnapshot();
  const found = rows.some(
    (r) =>
      r.splitUuid === p.replace?.splitUuid &&
      r.ordinal === p.replace?.unitOrdinal &&
      r.exerciseUuid === p.replace?.exerciseUuid
  );
  if (!found) {
    errors.push("o exercício a trocar não está mais na rotina");
    issues.stale = true;
  }
  const next = checkRef(p.with, "exercício novo", cat, issues, reused);
  if (!isNewRef(next)) {
    if (next.catalogUuid === p.replace?.exerciseUuid) errors.push("a troca é pelo mesmo exercício");
    else if (
      rows.some(
        (r) => r.splitUuid === p.replace?.splitUuid && r.ordinal === p.replace?.unitOrdinal && r.exerciseUuid === next.catalogUuid
      )
    )
      errors.push("o exercício novo já está neste dia do treino");
  }
  validTarget(p.target, "alvo", errors);
  if (typeof p.rationale !== "string" || mentionsDeload(p.rationale)) errors.push("justificativa inválida");
  return errors.length ? fail(issues) : { ok: true, proposal: { ...p, with: next }, reused };
}

export function validateSplit(p: SplitProposal, opts: { daysPerWeek?: number | null } = {}): ValidationResult<SplitProposal> {
  const issues = newIssues();
  const { errors } = issues;
  const reused: { name: string; catalogUuid: string }[] = [];
  const cat = buildCatalog();
  const active = listRoutineSnapshot();

  if (p.replaceSplitUuid != null && !active.some((r) => r.splitUuid === p.replaceSplitUuid)) {
    errors.push("o split a substituir não existe mais ou já está arquivado");
    issues.stale = true;
  }
  const name = (p.name ?? "").trim();
  if (name.length < 3 || name.length > 60) errors.push("o nome do split precisa ter de 3 a 60 caracteres");
  if (p.mode !== "weekly" && p.mode !== "cyclic") errors.push("modo do split inválido");
  const rest = Array.isArray(p.restWeekdays) ? p.restWeekdays : [];
  if (!Array.isArray(p.restWeekdays) || rest.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || new Set(rest).size !== rest.length)
    errors.push("dias de descanso inválidos");
  if (p.mode === "weekly" && rest.length > 0) errors.push("split semanal não tem dias de descanso");
  const units = Array.isArray(p.units) ? p.units : [];
  const n = units.length;
  if (n < 1 || n > 7) errors.push("o split precisa ter de 1 a 7 unidades");
  // Same rules as the server (§13): the split must match the days per week the person trains.
  const dpw = opts.daysPerWeek;
  if (dpw != null) {
    if (p.mode === "weekly" && n !== dpw) errors.push(`o split semanal precisa ter ${dpw} dias de treino (tem ${n})`);
    else if (p.mode === "cyclic" && 7 - rest.length !== dpw)
      errors.push(`o split cíclico precisa deixar ${dpw} dias de treino por semana (deixa ${7 - rest.length})`);
    else if (p.mode === "cyclic" && n > dpw) errors.push(`o split cíclico tem mais unidades (${n}) que os dias por semana (${dpw})`);
  } else if (p.mode === "cyclic" && n > 7 - rest.length)
    errors.push(`o split cíclico tem mais unidades (${n}) que os dias de treino por semana (${7 - rest.length})`);
  const ordinals = new Set<number>();
  const newNames = new Set<string>();
  const newUnits = units.map((u, ui) => {
    const where = `unidade ${ui + 1}`;
    if (!Number.isInteger(u.ordinal) || u.ordinal < 0) errors.push(`${where}: ordem inválida`);
    else if (ordinals.has(u.ordinal)) errors.push(`${where}: ordem repetida`);
    ordinals.add(u.ordinal);
    if (p.mode === "weekly" && (u.ordinal < 0 || u.ordinal > 6)) errors.push(`${where}: dia da semana fora de 0 a 6`);
    if (p.mode === "cyclic" && u.ordinal >= n) errors.push(`${where}: a ordem precisa ir de 0 a ${n - 1}, sem buracos`);
    if (!u.label || !u.label.trim() || u.label.length > 40) errors.push(`${where}: nome inválido`);
    const ex = Array.isArray(u.exercises) ? u.exercises : [];
    if (ex.length < 1 || ex.length > 10) errors.push(`${where}: precisa ter de 1 a 10 exercícios`);
    const inUnit = new Set<string>();
    return {
      ...u,
      exercises: ex.map((e, ei) => {
        validTarget(e.target, `${where}, exercício ${ei + 1}`, errors);
        const ref = checkRef(e.ref, `${where}, exercício ${ei + 1}`, cat, issues, reused);
        if (ref && typeof ref === "object") {
          const key = isNewRef(ref) ? `n:${normalizeName(ref.new.name ?? "")}` : `c:${ref.catalogUuid}`;
          if (inUnit.has(key)) errors.push(`${where}, exercício ${ei + 1}: exercício repetido no mesmo dia`);
          inUnit.add(key);
          if (isNewRef(ref)) newNames.add(key);
        }
        return { ...e, ref };
      }),
    };
  });
  if (newNames.size > MAX_NEW_EXERCISES) errors.push(`exercícios novos demais (máximo ${MAX_NEW_EXERCISES})`);
  const texts = [p.name, p.rationale, ...(p.changes ?? []), ...units.map((u) => u.label)];
  if (texts.some((t) => typeof t === "string" && mentionsDeload(t))) errors.push("o texto menciona deload");
  return errors.length ? fail(issues) : { ok: true, proposal: { ...p, name, units: newUnits }, reused };
}
