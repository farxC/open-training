import { EQUIPMENT_LABELS, TYPE_LABELS } from "../data/exerciseMeta";
import { MUSCLE_LABELS } from "../data/muscleGroups";
import { isNewRef, type ExerciseRef, type NewExerciseSpec, type ProposalStatus, type ProposalTarget, type SplitProposal } from "./proposalTypes";

// Pure helpers of the proposal screens (spec S6.2, S7, S8): texts, estimates and
// the before/after comparison. No database, no network.

export const SWAP_REASONS = ["Sem o aparelho", "Incômodo", "Quero variar", "Travou", "Outro"];
export const SPLIT_REASONS = ["Mudou minha agenda", "Quero variar", "Foco em um grupo", "Outro"];
export const SWAP_REASON_MAX = 200;
export const SPLIT_REASON_MAX = 300;
export const SPLIT_KEEP_PREVIEW = 8;

export const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "Incômodo: dor no cotovelo", "Quero variar", or nothing. The server caps it at 280 characters. */
export function composeReason(chip: string | null, text: string, max: number): string | undefined {
  const t = text.trim().slice(0, max);
  const parts = chip && t ? `${chip}: ${t}` : chip || t;
  return parts ? parts.slice(0, 280) : undefined;
}

const num = (n: number) => String(n).replace(".", ",");

/** "3 × 8–12 · 40 kg · ~2 na reserva", the format of "Próxima vez". */
export function formatTarget(t: ProposalTarget): string {
  const reps = t.repsMax > t.repsMin ? `${t.repsMin}–${t.repsMax}` : `${t.repsMin}`;
  const parts = [`${t.sets} × ${reps}`];
  if (t.weightKg != null) parts.push(`${num(t.weightKg)} kg`);
  if (t.toFailure) parts.push("até a falha");
  else if (t.rir != null) parts.push(`~${t.rir} na reserva`);
  return parts.join(" · ");
}

/** The same format for a routine row: "4 × 10–12 · 60 kg". */
export function formatRowTarget(r: {
  target_sets: number;
  target_reps: number;
  target_reps_max: number | null;
  target_weight_kg: number | null;
}): string {
  const reps = r.target_reps_max && r.target_reps_max > r.target_reps ? `${r.target_reps}–${r.target_reps_max}` : `${r.target_reps}`;
  const parts = [`${r.target_sets} × ${reps}`];
  if (r.target_weight_kg != null) parts.push(`${num(r.target_weight_kg)} kg`);
  return parts.join(" · ");
}

/** What changed between two targets, for the screen-reader label ("mudou de 4 séries para 3"). */
export function targetChanges(
  before: { target_sets: number; target_reps: number; target_reps_max: number | null; target_weight_kg: number | null } | null,
  after: ProposalTarget
): { sets: boolean; reps: boolean; weight: boolean; spoken: string[] } {
  if (!before) return { sets: true, reps: true, weight: true, spoken: [] };
  const beforeMax = before.target_reps_max && before.target_reps_max > before.target_reps ? before.target_reps_max : before.target_reps;
  const sets = before.target_sets !== after.sets;
  const reps = before.target_reps !== after.repsMin || beforeMax !== after.repsMax;
  const weight = (before.target_weight_kg ?? null) !== (after.weightKg ?? null);
  const spoken: string[] = [];
  if (sets) spoken.push(`mudou de ${before.target_sets} séries para ${after.sets}`);
  if (reps) spoken.push(`repetições mudaram de ${before.target_reps}${beforeMax !== before.target_reps ? ` a ${beforeMax}` : ""} para ${after.repsMin}${after.repsMax !== after.repsMin ? ` a ${after.repsMax}` : ""}`);
  if (weight) spoken.push(`carga mudou de ${before.target_weight_kg ?? "sem carga"} para ${after.weightKg ?? "sem carga"}`);
  return { sets, reps, weight, spoken };
}

/** "Peito (principal) · Ombros (auxiliar)". */
export function muscleLine(n: NewExerciseSpec): string {
  return n.muscleGroups.map((g) => `${MUSCLE_LABELS[g.group] ?? g.group} (${g.factor === 1 ? "principal" : "auxiliar"})`).join(" · ");
}

/** "Cabo · Composto" in the app's pt-BR labels. */
export function identityLine(n: NewExerciseSpec): string {
  return `${EQUIPMENT_LABELS[n.equipment] ?? n.equipment} · ${TYPE_LABELS[n.type] ?? n.type}`;
}

export interface EstimateModel {
  promptPricePerMTok: number;
  completionPricePerMTok: number;
}

/** A swap costs like a session analysis; a split asks for up to 3000 tokens back (design §14). */
export function estimateProposalCostUsd(m: EstimateModel, kind: "swap" | "split"): number {
  const out = kind === "split" ? 3000 : 1500;
  return (12_000 * m.promptPricePerMTok + out * m.completionPricePerMTok) / 1_000_000;
}

/** "Semanal · seg, ter, qui, sex · descanso qua, sáb, dom" or "Cíclico · ciclo de 4 unidades". */
export function splitHeadline(p: SplitProposal): string {
  if (p.mode === "cyclic") {
    const rest = p.restWeekdays.length ? ` · descanso ${[...p.restWeekdays].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(", ")}` : "";
    return `Cíclico · ciclo de ${p.units.length} ${p.units.length === 1 ? "unidade" : "unidades"}${rest}`;
  }
  const days = [...p.units].sort((a, b) => a.ordinal - b.ordinal).map((u) => WEEKDAYS[u.ordinal] ?? String(u.ordinal));
  const rest = [1, 2, 3, 4, 5, 6, 0].filter((d) => !p.units.some((u) => u.ordinal === d)).map((d) => WEEKDAYS[d]);
  return `Semanal · ${days.join(", ")}${rest.length ? ` · descanso ${rest.join(", ")}` : ""}`;
}

