import type { ExerciseConfig, Modality, SplitMode } from "@/types";
import { db } from "./client";
import { SCHEMA_VERSION } from "./schema";
import { DEFAULT_EXERCISE_CONFIG } from "../data/exerciseConfig";
import {
  CONFIG_COLUMN_LIST,
  CONFIG_PLACEHOLDERS,
  configColumnsOf,
  configValues,
  rowToConfig,
} from "./configColumns";
import type { ConfigRow } from "./configColumns";
import { snapshotSessionExercise } from "./queries";
import { getHealthImport, writeHealthImport } from "./healthConnect";
import { getFitImport, writeFitImport } from "./fit";
import {
  CURRENT_EXPORT_FORMAT_VERSION,
  planExerciseMerge,
  planSessionMerge,
} from "./importExport";
import type {
  ExportedCheckin,
  ExportedExercise,
  ExportedExerciseMuscleGroup,
  ExportedSession,
  ExportedSplit,
  ExportedProgram,
  ExportPayload,
} from "./importExport";

// db-touching orchestration for export/import, split out of importExport.ts so that
// module (pure types + merge-planning logic) stays importable under Jest — importing
// `db` from `./client` triggers a real (native or WASM) SQLite open as a module-level
// side effect, which crashes in the test environment. See the implementation plan's
// "Testing strategy" note for why buildExportPayload/applyImport have no automated tests.

interface SessionRow {
  id: number;
  uuid: string;
  date: string;
  name: string | null;
  notes: string | null;
  duration_seconds: number | null;
  start_time: string | null;
  end_time: string | null;
  modality: Modality;
}

const SESSION_ROW_COLUMNS =
  "id, uuid, date, name, notes, duration_seconds, start_time, end_time, modality";

function exportSession(s: SessionRow, exerciseUuidById: Map<number, string>): ExportedSession {
  const sessionExerciseRows = db.getAllSync<
    { id: number; exercise_id: number; order: number } & ConfigRow
  >(
    `SELECT se.id, se.exercise_id, se."order", ${configColumnsOf("sec")}
     FROM session_exercises se
     LEFT JOIN session_exercise_config sec ON sec.session_exercise_id = se.id
     WHERE se.session_id = ?
     ORDER BY se."order"`,
    [s.id]
  );
  // Snapshot muscle groups for this session's exercises, batched per session.
  const sessionMuscleGroupRows = db.getAllSync<{
    session_exercise_id: number;
    muscle_group: string;
    counting_factor: number;
  }>(
    `SELECT sm.session_exercise_id, sm.muscle_group, sm.counting_factor
     FROM session_exercise_muscle_groups sm
     JOIN session_exercises se ON se.id = sm.session_exercise_id
     WHERE se.session_id = ?`,
    [s.id]
  );
  const snapshotGroupsBySessionExerciseId = new Map<number, ExportedExerciseMuscleGroup[]>();
  for (const { session_exercise_id, muscle_group, counting_factor } of sessionMuscleGroupRows) {
    const groups = snapshotGroupsBySessionExerciseId.get(session_exercise_id);
    const entry = { muscle_group, counting_factor };
    if (groups) groups.push(entry);
    else snapshotGroupsBySessionExerciseId.set(session_exercise_id, [entry]);
  }
  const sets = db.getAllSync<{
    exercise_id: number;
    set_number: number;
    reps: number;
    weight_kg: number;
    rpe: number | null;
    rir: number | null;
    notes: string | null;
    distance_km: number | null;
    duration_sec: number | null;
    pace_sec: number | null;
    failure: 0 | 1;
  }>(
    `SELECT exercise_id, set_number, reps, weight_kg, rpe, rir, notes, distance_km, duration_sec, pace_sec, failure
     FROM sets WHERE session_id = ?`,
    [s.id]
  );
  const checkinRow = db.getFirstSync<ExportedCheckin>(
    `SELECT session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes, created_at
     FROM session_checkins WHERE session_id = ?`,
    [s.id]
  );
  return {
    uuid: s.uuid,
    healthConnect: getHealthImport(s.id) ?? undefined,
    fitImport: getFitImport(s.id) ?? undefined,
    date: s.date,
    name: s.name,
    notes: s.notes,
    duration_seconds: s.duration_seconds,
    start_time: s.start_time,
    end_time: s.end_time,
    modality: s.modality,
    sets: sets.map((st) => ({
      exercise_uuid: exerciseUuidById.get(st.exercise_id) ?? "",
      set_number: st.set_number,
      reps: st.reps,
      weight_kg: st.weight_kg,
      rpe: st.rpe,
      rir: st.rir,
      notes: st.notes,
      distance_km: st.distance_km,
      duration_sec: st.duration_sec,
      pace_sec: st.pace_sec,
      failure: st.failure,
    })),
    exercises: sessionExerciseRows.map((se) => ({
      exercise_uuid: exerciseUuidById.get(se.exercise_id) ?? "",
      order: se.order,
      config: rowToConfig(se),
      muscle_groups: snapshotGroupsBySessionExerciseId.get(se.id) ?? [],
    })),
    checkin: checkinRow ?? null,
  };
}

