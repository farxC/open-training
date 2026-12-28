import { useCallback } from "react";
import { useRecorderContext } from "@/context/SessionRecorderContext";
import {
  createSession,
  updateSession,
  deleteSession,
  addSet,
  updateSet,
  deleteSet,
  getSetsBySession,
  addSessionPhoto,
  addSessionExercise,
  removeSessionExercise,
  reorderSessionExercises,
  resolveDefaultExercise,
  getSessionExercise,
  swapSessionExerciseVariation,
  getExerciseById,
} from "@/db/queries";
import type { Exercise, Modality, RoutineUnitExercise, WorkoutSet } from "@/types";

export function useSessionRecorder() {
  const {
    state,
    start,
    startTimer: dispatchStartTimer,
    addExercise,
    addExercises,
    removeExercise,
    reorderExercises,
    replaceExercise,
    finish,
    discard,
  } = useRecorderContext();

  const startResolvedSession = useCallback(
    (payload: {
      date: string;
      modality: Modality;
      splitId: number | null;
      unitId: number | null;
      programWeekId: number | null;
      name: string | null;
      notes: string | null;
      photoUris: string[];
      exercises: { exercise: Exercise; targets?: RoutineUnitExercise }[];
    }) => {
      // A routine referencing a root exercise that has variations should start
      // the session on its current default variation, not the root itself. A
      // no-op for a variation or a root without variations.
      const resolvedExercises = payload.exercises.map((item) => {
        const resolvedId = resolveDefaultExercise(item.exercise.id);
        if (resolvedId === item.exercise.id) return item;
        const resolved = getExerciseById(resolvedId);
        return resolved ? { ...item, exercise: resolved } : item;
      });

      const sessionId = createSession(payload.date, {
        name: payload.name,
        notes: payload.notes,
        modality: payload.modality,
        split_id: payload.splitId,
        unit_id: payload.unitId,
        program_week_id: payload.programWeekId,
      });
      payload.photoUris.forEach((uri, i) => addSessionPhoto(sessionId, uri, i));
      start(sessionId, payload.modality, payload.splitId, payload.unitId, payload.programWeekId);
      addExercises(resolvedExercises);
      // Persists the starting order — already the split's order, since payload.exercises
      // arrives ordered via getUnitExercises's ORDER BY re."order".
      resolvedExercises.forEach((item, i) => addSessionExercise(sessionId, item.exercise.id, i));
      return sessionId;
    },
    [start, addExercises]
  );

  const addExerciseToSession = useCallback(
    (exercise: Exercise) => {
      if (state.sessionId) addSessionExercise(state.sessionId, exercise.id);
      addExercise(exercise);
    },
    [addExercise, state.sessionId]
  );

  const addExercisesToSession = useCallback(
    (exercises: Exercise[]) => {
      if (state.sessionId) {
        const startIndex = state.selectedExercises.length;
        exercises.forEach((exercise, i) => addSessionExercise(state.sessionId!, exercise.id, startIndex + i));
      }
      addExercises(exercises.map((exercise) => ({ exercise })));
    },
    [addExercises, state.sessionId, state.selectedExercises.length]
  );

  const removeExerciseFromSession = useCallback(
    (exerciseId: number) => {
      // removeSessionExercise also cascades deleteSetsByExercise — without this, sets
      // logged before the removal used to survive invisibly and reappear when the
      // session was reopened later (getSessionWithSets derives its exercise list from
      // `sets`, not from recorder state).
      if (state.sessionId) removeSessionExercise(state.sessionId, exerciseId);
      removeExercise(exerciseId);
    },
    [removeExercise, state.sessionId]
  );

  const reorderExercisesInSession = useCallback(
    (orderedExerciseIds: number[]) => {
      if (state.sessionId) reorderSessionExercises(state.sessionId, orderedExerciseIds);
      reorderExercises(orderedExerciseIds);
    },
    [reorderExercises, state.sessionId]
  );

  /** Swaps the logged variation in place: saved sets move to the new exercise. */
  const swapExerciseVariation = useCallback(
    (fromExerciseId: number, exercise: Exercise) => {
      if (!state.sessionId) return;
      const current = getSessionExercise(state.sessionId, fromExerciseId);
      if (!current) return;
      swapSessionExerciseVariation(current.id, exercise.id);
      replaceExercise(fromExerciseId, exercise);
    },
    [state.sessionId, replaceExercise]
  );

  const addSetToSession = useCallback(
    (exerciseId: number, setData: { reps: number; weight_kg: number; rpe?: number; notes?: string }) => {
      if (!state.sessionId) return;
      const existing = getSetsBySession(state.sessionId).filter(
        (s) => s.exercise_id === exerciseId
      );
      addSet({
        session_id: state.sessionId,
        exercise_id: exerciseId,
        set_number: existing.length + 1,
        reps: setData.reps,
        weight_kg: setData.weight_kg,
        rpe: setData.rpe ?? null,
        rir: null,
        notes: setData.notes ?? null,
        distance_km: null,
        duration_sec: null,
        pace_sec: null,
        failure: 0,
      });
    },
    [state.sessionId]
  );

  const updateSetInSession = useCallback(
    (setId: number, patch: Partial<Omit<WorkoutSet, "id" | "session_id">>) => {
      updateSet(setId, patch);
    },
    []
  );

  const removeSetFromSession = useCallback((setId: number) => {
    deleteSet(setId);
  }, []);

  const startTimer = useCallback(() => {
    if (!state.sessionId) return;
    const now = new Date();
    updateSession(state.sessionId, { start_time: now.toISOString() });
    dispatchStartTimer(now);
  }, [state.sessionId, dispatchStartTimer]);

  const finishSession = useCallback(
    (durationSeconds: number, notes?: string) => {
      if (!state.sessionId) return;
      updateSession(state.sessionId, {
        notes: notes ?? null,
        duration_seconds: durationSeconds,
        end_time: new Date().toISOString(),
      });
      finish();
    },
    [state.sessionId, finish]
  );

  const discardSession = useCallback(() => {
    if (state.sessionId) {
      deleteSession(state.sessionId);
    }
    discard();
  }, [state.sessionId, discard]);

  return {
    ...state,
    startResolvedSession,
    startTimer,
    addExerciseToSession,
    addExercisesToSession,
    removeExerciseFromSession,
    reorderExercisesInSession,
    swapExerciseVariation,
    addSetToSession,
    updateSetInSession,
    removeSetFromSession,
    finishSession,
    discardSession,
  };
}