export interface CurrentSplitView {
  splitUuid: string;
  name: string;
  units: { ordinal: number; label: string; exercises: { uuid: string; name: string; target: string }[] }[];
}

export type ExerciseMark = "kept" | "added" | "new";

export interface SplitComparison {
  /** Units of the proposal with a marker per exercise, relative to the whole current split. */
  units: {
    ordinal: number;
    label: string;
    exercises: { name: string; target: string; mark: ExerciseMark; isNew: boolean; spec?: NewExerciseSpec; note?: string }[];
  }[];
  /** In the current split, not in the proposal. */
  leaving: string[];
  newCount: number;
}

/** Markers of S8.2: "=" stays, "+" comes from the catalog, "★" is created. */
export function compareSplit(
  p: SplitProposal,
  current: CurrentSplitView | null,
  catalogName: (uuid: string) => string
): SplitComparison {
  const currentUuids = new Set(current?.units.flatMap((u) => u.exercises.map((e) => e.uuid)) ?? []);
  const used = new Set<string>();
  let newCount = 0;
  const units = [...p.units]
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((u) => ({
      ordinal: u.ordinal,
      label: u.label,
      exercises: u.exercises.map((e) => {
        const target = formatTarget(e.target);
        if (isNewRef(e.ref)) {
          newCount++;
          return { name: e.ref.new.name, target, mark: "new" as const, isNew: true, spec: e.ref.new };
        }
        used.add(e.ref.catalogUuid);
        return {
          name: catalogName(e.ref.catalogUuid),
          target,
          mark: currentUuids.has(e.ref.catalogUuid) ? ("kept" as const) : ("added" as const),
          isNew: false,
        };
      }),
    }));
  const leaving: string[] = [];
  for (const u of current?.units ?? [])
    for (const e of u.exercises)
      if (!used.has(e.uuid) && !leaving.includes(e.name)) leaving.push(e.name);
  return { units, leaving, newCount };
}

export const MARK_SPOKEN: Record<ExerciseMark, string> = { kept: "mantido", added: "entra", new: "novo" };
export const MARK_SYMBOL: Record<ExerciseMark, string> = { kept: "=", added: "+", new: "★" };

export type ProposalScreenState = "analyzing" | "error" | "pending" | "applied" | "rejected" | "reverted" | "expired";

/** The screen state from what the server says and what this device has done. */
export function proposalScreenState(input: {
  analysisWorking: boolean;
  analysisFailed: boolean;
  status: ProposalStatus | null;
  appliedHere: boolean;
  revertedHere: boolean;
}): ProposalScreenState {
  if (input.analysisWorking) return "analyzing";
  // What this device did wins over a server that has not heard yet.
  if (input.revertedHere) return "reverted";
  if (input.appliedHere) return "applied";
  if (input.analysisFailed) return "error";
  switch (input.status) {
    case "accepted":
      return "applied";
    case "rejected":
      return "rejected";
    case "reverted":
      return "reverted";
    case "expired":
      return "expired";
    case "pending":
      return "pending";
    default:
      return "error";
  }
}

export function exerciseRefName(ref: ExerciseRef, catalogName: (uuid: string) => string): string {
  return isNewRef(ref) ? ref.new.name : catalogName(ref.catalogUuid);
}

/** "Ler mais" starts at this many characters of "como fazer". */
export const HOW_TO_PREVIEW = 90;

/** "SEG · UPPER A" (weekly: the weekday first) or "UNIDADE 2 · UPPER A" (cyclic). */
export function unitHeading(mode: "weekly" | "cyclic", u: { ordinal: number; label: string }): string {
  const lead = mode === "weekly" ? (WEEKDAYS[u.ordinal] ?? String(u.ordinal)) : `unidade ${u.ordinal + 1}`;
  return `${lead} · ${u.label}`.toUpperCase();
}

/** pt-BR text for a proposal request that failed before an analysis existed. */
export function requestFailure(code: string, message?: string): { text: string; settings: boolean } {
  switch (code) {
    case "needs_key":
      return { text: "Falta a chave do OpenRouter. Adicione em Configurar o Coach.", settings: true };
    case "needs_model":
      return { text: "A chave está salva. Falta escolher o modelo em Configurar o Coach.", settings: true };
    case "rate_limited":
      return { text: "Você já pediu muitas propostas nesta hora. Tente de novo mais tarde.", settings: false };
    case "not_found":
    case "validation_failed":
      return { text: message || "A rotina mudou. Abra a Rotina e tente de novo.", settings: false };
    case "network":
    case "timeout":
    case "not_connected":
      return { text: "Sem conexão com a API. Tente de novo quando voltar.", settings: false };
    default:
      return { text: message || "Não deu para pedir a proposta. Tente de novo.", settings: false };
  }
}

const GOAL_LABELS: Record<string, string> = { hipertrofia: "Hipertrofia", forca: "Força", manutencao: "Manutenção" };

/** "Hipertrofia · 4 dias · 75 min" (S7, base da proposta). */
export function settingsSummary(s: {
  goal: string | null;
  daysPerWeek: number | null;
  sessionMinutes: number | null;
} | null): string {
  if (!s) return "";
  const parts: string[] = [];
  if (s.goal) parts.push(GOAL_LABELS[s.goal] ?? s.goal);
  if (s.daysPerWeek) parts.push(`${s.daysPerWeek} ${s.daysPerWeek === 1 ? "dia" : "dias"}`);
  if (s.sessionMinutes) parts.push(`${s.sessionMinutes} min`);
  return parts.join(" · ");
}

/** Alphabetical, accent-insensitive: the order of the "Manter" list. */
export function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));
}
