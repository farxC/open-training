import { db } from "../db/client";
import {
  addUnitExercise,
  countSessionsOfSplit,
  createExercise,
  createSplit,
  createUnit,
  deleteExerciseRow,
  deleteSplit,
  getAppliedProposal,
  getExerciseIdByUuid,
  getExerciseUuidById,
  getSplitById,
  getSplitByUuid,
  getUnitByOrdinal,
  getUnitById,
  getUnitExerciseRow,
  getUnitExerciseRowById,
  insertAppliedProposal,
  isExerciseInUse,
  listAppliedProposals,
  markAppliedProposalReverted,
  repointProgramEntries,
  repointProgramEntriesByIds,
  setExerciseMuscleFactor,
  setSplitArchivedAt,
  setUnitExerciseExercise,
  updateSplit,
  updateUnitExerciseTargets,
} from "../db/queries";
import { dateToISO } from "../utils/cycle";
import { enqueueDecision } from "../api/outbox";
import { isNewRef, type ExerciseRef, type ProposalTarget, type SplitProposal, type SplitUndo, type SwapProposal, type SwapUndo } from "./proposalTypes";
import { normalizeName, validateSplit, validateSwap } from "./validateProposal";

// Applies a Coach proposal to the local routine and undoes it (design §16,
// spec S8). Everything that touches the routine happens in one transaction,
// together with the decision that goes to the outbox: if the app closes halfway
// nothing changed, and if it closes right after, the server will still hear of it.

/** An exercise the proposal created; `key` is its normalized name, so the same new exercise in two days is created once. */
interface Created {
  id: number;
  uuid: string;
  key: string;
}

export type ApplyResult =
  | { ok: true; appliedSplitUuid?: string; createdExerciseUuids: string[]; reused: { name: string; catalogUuid: string }[] }
  | { ok: false; errors: string[] };

export type UndoResult = { ok: true } | { ok: false; reason: string };

function targetColumns(t: ProposalTarget) {
  return {
    target_sets: t.sets,
    target_reps: t.repsMin,
    target_reps_max: t.repsMax > t.repsMin ? t.repsMax : null,
    target_weight_kg: t.weightKg ?? null,
  };
}

/** Returns the local id of the referenced exercise, creating it when it is new. */
function resolveRef(ref: ExerciseRef, created: Created[]): number {
  if (!isNewRef(ref)) {
    const id = getExerciseIdByUuid(ref.catalogUuid);
    if (id == null) throw new Error("exercício não existe no catálogo");
    return id;
  }
  const n = ref.new;
  const key = normalizeName(n.name);
  const already = created.find((c) => c.key === key);
  if (already) return already.id;
  const { id, uuid } = createExercise({
    name: n.name.trim(),
    equipment: n.equipment,
    type: n.type,
    is_custom: 1,
    modality: "musculacao",
    muscle_groups: n.muscleGroups.map((g) => g.group),
  });
  for (const g of n.muscleGroups) if (g.factor !== 1) setExerciseMuscleFactor(id, g.group, g.factor);
  created.push({ id, uuid, key });
  return id;
}

export function applyProposal(
  proposalId: string,
  payload: SwapProposal | SplitProposal,
  opts: { daysPerWeek?: number | null; now?: Date } = {}
): ApplyResult {
  const now = opts.now ?? new Date();
  const isSwap = "replace" in payload;
  const check = isSwap ? validateSwap(payload) : validateSplit(payload, { daysPerWeek: opts.daysPerWeek });
  if (!check.ok) return { ok: false, errors: check.errors };

  const created: Created[] = [];
  let undo: SwapUndo | SplitUndo;
  let appliedSplitUuid: string | undefined;
  try {
    db.withTransactionSync(() => {
      // A proposal is applied once: a second go would overwrite what undo needs.
      const before = getAppliedProposal(proposalId);
      if (before) throw new Error(before.reverted_at ? "esta proposta já foi aplicada e desfeita; peça outra" : "esta proposta já foi aplicada");
      if (isSwap) undo = applySwap(check.proposal as SwapProposal, created);
      else {
        const res = applySplit(check.proposal as SplitProposal, created, now);
        undo = res.undo;
        appliedSplitUuid = res.splitUuid;
      }
      insertAppliedProposal({
        proposal_id: proposalId,
        kind: isSwap ? "swap" : "split",
        applied_at: now.toISOString(),
        undo_json: JSON.stringify(undo),
      });
      enqueueDecision(proposalId, "accepted", { appliedSplitUuid, createdExerciseUuids: created.map((c) => c.uuid) }, now);
    });
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : "não foi possível aplicar a proposta"] };
  }
  return { ok: true, appliedSplitUuid, createdExerciseUuids: created.map((c) => c.uuid), reused: check.reused };
}

