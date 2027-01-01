import {
  getExerciseIdByUuid,
  getExerciseUuidById,
  countSessionsOfSplit,
  getAppliedProposal,
  getMeta,
  setMeta,
  getSplitById,
  getSplitByUuid,
  getSplits,
  getUnitExercises,
  getUnitExerciseRow,
  getUnits,
  listCatalogForCoach,
  listRoutineSnapshot,
} from "../db/queries";
import { formatRowTarget, type CurrentSplitView } from "./proposalView";
import { KEEP_META_PREFIX, type SplitUndo, type SwapProposal, type SwapUndo, type UndoData } from "./proposalTypes";
import { undoBlockedReason } from "./applyProposal";

// Reads the local routine for the proposal screens: names and targets to show next to a proposal.

export function rememberKeep(analysisId: string, exerciseUuids: string[]): void {
  if (exerciseUuids.length) setMeta(`${KEEP_META_PREFIX}${analysisId}`, JSON.stringify(exerciseUuids));
}

/** The exercises asked to keep for this analysis that are still in the catalog. */
export function recallKeep(analysisId: string): string[] {
  try {
    const raw = getMeta(`${KEEP_META_PREFIX}${analysisId}`);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(list)) return [];
    const known = catalogNames();
    return list.filter((u): u is string => typeof u === "string" && known.has(u));
  } catch {
    return [];
  }
}

export function catalogNames(): Map<string, string> {
  return new Map(listCatalogForCoach().map((e) => [e.uuid, e.name]));
}

/** A split (archived or not) as the comparison needs it. */
export function loadSplitView(splitUuid: string): CurrentSplitView | null {
  const split = getSplitByUuid(splitUuid);
  if (!split) return null;
  return {
    splitUuid,
    name: split.name,
    units: getUnits(split.id).map((u) => ({
      ordinal: u.ordinal,
      label: u.label,
      exercises: getUnitExercises(u.id).flatMap((e) => {
        const uuid = getExerciseUuidById(e.exercise_id);
        return uuid ? [{ uuid, name: e.exercise_name ?? "", target: formatRowTarget(e) }] : [];
      }),
    })),
  };
}

export interface SwapPlace {
  splitUuid: string;
  splitName: string;
  unitOrdinal: number;
  unitLabel: string;
}

/** The units of active strength splits that contain the exercise (the ONDE of S6.2). */
export function listSwapPlaces(exerciseUuid: string): SwapPlace[] {
  const exerciseId = getExerciseIdByUuid(exerciseUuid);
  if (exerciseId == null) return [];
  const places: SwapPlace[] = [];
  for (const split of getSplits()) {
    if (split.modality !== "musculacao") continue;
    for (const u of getUnits(split.id))
      if (getUnitExerciseRow(u.id, exerciseId)) {
        places.push({ splitUuid: split.uuid, splitName: split.name, unitOrdinal: u.ordinal, unitLabel: u.label });
      }
  }
  return places;
}

export interface SwapBefore {
  splitName: string;
  unitLabel: string;
  exerciseName: string;
  /** The plan the exercise had (or has). Null when the unit no longer holds it. */
  target: string | null;
  row: { target_sets: number; target_reps: number; target_reps_max: number | null; target_weight_kg: number | null } | null;
}

/** The "Antes" card: from the undo data once applied (the row now holds the new exercise), else from the routine. */
export function loadSwapBefore(p: SwapProposal, undo: SwapUndo | null): SwapBefore {
  const names = catalogNames();
  const split = getSplitByUuid(p.replace.splitUuid);
  const unit = split ? getUnits(split.id).find((u) => u.ordinal === p.replace.unitOrdinal) : null;
  const exerciseName = names.get(p.replace.exerciseUuid) ?? "Exercício";
  let row: SwapBefore["row"] = null;
  if (undo) row = undo.previousTarget;
  else if (unit) {
    const id = getExerciseIdByUuid(p.replace.exerciseUuid);
    row = id != null ? getUnitExerciseRow(unit.id, id) : null;
  }
  return {
    splitName: split?.name ?? "",
    unitLabel: unit?.label ?? "",
    exerciseName,
    target: row ? formatRowTarget(row) : null,
    row,
  };
}

