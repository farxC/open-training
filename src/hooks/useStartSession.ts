import { useCallback } from "react";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { getExercises, type LastStrengthSession } from "@/db/queries";
import { isDistanceModality, modalityConfig } from "@/data/modalities";
import type { DayScheduleEntry, useRoutine } from "@/hooks/useRoutine";
import type { Exercise, Modality, RoutineUnitExercise } from "@/types";

export interface StartSessionParams {
  date: string;
  modality: Modality;
  splitId: number | null;
  unitId: number | null;
  programWeekId: number | null;
  /** Plan targets to start from; their exercises become the first rows. */
  targets?: RoutineUnitExercise[];
  /** Ready-made rows, used instead of `targets` (repeat last workout). */
  items?: { exercise: Exercise; targets?: RoutineUnitExercise }[];
}

/**
 * Creates the live session from a plan day, a repeated workout or a free
 * modality, and returns its id. Distance modalities have no exercise picker (the
 * session just is the activity), so a session with no rows is seeded with the
 * modality's own exercise.
 */
export function useStartSession() {
  const recorder = useSessionRecorder();
  const { startResolvedSession } = recorder;

  return useCallback(
    (params: StartSessionParams): number => {
      const modalityExercises = getExercises({ modality: params.modality });
      let items = params.items;
      if (!items) {
        const exerciseById = new Map<number, Exercise>(modalityExercises.map((e) => [e.id, e]));
        items = (params.targets ?? [])
          .map((t) => {
            const exercise = exerciseById.get(t.exercise_id);
            return exercise ? { exercise, targets: t } : null;
          })
          .filter((x): x is { exercise: Exercise; targets: RoutineUnitExercise } => x != null);
      }
      if (isDistanceModality(params.modality) && items.length === 0 && modalityExercises.length > 0) {
        const defaultName = modalityConfig(params.modality).defaultExerciseName;
        const seeded = modalityExercises.find((e) => e.name === defaultName) ?? modalityExercises[0];
        items = [{ exercise: seeded }];
      }
      return startResolvedSession({
        date: params.date,
        modality: params.modality,
        splitId: params.splitId,
        unitId: params.unitId,
        programWeekId: params.programWeekId,
        name: null,
        notes: null,
        photoUris: [],
        exercises: items,
      });
    },
    [startResolvedSession],
  );
}

type Routine = ReturnType<typeof useRoutine>;

/**
 * The three ways to begin a workout, shared by the "Registrar treino" sheet and
 * the Histórico's Hoje block so both create the same session (targets, program
 * week and exercise order included). Each one creates the live session and
 * throws when it cannot; the caller shows the error and navigates.
 */
export function useSessionStarters(routine: Routine) {
  const start = useStartSession();
  const { resolvedTargetsForUnit, splits, unitsBySplit } = routine;

  /** A day of a split, with the plan's targets for `date`. */
  const startEntry = useCallback(
    (target: DayScheduleEntry, date: string): void => {
      if (!target.unit) return;
      const { exercises, programWeekId } = resolvedTargetsForUnit(target.unit, target.split, date);
      start({
        date,
        modality: target.split.modality,
        splitId: target.split.id,
        unitId: target.unit.id,
        programWeekId,
        targets: exercises,
      });
    },
    [resolvedTargetsForUnit, start],
  );

  /** A free workout of one modality. */
  const startFree = useCallback(
    (modality: Modality, date: string): void => {
      start({ date, modality, splitId: null, unitId: null, programWeekId: null });
    },
    [start],
  );

  /** The last strength workout again, keeping the plan targets when its day still exists. */
  const startRepeat = useCallback(
    (last: LastStrengthSession, exercises: Exercise[], date: string): void => {
      const split = last.split_id != null ? splits.find((s) => s.id === last.split_id) : undefined;
      const unit = split ? (unitsBySplit[split.id] ?? []).find((u) => u.id === last.unit_id) : undefined;
      const resolved = split && unit ? resolvedTargetsForUnit(unit, split, date) : null;
      const targetsByExercise = new Map((resolved?.exercises ?? []).map((t) => [t.exercise_id, t]));
      start({
        date,
        modality: last.modality,
        splitId: split?.id ?? null,
        unitId: unit?.id ?? null,
        programWeekId: resolved?.programWeekId ?? null,
        items: exercises.map((exercise) => ({ exercise, targets: targetsByExercise.get(exercise.id) })),
      });
    },
    [resolvedTargetsForUnit, splits, unitsBySplit, start],
  );

  return { startEntry, startFree, startRepeat };
}
