import { createInMemoryDb } from "./testDb";
import { CREATE_INDEXES, CREATE_TABLES } from "../schema";
import type { DbHandle } from "../dbHandle";
import { sessionRecordEvents } from "../../utils/sessionRecords";
import { summarizeSession } from "../../utils/sessionSummary";

let mockDb: DbHandle;

jest.mock("../client", () => ({
  get db() {
    return mockDb;
  },
}));

import {
  createExercise,
  createSplit,
  createUnit,
  getUnitExercises,
  addUnitExercise,
  removeUnitExercise,
  reorderUnitExercises,
  createSession,
  addSet,
  getSetsBySession,
  getSessionWithSets,
  getSessionExercises,
  addSessionExercise,
  removeSessionExercise,
  reorderSessionExercises,
  updateExerciseMuscleGroups,
  getMuscleSeriesForSession,
  getMuscleSeriesInRange,
  getMuscleExerciseSeriesInRange,
  getSetsInRange,
  getExercises,
  getDistanceRecords,
  getExerciseDailyMaxes,
  getStrengthRecords,
  getPreviousSetsForExercises,
  getRecentExerciseIds,
  getExerciseLastUsedDates,
  getStrengthMaxBefore,
  getLastStrengthSession,
  getSessions,
  getSessionGroupBreakdown,
  getStrengthSessionMaxes,
  getSessionDatesByModality,
  updateSession,
  addSessionPhoto,
  deleteSession,
  getExerciseConfig,
  updateExerciseConfig,
  updateSessionExerciseConfig,
  resetSessionExerciseConfig,
  updateExercise,
  archiveExercise,
  unarchiveExercise,
  ExerciseNameTakenError,
  createVariation,
  setDefaultVariation,
  getVariations,
  getExerciseById,
  resolveDefaultExercise,
  swapSessionExerciseVariation,
  NestedVariationError,
  InvalidVariationSwapError,
  VariationAlreadyInSessionError,
} from "../queries";
import { DEFAULT_EXERCISE_CONFIG } from "../../data/exerciseConfig";
import type { ExerciseConfig, Modality } from "../../types";

function baseUnitExercise(unitId: number, exerciseId: number, order: number) {
  return {
    unit_id: unitId,
    exercise_id: exerciseId,
    order,
    target_sets: 3,
    target_reps: 8,
    target_reps_max: null,
    target_weight_kg: null,
    target_distance_km: null,
    target_duration_min: null,
    run_type: null,
    target_pace_sec: null,
    interval_reps: null,
    interval_work_sec: null,
    interval_work_km: null,
    interval_rest_sec: null,
  };
}

beforeEach(async () => {
  mockDb = await createInMemoryDb();
  for (const sql of CREATE_TABLES) mockDb.execSync(sql);
  for (const sql of CREATE_INDEXES) mockDb.execSync(sql);
});

