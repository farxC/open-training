import { useCallback } from "react";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { getExercises } from "@/db/queries";
import { isDistanceModality, modalityConfig } from "@/data/modalities";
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
