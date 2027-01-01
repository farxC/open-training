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
}
export type ValidationResult<T> = ValidationOk<T> | ValidationFail;

function validTarget(t: ProposalTarget | undefined, where: string, errors: string[]): void {
  if (!t) {
    errors.push(`${where}: alvo ausente`);
    return;
  }
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (!int(t.sets, 1, 10)) errors.push(`${where}: séries fora de 1 a 10`);
  if (!int(t.repsMin, 1, 30) || !int(t.repsMax, 1, 30)) errors.push(`${where}: repetições fora de 1 a 30`);
  else if (t.repsMin > t.repsMax) errors.push(`${where}: repetições mínimas maiores que as máximas`);
  if (t.weightKg != null && !(typeof t.weightKg === "number" && Number.isFinite(t.weightKg) && t.weightKg >= 0))
    errors.push(`${where}: carga inválida`);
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
  errors: string[],
  reused: { name: string; catalogUuid: string }[]
): ExerciseRef {
  if (!ref || typeof ref !== "object") {
    errors.push(`${where}: exercício ausente`);
    return ref;
  }
  if (!isNewRef(ref)) {
    const e = cat.byUuid.get(ref.catalogUuid);
    if (!e) errors.push(`${where}: exercício não existe no catálogo`);
    else if (e.modality !== "musculacao") errors.push(`${where}: "${e.name}" não é de musculação`);
    else if (e.is_archived) errors.push(`${where}: "${e.name}" está arquivado`);
    return ref;
  }
  const n = ref.new;
  const name = (n.name ?? "").trim();
  if (name.length < 3 || name.length > 60) errors.push(`${where}: o nome do exercício novo precisa ter de 3 a 60 caracteres`);
  if (typeof n.howTo !== "string" || n.howTo.length > 400) errors.push(`${where}: "como fazer" passa de 400 caracteres`);
  if (!EQUIPMENT_VALUES.includes(n.equipment)) errors.push(`${where}: equipamento inválido`);
  if (!EXERCISE_TYPE_VALUES.includes(n.type)) errors.push(`${where}: tipo de exercício inválido`);
  if (!Array.isArray(n.muscleGroups) || n.muscleGroups.length === 0) errors.push(`${where}: sem grupo muscular`);
  else
    for (const g of n.muscleGroups)
      if (!MUSCLE_GROUP_VALUES.includes(g.group) || (g.factor !== 0.5 && g.factor !== 1))
        errors.push(`${where}: grupo muscular inválido`);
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
  const errors: string[] = [];
  const reused: { name: string; catalogUuid: string }[] = [];
  const cat = buildCatalog();
  const rows = listRoutineSnapshot();
  const found = rows.some(
    (r) =>
      r.splitUuid === p.replace?.splitUuid &&
      r.ordinal === p.replace?.unitOrdinal &&
      r.exerciseUuid === p.replace?.exerciseUuid
  );
  if (!found) errors.push("o exercício a trocar não está mais na rotina");
  const next = checkRef(p.with, "exercício novo", cat, errors, reused);
  if (!isNewRef(next) && next.catalogUuid === p.replace?.exerciseUuid) errors.push("a troca é pelo mesmo exercício");
  validTarget(p.target, "alvo", errors);
  if (typeof p.rationale !== "string" || mentionsDeload(p.rationale)) errors.push("justificativa inválida");
  return errors.length ? { ok: false, errors } : { ok: true, proposal: { ...p, with: next }, reused };
}

export function validateSplit(p: SplitProposal, opts: { daysPerWeek?: number | null } = {}): ValidationResult<SplitProposal> {
  const errors: string[] = [];
  const reused: { name: string; catalogUuid: string }[] = [];
  const cat = buildCatalog();
  const active = listRoutineSnapshot();

  if (p.replaceSplitUuid != null && !active.some((r) => r.splitUuid === p.replaceSplitUuid))
    errors.push("o split a substituir não existe mais ou já está arquivado");
  const name = (p.name ?? "").trim();
  if (name.length < 3 || name.length > 60) errors.push("o nome do split precisa ter de 3 a 60 caracteres");
  if (p.mode !== "weekly" && p.mode !== "cyclic") errors.push("modo do split inválido");
  if (!Array.isArray(p.restWeekdays) || p.restWeekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
    errors.push("dias de descanso inválidos");
  const units = Array.isArray(p.units) ? p.units : [];
  if (units.length < 1 || units.length > 7) errors.push("o split precisa ter de 1 a 7 unidades");
  if (opts.daysPerWeek != null && units.length > opts.daysPerWeek)
    errors.push(`o split tem mais unidades (${units.length}) que os dias por semana (${opts.daysPerWeek})`);
  const ordinals = new Set<number>();
  const newUnits = units.map((u, ui) => {
    const where = `unidade ${ui + 1}`;
    if (!Number.isInteger(u.ordinal) || u.ordinal < 0) errors.push(`${where}: ordem inválida`);
    else if (ordinals.has(u.ordinal)) errors.push(`${where}: ordem repetida`);
    ordinals.add(u.ordinal);
    if (p.mode === "weekly" && (u.ordinal < 0 || u.ordinal > 6)) errors.push(`${where}: dia da semana fora de 0 a 6`);
    if (!u.label || !u.label.trim() || u.label.length > 40) errors.push(`${where}: nome inválido`);
    const ex = Array.isArray(u.exercises) ? u.exercises : [];
    if (ex.length < 1 || ex.length > 10) errors.push(`${where}: precisa ter de 1 a 10 exercícios`);
    return {
      ...u,
      exercises: ex.map((e, ei) => {
        validTarget(e.target, `${where}, exercício ${ei + 1}`, errors);
        return { ...e, ref: checkRef(e.ref, `${where}, exercício ${ei + 1}`, cat, errors, reused) };
      }),
    };
  });
  const texts = [p.name, p.rationale, ...(p.changes ?? []), ...units.map((u) => u.label)];
  if (texts.some((t) => typeof t === "string" && mentionsDeload(t))) errors.push("o texto menciona deload");
  return errors.length ? { ok: false, errors } : { ok: true, proposal: { ...p, name, units: newUnits }, reused };
}
