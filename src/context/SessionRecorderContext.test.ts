import { reducer, type RecorderState } from "./SessionRecorderContext";
import { DEFAULT_EXERCISE_CONFIG } from "@/data/exerciseConfig";
import type { Exercise } from "@/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    muscle_groups: [{ muscle_group: "chest", counting_factor: 1 }],
    equipment: "barbell",
    type: "compound",
    is_custom: 0,
    modality: "musculacao",
    uuid: `uuid-${id}`,
    config: DEFAULT_EXERCISE_CONFIG,
    is_archived: 0,
    parent_exercise_id: null,
    is_default_variation: 0,
  };
}

const baseState: RecorderState = {
  sessionId: 1,
  startTime: null,
  selectedExercises: [],
  targetsByExerciseId: {},
  isRecording: true,
  modality: "musculacao",
  splitId: null,
  unitId: null,
  programWeekId: null,
};

describe("SessionRecorderContext reducer — REORDER_EXERCISES", () => {
  it("reorders selectedExercises to match the given id order", () => {
    const a = makeExercise(1, "Supino");
    const b = makeExercise(2, "Agachamento");
    const c = makeExercise(3, "Remada");
    const state: RecorderState = { ...baseState, selectedExercises: [a, b, c] };

    const next = reducer(state, { type: "REORDER_EXERCISES", orderedExerciseIds: [3, 1, 2] });

    expect(next.selectedExercises.map((e) => e.id)).toEqual([3, 1, 2]);
    // Same objects, not copies — identity is preserved for downstream memoization.
    expect(next.selectedExercises[0]).toBe(c);
  });

  it("drops ids that no longer exist in selectedExercises instead of inserting undefined", () => {
    const a = makeExercise(1, "Supino");
    const b = makeExercise(2, "Agachamento");
    const state: RecorderState = { ...baseState, selectedExercises: [a, b] };

    const next = reducer(state, { type: "REORDER_EXERCISES", orderedExerciseIds: [2, 1, 999] });

    expect(next.selectedExercises.map((e) => e.id)).toEqual([2, 1]);
  });

  it("leaves other state fields untouched", () => {
    const a = makeExercise(1, "Supino");
    const state: RecorderState = { ...baseState, selectedExercises: [a], startTime: new Date("2026-01-01") };

    const next = reducer(state, { type: "REORDER_EXERCISES", orderedExerciseIds: [1] });

    expect(next.sessionId).toBe(state.sessionId);
    expect(next.startTime).toBe(state.startTime);
    expect(next.isRecording).toBe(state.isRecording);
  });
});

describe("SessionRecorderContext reducer — REPLACE_EXERCISE", () => {
  it("swaps in place and carries the plan targets over", () => {
    const a = makeExercise(1, "A");
    const b = makeExercise(2, "B");
    const b2 = makeExercise(5, "B variation");
    const targets = { id: 9, exercise_id: 2 } as unknown as RecorderState["targetsByExerciseId"][number];
    const state: RecorderState = {
      ...baseState,
      selectedExercises: [a, b],
      targetsByExerciseId: { 2: targets },
    };
    const next = reducer(state, { type: "REPLACE_EXERCISE", fromExerciseId: 2, exercise: b2 });
    expect(next.selectedExercises.map((e) => e.id)).toEqual([1, 5]);
    expect(next.targetsByExerciseId).toEqual({ 5: targets });
  });
});