/** Every session in export shape. */
export function buildExportedSessions(exerciseUuidById: Map<number, string>): ExportedSession[] {
  const rows = db.getAllSync<SessionRow>(`SELECT ${SESSION_ROW_COLUMNS} FROM sessions`);
  return rows.map((r) => exportSession(r, exerciseUuidById));
}

/** One session in export shape (sets, snapshots, check-in); null when unknown. */
export function buildExportedSession(sessionUuid: string): ExportedSession | null {
  const row = db.getFirstSync<SessionRow>(
    `SELECT ${SESSION_ROW_COLUMNS} FROM sessions WHERE uuid = ?`,
    [sessionUuid]
  );
  if (!row) return null;
  const uuids = new Map(
    db.getAllSync<{ id: number; uuid: string }>("SELECT id, uuid FROM exercises").map((e) => [e.id, e.uuid])
  );
  return exportSession(row, uuids);
}

/** Every exercise in export shape, plus the id → uuid map the other sections reference. */
export function buildExportedExercises(): {
  exercises: ExportedExercise[];
  exerciseUuidById: Map<number, string>;
} {
  const exerciseRows = db.getAllSync<{
    id: number;
    uuid: string;
    name: string;
    equipment: string;
    type: string;
    is_custom: number;
    modality: Modality;
    is_archived: number;
    parent_exercise_id: number | null;
    is_default_variation: number;
  }>("SELECT * FROM exercises");
  const exerciseUuidById = new Map(exerciseRows.map((e) => [e.id, e.uuid]));

  // Batch-fetch all muscle groups — not per-exercise N+1.
  const allMuscleGroupRows = db.getAllSync<{
    exercise_id: number;
    muscle_group: string;
    counting_factor: number;
  }>("SELECT exercise_id, muscle_group, counting_factor FROM exercise_muscle_groups");
  const muscleGroupsByExerciseId = new Map<number, ExportedExerciseMuscleGroup[]>();
  for (const { exercise_id, muscle_group, counting_factor } of allMuscleGroupRows) {
    const groups = muscleGroupsByExerciseId.get(exercise_id);
    const entry = { muscle_group, counting_factor };
    if (groups) groups.push(entry);
    else muscleGroupsByExerciseId.set(exercise_id, [entry]);
  }

  // Batch-fetch every exercise's default config — not per-exercise N+1.
  const configRows = db.getAllSync<{ exercise_id: number } & ConfigRow>(
    `SELECT exercise_id, ${CONFIG_COLUMN_LIST} FROM exercise_config`
  );
  const configByExerciseId = new Map<number, ExerciseConfig>(
    configRows.map((row) => [row.exercise_id, rowToConfig(row)])
  );

  const exercises: ExportedExercise[] = exerciseRows.map((e) => ({
    uuid: e.uuid,
    name: e.name,
    muscle_groups: muscleGroupsByExerciseId.get(e.id) ?? [],
    equipment: e.equipment,
    type: e.type,
    is_custom: e.is_custom as 0 | 1,
    modality: e.modality,
    config: configByExerciseId.get(e.id) ?? DEFAULT_EXERCISE_CONFIG,
    is_archived: e.is_archived as 0 | 1,
    parent_exercise_uuid: e.parent_exercise_id != null ? exerciseUuidById.get(e.parent_exercise_id) ?? null : null,
    is_default_variation: e.is_default_variation as 0 | 1,
  }));
  return { exercises, exerciseUuidById };
}