function applySwap(p: SwapProposal, created: Created[]): SwapUndo {
  const split = getSplitByUuid(p.replace.splitUuid);
  const unit = split ? getUnitByOrdinal(split.id, p.replace.unitOrdinal) : null;
  const oldId = getExerciseIdByUuid(p.replace.exerciseUuid);
  const row = unit && oldId != null ? getUnitExerciseRow(unit.id, oldId) : null;
  if (!split || !unit || oldId == null || !row) throw new Error("o exercício a trocar não está mais na rotina");

  const newId = resolveRef(p.with, created);
  const previousTarget = {
    target_sets: row.target_sets,
    target_reps: row.target_reps,
    target_reps_max: row.target_reps_max ?? null,
    target_weight_kg: row.target_weight_kg ?? null,
  };
  setUnitExerciseExercise(row.id, newId);
  updateUnitExerciseTargets(row.id, targetColumns(p.target));
  const programEntryIds = repointProgramEntries(unit.id, oldId, newId);
  return {
    kind: "swap",
    unitExerciseId: row.id,
    unitId: unit.id,
    splitUuid: split.uuid,
    unitOrdinal: unit.ordinal,
    previousExerciseId: oldId,
    previousExerciseUuid: p.replace.exerciseUuid,
    previousTarget,
    appliedExerciseId: newId,
    appliedExerciseUuid: getExerciseUuidById(newId) ?? "",
    createdExerciseId: created[0]?.id ?? null,
    createdExerciseUuid: created[0]?.uuid ?? null,
    programEntryIds,
  };
}

function applySplit(
  p: SplitProposal,
  created: Created[],
  now: Date
): { undo: SplitUndo; splitUuid: string } {
  const previous = p.replaceSplitUuid ? getSplitByUuid(p.replaceSplitUuid) : null;
  if (p.replaceSplitUuid && (!previous || previous.archived_at)) throw new Error("o split a substituir não existe mais");

  const splitId = createSplit({ name: p.name, mode: p.mode, modality: "musculacao" });
  const split = getSplitById(splitId);
  if (!split) throw new Error("não foi possível criar o split");
  const units = [...p.units].sort((a, b) => a.ordinal - b.ordinal);
  units.forEach((u, i) => {
    // Cyclic splits number their days in a row; weekly ones keep the weekday.
    const ordinal = p.mode === "cyclic" ? i : u.ordinal;
    const unitId = createUnit({ split_id: splitId, ordinal, label: u.label.trim() });
    u.exercises.forEach((e, order) => {
      const exerciseId = resolveRef(e.ref, created);
      addUnitExercise({
        unit_id: unitId,
        exercise_id: exerciseId,
        order,
        ...targetColumns(e.target),
        target_distance_km: null,
        target_duration_min: null,
        run_type: null,
        target_pace_sec: null,
        interval_reps: null,
        interval_work_sec: null,
        interval_work_km: null,
        interval_rest_sec: null,
      });
    });
  });
  if (p.mode === "cyclic") updateSplit(splitId, { rest_weekdays: p.restWeekdays, anchor_date: dateToISO(now) });
  if (previous) setSplitArchivedAt(previous.id, now.toISOString());
  return {
    splitUuid: split.uuid,
    undo: {
      kind: "split",
      createdSplitId: splitId,
      createdSplitUuid: split.uuid,
      createdExerciseIds: created.map((c) => c.id),
      createdExerciseUuids: created.map((c) => c.uuid),
      archivedSplitId: previous?.id ?? null,
      archivedSplitUuid: previous?.uuid ?? null,
    },
  };
}