describe("routine_unit_exercises reorder/remove", () => {
  function setupUnitWithThreeExercises() {
    const splitId = createSplit({ name: "Push Pull Legs", mode: "cyclic", modality: "musculacao" });
    const unitId = createUnit({ split_id: splitId, ordinal: 0, label: "Push" });
    const a = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const b = createExercise({
      name: "Desenvolvimento", muscle_groups: ["shoulders"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const c = createExercise({
      name: "Tríceps", muscle_groups: ["triceps"], equipment: "cable", type: "isolation", modality: "musculacao", is_custom: 0,
    });
    const idA = addUnitExercise(baseUnitExercise(unitId, a.id, 0));
    const idB = addUnitExercise(baseUnitExercise(unitId, b.id, 1));
    const idC = addUnitExercise(baseUnitExercise(unitId, c.id, 2));
    return { unitId, idA, idB, idC };
  }

  it("reorderUnitExercises writes the new order", () => {
    const { unitId, idA, idB, idC } = setupUnitWithThreeExercises();

    reorderUnitExercises(unitId, [idC, idA, idB]);

    const ordered = getUnitExercises(unitId);
    expect(ordered.map((re) => re.id)).toEqual([idC, idA, idB]);
    expect(ordered.map((re) => re.order)).toEqual([0, 1, 2]);
  });

  it("removeUnitExercise repacks remaining order values, closing the gap", () => {
    const { unitId, idA, idB, idC } = setupUnitWithThreeExercises();

    removeUnitExercise(idA);

    const remaining = getUnitExercises(unitId);
    expect(remaining.map((re) => re.id)).toEqual([idB, idC]);
    // Order values must be sequential 0..n-1 with no gap left behind.
    expect(remaining.map((re) => re.order)).toEqual([0, 1]);
  });
});

describe("session_exercises", () => {
  function setupExercises() {
    const ex1 = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const ex2 = createExercise({
      name: "Agachamento", muscle_groups: ["legs"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const ex3 = createExercise({
      name: "Remada", muscle_groups: ["back"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    return { ex1, ex2, ex3 };
  }

  it("addSessionExercise appends by default and getSessionExercises returns them in order", () => {
    const { ex1, ex2 } = setupExercises();
    const sessionId = createSession("2026-01-01");

    addSessionExercise(sessionId, ex1.id);
    addSessionExercise(sessionId, ex2.id);

    const rows = getSessionExercises(sessionId);
    expect(rows.map((r) => r.exercise_id)).toEqual([ex1.id, ex2.id]);
    expect(rows.map((r) => r.order)).toEqual([0, 1]);
    expect(rows[0].exercise_name).toBe("Supino");
  });

  it("addSessionExercise is a no-op when the pair already exists (UNIQUE constraint)", () => {
    const { ex1 } = setupExercises();
    const sessionId = createSession("2026-01-01");

    addSessionExercise(sessionId, ex1.id);
    addSessionExercise(sessionId, ex1.id);

    expect(getSessionExercises(sessionId)).toHaveLength(1);
  });

  it("reorderSessionExercises writes the new order", () => {
    const { ex1, ex2, ex3 } = setupExercises();
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex1.id);
    addSessionExercise(sessionId, ex2.id);
    addSessionExercise(sessionId, ex3.id);

    reorderSessionExercises(sessionId, [ex3.id, ex1.id, ex2.id]);

    const rows = getSessionExercises(sessionId);
    expect(rows.map((r) => r.exercise_id)).toEqual([ex3.id, ex1.id, ex2.id]);
  });

  it("removeSessionExercise cascades to delete that exercise's sets and repacks order", () => {
    const { ex1, ex2, ex3 } = setupExercises();
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex1.id);
    addSessionExercise(sessionId, ex2.id);
    addSessionExercise(sessionId, ex3.id);
    addSet({
      session_id: sessionId, exercise_id: ex2.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    removeSessionExercise(sessionId, ex2.id);

    const rows = getSessionExercises(sessionId);
    expect(rows.map((r) => r.exercise_id)).toEqual([ex1.id, ex3.id]);
    expect(rows.map((r) => r.order)).toEqual([0, 1]);
    expect(getSetsBySession(sessionId).filter((s) => s.exercise_id === ex2.id)).toHaveLength(0);
  });

  it("getSessionWithSets groups sets by session_exercises order, not insertion order", () => {
    const { ex1, ex2 } = setupExercises();
    const sessionId = createSession("2026-01-01");
    // Exercise 2 is logged first (lower set id) but placed AFTER exercise 1 in session_exercises.
    addSet({
      session_id: sessionId, exercise_id: ex2.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    addSet({
      session_id: sessionId, exercise_id: ex1.id, set_number: 1, reps: 8, weight_kg: 40,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    addSessionExercise(sessionId, ex1.id, 0);
    addSessionExercise(sessionId, ex2.id, 1);

    const session = getSessionWithSets(sessionId);
    expect(session!.sets.map((s) => s.exercise_id)).toEqual([ex1.id, ex2.id]);
  });
});

describe("exercise_config", () => {
  it("createExercise seeds a default-valued config row", () => {
    const ex = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    expect(getExerciseConfig(ex.id)).toEqual(DEFAULT_EXERCISE_CONFIG);
    expect(getExercises().find((e) => e.id === ex.id)!.config).toEqual(DEFAULT_EXERCISE_CONFIG);
  });

  it("updateExerciseConfig fully replaces the config", () => {
    const ex = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    const config: ExerciseConfig = {
      resistance_curve: "bell",
      load_type: "pulley",
      pulley_type: "fixed",
      laterality: "unilateral",
      rom: "partial",
      uses_bench: 1,
      bench_angle_degrees: 30,
      grip_type: "supinated",
      grip_width: "close",
      uses_bodyweight: 1,
      load_mode: "assisted",
    };
    updateExerciseConfig(ex.id, config);

    expect(getExerciseConfig(ex.id)).toEqual(config);
  });

  it("updateExerciseConfig forces pulley_type to null when load_type isn't pulley", () => {
    const ex = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    updateExerciseConfig(ex.id, {
      ...DEFAULT_EXERCISE_CONFIG,
      load_type: "free",
      pulley_type: "mobile", // inconsistent input — should be dropped
    });

    expect(getExerciseConfig(ex.id).pulley_type).toBeNull();
  });

  it("updateExerciseConfig forces bench_angle_degrees to null when uses_bench is 0", () => {
    const ex = createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    updateExerciseConfig(ex.id, {
      ...DEFAULT_EXERCISE_CONFIG,
      uses_bench: 0,
      bench_angle_degrees: 30, // inconsistent input — should be dropped
    });

    expect(getExerciseConfig(ex.id).bench_angle_degrees).toBeNull();
  });

  it("updateExerciseConfig keeps a positive/negative bench angle when uses_bench is 1", () => {
    const ex = createExercise({
      name: "Supino inclinado", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    updateExerciseConfig(ex.id, {
      ...DEFAULT_EXERCISE_CONFIG,
      resistance_curve: "ascending",
      uses_bench: 1,
      bench_angle_degrees: -15,
    });

    expect(getExerciseConfig(ex.id).bench_angle_degrees).toBe(-15);
  });

  it("updateExerciseConfig forces load_mode to null when uses_bodyweight is 0", () => {
    const ex = createExercise({
      name: "Remada", muscle_groups: ["back"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    updateExerciseConfig(ex.id, {
      ...DEFAULT_EXERCISE_CONFIG,
      uses_bodyweight: 0,
      load_mode: "assisted", // inconsistent input — should be dropped
    });

    expect(getExerciseConfig(ex.id).load_mode).toBeNull();
  });

  it("keeps a null grip as 'not applicable' rather than coercing it to a value", () => {
    const ex = createExercise({
      name: "Leg press", muscle_groups: ["legs"], equipment: "machine", type: "compound", modality: "musculacao", is_custom: 0,
    });

    updateExerciseConfig(ex.id, { ...DEFAULT_EXERCISE_CONFIG, grip_type: null, grip_width: null });

    const config = getExerciseConfig(ex.id);
    expect(config.grip_type).toBeNull();
    expect(config.grip_width).toBeNull();
  });
});

describe("exercise identity edits", () => {
  function setup() {
    return createExercise({
      name: "Supino reto", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
  }

  it("a rename propagates to sessions already recorded", () => {
    const ex = setup();
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex.id);

    updateExercise(ex.id, {
      name: "Supino reto com barra", equipment: "barbell", type: "compound", modality: "musculacao",
    });

    expect(getSessionExercises(sessionId)[0].exercise_name).toBe("Supino reto com barra");
  });

  it("rejects a rename that collides with another exercise", () => {
    const ex = setup();
    createExercise({
      name: "Supino inclinado", muscle_groups: ["chest"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });

    expect(() =>
      updateExercise(ex.id, {
        name: "Supino inclinado", equipment: "barbell", type: "compound", modality: "musculacao",
      })
    ).toThrow(ExerciseNameTakenError);
    expect(getExercises().find((e) => e.id === ex.id)!.name).toBe("Supino reto");
  });

  it("allows saving an exercise under its own unchanged name", () => {
    const ex = setup();
    expect(() =>
      updateExercise(ex.id, {
        name: "Supino reto", equipment: "dumbbell", type: "compound", modality: "musculacao",
      })
    ).not.toThrow();
    expect(getExercises().find((e) => e.id === ex.id)!.equipment).toBe("dumbbell");
  });

  it("archiving hides the exercise from listings but keeps its history readable", () => {
    const ex = setup();
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex.id);

    archiveExercise(ex.id);

    expect(getExercises().find((e) => e.id === ex.id)).toBeUndefined();
    expect(getExercises({ include_archived: true }).find((e) => e.id === ex.id)!.is_archived).toBe(1);
    expect(getSessionExercises(sessionId)[0].exercise_name).toBe("Supino reto");

    unarchiveExercise(ex.id);
    expect(getExercises().find((e) => e.id === ex.id)).toBeDefined();
  });
});

describe("session_exercise_config snapshots", () => {
  const SETUP_CONFIG: ExerciseConfig = {
    ...DEFAULT_EXERCISE_CONFIG,
    resistance_curve: "ascending",
    load_type: "pulley",
    pulley_type: "mobile",
    grip_type: "pronated",
  };

  function setupExercise() {
    const ex = createExercise({
      name: "Cadeira extensora", muscle_groups: ["legs"], equipment: "machine", type: "isolation", modality: "musculacao", is_custom: 0,
    });
    updateExerciseConfig(ex.id, SETUP_CONFIG);
    return ex;
  }

  it("adding an exercise to a session copies the exercise's current config", () => {
    const ex = setupExercise();
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex.id);

    expect(getSessionExercises(sessionId)[0].config).toEqual(SETUP_CONFIG);
  });

  it("editing the default leaves recorded sessions alone and applies to the next one", () => {
    const ex = setupExercise();
    const past = createSession("2026-01-01");
    addSessionExercise(past, ex.id);

    updateExerciseConfig(ex.id, { ...SETUP_CONFIG, resistance_curve: "bell", grip_type: "neutral" });

    const future = createSession("2026-02-01");
    addSessionExercise(future, ex.id);

    expect(getSessionExercises(past)[0].config.resistance_curve).toBe("ascending");
    expect(getSessionExercises(past)[0].config.grip_type).toBe("pronated");
    expect(getSessionExercises(future)[0].config.resistance_curve).toBe("bell");
    expect(getSessionExercises(future)[0].config.grip_type).toBe("neutral");
  });

  it("applyToHistory rewrites the snapshots of sessions already recorded", () => {
    const ex = setupExercise();
    const past = createSession("2026-01-01");
    addSessionExercise(past, ex.id);

    updateExerciseConfig(
      ex.id,
      { ...SETUP_CONFIG, resistance_curve: "bell" },
      { applyToHistory: true }
    );

    expect(getSessionExercises(past)[0].config.resistance_curve).toBe("bell");
  });

  it("only rewrites the edited exercise's snapshots", () => {
    const ex = setupExercise();
    const other = createExercise({
      name: "Mesa flexora", muscle_groups: ["femoral"], equipment: "machine", type: "isolation", modality: "musculacao", is_custom: 0,
    });
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex.id);
    addSessionExercise(sessionId, other.id);

    updateExerciseConfig(ex.id, { ...SETUP_CONFIG, rom: "partial" }, { applyToHistory: true });

    const rows = getSessionExercises(sessionId);
    expect(rows.find((r) => r.exercise_id === ex.id)!.config.rom).toBe("partial");
    expect(rows.find((r) => r.exercise_id === other.id)!.config.rom).toBe("full");
  });

  it("updateSessionExerciseConfig edits one session without touching the exercise default", () => {
    const ex = setupExercise();
    const sessionId = createSession("2026-01-01");
    const sessionExerciseId = addSessionExercise(sessionId, ex.id);

    updateSessionExerciseConfig(sessionExerciseId, { ...SETUP_CONFIG, pulley_type: "fixed" });

    expect(getSessionExercises(sessionId)[0].config.pulley_type).toBe("fixed");
    expect(getExerciseConfig(ex.id).pulley_type).toBe("mobile");
  });

  it("normalises a session snapshot the same way the default is normalised", () => {
    const ex = setupExercise();
    const sessionId = createSession("2026-01-01");
    const sessionExerciseId = addSessionExercise(sessionId, ex.id);

    updateSessionExerciseConfig(sessionExerciseId, {
      ...SETUP_CONFIG,
      uses_bench: 0,
      bench_angle_degrees: 45, // inconsistent input — should be dropped
    });

    expect(getSessionExercises(sessionId)[0].config.bench_angle_degrees).toBeNull();
  });

  it("resetSessionExerciseConfig re-copies the exercise's current default", () => {
    const ex = setupExercise();
    const sessionId = createSession("2026-01-01");
    const sessionExerciseId = addSessionExercise(sessionId, ex.id);
    updateSessionExerciseConfig(sessionExerciseId, { ...SETUP_CONFIG, rom: "partial" });

    updateExerciseConfig(ex.id, { ...SETUP_CONFIG, resistance_curve: "constant" });
    resetSessionExerciseConfig(sessionExerciseId, ex.id);

    const config = getSessionExercises(sessionId)[0].config;
    expect(config.rom).toBe("full");
    expect(config.resistance_curve).toBe("constant");
  });

  it("re-adding an exercise already in the session preserves its edited snapshot", () => {
    const ex = setupExercise();
    const sessionId = createSession("2026-01-01");
    const sessionExerciseId = addSessionExercise(sessionId, ex.id);
    updateSessionExerciseConfig(sessionExerciseId, { ...SETUP_CONFIG, rom: "partial" });

    const again = addSessionExercise(sessionId, ex.id);

    expect(again).toBe(sessionExerciseId);
    expect(getSessionExercises(sessionId)[0].config.rom).toBe("partial");
    expect(getSessionExercises(sessionId)).toHaveLength(1);
  });

  it("snapshots the muscle groups and their counting factors", () => {
    const ex = setupExercise();
    updateExerciseMuscleGroups(ex.id, [
      { muscle_group: "legs", counting_factor: 1 },
      { muscle_group: "glutes", counting_factor: 0.5 },
    ]);
    const sessionId = createSession("2026-01-01");
    addSessionExercise(sessionId, ex.id);

    expect(getSessionExercises(sessionId)[0].muscle_groups).toEqual(
      expect.arrayContaining([
        { muscle_group: "legs", counting_factor: 1 },
        { muscle_group: "glutes", counting_factor: 0.5 },
      ])
    );
  });
});

describe("getMuscleSeriesInRange", () => {
  it("sums counting_factor per muscle group, fanning out sets that hit multiple muscles", () => {
    // Bench press: chest full set, triceps/shoulders half set each.
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps", "shoulders"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
      { muscle_group: "shoulders", counting_factor: 0.5 },
    ]);
    // Isolation curl, also hitting triceps at a different factor to prove the sum
    // is per (exercise, muscle) — not a single global factor per muscle name.
    const pushdown = createExercise({
      name: "Tríceps pulley", muscle_groups: ["triceps"],
      equipment: "cable", type: "isolation", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(pushdown.id, [{ muscle_group: "triceps", counting_factor: 1 }]);

    const sessionId = createSession("2026-01-01");
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 2, reps: 8, weight_kg: 65,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    addSet({
      session_id: sessionId, exercise_id: pushdown.id, set_number: 1, reps: 12, weight_kg: 20,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    const result = getMuscleSeriesInRange("musculacao", "2026-01-01", "2026-01-01");

    expect(result).toEqual(
      expect.arrayContaining([
        { muscle_group: "chest", total_series: 2 }, // 2 bench sets × 1.0
        { muscle_group: "shoulders", total_series: 1 }, // 2 bench sets × 0.5
        { muscle_group: "triceps", total_series: 2 }, // 2 bench sets × 0.5 + 1 pushdown set × 1.0
      ])
    );
  });

  it("reads the snapshot: re-weighting an exercise doesn't move series already logged", () => {
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
    ]);
    const sessionId = createSession("2026-01-01");
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    // Triceps re-weighted up, and a whole new muscle group added, after the fact.
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 1 },
      { muscle_group: "shoulders", counting_factor: 0.5 },
    ]);

    expect(getMuscleSeriesInRange("musculacao", "2026-01-01", "2026-01-31")).toEqual(
      expect.arrayContaining([
        { muscle_group: "chest", total_series: 1 },
        { muscle_group: "triceps", total_series: 0.5 }, // still the logged weighting
      ])
    );
    expect(
      getMuscleSeriesForSession(sessionId).some((r) => r.muscle_group === "shoulders")
    ).toBe(false);

    // …until the user explicitly says the weighting was wrong all along.
    updateExerciseMuscleGroups(
      bench.id,
      [
        { muscle_group: "chest", counting_factor: 1 },
        { muscle_group: "triceps", counting_factor: 1 },
      ],
      { applyToHistory: true }
    );

    expect(getMuscleSeriesForSession(sessionId)).toEqual(
      expect.arrayContaining([
        { muscle_group: "chest", total_series: 1 },
        { muscle_group: "triceps", total_series: 1 },
      ])
    );
  });

  it("excludes sets outside the date range and outside the requested modality", () => {
    const ex = createExercise({
      name: "Supino reto", muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const inRange = createSession("2026-01-15");
    const outOfRange = createSession("2026-02-01");
    addSet({
      session_id: inRange, exercise_id: ex.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    addSet({
      session_id: outOfRange, exercise_id: ex.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    const result = getMuscleSeriesInRange("musculacao", "2026-01-01", "2026-01-31");

    expect(result).toEqual([{ muscle_group: "chest", total_series: 1 }]);
  });
});

describe("getMuscleExerciseSeriesInRange", () => {
  it("breaks a group's series down by exercise, keeping each pair's own weighting", () => {
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
    ]);
    const fly = createExercise({
      name: "Crucifixo", muscle_groups: ["chest"],
      equipment: "cable", type: "isolation", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(fly.id, [{ muscle_group: "chest", counting_factor: 1 }]);

    // Two sessions, so the session count is more than a set count in disguise.
    for (const [date, benchSets, flySets] of [
      ["2026-01-05", 2, 1],
      ["2026-01-08", 2, 0],
    ] as const) {
      const sessionId = createSession(date);
      for (let i = 1; i <= benchSets; i++) {
        addSet({
          session_id: sessionId, exercise_id: bench.id, set_number: i, reps: 10, weight_kg: 60,
          rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
        });
      }
      for (let i = 1; i <= flySets; i++) {
        addSet({
          session_id: sessionId, exercise_id: fly.id, set_number: i, reps: 12, weight_kg: 15,
          rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
        });
      }
    }

    const rows = getMuscleExerciseSeriesInRange("musculacao", "2026-01-01", "2026-01-31");
    const find = (group: string, exerciseId: number) =>
      rows.find((r) => r.muscle_group === group && r.exercise_id === exerciseId);

    expect(find("chest", bench.id)).toEqual({
      muscle_group: "chest", exercise_id: bench.id, exercise_name: "Supino reto",
      total_series: 4, raw_sets: 4, session_count: 2,
    });
    expect(find("chest", fly.id)).toEqual({
      muscle_group: "chest", exercise_id: fly.id, exercise_name: "Crucifixo",
      total_series: 1, raw_sets: 1, session_count: 1,
    });
    // Same four sets, half credit — raw_sets is what makes the ½× readable.
    expect(find("triceps", bench.id)).toEqual({
      muscle_group: "triceps", exercise_id: bench.id, exercise_name: "Supino reto",
      total_series: 2, raw_sets: 4, session_count: 2,
    });

    // The whole point of the drill-down: the children add up to the group row.
    const chestTotal = rows
      .filter((r) => r.muscle_group === "chest")
      .reduce((sum, r) => sum + r.total_series, 0);
    const groupRow = getMuscleSeriesInRange("musculacao", "2026-01-01", "2026-01-31").find(
      (r) => r.muscle_group === "chest"
    );
    expect(chestTotal).toBe(groupRow!.total_series);
  });

  it("excludes sets outside the date range and outside the requested modality", () => {
    const ex = createExercise({
      name: "Supino reto", muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const inRange = createSession("2026-01-15");
    const outOfRange = createSession("2026-02-01");
    const otherModality = createSession("2026-01-16", { modality: "corrida" });
    for (const sessionId of [inRange, outOfRange, otherModality]) {
      addSet({
        session_id: sessionId, exercise_id: ex.id, set_number: 1, reps: 10, weight_kg: 60,
        rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
      });
    }

    const rows = getMuscleExerciseSeriesInRange("musculacao", "2026-01-01", "2026-01-31");
    expect(rows).toEqual([
      {
        muscle_group: "chest", exercise_id: ex.id, exercise_name: "Supino reto",
        total_series: 1, raw_sets: 1, session_count: 1,
      },
    ]);
  });

  it("reads the snapshot, so re-weighting an exercise leaves logged series alone", () => {
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
    ]);
    const sessionId = createSession("2026-01-05");
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    updateExerciseMuscleGroups(bench.id, [{ muscle_group: "chest", counting_factor: 0.5 }]);

    const rows = getMuscleExerciseSeriesInRange("musculacao", "2026-01-01", "2026-01-31");
    expect(rows.find((r) => r.muscle_group === "chest")!.total_series).toBe(1);
    expect(rows.find((r) => r.muscle_group === "triceps")!.total_series).toBe(0.5);
  });

  it("returns nothing for a window with no sessions", () => {
    expect(getMuscleExerciseSeriesInRange("musculacao", "2026-06-01", "2026-06-30")).toEqual([]);
  });
});

describe("records are scoped to a single modality", () => {
  // No muscle groups: endurance exercises carry none, matching what the seeds
  // and the picker now create.
  function logDistance(modality: Modality, date: string, distanceKm: number, paceSec: number): number {
    const ex = createExercise({
      name: `Atividade ${modality}-${date}`, muscle_groups: [],
      equipment: "bodyweight", type: "compound", modality, is_custom: 0,
    });
    const sessionId = createSession(date, { modality });
    addSet({
      session_id: sessionId, exercise_id: ex.id, set_number: 1, reps: 0, weight_kg: 0,
      rpe: null, rir: null, notes: null,
      distance_km: distanceKm, duration_sec: distanceKm * paceSec, pace_sec: paceSec, failure: 0,
    });
    return sessionId;
  }

  it("reports no muscle series for an endurance session", () => {
    const swim = logDistance("natacao", "2026-01-14", 1.5, 1200);
    expect(getMuscleSeriesForSession(swim)).toEqual([]);
  });

  it("never mixes one distance modality's records into another's", () => {
    logDistance("corrida", "2026-01-10", 10, 300); // 10 km @ 5:00/km
    logDistance("ciclismo", "2026-01-11", 40, 120); // 40 km @ 30 km/h

    const run = getDistanceRecords("corrida");
    expect(run.longest_distance_km).toBe(10);
    expect(run.fastest_pace_sec).toBe(300);
    expect(run.longest_distance_on).toBe("2026-01-10");

    const bike = getDistanceRecords("ciclismo");
    expect(bike.longest_distance_km).toBe(40);
    expect(bike.fastest_pace_sec).toBe(120);

    // Natação has nothing logged — it must read empty, not fall back to another modality.
    const swim = getDistanceRecords("natacao");
    expect(swim.longest_distance_km).toBeNull();
    expect(swim.fastest_pace_sec).toBeNull();
    expect(swim.longest_duration_sec).toBeNull();
  });

  it("keeps strength records out of distance sessions", () => {
    const bench = createExercise({
      name: "Supino", muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const strengthSession = createSession("2026-01-12", { modality: "musculacao" });
    addSet({
      session_id: strengthSession, exercise_id: bench.id, set_number: 1, reps: 5, weight_kg: 100,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    logDistance("caminhada", "2026-01-13", 6, 600);

    const records = getStrengthRecords("musculacao");
    expect(records).toHaveLength(1);
    expect(records[0].max_weight_kg).toBe(100);
    expect(getStrengthRecords("caminhada")).toEqual([]);
  });
});

describe("getStrengthRecords muscle groups", () => {
  function logRecord(exerciseId: number, weightKg: number) {
    const sessionId = createSession("2026-03-01", { modality: "musculacao" });
    addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: 1, reps: 5,
      weight_kg: weightKg, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
  }

  it("files a record only under the groups the exercise emphasises most", () => {
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
    ]);
    logRecord(bench.id, 100);

    expect(getStrengthRecords("musculacao")[0].muscle_groups).toEqual(["chest"]);
  });

  // Regression: every seeded exercise carries all its groups at factor 1, so the
  // squat (legs, glutes, core) used to be listed as a Core record and again under
  // Glutes and Legs — the same lift three times on the shelf.
  it("files an exercise that emphasises its groups equally under the first one only", () => {
    const squat = createExercise({
      name: "Agachamento", muscle_groups: ["legs", "glutes", "core"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(squat.id, [
      { muscle_group: "legs", counting_factor: 1 },
      { muscle_group: "glutes", counting_factor: 1 },
      { muscle_group: "core", counting_factor: 1 },
    ]);
    logRecord(squat.id, 100);

    expect(getStrengthRecords("musculacao")[0].muscle_groups).toEqual(["legs"]);
  });

  it("does not orphan an exercise configured entirely at half a set (files it under its first group)", () => {
    const carry = createExercise({
      name: "Farmer's walk", muscle_groups: ["core", "back"],
      equipment: "dumbbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(carry.id, [
      { muscle_group: "core", counting_factor: 0.5 },
      { muscle_group: "back", counting_factor: 0.5 },
    ]);
    logRecord(carry.id, 40);

    expect(getStrengthRecords("musculacao")[0].muscle_groups).toEqual(["core"]);
  });
});

describe("getExercises muscle group order", () => {
  // Regression (E2E): the groups came back alphabetically (the index order), so a
  // squat seeded legs/glutes/core, all at 1x, filed under "Core" in the picker, in
  // the finish summary and in "Repetir último", and the Pernas chip missed it.
  it("lists an exercise's groups in the order it was created with", () => {
    const squat = createExercise({
      name: "Barbell Back Squat", muscle_groups: ["legs", "glutes", "core"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    createExercise({
      name: "Bench", muscle_groups: ["triceps", "chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    const listed = getExercises();
    expect(listed.find((e) => e.id === squat.id)!.muscle_groups.map((g) => g.muscle_group)).toEqual([
      "legs", "glutes", "core",
    ]);
    expect(listed.find((e) => e.name === "Bench")!.muscle_groups.map((g) => g.muscle_group)).toEqual([
      "triceps", "chest",
    ]);
  });
});

describe("getExerciseDailyMaxes", () => {
  function benchPress() {
    return createExercise({
      name: "Supino reto", muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
  }

  function logSet(exerciseId: number, date: string, weightKg: number, setNumber = 1) {
    const sessionId = createSession(date, { modality: "musculacao" });
    addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: setNumber, reps: 5,
      weight_kg: weightKg, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
    return sessionId;
  }

  it("returns the heaviest set of each day, oldest first", () => {
    const bench = benchPress();
    const heavyDay = createSession("2026-02-10", { modality: "musculacao" });
    for (const [i, weight] of [80, 95, 90].entries()) {
      addSet({
        session_id: heavyDay, exercise_id: bench.id, set_number: i + 1, reps: 5,
        weight_kg: weight, rpe: null, rir: null, notes: null,
        distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
      });
    }
    logSet(bench.id, "2026-01-05", 85);

    expect(getExerciseDailyMaxes("musculacao")).toEqual([
      { exercise_id: bench.id, date: "2026-01-05", max_weight_kg: 85 },
      { exercise_id: bench.id, date: "2026-02-10", max_weight_kg: 95 },
    ]);
  });

  it("skips bodyweight sets and other modalities", () => {
    const bench = benchPress();
    logSet(bench.id, "2026-01-05", 85);
    logSet(bench.id, "2026-01-06", 0); // bodyweight — no load to compare

    const rows = getExerciseDailyMaxes("musculacao");
    expect(rows.map((r) => r.date)).toEqual(["2026-01-05"]);
    expect(getExerciseDailyMaxes("corrida")).toEqual([]);
  });
});

describe("getSetsInRange", () => {
  function benchWithFactors() {
    const bench = createExercise({
      name: "Supino reto", muscle_groups: ["chest", "triceps"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
    updateExerciseMuscleGroups(bench.id, [
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "triceps", counting_factor: 0.5 },
    ]);
    return bench;
  }

  it("returns the session's snapshot muscle groups for each set", () => {
    const bench = benchWithFactors();
    const sessionId = createSession("2026-01-01");
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    const rows = getSetsInRange("musculacao", "2026-01-01", "2026-01-01");
    expect(rows).toHaveLength(1);
    expect(rows[0].muscle_groups.sort()).toEqual(["chest", "triceps"]);
  });

  it("does not fan out the set row itself — one row per set, whatever the muscle count", () => {
    const bench = benchWithFactors();
    const sessionId = createSession("2026-01-01");
    for (const setNumber of [1, 2, 3]) {
      addSet({
        session_id: sessionId, exercise_id: bench.id, set_number: setNumber, reps: 10, weight_kg: 60,
        rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
      });
    }
    expect(getSetsInRange("musculacao", "2026-01-01", "2026-01-01")).toHaveLength(3);
  });

  it("reports the exercise's order within the session, for replaying a day", () => {
    const bench = benchWithFactors();
    const sessionId = createSession("2026-01-01");
    addSet({
      session_id: sessionId, exercise_id: bench.id, set_number: 1, reps: 10, weight_kg: 60,
      rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });

    const row = getSetsInRange("musculacao", "2026-01-01", "2026-01-01")[0];
    expect(row.exercise_order).toBe(0);
  });
});

describe("exercise variations", () => {
  function createRoot(name = "Supino Reto") {
    return createExercise({
      name, muscle_groups: ["chest", "triceps"], equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
  }

  describe("createVariation", () => {
    it("clones the parent's muscle groups and config by default", () => {
      const root = createRoot();
      updateExerciseMuscleGroups(root.id, [
        { muscle_group: "chest", counting_factor: 1 },
        { muscle_group: "triceps", counting_factor: 0.5 },
      ]);
      updateExerciseConfig(root.id, { ...DEFAULT_EXERCISE_CONFIG, grip_width: "close" });

      const variation = createVariation(root.id, {
        name: "Supino com Halteres", equipment: "dumbbell", type: "compound", is_custom: 0,
      });

      const exercises = getExercises({ include_archived: true });
      const v = exercises.find((e) => e.id === variation.id)!;
      expect(v.parent_exercise_id).toBe(root.id);
      expect(v.muscle_groups.sort((a, b) => a.muscle_group.localeCompare(b.muscle_group))).toEqual([
        { muscle_group: "chest", counting_factor: 1 },
        { muscle_group: "triceps", counting_factor: 0.5 },
      ]);
      expect(v.config.grip_width).toBe("close");
    });

    it("accepts explicit muscle-group and config overrides instead of cloning", () => {
      const root = createRoot();

      const variation = createVariation(root.id, {
        name: "Supino Pegada Fechada",
        equipment: "barbell",
        type: "compound",
        is_custom: 0,
        muscle_groups: [{ muscle_group: "triceps", counting_factor: 1 }],
        config: { ...DEFAULT_EXERCISE_CONFIG, grip_width: "close" },
      });

      const v = getExerciseById(variation.id)!;
      expect(v.muscle_groups).toEqual([{ muscle_group: "triceps", counting_factor: 1 }]);
      expect(v.config.grip_width).toBe("close");
    });

    it("makes only the first variation the default", () => {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });
      const v2 = createVariation(root.id, { name: "V2", equipment: "barbell", type: "compound", is_custom: 0 });

      expect(getExerciseById(v1.id)!.is_default_variation).toBe(1);
      expect(getExerciseById(v2.id)!.is_default_variation).toBe(0);
    });

    it("rejects creating a variation of an exercise that is itself a variation", () => {
      const root = createRoot();
      const variation = createVariation(root.id, {
        name: "V1", equipment: "barbell", type: "compound", is_custom: 0,
      });

      expect(() =>
        createVariation(variation.id, { name: "V2", equipment: "barbell", type: "compound", is_custom: 0 })
      ).toThrow(NestedVariationError);
    });

    it("throws ExerciseNameTakenError on a name clash", () => {
      createRoot();
      const root = createRoot("Agachamento");
      expect(() =>
        createVariation(root.id, { name: "Supino Reto", equipment: "barbell", type: "compound", is_custom: 0 })
      ).toThrow(ExerciseNameTakenError);
    });
  });

  describe("setDefaultVariation", () => {
    it("flips the flag exclusively among siblings", () => {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });
      const v2 = createVariation(root.id, { name: "V2", equipment: "barbell", type: "compound", is_custom: 0 });

      setDefaultVariation(v2.id);

      expect(getExerciseById(v1.id)!.is_default_variation).toBe(0);
      expect(getExerciseById(v2.id)!.is_default_variation).toBe(1);
    });

    it("throws when called on a root exercise", () => {
      const root = createRoot();
      expect(() => setDefaultVariation(root.id)).toThrow();
    });

    it("the raw partial unique index rejects two defaults regardless of query-layer discipline", () => {
      const root = createRoot();
      mockDb.runSync(
        "INSERT INTO exercises (name, equipment, type, parent_exercise_id, is_default_variation) VALUES (?, 'barbell', 'compound', ?, 1)",
        ["Raw V1", root.id]
      );
      expect(() =>
        mockDb.runSync(
          "INSERT INTO exercises (name, equipment, type, parent_exercise_id, is_default_variation) VALUES (?, 'barbell', 'compound', ?, 1)",
          ["Raw V2", root.id]
        )
      ).toThrow();
    });
  });

  describe("getVariations", () => {
    it("returns only the given parent's variations, including archived ones", () => {
      const root = createRoot();
      const other = createRoot("Agachamento");
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });
      createVariation(other.id, { name: "V-other", equipment: "barbell", type: "compound", is_custom: 0 });
      archiveExercise(v1.id);

      const variations = getVariations(root.id);
      expect(variations.map((v) => v.id)).toEqual([v1.id]);
    });
  });

  describe("resolveDefaultExercise", () => {
    it("returns the default variation's id for a root that has one", () => {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });

      expect(resolveDefaultExercise(root.id)).toBe(v1.id);
    });

    it("returns the id unchanged for a root without variations", () => {
      const root = createRoot();
      expect(resolveDefaultExercise(root.id)).toBe(root.id);
    });

    it("returns the id unchanged for a variation itself", () => {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });

      expect(resolveDefaultExercise(v1.id)).toBe(v1.id);
    });

    it("falls back to the root's id when the flagged default has been archived", () => {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });
      archiveExercise(v1.id);

      expect(resolveDefaultExercise(root.id)).toBe(root.id);
    });
  });

  describe("swapSessionExerciseVariation", () => {
    function setUpSessionWithVariation() {
      const root = createRoot();
      const v1 = createVariation(root.id, { name: "V1", equipment: "barbell", type: "compound", is_custom: 0 });
      const sessionId = createSession("2026-01-01");
      const sessionExerciseId = addSessionExercise(sessionId, root.id, 0);
      addSet({
        session_id: sessionId, exercise_id: root.id, set_number: 1, reps: 10, weight_kg: 60,
        rpe: null, rir: null, notes: null, distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
      });
      return { root, v1, sessionId, sessionExerciseId };
    }

    it("migrates logged sets and updates session_exercises to the new exercise", () => {
      const { root, v1, sessionId, sessionExerciseId } = setUpSessionWithVariation();

      swapSessionExerciseVariation(sessionExerciseId, v1.id);

      const se = getSessionExercises(sessionId)[0];
      expect(se.exercise_id).toBe(v1.id);
      const sets = getSetsBySession(sessionId);
      expect(sets).toHaveLength(1);
      expect(sets[0].exercise_id).toBe(v1.id);
      expect(sets[0].set_number).toBe(1);

      const rootSets = mockDb.getAllSync<{ count: number }>(
        "SELECT COUNT(*) as count FROM sets WHERE exercise_id = ?",
        [root.id]
      );
      expect(rootSets[0].count).toBe(0);
    });

    it("re-syncs the config/muscle-group snapshot from the new exercise's current defaults", () => {
      const { v1, sessionExerciseId } = setUpSessionWithVariation();
      updateExerciseConfig(v1.id, { ...DEFAULT_EXERCISE_CONFIG, grip_width: "wide" });
      updateExerciseMuscleGroups(v1.id, [{ muscle_group: "triceps", counting_factor: 0.5 }]);

      swapSessionExerciseVariation(sessionExerciseId, v1.id);

      const se = mockDb.getFirstSync<{ grip_width: string | null }>(
        "SELECT grip_width FROM session_exercise_config WHERE session_exercise_id = ?",
        [sessionExerciseId]
      );
      expect(se!.grip_width).toBe("wide");
      const groups = mockDb.getAllSync<{ muscle_group: string; counting_factor: number }>(
        "SELECT muscle_group, counting_factor FROM session_exercise_muscle_groups WHERE session_exercise_id = ?",
        [sessionExerciseId]
      );
      expect(groups).toEqual([{ muscle_group: "triceps", counting_factor: 0.5 }]);
    });

    it("throws InvalidVariationSwapError when the target isn't the parent or a sibling", () => {
      const { sessionExerciseId } = setUpSessionWithVariation();
      const unrelated = createRoot("Remada");

      expect(() => swapSessionExerciseVariation(sessionExerciseId, unrelated.id)).toThrow(
        InvalidVariationSwapError
      );
    });

    it("throws VariationAlreadyInSessionError when the target is already a separate row in the session", () => {
      const { v1, sessionId, sessionExerciseId } = setUpSessionWithVariation();
      addSessionExercise(sessionId, v1.id, 1);

      expect(() => swapSessionExerciseVariation(sessionExerciseId, v1.id)).toThrow(
        VariationAlreadyInSessionError
      );
    });
  });
});

describe("stranded empty sessions", () => {
  function logSet(sessionId: number, exerciseId: number) {
    addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: 1, reps: 5,
      weight_kg: 50, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
  }
  function exercise() {
    return createExercise({
      name: "Supino", muscle_groups: ["chest"], equipment: "barbell",
      type: "compound", modality: "musculacao", is_custom: 0,
    });
  }

  // Regression: opening the recorder inserts the session, and leaving without
  // Descartar left it in the history (and counted it in the streak) with nothing in it.
  it("hides a session that was started and abandoned", () => {
    const abandoned = createSession("2026-03-02", { modality: "musculacao" });
    const real = createSession("2026-03-01", { modality: "musculacao" });
    logSet(real, exercise().id);

    expect(getSessions().map((s) => s.id)).toEqual([real]);
    expect(abandoned).not.toBe(real);
  });

  it("keeps a session that has sets, even when it was never finished", () => {
    const id = createSession("2026-03-02", { modality: "musculacao" });
    logSet(id, exercise().id);
    expect(getSessions().map((s) => s.id)).toEqual([id]);
  });

  it("keeps an empty session once it is finished, named, annotated or photographed", () => {
    const finished = createSession("2026-03-05", { modality: "musculacao" });
    updateSession(finished, { end_time: "2026-03-05T10:00:00.000Z", duration_seconds: 600 });
    const named = createSession("2026-03-04", { modality: "musculacao", name: "Costas" });
    const noted = createSession("2026-03-03", { modality: "musculacao", notes: "lesão no ombro" });
    const photographed = createSession("2026-03-02", { modality: "musculacao" });
    addSessionPhoto(photographed, "file:///foto.jpg");
    const blank = createSession("2026-03-01", { modality: "musculacao", name: "  ", notes: "" });

    expect(getSessions().map((s) => s.id).sort()).toEqual([finished, named, noted, photographed].sort());
    expect(getSessions().map((s) => s.id)).not.toContain(blank);
  });

  it("shows the session again as soon as a set is logged", () => {
    const id = createSession("2026-03-02", { modality: "musculacao" });
    expect(getSessions()).toHaveLength(0);
    logSet(id, exercise().id);
    expect(getSessions()).toHaveLength(1);
  });

  it("does not count an empty session in the streak dates", () => {
    createSession("2026-03-02", { modality: "corrida" });
    const lifted = createSession("2026-03-01", { modality: "musculacao" });
    logSet(lifted, exercise().id);

    expect(getSessionDatesByModality("corrida")).toEqual([]);
    expect(getSessionDatesByModality("musculacao")).toEqual(["2026-03-01"]);
  });

  it("deleteSession still removes a session and its sets", () => {
    const id = createSession("2026-03-02", { modality: "musculacao" });
    logSet(id, exercise().id);
    deleteSession(id);
    expect(getSessions()).toHaveLength(0);
  });
});

describe("session logging queries", () => {
  function lift(name = "Supino reto") {
    return createExercise({
      name, muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
  }
  function log(sessionId: number, exerciseId: number, setNumber: number, weightKg: number, reps = 8) {
    return addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: setNumber, reps,
      weight_kg: weightKg, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
  }

  describe("getPreviousSetsForExercises", () => {
    it("returns the most recent other session that trained the exercise, ordered by set", () => {
      const bench = lift();
      const old = createSession("2026-03-01");
      log(old, bench.id, 1, 60);
      const last = createSession("2026-03-08");
      log(last, bench.id, 2, 82.5);
      log(last, bench.id, 1, 80);
      const current = createSession("2026-03-15");
      log(current, bench.id, 1, 85);

      const previous = getPreviousSetsForExercises(current, [bench.id]);
      expect(previous.get(bench.id)?.map((s) => [s.set_number, s.weight_kg])).toEqual([
        [1, 80],
        [2, 82.5],
      ]);
    });

    it("ignores the current session and sessions without that exercise", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      const withBench = createSession("2026-03-01");
      log(withBench, bench.id, 1, 70);
      const onlySquat = createSession("2026-03-08");
      log(onlySquat, squat.id, 1, 100);
      const current = createSession("2026-03-15");
      log(current, bench.id, 1, 85);

      const previous = getPreviousSetsForExercises(current, [bench.id, squat.id]);
      expect(previous.get(bench.id)?.map((s) => s.weight_kg)).toEqual([70]);
      expect(previous.get(squat.id)?.map((s) => s.weight_kg)).toEqual([100]);
      // The session being recorded is never its own "previous".
      expect(getPreviousSetsForExercises(current, [bench.id]).get(bench.id)?.[0].session_id).not.toBe(current);
    });

    it("breaks a same-date tie by the higher session id", () => {
      const bench = lift();
      const morning = createSession("2026-03-08");
      log(morning, bench.id, 1, 60);
      const evening = createSession("2026-03-08");
      log(evening, bench.id, 1, 65);
      const current = createSession("2026-03-09");

      expect(getPreviousSetsForExercises(current, [bench.id]).get(bench.id)?.[0].weight_kg).toBe(65);
    });

    it("does not count a different variation as the same exercise", () => {
      const bench = lift();
      const incline = createVariation(bench.id, { name: "Supino inclinado", equipment: "barbell", type: "compound", is_custom: 0 });
      const old = createSession("2026-03-01");
      log(old, incline.id, 1, 50);
      const current = createSession("2026-03-08");

      expect(getPreviousSetsForExercises(current, [bench.id]).has(bench.id)).toBe(false);
      expect(getPreviousSetsForExercises(current, [incline.id]).get(incline.id)).toHaveLength(1);
    });

    it("returns an empty map without ids", () => {
      expect(getPreviousSetsForExercises(1, []).size).toBe(0);
    });
  });

  describe("getRecentExerciseIds", () => {
    const iso = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };

    it("lists exercises used in the window, newest first, without duplicates", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      const stale = lift("Remada");
      const a = createSession(iso(-10));
      log(a, bench.id, 1, 60);
      log(a, bench.id, 2, 60);
      const b = createSession(iso(-2));
      log(b, squat.id, 1, 100);
      const c = createSession(iso(-60));
      log(c, stale.id, 1, 40);

      expect(getRecentExerciseIds()).toEqual([squat.id, bench.id]);
    });

    it("honours the limit and the day window", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      log(createSession(iso(-3)), bench.id, 1, 60);
      log(createSession(iso(-1)), squat.id, 1, 100);

      expect(getRecentExerciseIds(30, 1)).toEqual([squat.id]);
      expect(getRecentExerciseIds(2)).toEqual([squat.id]);
    });
  });

  describe("getExerciseLastUsedDates", () => {
    it("maps each logged exercise to its latest session date", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      lift("Remada"); // never used: absent
      log(createSession("2026-03-01"), bench.id, 1, 60);
      log(createSession("2026-03-09"), bench.id, 1, 60);
      log(createSession("2026-03-05"), squat.id, 1, 100);

      const dates = getExerciseLastUsedDates();
      expect(dates.get(bench.id)).toBe("2026-03-09");
      expect(dates.get(squat.id)).toBe("2026-03-05");
      expect(dates.size).toBe(2);
    });
  });

  describe("getStrengthMaxBefore", () => {
    it("takes the heaviest load from earlier sessions only", () => {
      const bench = lift();
      const old = createSession("2026-03-01");
      log(old, bench.id, 1, 80);
      log(old, bench.id, 2, 77.5);
      const current = createSession("2026-03-08");
      log(current, bench.id, 1, 90);
      const later = createSession("2026-03-15");
      log(later, bench.id, 1, 120);

      expect(getStrengthMaxBefore(current, [bench.id], "musculacao").get(bench.id)).toBe(80);
    });

    it("uses the session id as the tiebreak on the same date", () => {
      const bench = lift();
      const first = createSession("2026-03-08");
      log(first, bench.id, 1, 80);
      const second = createSession("2026-03-08");
      log(second, bench.id, 1, 100);

      expect(getStrengthMaxBefore(second, [bench.id], "musculacao").get(bench.id)).toBe(80);
      expect(getStrengthMaxBefore(first, [bench.id], "musculacao").has(bench.id)).toBe(false);
    });

    it("reports a tie as the same prior max, so equal loads are not a record", () => {
      const bench = lift();
      const old = createSession("2026-03-01");
      log(old, bench.id, 1, 80);
      const current = createSession("2026-03-08");
      log(current, bench.id, 1, 80);

      const prior = getStrengthMaxBefore(current, [bench.id], "musculacao").get(bench.id);
      expect(prior).toBe(80);
      expect(80 > (prior ?? 0)).toBe(false);
    });

    it("omits a debut and ignores zero loads", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      const old = createSession("2026-03-01");
      log(old, squat.id, 1, 0, 12);
      const current = createSession("2026-03-08");
      log(current, bench.id, 1, 60);

      const prior = getStrengthMaxBefore(current, [bench.id, squat.id], "musculacao");
      expect(prior.size).toBe(0);
    });
  });

  describe("getLastStrengthSession", () => {
    it("returns null when nothing was ever logged", () => {
      expect(getLastStrengthSession()).toBeNull();
    });

    it("picks the latest strength session with sets, with ordered exercises", () => {
      const bench = lift();
      const squat = lift("Agachamento");
      const split = createSplit({ name: "ABC", mode: "cyclic", modality: "musculacao" });
      const unit = createUnit({ split_id: split, ordinal: 0, label: "Dia A" });
      const old = createSession("2026-03-01");
      log(old, bench.id, 1, 60);
      const last = createSession("2026-03-08", { split_id: split, unit_id: unit });
      addSessionExercise(last, squat.id);
      addSessionExercise(last, bench.id);
      log(last, bench.id, 1, 80);
      log(last, squat.id, 1, 100);

      const result = getLastStrengthSession();
      expect(result).toMatchObject({
        session_id: last, date: "2026-03-08", split_id: split, unit_id: unit, unit_label: "Dia A",
      });
      expect(result?.exercise_ids).toEqual([squat.id, bench.id]);
    });

    it("ignores empty sessions, distance sessions and the excluded session", () => {
      const bench = lift();
      const lifted = createSession("2026-03-01");
      log(lifted, bench.id, 1, 60);
      createSession("2026-03-05"); // empty
      const run = createExercise({
        name: "Corrida livre", muscle_groups: [],
        equipment: "bodyweight", type: "compound", modality: "corrida", is_custom: 0,
      });
      const ran = createSession("2026-03-06", { modality: "corrida" });
      addSet({
        session_id: ran, exercise_id: run.id, set_number: 1, reps: 0, weight_kg: 0,
        rpe: null, rir: null, notes: null, distance_km: 5, duration_sec: 1500, pace_sec: 300, failure: 0,
      });

      expect(getLastStrengthSession()?.session_id).toBe(lifted);
      expect(getLastStrengthSession(lifted)).toBeNull();
    });
  });
});

describe("history overview queries", () => {
  function strength(name: string, groups: Parameters<typeof createExercise>[0]["muscle_groups"]) {
    return createExercise({
      name, muscle_groups: groups,
      equipment: "barbell", type: "compound", modality: "musculacao", is_custom: 0,
    });
  }
  function log(sessionId: number, exerciseId: number, setNumber: number, weightKg = 50) {
    return addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: setNumber, reps: 8,
      weight_kg: weightKg, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
  }

  describe("getSessions set count and duration", () => {
    it("is 0 sets for a strength workout saved without any", () => {
      const id = createSession("2026-03-02", { modality: "musculacao" });
      updateSession(id, { end_time: "2026-03-02T10:00:00.000Z", duration_seconds: 2700 });
      const row = getSessions().find((s) => s.id === id);
      expect(row?.set_count).toBe(0);
      expect(row?.total_set_duration_sec).toBeNull();
    });

    it("counts every set once and sums the part durations of a run", () => {
      const bench = strength("Supino", ["chest"]);
      const lifted = createSession("2026-03-01");
      log(lifted, bench.id, 1);
      log(lifted, bench.id, 2);
      log(lifted, strength("Remada", ["back"]).id, 1);

      const run = createExercise({
        name: "Corrida livre", muscle_groups: [],
        equipment: "bodyweight", type: "compound", modality: "corrida", is_custom: 0,
      });
      const ran = createSession("2026-03-05", { modality: "corrida" });
      for (const [n, km, sec] of [[1, 2, 720], [2, 3, 1080]]) {
        addSet({
          session_id: ran, exercise_id: run.id, set_number: n, reps: 0, weight_kg: 0,
          rpe: null, rir: null, notes: null, distance_km: km, duration_sec: sec, pace_sec: 360, failure: 0,
        });
      }

      const rows = getSessions();
      expect(rows.find((s) => s.id === lifted)?.set_count).toBe(3);
      const runRow = rows.find((s) => s.id === ran);
      expect(runRow?.set_count).toBe(2);
      expect(runRow?.total_set_duration_sec).toBe(1800);
      expect(runRow?.total_distance_km).toBe(5);
    });
  });

  describe("getSessionGroupBreakdown", () => {
    it("counts each set once, under the exercise's primary group", () => {
      // Seeded exercises carry every group at 1x: the first listed is the primary one.
      const squat = strength("Agachamento", ["legs", "glutes", "core"]);
      const bench = strength("Supino", ["chest", "triceps"]);
      updateExerciseMuscleGroups(bench.id, [
        { muscle_group: "triceps", counting_factor: 0.5 },
        { muscle_group: "chest", counting_factor: 1 },
      ]);
      const id = createSession("2026-03-02");
      log(id, squat.id, 1);
      log(id, bench.id, 1);
      log(id, bench.id, 2);

      const rows = getSessionGroupBreakdown().filter((r) => r.session_id === id);
      expect(rows).toEqual([
        { session_id: id, muscle_group: "legs", set_count: 1, first_order: 0 },
        { session_id: id, muscle_group: "chest", set_count: 2, first_order: 1 },
      ]);
    });

    it("merges exercises of the same group and keeps the earliest order", () => {
      const bench = strength("Supino", ["chest"]);
      const squat = strength("Agachamento", ["legs"]);
      const fly = strength("Crucifixo", ["chest"]);
      const id = createSession("2026-03-02");
      log(id, bench.id, 1);
      log(id, squat.id, 1);
      log(id, fly.id, 1);
      log(id, fly.id, 2);

      const rows = getSessionGroupBreakdown().filter((r) => r.session_id === id);
      expect(rows).toEqual([
        { session_id: id, muscle_group: "chest", set_count: 3, first_order: 0 },
        { session_id: id, muscle_group: "legs", set_count: 1, first_order: 1 },
      ]);
    });

    it("keeps a group whose exercise has no set yet, with 0 sets", () => {
      const bench = strength("Supino", ["chest"]);
      const id = createSession("2026-03-02");
      addSessionExercise(id, bench.id);
      expect(getSessionGroupBreakdown()).toEqual([
        { session_id: id, muscle_group: "chest", set_count: 0, first_order: 0 },
      ]);
    });

    it("leaves out distance exercises and answers for every session in one call", () => {
      const run = createExercise({
        name: "Corrida livre", muscle_groups: [],
        equipment: "bodyweight", type: "compound", modality: "corrida", is_custom: 0,
      });
      const ran = createSession("2026-03-01", { modality: "corrida" });
      addSet({
        session_id: ran, exercise_id: run.id, set_number: 1, reps: 0, weight_kg: 0,
        rpe: null, rir: null, notes: null, distance_km: 5, duration_sec: 1500, pace_sec: 300, failure: 0,
      });
      const bench = strength("Supino", ["chest"]);
      const a = createSession("2026-03-02");
      const b = createSession("2026-03-03");
      log(a, bench.id, 1);
      log(b, bench.id, 1);
      log(b, bench.id, 2);

      const rows = getSessionGroupBreakdown();
      expect(rows.map((r) => [r.session_id, r.set_count])).toEqual([[a, 1], [b, 2]]);
    });

    it("reads the session snapshot, not the exercise's current groups", () => {
      const bench = strength("Supino", ["chest"]);
      const id = createSession("2026-03-02");
      log(id, bench.id, 1);
      updateExerciseMuscleGroups(bench.id, [{ muscle_group: "shoulders", counting_factor: 1 }]);
      expect(getSessionGroupBreakdown().map((r) => r.muscle_group)).toEqual(["chest"]);
    });

    it("reads a single session when given its id", () => {
      const bench = strength("Supino", ["chest"]);
      const row = strength("Remada", ["back"]);
      const a = createSession("2026-03-02");
      const b = createSession("2026-03-03");
      log(a, bench.id, 1);
      log(b, row.id, 1);
      expect(getSessionGroupBreakdown(b).map((r) => [r.session_id, r.muscle_group])).toEqual([[b, "back"]]);
      expect(getSessionGroupBreakdown(9999)).toEqual([]);
    });
  });
});

describe("getStrengthSessionMaxes", () => {
  function lift(name: string, modality: Modality = "musculacao") {
    return createExercise({
      name, muscle_groups: ["chest"],
      equipment: "barbell", type: "compound", modality, is_custom: 0,
    });
  }
  function log(sessionId: number, exerciseId: number, setNumber: number, weightKg: number) {
    return addSet({
      session_id: sessionId, exercise_id: exerciseId, set_number: setNumber, reps: 8,
      weight_kg: weightKg, rpe: null, rir: null, notes: null,
      distance_km: null, duration_sec: null, pace_sec: null, failure: 0,
    });
  }

  it("returns the heaviest load per session and exercise, oldest first, ignoring zero loads", () => {
    const bench = lift("Supino");
    const squat = lift("Agachamento");
    const later = createSession("2026-03-08");
    log(later, bench.id, 1, 90);
    log(later, bench.id, 2, 85);
    const earlier = createSession("2026-03-01");
    log(earlier, bench.id, 1, 80);
    log(earlier, squat.id, 1, 0);

    const rows = getStrengthSessionMaxes();
    expect(rows.map((r) => [r.session_id, r.exercise_id, r.max_weight_kg, r.exercise_name])).toEqual([
      [earlier, bench.id, 80, "Supino"],
      [later, bench.id, 90, "Supino"],
    ]);
    expect(rows[0]).toMatchObject({ date: "2026-03-01", modality: "musculacao" });
  });

  // SPEC §11.3: the history's record badges must be the finish summary's records.
  it("finds the same records the finish summary shows for every session", () => {
    const bench = lift("Supino");
    const squat = lift("Agachamento");
    const row = lift("Remada");
    const walk = lift("Caminhada com colete", "caminhada");
    const plan: [string, Modality, [exerciseIndex: number, kg: number][]][] = [
      ["2026-03-01", "musculacao", [[0, 80], [1, 100]]], // debuts
      ["2026-03-01", "musculacao", [[0, 82.5], [2, 60]]], // same day, later id: bench record, row debut
      ["2026-03-08", "musculacao", [[0, 82.5], [1, 100]]], // ties: no records
      ["2026-03-08", "caminhada", [[3, 10]]], // another modality's debut
      ["2026-03-15", "musculacao", [[0, 85], [1, 102.5], [2, 60]]], // two records and a tie
      ["2026-03-22", "musculacao", [[0, 70], [1, 90]]], // lighter: none
      ["2026-03-29", "caminhada", [[3, 12.5]]], // record in the other modality
      ["2026-03-29", "musculacao", [[2, 62.5], [0, 85.5]]],
    ];
    const exercises = [bench, squat, row, walk];
    const ids: number[] = [];
    for (const [date, modality, loads] of plan) {
      const id = createSession(date, { modality });
      ids.push(id);
      loads.forEach(([ex, kg], i) => {
        log(id, exercises[ex].id, i + 1, kg);
        log(id, exercises[ex].id, i + 2, kg - 5); // a lighter set must not matter
      });
    }

    const events = sessionRecordEvents(getStrengthSessionMaxes());
    let totalRecords = 0;
    for (const id of ids) {
      const sets = getSetsBySession(id);
      const modality = plan[ids.indexOf(id)][1];
      const maxBefore = getStrengthMaxBefore(id, [...new Set(sets.map((s) => s.exercise_id))], modality);
      const summary = summarizeSession(sets, maxBefore);
      totalRecords += summary.records.length;
      expect(events.recordCountBySession.get(id) ?? 0).toBe(summary.records.length);
    }
    expect(totalRecords).toBeGreaterThan(0);

    // The latest-records list is the last of those events per exercise.
    expect(events.latestRecords.map((r) => [r.name, r.weightKg, r.date])).toEqual([
      ["Supino", 85.5, "2026-03-29"],
      ["Remada", 62.5, "2026-03-29"],
      ["Caminhada com colete", 12.5, "2026-03-29"],
      ["Agachamento", 102.5, "2026-03-15"],
    ]);
  });
});