/** Every routine split (archived ones included) in export shape. */
export function buildExportedSplits(exerciseUuidById: Map<number, string>): ExportedSplit[] {
  const splitRows = db.getAllSync<{
    id: number;
    uuid: string;
    name: string;
    mode: SplitMode;
    modality: Modality;
    anchor_date: string | null;
    rest_weekdays: string;
    order: number;
    archived_at: string | null;
  }>(`SELECT * FROM routine_splits`);

  const routineSplits: ExportedSplit[] = splitRows.map((sp) => {
    const units = db.getAllSync<{ id: number; ordinal: number; label: string }>(
      "SELECT id, ordinal, label FROM routine_units WHERE split_id = ? ORDER BY ordinal",
      [sp.id]
    );
    return {
      uuid: sp.uuid,
      name: sp.name,
      mode: sp.mode,
      modality: sp.modality,
      anchor_date: sp.anchor_date,
      rest_weekdays: sp.rest_weekdays
        ? sp.rest_weekdays.split(",").map(Number).filter((n) => !Number.isNaN(n))
        : [],
      order: sp.order,
      archived_at: sp.archived_at ?? null,
      units: units.map((u) => {
        const unitExercises = db.getAllSync<{
          exercise_id: number;
          order: number;
          target_sets: number;
          target_reps: number;
          target_reps_max: number | null;
          target_weight_kg: number | null;
          target_distance_km: number | null;
          target_duration_min: number | null;
          run_type: "continuous" | "interval" | null;
          target_pace_sec: number | null;
          interval_reps: number | null;
          interval_work_sec: number | null;
          interval_work_km: number | null;
          interval_rest_sec: number | null;
        }>(
          `SELECT exercise_id, "order", target_sets, target_reps, target_reps_max, target_weight_kg,
                  target_distance_km, target_duration_min, run_type, target_pace_sec,
                  interval_reps, interval_work_sec, interval_work_km, interval_rest_sec
           FROM routine_unit_exercises WHERE unit_id = ? ORDER BY "order"`,
          [u.id]
        );
        return {
          ordinal: u.ordinal,
          label: u.label,
          exercises: unitExercises.map((ue) => ({
            exercise_uuid: exerciseUuidById.get(ue.exercise_id) ?? "",
            order: ue.order,
            target_sets: ue.target_sets,
            target_reps: ue.target_reps,
            target_reps_max: ue.target_reps_max,
            target_weight_kg: ue.target_weight_kg,
            target_distance_km: ue.target_distance_km,
            target_duration_min: ue.target_duration_min,
            run_type: ue.run_type,
            target_pace_sec: ue.target_pace_sec,
            interval_reps: ue.interval_reps,
            interval_work_sec: ue.interval_work_sec,
            interval_work_km: ue.interval_work_km,
            interval_rest_sec: ue.interval_rest_sec,
          })),
        };
      }),
    };
  });
  return routineSplits;
}

export function buildExportPayload(): ExportPayload {
  const { exercises, exerciseUuidById } = buildExportedExercises();

  const sessions = buildExportedSessions(exerciseUuidById);

  const routineSplits = buildExportedSplits(exerciseUuidById);

  const splitUuidById = new Map(
    db.getAllSync<{ id: number; uuid: string }>("SELECT id, uuid FROM routine_splits").map((sp) => [sp.id, sp.uuid])
  );

  const programRows = db.getAllSync<{
    id: number;
    uuid: string;
    split_id: number;
    name: string;
    total_weeks: number;
    is_active: number;
    order: number;
    setup_week_number: number | null;
    started_at: string | null;
  }>("SELECT * FROM training_programs");

  const trainingPrograms: ExportedProgram[] = programRows.map((p) => {
    const unitOrdinalById = new Map(
      db
        .getAllSync<{ id: number; ordinal: number }>(
          "SELECT id, ordinal FROM routine_units WHERE split_id = ?",
          [p.split_id]
        )
        .map((u) => [u.id, u.ordinal])
    );
    const weeks = db.getAllSync<{ id: number; week_number: number; label: string | null }>(
      "SELECT id, week_number, label FROM program_weeks WHERE program_id = ? ORDER BY week_number",
      [p.id]
    );
    return {
      uuid: p.uuid,
      split_uuid: splitUuidById.get(p.split_id) ?? "",
      name: p.name,
      total_weeks: p.total_weeks,
      is_active: p.is_active === 1,
      order: p.order,
      setup_week_number: p.setup_week_number,
      started_at: p.started_at,
      weeks: weeks.map((w) => {
        const entries = db.getAllSync<{
          unit_id: number;
          exercise_id: number;
          target_sets: number | null;
          target_reps: number | null;
          target_reps_max: number | null;
          target_weight_kg: number | null;
          target_distance_km: number | null;
          target_duration_min: number | null;
          run_type: "continuous" | "interval" | null;
          target_pace_sec: number | null;
          interval_reps: number | null;
          interval_work_sec: number | null;
          interval_work_km: number | null;
          interval_rest_sec: number | null;
        }>(
          `SELECT unit_id, exercise_id, target_sets, target_reps, target_reps_max, target_weight_kg,
                  target_distance_km, target_duration_min, run_type, target_pace_sec,
                  interval_reps, interval_work_sec, interval_work_km, interval_rest_sec
           FROM program_entries WHERE week_id = ?`,
          [w.id]
        );
        return {
          week_number: w.week_number,
          label: w.label,
          entries: entries.map((e) => ({
            exercise_uuid: exerciseUuidById.get(e.exercise_id) ?? "",
            unit_ordinal: unitOrdinalById.get(e.unit_id) ?? -1,
            target_sets: e.target_sets,
            target_reps: e.target_reps,
            target_reps_max: e.target_reps_max,
            target_weight_kg: e.target_weight_kg,
            target_distance_km: e.target_distance_km,
            target_duration_min: e.target_duration_min,
            run_type: e.run_type,
            target_pace_sec: e.target_pace_sec,
            interval_reps: e.interval_reps,
            interval_work_sec: e.interval_work_sec,
            interval_work_km: e.interval_work_km,
            interval_rest_sec: e.interval_rest_sec,
          })),
        };
      }),
    };
  });

  return {
    exportFormatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    appSchemaVersion: SCHEMA_VERSION,
    exercises,
    sessions,
    routineSplits,
    trainingPrograms,
  };
}