/** Why an applied proposal can no longer be undone, or null when it can. */
export function undoBlockedReason(proposalId: string): string | null {
  const row = getAppliedProposal(proposalId);
  if (!row) return "a mudança não foi encontrada neste aparelho";
  if (row.reverted_at) return "a mudança já foi desfeita";
  let undo: SwapUndo | SplitUndo;
  try {
    undo = JSON.parse(row.undo_json);
  } catch {
    return "os dados para desfazer estão ilegíveis";
  }
  if (undo.kind === "swap") {
    const unit = getUnitById(undo.unitId);
    const ue = getUnitExerciseRowById(undo.unitExerciseId);
    if (!unit || !ue) return "o dia do treino foi apagado";
    if (ue.exercise_id !== undo.appliedExerciseId) return "o exercício já foi trocado de novo";
    return null;
  }
  if (undo.archivedSplitId != null && !getSplitById(undo.archivedSplitId)) return "o split anterior foi apagado";
  if (!getSplitById(undo.createdSplitId)) return "o split novo foi apagado";
  // Another proposal archived the split this one created: undoing now would leave two active splits.
  for (const other of listAppliedProposals(500)) {
    if (other.proposal_id === proposalId || other.kind !== "split" || other.reverted_at) continue;
    try {
      const o = JSON.parse(other.undo_json) as SplitUndo;
      if (o.archivedSplitId === undo.createdSplitId)
        return "o split novo já foi substituído por outra proposta; desfaça primeiro a mudança mais recente";
    } catch {
      // Unreadable record: it cannot be the one that replaced this split.
    }
  }
  return null;
}

export function undoProposal(proposalId: string, opts: { now?: Date } = {}): UndoResult {
  const now = opts.now ?? new Date();
  const blocked = undoBlockedReason(proposalId);
  if (blocked) return { ok: false, reason: blocked };
  const row = getAppliedProposal(proposalId);
  if (!row) return { ok: false, reason: "a mudança não foi encontrada neste aparelho" };
  const undo = JSON.parse(row.undo_json) as SwapUndo | SplitUndo;
  try {
    db.withTransactionSync(() => {
      if (undo.kind === "swap") undoSwap(undo);
      else undoSplit(undo, now);
      markAppliedProposalReverted(proposalId, now.toISOString());
      enqueueDecision(proposalId, "reverted", {}, now);
    });
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "não foi possível desfazer" };
  }
  return { ok: true };
}

function undoSwap(u: SwapUndo): void {
  setUnitExerciseExercise(u.unitExerciseId, u.previousExerciseId);
  updateUnitExerciseTargets(u.unitExerciseId, u.previousTarget);
  repointProgramEntriesByIds(u.programEntryIds, u.previousExerciseId);
  // An exercise the proposal created is removed only if nothing uses it (no history, no other routine).
  if (u.createdExerciseId != null && !isExerciseInUse(u.createdExerciseId)) deleteExerciseRow(u.createdExerciseId);
}

function undoSplit(u: SplitUndo, now: Date): void {
  if (u.archivedSplitId != null) setSplitArchivedAt(u.archivedSplitId, null);
  if (countSessionsOfSplit(u.createdSplitId) === 0) deleteSplit(u.createdSplitId);
  else setSplitArchivedAt(u.createdSplitId, now.toISOString()); // history stays
  for (const id of u.createdExerciseIds) if (!isExerciseInUse(id)) deleteExerciseRow(id);
}

/** Records a refusal: nothing changes in the routine, only the server is told. */
export function rejectProposal(proposalId: string, now: Date = new Date()): void {
  enqueueDecision(proposalId, "rejected", {}, now);
}