export function parseUndo(json: string): UndoData | null {
  try {
    const u = JSON.parse(json) as UndoData;
    return u && (u.kind === "swap" || u.kind === "split") ? u : null;
  } catch {
    return null;
  }
}

export type UndoDialog = { blocked: string } | { title: string; message: string; confirm: string };

/** The AlertDialog texts of S8.4 for one applied proposal. */
export function describeUndo(proposalId: string): UndoDialog {
  const blocked = undoBlockedReason(proposalId);
  if (blocked) return { blocked: `Não dá para desfazer: ${blocked}.` };
  const row = getAppliedProposal(proposalId);
  const undo = row ? parseUndo(row.undo_json) : null;
  if (!row || !undo) return { blocked: "Não dá para desfazer: os dados para desfazer estão ilegíveis." };
  if (undo.kind === "swap") {
    const u = undo as SwapUndo;
    const name = catalogNames().get(u.previousExerciseUuid) ?? "o exercício anterior";
    const unit = getSplitByUuid(u.splitUuid) ? loadUnitLabel(u) : "";
    const warn = u.createdExerciseId != null ? " Se o exercício novo nunca foi usado em treino, ele será removido do catálogo." : "";
    return { title: `Voltar ${name}${unit ? ` para ${unit}` : ""}?`, message: `Os alvos anteriores também voltam.${warn}`, confirm: "Desfazer" };
  }
  const u = undo as SplitUndo;
  const created = getSplitById(u.createdSplitId);
  const previous = u.archivedSplitId != null ? getSplitById(u.archivedSplitId) : null;
  const sessions = countSessionsOfSplit(u.createdSplitId);
  const head = previous ? `Voltar para ${previous.name}?` : "Desfazer o split?";
  const made = created?.name ?? "O split novo";
  const message =
    sessions === 0
      ? `O split ${made} será apagado.`
      : `${made} já tem ${sessions} ${sessions === 1 ? "treino" : "treinos"}, então vai para Arquivados em vez de ser apagado.`;
  return { title: head, message, confirm: "Desfazer" };
}

function loadUnitLabel(u: SwapUndo): string {
  const split = getSplitByUuid(u.splitUuid);
  const unit = split ? getUnits(split.id).find((x) => x.ordinal === u.unitOrdinal) : null;
  return unit?.label ?? "";
}

export interface ActiveSplit {
  splitUuid: string;
  name: string;
  exercises: { uuid: string; name: string }[];
}

/** Active strength splits with the distinct exercises of each (S7: SUBSTITUIR and MANTER). */
export function listActiveSplits(): ActiveSplit[] {
  const names = catalogNames();
  const out = new Map<string, ActiveSplit>();
  for (const r of listRoutineSnapshot()) {
    const s = out.get(r.splitUuid) ?? { splitUuid: r.splitUuid, name: r.name, exercises: [] };
    if (r.exerciseUuid && !s.exercises.some((e) => e.uuid === r.exerciseUuid)) {
      s.exercises.push({ uuid: r.exerciseUuid, name: names.get(r.exerciseUuid) ?? "Exercício" });
    }
    out.set(r.splitUuid, s);
  }
  return [...out.values()];
}

/** "Troca em 28/12: Crucifixo → Peck deck" / "Split em 28/12: Upper/Lower 4×" for "Mudanças aplicadas". */
export function appliedTitle(row: { applied_at: string; undo_json: string }): string {
  const d = new Date(row.applied_at);
  const p = (n: number) => String(n).padStart(2, "0");
  const day = `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
  const undo = parseUndo(row.undo_json);
  if (!undo) return `Mudança em ${day}`;
  const names = catalogNames();
  if (undo.kind === "swap") {
    const before = names.get(undo.previousExerciseUuid) ?? "Exercício";
    const after = names.get(undo.appliedExerciseUuid) ?? "Exercício novo";
    return `Troca em ${day}: ${before} → ${after}`;
  }
  const created = getSplitByUuid(undo.createdSplitUuid);
  return `Split em ${day}: ${created?.name ?? "split novo"}`;
}