export interface ImportSummary {
  exercisesAdded: number;
  sessionsAdded: number;
  splitsAdded: number;
  programsAdded: number;
}

export function applyImport(payload: ExportPayload): ImportSummary {
  const summary: ImportSummary = {
    exercisesAdded: 0,
    sessionsAdded: 0,
    splitsAdded: 0,
    programsAdded: 0,
  };

  db.withTransactionSync(() => {
    // 1. Exercises
    const existingExercises = db.getAllSync<{ id: number; uuid: string | null; name: string }>(
      "SELECT id, uuid, name FROM exercises"
    );
    const exercisePlan = planExerciseMerge(existingExercises, payload.exercises);
    const exerciseIdByUuid = new Map(exercisePlan.matchedIds);
    for (const ex of exercisePlan.toInsert) {
      const result = db.runSync(
        "INSERT INTO exercises (name, equipment, type, is_custom, modality, uuid, is_archived, is_default_variation) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [ex.name, ex.equipment, ex.type, ex.is_custom, ex.modality, ex.uuid, ex.is_archived ?? 0, ex.is_default_variation ?? 0]
      );
      const exerciseId = result.lastInsertRowId;
      for (const { muscle_group, counting_factor } of ex.muscle_groups) {
        db.runSync(
          "INSERT OR IGNORE INTO exercise_muscle_groups (exercise_id, muscle_group, counting_factor) VALUES (?, ?, ?)",
          [exerciseId, muscle_group, counting_factor]
        );
      }
      // Through rowToConfig, not straight into configValues: a payload's config
      // is external input and may predate a config dimension even at the current
      // format version (a hand-built payload, or one written before the columns
      // landed). Every missing key falls back to its default — binding an
      // undefined would abort the whole import with a driver-level error.
      db.runSync(
        `INSERT INTO exercise_config (exercise_id, ${CONFIG_COLUMN_LIST}) VALUES (?, ${CONFIG_PLACEHOLDERS})`,
        [exerciseId, ...configValues(rowToConfig(ex.config))]
      );
      exerciseIdByUuid.set(ex.uuid, exerciseId);
      summary.exercisesAdded++;
    }
    // Second pass, after every exercise (matched or freshly inserted) has an id
    // in exerciseIdByUuid: link each newly-inserted variation to its parent.
    // Only touches toInsert rows — a matched (pre-existing) exercise's variation
    // metadata is never reconciled against the payload, same as this importer's
    // existing "matched entities are assumed to already match" treatment of
    // splits/programs elsewhere in this function. A payload that (incorrectly)
    // flags two siblings as default hits the partial unique index here and
    // aborts the whole import, same as any other constraint violation below.
    for (const ex of exercisePlan.toInsert) {
      if (!ex.parent_exercise_uuid) continue;
      const parentId = exerciseIdByUuid.get(ex.parent_exercise_uuid);
      const childId = exerciseIdByUuid.get(ex.uuid);
      if (parentId != null && childId != null) {
        db.runSync("UPDATE exercises SET parent_exercise_id = ? WHERE id = ?", [parentId, childId]);
      }
    }

    // 2. Routine splits (+ units + unit exercises) — matched-by-uuid splits are skipped
    // whole (their units/exercises are assumed to already match too), same as sessions.
    const existingSplits = db.getAllSync<{ id: number; uuid: string | null }>(
      "SELECT id, uuid FROM routine_splits"
    );
    const splitIdByUuid = new Map(
      existingSplits.filter((s) => s.uuid).map((s) => [s.uuid as string, s.id])
    );
    for (const split of payload.routineSplits) {
      if (splitIdByUuid.has(split.uuid)) continue;

      const result = db.runSync(
        `INSERT INTO routine_splits (name, mode, modality, anchor_date, rest_weekdays, "order", uuid, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [split.name, split.mode, split.modality, split.anchor_date, split.rest_weekdays.join(","), split.order, split.uuid, split.archived_at ?? null]
      );
      const splitId = result.lastInsertRowId;
      splitIdByUuid.set(split.uuid, splitId);
      summary.splitsAdded++;

      for (const unit of split.units) {
        const unitResult = db.runSync(
          "INSERT INTO routine_units (split_id, ordinal, label) VALUES (?, ?, ?)",
          [splitId, unit.ordinal, unit.label]
        );
        const unitId = unitResult.lastInsertRowId;
        for (const ue of unit.exercises) {
          const exerciseId = exerciseIdByUuid.get(ue.exercise_uuid);
          if (exerciseId === undefined) continue;
          db.runSync(
            `INSERT INTO routine_unit_exercises
               (unit_id, exercise_id, "order", target_sets, target_reps, target_reps_max, target_weight_kg,
                target_distance_km, target_duration_min, run_type, target_pace_sec,
                interval_reps, interval_work_sec, interval_work_km, interval_rest_sec)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              unitId, exerciseId, ue.order, ue.target_sets, ue.target_reps, ue.target_reps_max,
              ue.target_weight_kg, ue.target_distance_km, ue.target_duration_min, ue.run_type,
              ue.target_pace_sec, ue.interval_reps, ue.interval_work_sec, ue.interval_work_km, ue.interval_rest_sec,
            ]
          );
        }
      }
    }

    // 3. Sessions
    const existingSessionUuids = new Set(
      db
        .getAllSync<{ uuid: string | null }>("SELECT uuid FROM sessions")
        .map((r) => r.uuid)
        .filter((u): u is string => u !== null)
    );
    const sessionsToInsert = planSessionMerge(existingSessionUuids, payload.sessions);
    for (const session of sessionsToInsert) {
      const result = db.runSync(
        "INSERT INTO sessions (date, name, notes, modality, uuid, start_time, end_time, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [session.date, session.name, session.notes, session.modality, session.uuid, session.start_time, session.end_time, session.duration_seconds ?? null]
      );
      const sessionId = result.lastInsertRowId;
      if (session.checkin) {
        const c = session.checkin;
        db.runSync(
          `INSERT INTO session_checkins
             (session_id, session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sessionId, c.session_rpe ?? null, c.sleep ?? null, c.readiness ?? null, c.soreness ?? null,
            c.stress ?? null, c.pain_region ?? null, c.pain_text ?? null, c.notes ?? null,
            c.created_at ?? new Date().toISOString(),
          ]
        );
      }
      if (session.healthConnect) writeHealthImport(sessionId, session.healthConnect);
      if (session.fitImport) writeFitImport(sessionId, session.fitImport);
      for (const set of session.sets) {
        const exerciseId = exerciseIdByUuid.get(set.exercise_uuid);
        if (exerciseId === undefined) continue;
        db.runSync(
          `INSERT INTO sets (session_id, exercise_id, set_number, reps, weight_kg, rpe, rir, notes, distance_km, duration_sec, pace_sec, failure)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sessionId, exerciseId, set.set_number, set.reps, set.weight_kg, set.rpe, set.rir,
            set.notes, set.distance_km, set.duration_sec, set.pace_sec, set.failure ?? 0,
          ]
        );
      }
      if (session.exercises && session.exercises.length > 0) {
        for (const se of session.exercises) {
          const exerciseId = exerciseIdByUuid.get(se.exercise_uuid);
          if (exerciseId === undefined) continue;
          const seResult = db.runSync(
            `INSERT OR IGNORE INTO session_exercises (session_id, exercise_id, "order") VALUES (?, ?, ?)`,
            [sessionId, exerciseId, se.order]
          );
          // The session is brand new here (matched ones are skipped whole above),
          // so the insert always fires and lastInsertRowId is the row just made.
          const sessionExerciseId = seResult.lastInsertRowId;
          // Restore the snapshots verbatim rather than reseeding from the
          // exercise's config: a backup carries how each session was actually
          // logged, which is the whole point of freezing it.
          db.runSync(
            `INSERT INTO session_exercise_config (session_exercise_id, ${CONFIG_COLUMN_LIST})
             VALUES (?, ${CONFIG_PLACEHOLDERS})`,
            [sessionExerciseId, ...configValues(rowToConfig(se.config))]
          );
          for (const { muscle_group, counting_factor } of se.muscle_groups ?? []) {
            db.runSync(
              "INSERT OR IGNORE INTO session_exercise_muscle_groups (session_exercise_id, muscle_group, counting_factor) VALUES (?, ?, ?)",
              [sessionExerciseId, muscle_group, counting_factor]
            );
          }
        }
      } else {
        // Backups made before exercise ordering existed have no `exercises` field —
        // derive it from first-appearance in `sets`, matching the old implicit order.
        // With no snapshot to restore, seed one from the imported exercise's
        // config, exactly as recording the session fresh would have.
        const seen = new Set<number>();
        let order = 0;
        for (const set of session.sets) {
          const exerciseId = exerciseIdByUuid.get(set.exercise_uuid);
          if (exerciseId === undefined || seen.has(exerciseId)) continue;
          seen.add(exerciseId);
          db.runSync(
            `INSERT OR IGNORE INTO session_exercises (session_id, exercise_id, "order") VALUES (?, ?, ?)`,
            [sessionId, exerciseId, order]
          );
          snapshotSessionExercise(sessionId, exerciseId);
          order++;
        }
      }
      summary.sessionsAdded++;
    }

    // 4. Training programs (+ weeks + entries)
    const existingPrograms = db.getAllSync<{ id: number; uuid: string | null }>(
      "SELECT id, uuid FROM training_programs"
    );
    const programIdByUuid = new Map(
      existingPrograms.filter((p) => p.uuid).map((p) => [p.uuid as string, p.id])
    );
    for (const program of payload.trainingPrograms) {
      if (programIdByUuid.has(program.uuid)) continue;
      const splitId = splitIdByUuid.get(program.split_uuid);
      if (splitId === undefined) continue; // split this program belongs to wasn't in the file or failed to match

      const unitIdByOrdinal = new Map(
        db
          .getAllSync<{ id: number; ordinal: number }>(
            "SELECT id, ordinal FROM routine_units WHERE split_id = ?",
            [splitId]
          )
          .map((u) => [u.ordinal, u.id])
      );

      const result = db.runSync(
        `INSERT INTO training_programs (split_id, name, total_weeks, is_active, "order", setup_week_number, started_at, uuid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          splitId, program.name, program.total_weeks, program.is_active ? 1 : 0, program.order,
          program.setup_week_number, program.started_at, program.uuid,
        ]
      );
      const programId = result.lastInsertRowId;
      summary.programsAdded++;

      for (const week of program.weeks) {
        const weekResult = db.runSync(
          "INSERT INTO program_weeks (program_id, week_number, label) VALUES (?, ?, ?)",
          [programId, week.week_number, week.label]
        );
        const weekId = weekResult.lastInsertRowId;
        for (const entry of week.entries) {
          const exerciseId = exerciseIdByUuid.get(entry.exercise_uuid);
          const unitId = unitIdByOrdinal.get(entry.unit_ordinal);
          if (exerciseId === undefined || unitId === undefined) continue;
          db.runSync(
            `INSERT INTO program_entries
               (week_id, unit_id, exercise_id, target_sets, target_reps, target_reps_max, target_weight_kg,
                target_distance_km, target_duration_min, run_type, target_pace_sec,
                interval_reps, interval_work_sec, interval_work_km, interval_rest_sec)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              weekId, unitId, exerciseId, entry.target_sets, entry.target_reps, entry.target_reps_max,
              entry.target_weight_kg, entry.target_distance_km, entry.target_duration_min, entry.run_type,
              entry.target_pace_sec, entry.interval_reps, entry.interval_work_sec, entry.interval_work_km,
              entry.interval_rest_sec,
            ]
          );
        }
      }
    }
  });

  return summary;
}
