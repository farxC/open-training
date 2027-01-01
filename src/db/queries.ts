import { db } from "./client";
import { addDays, todayISO } from "../utils/cycle";
import { generateUuid } from "../utils/uuid";
import {
  CONFIG_COLUMNS,
  CONFIG_COLUMN_LIST,
  CONFIG_PLACEHOLDERS,
  CONFIG_UPSERT_ASSIGNMENTS,
  configColumnsOf,
  configValues,
  rowToConfig,
} from "./configColumns";
import type { ConfigRow } from "./configColumns";
import { isDistanceModality, modalitiesOfCategory } from "../data/modalities";
import type {
  Exercise,
  ExerciseConfig,
  ExerciseMuscleGroup,
  MuscleGroup,
  Modality,
  Session,
  SessionPhoto,
  SessionExercise,
  UserProfile,
  SessionSummary,
  SessionWithSets,
  WorkoutSet,
  SplitMode,
  RoutineSplit,
  RoutineUnit,
  RoutineUnitExercise,
  OverrideStatus,
  RoutineOverride,
  TrainingProgram,
  ProgramWeek,
  ProgramEntry,
  AnalyticsSetRow,
  StrengthRecord,
  ExerciseDailyMax,
  DistanceRecords,
  MuscleSeriesRaw,
  MuscleExerciseSeriesRaw,
} from "../types";

// ─── Sessions ────────────────────────────────────────────────────────────────

/**
 * A session row is created the moment the recording screen opens, so leaving by
 * any other way than Descartar (sidebar, browser back, a swipe) strands it. A
 * stranded row with no sets, never finished and holding no name, notes or photo
 * is not a workout, only a leftover: the history and the streak skip it. It is
 * hidden rather than deleted, so nothing the user typed or logged can be lost.
 */
const SESSION_HAS_CONTENT = `(
  EXISTS (SELECT 1 FROM sets WHERE session_id = s.id)
  OR s.end_time IS NOT NULL
  OR TRIM(COALESCE(s.name, '')) <> ''
  OR TRIM(COALESCE(s.notes, '')) <> ''
  OR s.photo_uri IS NOT NULL
  OR EXISTS (SELECT 1 FROM session_photos WHERE session_id = s.id)
)`;

export function getSessions(): SessionSummary[] {
  const rows = db.getAllSync<{
    id: number;
    date: string;
    name: string | null;
    notes: string | null;
    duration_seconds: number | null;
    start_time: string | null;
    end_time: string | null;
    photo_uri: string | null;
    uuid: string;
    modality: Modality;
    split_id: number | null;
    unit_id: number | null;
    program_week_id: number | null;
    cover_photo_uri: string | null;
    total_volume: number | null;
    total_distance_km: number | null;
    set_count: number;
    total_set_duration_sec: number | null;
    exercise_names_raw: string | null;
  }>(
    `SELECT
      s.id, s.date, s.name, s.notes, s.duration_seconds, s.start_time, s.end_time, s.photo_uri, s.uuid,
      s.modality, s.split_id, s.unit_id, s.program_week_id,
      COALESCE(
        (SELECT uri FROM session_photos WHERE session_id = s.id ORDER BY "order", id LIMIT 1),
        s.photo_uri
      ) AS cover_photo_uri,
      SUM(st.reps * st.weight_kg) AS total_volume,
      SUM(st.distance_km) AS total_distance_km,
      COUNT(st.id) AS set_count,
      SUM(st.duration_sec) AS total_set_duration_sec,
      GROUP_CONCAT(DISTINCT e.name) AS exercise_names_raw
    FROM sessions s
    LEFT JOIN sets st ON st.session_id = s.id
    LEFT JOIN exercises e ON e.id = st.exercise_id
    WHERE ${SESSION_HAS_CONTENT}
    GROUP BY s.id
    ORDER BY s.date DESC`
  );
  return rows.map((r) => ({
    ...r,
    exercise_names: r.exercise_names_raw ? r.exercise_names_raw.split(",") : [],
  }));
}

export function getSessionById(id: number): Session | null {
  return db.getFirstSync<Session>(
    `SELECT id, date, name, notes, duration_seconds, start_time, end_time, photo_uri, uuid,
            modality, split_id, unit_id, program_week_id
     FROM sessions WHERE id = ?`,
    [id]
  );
}

export function getSessionWithSets(id: number): SessionWithSets | null {
  const session = getSessionById(id);
  if (!session) return null;

  const sets = db.getAllSync<WorkoutSet & { exercise_name: string }>(
    `SELECT st.*, e.name AS exercise_name
     FROM sets st
     JOIN exercises e ON e.id = st.exercise_id
     WHERE st.session_id = ?
     ORDER BY (
       SELECT se."order" FROM session_exercises se
       WHERE se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     ), st.set_number`,
    [id]
  );

  const ctx = db.getFirstSync<{ split_name: string | null; unit_label: string | null }>(
    `SELECT rs.name AS split_name, ru.label AS unit_label
     FROM sessions s
     LEFT JOIN routine_splits rs ON rs.id = s.split_id
     LEFT JOIN routine_units ru ON ru.id = s.unit_id
     WHERE s.id = ?`,
    [id]
  );

  return {
    ...session,
    sets,
    photos: getSessionPhotos(id),
    split_name: ctx?.split_name ?? null,
    unit_label: ctx?.unit_label ?? null,
  };
}

export function createSession(
  date: string,
  opts?: {
    name?: string | null;
    notes?: string | null;
    modality?: Modality;
    split_id?: number | null;
    unit_id?: number | null;
    program_week_id?: number | null;
  }
): number {
  const result = db.runSync(
    `INSERT INTO sessions (date, name, notes, modality, split_id, unit_id, program_week_id, uuid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      date,
      opts?.name ?? null,
      opts?.notes ?? null,
      opts?.modality ?? "musculacao",
      opts?.split_id ?? null,
      opts?.unit_id ?? null,
      opts?.program_week_id ?? null,
      generateUuid(),
    ]
  );
  return result.lastInsertRowId;
}

export function updateSession(
  id: number,
  patch: Partial<Pick<Session, "name" | "notes" | "date" | "duration_seconds" | "start_time" | "end_time">>
): void {
  const fields = Object.keys(patch) as (keyof typeof patch)[];
  if (fields.length === 0) return;
  const setClauses = fields.map((f) => `${f} = ?`).join(", ");
  const values = fields.map((f) => patch[f] ?? null);
  db.runSync(`UPDATE sessions SET ${setClauses} WHERE id = ?`, [...values, id]);
}

export function deleteSession(id: number): void {
  db.runSync("DELETE FROM sessions WHERE id = ?", [id]);
}

// ─── Session photos ────────────────────────────────────────────────────────────

export function getSessionPhotos(sessionId: number): SessionPhoto[] {
  return db.getAllSync<SessionPhoto>(
    `SELECT * FROM session_photos WHERE session_id = ? ORDER BY "order", id`,
    [sessionId]
  );
}

export function addSessionPhoto(sessionId: number, uri: string, order?: number): number {
  const position = order ?? getSessionPhotos(sessionId).length;
  const result = db.runSync(
    `INSERT INTO session_photos (session_id, uri, "order") VALUES (?, ?, ?)`,
    [sessionId, uri, position]
  );
  return result.lastInsertRowId;
}

export function removeSessionPhoto(id: number): void {
  db.runSync("DELETE FROM session_photos WHERE id = ?", [id]);
}

export function moveSessionPhoto(sessionId: number, id: number, direction: "up" | "down"): void {
  const rows = db.getAllSync<{ id: number; order: number }>(
    `SELECT id, "order" FROM session_photos WHERE session_id = ? ORDER BY "order", id`,
    [sessionId]
  );
  const idx = rows.findIndex((r) => r.id === id);
  if (idx < 0) return;
  const swap = direction === "up" ? idx - 1 : idx + 1;
  if (swap < 0 || swap >= rows.length) return;
  db.runSync(`UPDATE session_photos SET "order" = ? WHERE id = ?`, [rows[swap].order, rows[idx].id]);
  db.runSync(`UPDATE session_photos SET "order" = ? WHERE id = ?`, [rows[idx].order, rows[swap].id]);
}

// ─── Session exercises ─────────────────────────────────────────────────────────

export function getSessionExercises(sessionId: number): SessionExercise[] {
  const rows = db.getAllSync<Omit<SessionExercise, "muscle_groups" | "config"> & ConfigRow>(
    `SELECT se.*, e.name AS exercise_name, ${configColumnsOf("sec")}
     FROM session_exercises se
     JOIN exercises e ON e.id = se.exercise_id
     LEFT JOIN session_exercise_config sec ON sec.session_exercise_id = se.id
     WHERE se.session_id = ?
     ORDER BY se."order"`,
    [sessionId]
  );
  if (rows.length === 0) return [];

  // Muscle groups come from the per-session snapshot too, not from whatever the
  // exercise is configured with today. Batch-fetched for the whole session — no N+1.
  const ids = rows.map((r) => r.id);
  const mgRows = db.getAllSync<{
    session_exercise_id: number;
    muscle_group: string;
    counting_factor: number;
  }>(
    `SELECT session_exercise_id, muscle_group, counting_factor
     FROM session_exercise_muscle_groups
     WHERE session_exercise_id IN (${ids.map(() => "?").join(",")})`,
    ids
  );
  const groupsBySessionExerciseId = new Map<number, ExerciseMuscleGroup[]>();
  for (const { session_exercise_id, muscle_group, counting_factor } of mgRows) {
    const entry = { muscle_group: muscle_group as MuscleGroup, counting_factor };
    const groups = groupsBySessionExerciseId.get(session_exercise_id);
    if (groups) groups.push(entry);
    else groupsBySessionExerciseId.set(session_exercise_id, [entry]);
  }

  return rows.map((row) => ({
    id: row.id,
    session_id: row.session_id,
    exercise_id: row.exercise_id,
    order: row.order,
    exercise_name: row.exercise_name,
    muscle_groups: groupsBySessionExerciseId.get(row.id) ?? [],
    config: rowToConfig(row),
  }));
}

/** Resolves the session_exercises row id for a (session, exercise) pair and
 *  freezes the exercise's current config and muscle-group weighting into its
 *  per-session snapshots. `INSERT OR IGNORE` throughout, deliberately:
 *  re-adding an exercise already in the session must not clobber a snapshot the
 *  user has since edited. Exported for the importer, which inserts
 *  session_exercises rows of its own. */
export function snapshotSessionExercise(sessionId: number, exerciseId: number): number {
  const row = db.getFirstSync<{ id: number }>(
    "SELECT id FROM session_exercises WHERE session_id = ? AND exercise_id = ?",
    [sessionId, exerciseId]
  );
  if (!row) return 0;
  db.runSync(
    `INSERT OR IGNORE INTO session_exercise_config (session_exercise_id, ${CONFIG_COLUMN_LIST})
     SELECT ?, ${configColumnsOf("ec")}
     FROM exercise_config ec WHERE ec.exercise_id = ?`,
    [row.id, exerciseId]
  );
  db.runSync(
    `INSERT OR IGNORE INTO session_exercise_muscle_groups (session_exercise_id, muscle_group, counting_factor)
     SELECT ?, emg.muscle_group, emg.counting_factor
     FROM exercise_muscle_groups emg WHERE emg.exercise_id = ?`,
    [row.id, exerciseId]
  );
  return row.id;
}

/** Full replace of a session-exercise's config snapshot. Concrete values only —
 *  this row IS how the recorded session reads, so there is nothing to inherit
 *  and no "no override" state to fall back to. */
export function updateSessionExerciseConfig(sessionExerciseId: number, config: ExerciseConfig): void {
  db.runSync(
    `INSERT INTO session_exercise_config (session_exercise_id, ${CONFIG_COLUMN_LIST})
     VALUES (?, ${CONFIG_PLACEHOLDERS})
     ON CONFLICT(session_exercise_id) DO UPDATE SET ${CONFIG_UPSERT_ASSIGNMENTS}`,
    [sessionExerciseId, ...configValues(config)]
  );
}

/** Re-copies the exercise's current default over this session's snapshot —
 *  what replaced the old per-field "Herdar" toggle. */
export function resetSessionExerciseConfig(sessionExerciseId: number, exerciseId: number): void {
  updateSessionExerciseConfig(sessionExerciseId, getExerciseConfig(exerciseId));
}

/** Full replace of a session-exercise's muscle-group snapshot. */
export function updateSessionExerciseMuscleGroups(
  sessionExerciseId: number,
  muscleGroups: ExerciseMuscleGroup[]
): void {
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM session_exercise_muscle_groups WHERE session_exercise_id = ?", [sessionExerciseId]);
    for (const { muscle_group, counting_factor } of muscleGroups) {
      db.runSync(
        "INSERT OR IGNORE INTO session_exercise_muscle_groups (session_exercise_id, muscle_group, counting_factor) VALUES (?, ?, ?)",
        [sessionExerciseId, muscle_group, counting_factor]
      );
    }
  });
}

/** A single session-exercise's snapshot, by (session, exercise). Small
 *  convenience over getSessionExercises for callers (e.g. SetLogger) that only
 *  care about one exercise within a session. */
export function getSessionExercise(sessionId: number, exerciseId: number): SessionExercise | null {
  return getSessionExercises(sessionId).find((se) => se.exercise_id === exerciseId) ?? null;
}

export function addSessionExercise(sessionId: number, exerciseId: number, order?: number): number {
  const position = order ?? getSessionExercises(sessionId).length;
  let sessionExerciseId = 0;
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT OR IGNORE INTO session_exercises (session_id, exercise_id, "order") VALUES (?, ?, ?)`,
      [sessionId, exerciseId, position]
    );
    // An explicitly passed order wins even if the row already existed — the
    // caller is stating where the exercise belongs. Omitted order only ever
    // means "append", which would be wrong to re-apply to an existing row.
    if (order !== undefined) {
      db.runSync(`UPDATE session_exercises SET "order" = ? WHERE session_id = ? AND exercise_id = ?`, [
        order,
        sessionId,
        exerciseId,
      ]);
    }
    // Not lastInsertRowId: OR IGNORE leaves it pointing at some unrelated
    // earlier insert when the exercise was already in the session.
    sessionExerciseId = snapshotSessionExercise(sessionId, exerciseId);
  });
  return sessionExerciseId;
}

export function removeSessionExercise(sessionId: number, exerciseId: number): void {
  deleteSetsByExercise(sessionId, exerciseId);
  db.runSync("DELETE FROM session_exercises WHERE session_id = ? AND exercise_id = ?", [sessionId, exerciseId]);
  const rows = db.getAllSync<{ id: number }>(
    `SELECT id FROM session_exercises WHERE session_id = ? ORDER BY "order"`,
    [sessionId]
  );
  rows.forEach((row, i) => db.runSync(`UPDATE session_exercises SET "order" = ? WHERE id = ?`, [i, row.id]));
}

export function reorderSessionExercises(sessionId: number, orderedExerciseIds: number[]): void {
  orderedExerciseIds.forEach((exerciseId, i) => {
    db.runSync(`UPDATE session_exercises SET "order" = ? WHERE session_id = ? AND exercise_id = ?`, [
      i,
      sessionId,
      exerciseId,
    ]);
  });
}

// ─── Sets ─────────────────────────────────────────────────────────────────────

export function getSetsBySession(sessionId: number): WorkoutSet[] {
  return db.getAllSync<WorkoutSet>(
    `SELECT * FROM sets st
     WHERE st.session_id = ?
     ORDER BY (
       SELECT se."order" FROM session_exercises se
       WHERE se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     ), st.set_number`,
    [sessionId]
  );
}

export function addSet(set: Omit<WorkoutSet, "id">): number {
  // A set only counts toward the muscle-series rollup through its
  // session_exercise's snapshot, so a set whose exercise isn't in the session
  // would silently vanish from analytics. Every UI path adds the exercise
  // first; this makes it an invariant rather than a convention. Idempotent —
  // addSessionExercise is INSERT OR IGNORE and won't touch an existing snapshot.
  addSessionExercise(set.session_id, set.exercise_id);
  const result = db.runSync(
    `INSERT INTO sets (session_id, exercise_id, set_number, reps, weight_kg, rpe, rir, notes, distance_km, duration_sec, pace_sec, failure)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      set.session_id,
      set.exercise_id,
      set.set_number,
      set.reps,
      set.weight_kg,
      set.rpe ?? null,
      set.rir ?? null,
      set.notes ?? null,
      set.distance_km ?? null,
      set.duration_sec ?? null,
      set.pace_sec ?? null,
      set.failure ?? 0,
    ]
  );
  return result.lastInsertRowId;
}

export function updateSet(
  id: number,
  patch: Partial<Omit<WorkoutSet, "id" | "session_id">>
): void {
  const fields = Object.keys(patch) as (keyof typeof patch)[];
  if (fields.length === 0) return;
  const setClauses = fields.map((f) => `${f} = ?`).join(", ");
  const values = fields.map((f) => patch[f] ?? null);
  db.runSync(`UPDATE sets SET ${setClauses} WHERE id = ?`, [...values, id]);
}

export function deleteSet(id: number): void {
  db.runSync("DELETE FROM sets WHERE id = ?", [id]);
}

export function deleteSetsByExercise(sessionId: number, exerciseId: number): void {
  db.runSync("DELETE FROM sets WHERE session_id = ? AND exercise_id = ?", [sessionId, exerciseId]);
}

// ─── Exercises ────────────────────────────────────────────────────────────────

export function getExercises(filter?: {
  muscle_group?: MuscleGroup; // matches exercises that include this group among their set
  is_custom?: boolean;
  modality?: Modality;
  /** Archived exercises are hidden everywhere by default — only the exercise
   *  management UI asks for them. */
  include_archived?: boolean;
  /** Filters to variations of this exercise; `null` filters to root exercises
   *  only (those with no parent). Omitted means no filtering on this axis. */
  parent_exercise_id?: number | null;
}): Exercise[] {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (filter?.muscle_group) {
    conditions.push("id IN (SELECT exercise_id FROM exercise_muscle_groups WHERE muscle_group = ?)");
    params.push(filter.muscle_group);
  }
  if (filter?.is_custom !== undefined) {
    conditions.push("is_custom = ?");
    params.push(filter.is_custom ? 1 : 0);
  }
  if (filter?.modality) {
    conditions.push("modality = ?");
    params.push(filter.modality);
  }
  if (!filter?.include_archived) {
    conditions.push("is_archived = 0");
  }
  if (filter?.parent_exercise_id === null) {
    conditions.push("parent_exercise_id IS NULL");
  } else if (filter?.parent_exercise_id !== undefined) {
    conditions.push("parent_exercise_id = ?");
    params.push(filter.parent_exercise_id);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = db.getAllSync<Omit<Exercise, "muscle_groups" | "config"> & ConfigRow>(
    `SELECT e.*, ${configColumnsOf("ec")}
     FROM exercises e
     LEFT JOIN exercise_config ec ON ec.exercise_id = e.id
     ${where}
     ORDER BY e.name`,
    params
  );
  if (rows.length === 0) return [];

  // Batch-fetch all muscle groups for the returned exercises — no N+1. In insertion
  // order (rowid): the first group listed is the tie-break for an exercise's primary
  // group, the same one getStrengthRecords picks. Without it SQLite reads the
  // (exercise_id, muscle_group) index, i.e. alphabetically, and a squat became "Core".
  const ids = rows.map((r) => r.id);
  const mgRows = db.getAllSync<{ exercise_id: number; muscle_group: string; counting_factor: number }>(
    `SELECT exercise_id, muscle_group, counting_factor FROM exercise_muscle_groups WHERE exercise_id IN (${ids.map(() => "?").join(",")})
     ORDER BY exercise_id, rowid`,
    ids
  );
  const groupsByExerciseId = new Map<number, ExerciseMuscleGroup[]>();
  for (const { exercise_id, muscle_group, counting_factor } of mgRows) {
    const groups = groupsByExerciseId.get(exercise_id);
    const entry = { muscle_group: muscle_group as MuscleGroup, counting_factor };
    if (groups) groups.push(entry);
    else groupsByExerciseId.set(exercise_id, [entry]);
  }
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    equipment: row.equipment,
    type: row.type,
    is_custom: row.is_custom,
    modality: row.modality,
    uuid: row.uuid,
    is_archived: row.is_archived,
    parent_exercise_id: row.parent_exercise_id,
    is_default_variation: row.is_default_variation,
    muscle_groups: groupsByExerciseId.get(row.id) ?? [],
    config: rowToConfig(row),
  }));
}

/** A single exercise by id, or null if it doesn't exist (e.g. archived and
 *  filtered elsewhere, or a stale id). Avoids re-fetching the whole catalog
 *  just to resolve one id into a full Exercise. */
export function getExerciseById(exerciseId: number): Exercise | null {
  return getExercises({ include_archived: true }).find((e) => e.id === exerciseId) ?? null;
}

export function createExercise(
  ex: Omit<
    Exercise,
    "id" | "uuid" | "muscle_groups" | "config" | "is_archived" | "parent_exercise_id" | "is_default_variation"
  > & {
    muscle_groups: MuscleGroup[];
  }
): { id: number; uuid: string } {
  const uuid = generateUuid();
  const result = db.runSync(
    "INSERT INTO exercises (name, equipment, type, is_custom, modality, uuid) VALUES (?, ?, ?, ?, ?, ?)",
    [ex.name, ex.equipment, ex.type, 1, ex.modality, uuid]
  );
  const id = result.lastInsertRowId;
  for (const mg of ex.muscle_groups) {
    db.runSync("INSERT OR IGNORE INTO exercise_muscle_groups (exercise_id, muscle_group) VALUES (?, ?)", [id, mg]);
  }
  // Every exercise gets a config row at creation time, seeded with the app defaults.
  db.runSync("INSERT INTO exercise_config (exercise_id) VALUES (?)", [id]);
  return { id, uuid };
}

/** Thrown when a variation operation is given a parent that is itself a
 *  variation — variations cannot be nested. */
export class NestedVariationError extends Error {
  constructor() {
    super("Cannot create a variation of an exercise that is itself a variation.");
    this.name = "NestedVariationError";
  }
}

/** Creates a grip/angle/equipment variation of `parentExerciseId`. Clones the
 *  parent's current muscle groups and config as a starting point unless
 *  overridden — the variation then has its own independent history, PRs, and
 *  config from this point on. The first variation of a parent is automatically
 *  made its default (see idx_one_default_variation_per_parent). */
export function createVariation(
  parentExerciseId: number,
  ex: Omit<
    Exercise,
    | "id"
    | "uuid"
    | "muscle_groups"
    | "config"
    | "is_archived"
    | "parent_exercise_id"
    | "is_default_variation"
    | "modality"
  > & {
    muscle_groups?: MuscleGroup[] | ExerciseMuscleGroup[];
    config?: ExerciseConfig;
  }
): { id: number; uuid: string } {
  const parent = db.getFirstSync<{ parent_exercise_id: number | null; modality: Modality }>(
    "SELECT parent_exercise_id, modality FROM exercises WHERE id = ?",
    [parentExerciseId]
  );
  if (!parent) throw new Error(`Exercise ${parentExerciseId} not found.`);
  if (parent.parent_exercise_id !== null) throw new NestedVariationError();

  const clash = db.getFirstSync<{ id: number }>("SELECT id FROM exercises WHERE name = ?", [ex.name]);
  if (clash) throw new ExerciseNameTakenError(ex.name);

  const uuid = generateUuid();
  let id = 0;
  db.withTransactionSync(() => {
    const siblingCount = db.getFirstSync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM exercises WHERE parent_exercise_id = ?",
      [parentExerciseId]
    );
    const isFirstVariation = (siblingCount?.count ?? 0) === 0;

    const result = db.runSync(
      `INSERT INTO exercises (name, equipment, type, is_custom, modality, uuid, parent_exercise_id, is_default_variation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [ex.name, ex.equipment, ex.type, 1, parent.modality, uuid, parentExerciseId, isFirstVariation ? 1 : 0]
    );
    id = result.lastInsertRowId;

    if (ex.muscle_groups) {
      for (const mg of ex.muscle_groups) {
        const muscle_group = typeof mg === "string" ? mg : mg.muscle_group;
        const counting_factor = typeof mg === "string" ? 1 : mg.counting_factor;
        db.runSync(
          "INSERT OR IGNORE INTO exercise_muscle_groups (exercise_id, muscle_group, counting_factor) VALUES (?, ?, ?)",
          [id, muscle_group, counting_factor]
        );
      }
    } else {
      db.runSync(
        `INSERT INTO exercise_muscle_groups (exercise_id, muscle_group, counting_factor)
         SELECT ?, muscle_group, counting_factor FROM exercise_muscle_groups WHERE exercise_id = ?`,
        [id, parentExerciseId]
      );
    }

    if (ex.config) {
      db.runSync(
        `INSERT INTO exercise_config (exercise_id, ${CONFIG_COLUMN_LIST}) VALUES (?, ${CONFIG_PLACEHOLDERS})`,
        [id, ...configValues(ex.config)]
      );
    } else {
      db.runSync(
        `INSERT INTO exercise_config (exercise_id, ${CONFIG_COLUMN_LIST})
         SELECT ?, ${configColumnsOf("ec")} FROM exercise_config ec WHERE ec.exercise_id = ?`,
        [id, parentExerciseId]
      );
    }
  });
  return { id, uuid };
}

/** Every variation of `parentExerciseId`, including archived ones — the
 *  management screen needs to show the full picture. */
export function getVariations(parentExerciseId: number): Exercise[] {
  return getExercises({ parent_exercise_id: parentExerciseId, include_archived: true });
}

/** Marks `exerciseId` as its parent's default variation, clearing the flag on
 *  every sibling first (SQLite checks the partial unique index per-statement,
 *  not deferred, so clear-then-set is mandatory, not stylistic). The parent is
 *  always derived from the target row itself, never from a caller-supplied
 *  value, so this can never cross into a different exercise's family. Throws
 *  if `exerciseId` is a root exercise (has no parent to be a variation of). */
export function setDefaultVariation(exerciseId: number): void {
  const row = db.getFirstSync<{ parent_exercise_id: number | null }>(
    "SELECT parent_exercise_id FROM exercises WHERE id = ?",
    [exerciseId]
  );
  if (!row) throw new Error(`Exercise ${exerciseId} not found.`);
  if (row.parent_exercise_id === null) {
    throw new Error(`Exercise ${exerciseId} is a root exercise, not a variation.`);
  }
  db.withTransactionSync(() => {
    db.runSync("UPDATE exercises SET is_default_variation = 0 WHERE parent_exercise_id = ? AND id != ?", [
      row.parent_exercise_id,
      exerciseId,
    ]);
    db.runSync("UPDATE exercises SET is_default_variation = 1 WHERE id = ?", [exerciseId]);
  });
}

/** If `exerciseId` is a root exercise with a (non-archived) default variation,
 *  returns that variation's id; otherwise returns `exerciseId` unchanged — a
 *  no-op for a variation itself, a root without variations, or a root whose
 *  flagged default has since been archived (fails toward visibility rather
 *  than resolving to a hidden exercise). Used to resolve a routine's exercise
 *  reference into what a new session should actually log. */
export function resolveDefaultExercise(exerciseId: number): number {
  const row = db.getFirstSync<{ id: number }>(
    "SELECT id FROM exercises WHERE parent_exercise_id = ? AND is_default_variation = 1 AND is_archived = 0",
    [exerciseId]
  );
  return row?.id ?? exerciseId;
}

/** Thrown by swapSessionExerciseVariation when the target exercise isn't the
 *  parent or a sibling variation of the one currently logged. */
export class InvalidVariationSwapError extends Error {
  constructor() {
    super("Can only swap to the parent exercise or a sibling variation.");
    this.name = "InvalidVariationSwapError";
  }
}

/** Thrown by swapSessionExerciseVariation when the target exercise is already
 *  a separate row in the same session (would violate
 *  UNIQUE(session_id, exercise_id)). */
export class VariationAlreadyInSessionError extends Error {
  constructor() {
    super("That variation is already part of this session.");
    this.name = "VariationAlreadyInSessionError";
  }
}

/** Corrects which variation was actually used for an already-saved session
 *  exercise: migrates every logged set to the new exercise (so they count
 *  toward its history/PRs, per design), then re-syncs the session's
 *  config/muscle-group snapshot from the new exercise's current defaults. */
export function swapSessionExerciseVariation(sessionExerciseId: number, newExerciseId: number): void {
  const current = db.getFirstSync<{ session_id: number; exercise_id: number }>(
    "SELECT session_id, exercise_id FROM session_exercises WHERE id = ?",
    [sessionExerciseId]
  );
  if (!current) throw new Error(`Session exercise ${sessionExerciseId} not found.`);

  const familyKeyOf = (exerciseId: number): number => {
    const row = db.getFirstSync<{ parent_exercise_id: number | null }>(
      "SELECT parent_exercise_id FROM exercises WHERE id = ?",
      [exerciseId]
    );
    return row?.parent_exercise_id ?? exerciseId;
  };
  if (familyKeyOf(current.exercise_id) !== familyKeyOf(newExerciseId)) {
    throw new InvalidVariationSwapError();
  }

  const collision = db.getFirstSync<{ id: number }>(
    "SELECT id FROM session_exercises WHERE session_id = ? AND exercise_id = ?",
    [current.session_id, newExerciseId]
  );
  if (collision) throw new VariationAlreadyInSessionError();

  db.withTransactionSync(() => {
    db.runSync("UPDATE session_exercises SET exercise_id = ? WHERE id = ?", [newExerciseId, sessionExerciseId]);
    db.runSync("UPDATE sets SET exercise_id = ? WHERE session_id = ? AND exercise_id = ?", [
      newExerciseId,
      current.session_id,
      current.exercise_id,
    ]);
    // Inlined rather than calling resetSessionExerciseConfig/
    // updateSessionExerciseMuscleGroups directly — both open their own
    // transaction, and this driver doesn't support nesting one.
    db.runSync(
      `INSERT INTO session_exercise_config (session_exercise_id, ${CONFIG_COLUMN_LIST})
       SELECT ?, ${configColumnsOf("ec")} FROM exercise_config ec WHERE ec.exercise_id = ?
       ON CONFLICT(session_exercise_id) DO UPDATE SET ${CONFIG_UPSERT_ASSIGNMENTS}`,
      [sessionExerciseId, newExerciseId]
    );
    db.runSync("DELETE FROM session_exercise_muscle_groups WHERE session_exercise_id = ?", [sessionExerciseId]);
    db.runSync(
      `INSERT OR IGNORE INTO session_exercise_muscle_groups (session_exercise_id, muscle_group, counting_factor)
       SELECT ?, muscle_group, counting_factor FROM exercise_muscle_groups WHERE exercise_id = ?`,
      [sessionExerciseId, newExerciseId]
    );
  });
}

/** Thrown by updateExercise when the new name is already taken — `exercises.name`
 *  is UNIQUE, and the UI needs to tell that apart from any other write failure. */
export class ExerciseNameTakenError extends Error {
  constructor(readonly name: string) {
    super(`An exercise named "${name}" already exists.`);
    this.name = "ExerciseNameTakenError";
  }
}

/** Updates an exercise's identity fields. All of these propagate to history on
 *  purpose — the name, equipment and type are read through a JOIN at display
 *  time, so renaming "Supino reto" fixes every session that ever used it. The
 *  physical config and muscle-group weighting are the opposite case: those are
 *  snapshotted per session and handled by their own functions below. */
export function updateExercise(
  exerciseId: number,
  fields: Pick<Exercise, "name" | "equipment" | "type" | "modality">
): void {
  const clash = db.getFirstSync<{ id: number }>(
    "SELECT id FROM exercises WHERE name = ? AND id != ?",
    [fields.name, exerciseId]
  );
  if (clash) throw new ExerciseNameTakenError(fields.name);
  db.runSync("UPDATE exercises SET name = ?, equipment = ?, type = ?, modality = ? WHERE id = ?", [
    fields.name,
    fields.equipment,
    fields.type,
    fields.modality,
    exerciseId,
  ]);
}

/** Soft-delete. A hard DELETE would strand `sets` and `session_exercises`,
 *  which reference exercises(id) without cascade; archiving hides the exercise
 *  from pickers and leaves the history intact and readable. */
export function archiveExercise(exerciseId: number): void {
  db.runSync("UPDATE exercises SET is_archived = 1 WHERE id = ?", [exerciseId]);
}

export function unarchiveExercise(exerciseId: number): void {
  db.runSync("UPDATE exercises SET is_archived = 0 WHERE id = ?", [exerciseId]);
}

/** An exercise's own default config — what gets copied into the snapshot the
 *  next time this exercise is added to a session. */
export function getExerciseConfig(exerciseId: number): ExerciseConfig {
  const row = db.getFirstSync<ConfigRow>(
    `SELECT ${CONFIG_COLUMN_LIST} FROM exercise_config WHERE exercise_id = ?`,
    [exerciseId]
  );
  return rowToConfig(row);
}

/** Options shared by the two "edit the exercise's defaults" writers. */
interface PropagationOptions {
  /** Also rewrite the snapshots of sessions already recorded. Off by default:
   *  a new default applies going forward, and history stays as it was logged.
   *  Turned on when the user confirms they're fixing a setting that was wrong
   *  from the start. */
  applyToHistory?: boolean;
}

/** Full replace (UPSERT) of an exercise's default physical configuration. */
export function updateExerciseConfig(
  exerciseId: number,
  config: ExerciseConfig,
  options?: PropagationOptions
): void {
  const values = configValues(config);
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO exercise_config (exercise_id, ${CONFIG_COLUMN_LIST})
       VALUES (?, ${CONFIG_PLACEHOLDERS})
       ON CONFLICT(exercise_id) DO UPDATE SET ${CONFIG_UPSERT_ASSIGNMENTS}`,
      [exerciseId, ...values]
    );
    if (options?.applyToHistory) {
      db.runSync(
        `UPDATE session_exercise_config
         SET ${CONFIG_COLUMNS.map((c) => `${c} = ?`).join(", ")}
         WHERE session_exercise_id IN (SELECT id FROM session_exercises WHERE exercise_id = ?)`,
        [...values, exerciseId]
      );
    }
  });
}

/** Full replace of an exercise's muscle groups — used by the picker's edit UI
 *  and the exercise edit screen. */
export function updateExerciseMuscleGroups(
  exerciseId: number,
  muscleGroups: ExerciseMuscleGroup[],
  options?: PropagationOptions
): void {
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM exercise_muscle_groups WHERE exercise_id = ?", [exerciseId]);
    for (const { muscle_group, counting_factor } of muscleGroups) {
      db.runSync(
        "INSERT OR IGNORE INTO exercise_muscle_groups (exercise_id, muscle_group, counting_factor) VALUES (?, ?, ?)",
        [exerciseId, muscle_group, counting_factor]
      );
    }
    if (options?.applyToHistory) {
      db.runSync(
        `DELETE FROM session_exercise_muscle_groups
         WHERE session_exercise_id IN (SELECT id FROM session_exercises WHERE exercise_id = ?)`,
        [exerciseId]
      );
      db.runSync(
        `INSERT INTO session_exercise_muscle_groups (session_exercise_id, muscle_group, counting_factor)
         SELECT se.id, emg.muscle_group, emg.counting_factor
         FROM session_exercises se
         JOIN exercise_muscle_groups emg ON emg.exercise_id = se.exercise_id
         WHERE se.exercise_id = ?`,
        [exerciseId]
      );
    }
  });
}

export function getExerciseSets(exerciseId: number): (WorkoutSet & { date: string })[] {
  return db.getAllSync<WorkoutSet & { date: string }>(
    `SELECT st.*, s.date
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE st.exercise_id = ?
     ORDER BY s.date ASC, st.set_number ASC`,
    [exerciseId]
  );
}

// ─── Routine (multi-split) ──────────────────────────────────────────────────

interface SplitRow {
  id: number;
  name: string;
  mode: string;
  modality: string;
  anchor_date: string | null;
  rest_weekdays: string;
  order: number;
  uuid: string;
  archived_at: string | null;
}

function parseRest(csv: string): number[] {
  return csv ? csv.split(",").map((s) => parseInt(s, 10)).filter((n) => !Number.isNaN(n)) : [];
}

function toSplit(r: SplitRow): RoutineSplit {
  return {
    id: r.id,
    name: r.name,
    mode: r.mode as SplitMode,
    modality: r.modality as Modality,
    anchor_date: r.anchor_date,
    rest_weekdays: parseRest(r.rest_weekdays),
    order: r.order,
    uuid: r.uuid,
    archived_at: r.archived_at ?? null,
  };
}

/**
 * The splits on the schedule. Archived ones (replaced by an accepted Coach
 * proposal) are left out, so Today, Week, the calendar and the history strip
 * never see them; `getArchivedSplits` lists them.
 */
export function getSplits(): RoutineSplit[] {
  return db
    .getAllSync<SplitRow>(`SELECT * FROM routine_splits WHERE archived_at IS NULL ORDER BY "order"`)
    .map(toSplit);
}

export function getArchivedSplits(): RoutineSplit[] {
  return db
    .getAllSync<SplitRow>(`SELECT * FROM routine_splits WHERE archived_at IS NOT NULL ORDER BY archived_at DESC, id DESC`)
    .map(toSplit);
}

export function getSplitById(id: number): RoutineSplit | null {
  const row = db.getFirstSync<SplitRow>("SELECT * FROM routine_splits WHERE id = ?", [id]);
  return row ? toSplit(row) : null;
}

export function getSplitByUuid(uuid: string): RoutineSplit | null {
  const row = db.getFirstSync<SplitRow>("SELECT * FROM routine_splits WHERE uuid = ?", [uuid]);
  return row ? toSplit(row) : null;
}

/** Takes a split off the schedule (`iso`) or puts it back (`null`). */
export function setSplitArchivedAt(id: number, iso: string | null): void {
  db.runSync("UPDATE routine_splits SET archived_at = ? WHERE id = ?", [iso, id]);
}

export function createSplit(s: { name: string; mode: SplitMode; modality: Modality }): number {
  const count = db.getAllSync<{ id: number }>("SELECT id FROM routine_splits").length;
  const result = db.runSync(
    `INSERT INTO routine_splits (name, mode, modality, anchor_date, rest_weekdays, "order", uuid) VALUES (?, ?, ?, NULL, '', ?, ?)`,
    [s.name, s.mode, s.modality, count, generateUuid()]
  );
  return result.lastInsertRowId;
}

export function updateSplit(
  id: number,
  patch: { name?: string; anchor_date?: string | null; rest_weekdays?: number[]; order?: number }
): void {
  if (patch.name !== undefined) db.runSync("UPDATE routine_splits SET name = ? WHERE id = ?", [patch.name, id]);
  if (patch.anchor_date !== undefined) db.runSync("UPDATE routine_splits SET anchor_date = ? WHERE id = ?", [patch.anchor_date, id]);
  if (patch.rest_weekdays !== undefined) db.runSync("UPDATE routine_splits SET rest_weekdays = ? WHERE id = ?", [patch.rest_weekdays.join(","), id]);
  if (patch.order !== undefined) db.runSync(`UPDATE routine_splits SET "order" = ? WHERE id = ?`, [patch.order, id]);
}

export function deleteSplit(id: number): void {
  db.runSync("DELETE FROM routine_splits WHERE id = ?", [id]);
  const rows = db.getAllSync<{ id: number }>(`SELECT id FROM routine_splits ORDER BY "order"`);
  rows.forEach((row, i) => db.runSync(`UPDATE routine_splits SET "order" = ? WHERE id = ?`, [i, row.id]));
}

export function moveSplit(id: number, direction: "up" | "down"): void {
  const rows = db.getAllSync<{ id: number; order: number }>(
    `SELECT id, "order" FROM routine_splits WHERE archived_at IS NULL ORDER BY "order"`
  );
  const idx = rows.findIndex((r) => r.id === id);
  if (idx < 0) return;
  const swap = direction === "up" ? idx - 1 : idx + 1;
  if (swap < 0 || swap >= rows.length) return;
  db.runSync(`UPDATE routine_splits SET "order" = ? WHERE id = ?`, [rows[swap].order, rows[idx].id]);
  db.runSync(`UPDATE routine_splits SET "order" = ? WHERE id = ?`, [rows[idx].order, rows[swap].id]);
}

export function getUnits(splitId: number): RoutineUnit[] {
  return db.getAllSync<RoutineUnit>(
    "SELECT * FROM routine_units WHERE split_id = ? ORDER BY ordinal",
    [splitId]
  );
}

export function createUnit(u: { split_id: number; ordinal: number; label: string }): number {
  const result = db.runSync(
    "INSERT INTO routine_units (split_id, ordinal, label) VALUES (?, ?, ?)",
    [u.split_id, u.ordinal, u.label]
  );
  return result.lastInsertRowId;
}

export function updateUnitLabel(id: number, label: string): void {
  db.runSync("UPDATE routine_units SET label = ? WHERE id = ?", [label, id]);
}

export function deleteUnit(id: number): void {
  const unit = db.getFirstSync<{ split_id: number }>("SELECT split_id FROM routine_units WHERE id = ?", [id]);
  db.runSync("DELETE FROM routine_units WHERE id = ?", [id]);
  if (!unit) return;
  // Repack ordinals for cyclic splits only; for weekly splits ordinal is a weekday and must NOT be repacked.
  const split = db.getFirstSync<{ mode: string }>("SELECT mode FROM routine_splits WHERE id = ?", [unit.split_id]);
  if (split?.mode === "cyclic") {
    const rows = db.getAllSync<{ id: number }>("SELECT id FROM routine_units WHERE split_id = ? ORDER BY ordinal", [unit.split_id]);
    rows.forEach((row, i) => db.runSync("UPDATE routine_units SET ordinal = ? WHERE id = ?", [i, row.id]));
  }
}

export function moveUnit(id: number, direction: "up" | "down"): void {
  const unit = db.getFirstSync<{ split_id: number }>("SELECT split_id FROM routine_units WHERE id = ?", [id]);
  if (!unit) return;
  const rows = db.getAllSync<{ id: number; ordinal: number }>("SELECT id, ordinal FROM routine_units WHERE split_id = ? ORDER BY ordinal", [unit.split_id]);
  const idx = rows.findIndex((r) => r.id === id);
  if (idx < 0) return;
  const swap = direction === "up" ? idx - 1 : idx + 1;
  if (swap < 0 || swap >= rows.length) return;
  db.runSync("UPDATE routine_units SET ordinal = ? WHERE id = ?", [rows[swap].ordinal, rows[idx].id]);
  db.runSync("UPDATE routine_units SET ordinal = ? WHERE id = ?", [rows[idx].ordinal, rows[swap].id]);
}

export function getUnitExercises(unitId: number): RoutineUnitExercise[] {
  const rows = db.getAllSync<
    Omit<RoutineUnitExercise, "muscle_groups"> & { muscle_groups_csv: string | null }
  >(
    `SELECT re.*, e.name AS exercise_name,
            (SELECT GROUP_CONCAT(emg.muscle_group) FROM exercise_muscle_groups emg WHERE emg.exercise_id = e.id) AS muscle_groups_csv
     FROM routine_unit_exercises re
     JOIN exercises e ON e.id = re.exercise_id
     WHERE re.unit_id = ?
     ORDER BY re."order"`,
    [unitId]
  );
  return rows.map(({ muscle_groups_csv, ...rest }) => ({
    ...rest,
    muscle_groups: muscle_groups_csv ? muscle_groups_csv.split(",") : [],
  }));
}

export function addUnitExercise(
  re: Omit<RoutineUnitExercise, "id" | "exercise_name" | "muscle_groups">
): number {
  const result = db.runSync(
    `INSERT INTO routine_unit_exercises
       (unit_id, exercise_id, "order", target_sets, target_reps, target_reps_max, target_weight_kg,
        target_distance_km, target_duration_min, run_type, target_pace_sec,
        interval_reps, interval_work_sec, interval_work_km, interval_rest_sec)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      re.unit_id,
      re.exercise_id,
      re.order,
      re.target_sets,
      re.target_reps,
      re.target_reps_max ?? null,
      re.target_weight_kg ?? null,
      re.target_distance_km ?? null,
      re.target_duration_min ?? null,
      re.run_type ?? null,
      re.target_pace_sec ?? null,
      re.interval_reps ?? null,
      re.interval_work_sec ?? null,
      re.interval_work_km ?? null,
      re.interval_rest_sec ?? null,
    ]
  );
  return result.lastInsertRowId;
}

export function updateUnitExerciseTargets(
  id: number,
  patch: {
    target_sets?: number;
    target_reps?: number;
    target_reps_max?: number | null;
    target_weight_kg?: number | null;
    target_distance_km?: number | null;
    target_duration_min?: number | null;
    run_type?: "continuous" | "interval" | null;
    target_pace_sec?: number | null;
    interval_reps?: number | null;
    interval_work_sec?: number | null;
    interval_work_km?: number | null;
    interval_rest_sec?: number | null;
  }
): void {
  const fields = Object.keys(patch) as (keyof typeof patch)[];
  if (fields.length === 0) return;
  const setClause = fields.map((f) => `${f} = ?`).join(", ");
  const values = fields.map((f) => patch[f] ?? null);
  db.runSync(`UPDATE routine_unit_exercises SET ${setClause} WHERE id = ?`, [...values, id]);
}

export function removeUnitExercise(id: number): void {
  const row = db.getFirstSync<{ unit_id: number }>("SELECT unit_id FROM routine_unit_exercises WHERE id = ?", [id]);
  db.runSync("DELETE FROM routine_unit_exercises WHERE id = ?", [id]);
  if (!row) return;
  const rows = db.getAllSync<{ id: number }>(
    `SELECT id FROM routine_unit_exercises WHERE unit_id = ? ORDER BY "order"`,
    [row.unit_id]
  );
  rows.forEach((r, i) => db.runSync(`UPDATE routine_unit_exercises SET "order" = ? WHERE id = ?`, [i, r.id]));
}

export function reorderUnitExercises(unitId: number, orderedIds: number[]): void {
  orderedIds.forEach((id, i) => {
    db.runSync(`UPDATE routine_unit_exercises SET "order" = ? WHERE id = ?`, [i, id]);
  });
}

export function getOverridesInRange(startISO: string, endISO: string): RoutineOverride[] {
  return db.getAllSync<RoutineOverride>(
    "SELECT * FROM routine_overrides WHERE date >= ? AND date <= ? ORDER BY date",
    [startISO, endISO]
  );
}

export function setOverride(date: string, status: OverrideStatus): void {
  db.runSync(
    "INSERT INTO routine_overrides (date, status) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET status = excluded.status",
    [date, status]
  );
}

export function clearOverride(date: string): void {
  db.runSync("DELETE FROM routine_overrides WHERE date = ?", [date]);
}

// ─── Training programs (weekly progression) ───────────────────────────────────

interface TrainingProgramRow {
  id: number;
  split_id: number;
  name: string;
  total_weeks: number;
  is_active: number;
  order: number;
  setup_week_number: number | null;
  started_at: string | null;
  uuid: string;
}

function mapProgram(r: TrainingProgramRow): TrainingProgram {
  return {
    id: r.id,
    split_id: r.split_id,
    name: r.name,
    total_weeks: r.total_weeks,
    is_active: r.is_active === 1,
    order: r.order,
    setup_week_number: r.setup_week_number,
    started_at: r.started_at,
    uuid: r.uuid,
  };
}

export function getProgramsForSplit(splitId: number): TrainingProgram[] {
  const rows = db.getAllSync<TrainingProgramRow>(
    `SELECT * FROM training_programs WHERE split_id = ? ORDER BY "order"`,
    [splitId]
  );
  return rows.map(mapProgram);
}

export function getProgram(id: number): TrainingProgram | null {
  const row = db.getFirstSync<TrainingProgramRow>("SELECT * FROM training_programs WHERE id = ?", [id]);
  return row ? mapProgram(row) : null;
}

export function createProgram(p: { split_id: number; name: string; total_weeks: number }): number {
  const count = db.getAllSync<{ id: number }>(
    "SELECT id FROM training_programs WHERE split_id = ?",
    [p.split_id]
  ).length;
  const result = db.runSync(
    `INSERT INTO training_programs (split_id, name, total_weeks, is_active, "order", uuid) VALUES (?, ?, ?, 0, ?, ?)`,
    [p.split_id, p.name, p.total_weeks, count, generateUuid()]
  );
  return result.lastInsertRowId;
}

export function updateProgram(id: number, patch: { name?: string; total_weeks?: number }): void {
  if (patch.name !== undefined) db.runSync("UPDATE training_programs SET name = ? WHERE id = ?", [patch.name, id]);
  if (patch.total_weeks !== undefined) db.runSync("UPDATE training_programs SET total_weeks = ? WHERE id = ?", [patch.total_weeks, id]);
}

/** Tracks where the week-mapping wizard left off; null marks it finished (or never started). */
export function updateProgramSetupProgress(id: number, weekNumber: number | null): void {
  db.runSync("UPDATE training_programs SET setup_week_number = ? WHERE id = ?", [weekNumber, id]);
}

export function deleteProgram(id: number): void {
  const program = db.getFirstSync<{ split_id: number }>(
    "SELECT split_id FROM training_programs WHERE id = ?",
    [id]
  );
  if (program) {
    const split = db.getFirstSync<{ modality: string }>(
      "SELECT modality FROM routine_splits WHERE id = ?",
      [program.split_id]
    );
    const siblingCount = db.getAllSync<{ id: number }>(
      "SELECT id FROM training_programs WHERE split_id = ?",
      [program.split_id]
    ).length;
    // Distance splits carry their whole prescription in the program, so deleting
    // the last one would leave the split with nothing to follow.
    if (split != null && isDistanceModality(split.modality as Modality) && siblingCount <= 1) {
      throw new Error("CORRIDA_REQUIRES_PROGRAM");
    }
  }
  db.runSync("DELETE FROM training_programs WHERE id = ?", [id]);
}

export function setActiveProgram(splitId: number, programId: number): void {
  db.runSync("UPDATE training_programs SET is_active = 0 WHERE split_id = ?", [splitId]);
  // COALESCE preserves the original start across a deactivate/reactivate toggle.
  db.runSync(
    "UPDATE training_programs SET is_active = 1, started_at = COALESCE(started_at, ?) WHERE id = ?",
    [todayISO(), programId]
  );
}

export function getProgramWeeks(programId: number): ProgramWeek[] {
  return db.getAllSync<ProgramWeek>(
    "SELECT * FROM program_weeks WHERE program_id = ? ORDER BY week_number",
    [programId]
  );
}

export function getProgramWeek(id: number): ProgramWeek | null {
  return db.getFirstSync<ProgramWeek>("SELECT * FROM program_weeks WHERE id = ?", [id]);
}

export function updateProgramWeekLabel(id: number, label: string | null): void {
  db.runSync("UPDATE program_weeks SET label = ? WHERE id = ?", [label, id]);
}

export function addProgramWeek(programId: number, weekNumber: number, label?: string | null): number {
  const result = db.runSync(
    "INSERT INTO program_weeks (program_id, week_number, label) VALUES (?, ?, ?)",
    [programId, weekNumber, label ?? null]
  );
  return result.lastInsertRowId;
}

export function deleteProgramWeek(id: number): void {
  db.runSync("DELETE FROM program_weeks WHERE id = ?", [id]);
}

export function getWeekEntries(weekId: number): ProgramEntry[] {
  return db.getAllSync<ProgramEntry>(
    "SELECT * FROM program_entries WHERE week_id = ?",
    [weekId]
  );
}

export function upsertProgramEntry(entry: Omit<ProgramEntry, "id">): number {
  const result = db.runSync(
    `INSERT INTO program_entries
       (week_id, unit_id, exercise_id, target_sets, target_reps, target_reps_max, target_weight_kg,
        target_distance_km, target_duration_min, run_type, target_pace_sec,
        interval_reps, interval_work_sec, interval_work_km, interval_rest_sec)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(week_id, unit_id, exercise_id) DO UPDATE SET
       target_sets = excluded.target_sets,
       target_reps = excluded.target_reps,
       target_reps_max = excluded.target_reps_max,
       target_weight_kg = excluded.target_weight_kg,
       target_distance_km = excluded.target_distance_km,
       target_duration_min = excluded.target_duration_min,
       run_type = excluded.run_type,
       target_pace_sec = excluded.target_pace_sec,
       interval_reps = excluded.interval_reps,
       interval_work_sec = excluded.interval_work_sec,
       interval_work_km = excluded.interval_work_km,
       interval_rest_sec = excluded.interval_rest_sec`,
    [
      entry.week_id,
      entry.unit_id,
      entry.exercise_id,
      entry.target_sets ?? null,
      entry.target_reps ?? null,
      entry.target_reps_max ?? null,
      entry.target_weight_kg ?? null,
      entry.target_distance_km ?? null,
      entry.target_duration_min ?? null,
      entry.run_type ?? null,
      entry.target_pace_sec ?? null,
      entry.interval_reps ?? null,
      entry.interval_work_sec ?? null,
      entry.interval_work_km ?? null,
      entry.interval_rest_sec ?? null,
    ]
  );
  return result.lastInsertRowId;
}

export function deleteProgramEntry(id: number): void {
  db.runSync("DELETE FROM program_entries WHERE id = ?", [id]);
}

// ─── Analytics ────────────────────────────────────────────────────────────────

export function getSetsInRange(
  modality: Modality,
  startISO: string,
  endISO: string
): AnalyticsSetRow[] {
  // Scalar correlated subqueries, not JOINs against the muscle groups — a real
  // JOIN would fan out one row per (set, muscle_group) pair, silently multiplying
  // the volume/weight sums this same row array feeds in useAnalytics.ts.
  // Reads the per-session snapshot, so muscle frequency reflects how each
  // exercise was configured when it was logged.
  const rows = db.getAllSync<Omit<AnalyticsSetRow, "muscle_groups"> & { muscle_groups_csv: string | null }>(
    `SELECT st.session_id, s.date, st.exercise_id, e.name AS exercise_name,
            (SELECT GROUP_CONCAT(sm.muscle_group)
             FROM session_exercises se
             JOIN session_exercise_muscle_groups sm ON sm.session_exercise_id = se.id
             WHERE se.session_id = st.session_id AND se.exercise_id = st.exercise_id) AS muscle_groups_csv,
            (SELECT se2."order"
             FROM session_exercises se2
             WHERE se2.session_id = st.session_id AND se2.exercise_id = st.exercise_id) AS exercise_order,
            st.reps, st.weight_kg, st.distance_km, st.duration_sec, st.pace_sec
     FROM sessions s
     JOIN sets st ON st.session_id = s.id
     JOIN exercises e ON e.id = st.exercise_id
     WHERE s.modality = ? AND s.date >= ? AND s.date <= ?
     ORDER BY s.date ASC, st.set_number ASC`,
    [modality, startISO, endISO]
  );
  return rows.map(({ muscle_groups_csv, ...rest }) => ({
    ...rest,
    muscle_groups: muscle_groups_csv ? muscle_groups_csv.split(",") : [],
  }));
}

export function getMuscleSeriesInRange(
  modality: Modality,
  startISO: string,
  endISO: string
): MuscleSeriesRaw[] {
  // Real JOIN against the muscle groups — the opposite choice from
  // getSetsInRange above, and deliberately so: here the fan-out of one row per
  // (set, muscle_group) pair is exactly what's wanted, since each muscle
  // independently earns the exercise's counting_factor for that set.
  //
  // The join goes through session_exercises to reach the per-session SNAPSHOT
  // rather than the exercise's current groups: re-weighting an exercise's
  // counting_factor must not move the series volume of weeks already trained.
  // session_exercises.UNIQUE(session_id, exercise_id) makes the hop
  // deterministic, and the v9 backfill guarantees a row for every logged set.
  return db.getAllSync<MuscleSeriesRaw>(
    `SELECT sm.muscle_group AS muscle_group, SUM(sm.counting_factor) AS total_series
     FROM sessions s
     JOIN sets st ON st.session_id = s.id
     JOIN session_exercises se ON se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     JOIN session_exercise_muscle_groups sm ON sm.session_exercise_id = se.id
     WHERE s.modality = ? AND s.date >= ? AND s.date <= ?
     GROUP BY sm.muscle_group
     ORDER BY total_series DESC`,
    [modality, startISO, endISO]
  );
}

/** Same rollup as getMuscleSeriesInRange, broken down by the exercise that
 *  produced the series — the drill-down under a muscle-group row. Grouping by
 *  (muscle_group, exercise_id) keeps the fan-out that weighting needs: an
 *  exercise carrying two groups is counted once under each, at that group's own
 *  counting_factor.
 *
 *  raw_sets is deliberately unweighted. It is the only thing that separates
 *  "6 sets at ½×" from "3 sets at 1×", both of which sum to 3 series, and it
 *  stays correct even if an exercise's factor changed mid-window. */
export function getMuscleExerciseSeriesInRange(
  modality: Modality,
  startISO: string,
  endISO: string
): MuscleExerciseSeriesRaw[] {
  return db.getAllSync<MuscleExerciseSeriesRaw>(
    `SELECT sm.muscle_group AS muscle_group,
            st.exercise_id AS exercise_id,
            e.name AS exercise_name,
            SUM(sm.counting_factor) AS total_series,
            COUNT(st.id) AS raw_sets,
            COUNT(DISTINCT s.id) AS session_count
     FROM sessions s
     JOIN sets st ON st.session_id = s.id
     JOIN exercises e ON e.id = st.exercise_id
     JOIN session_exercises se ON se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     JOIN session_exercise_muscle_groups sm ON sm.session_exercise_id = se.id
     WHERE s.modality = ? AND s.date >= ? AND s.date <= ?
     GROUP BY sm.muscle_group, st.exercise_id
     ORDER BY sm.muscle_group ASC, total_series DESC`,
    [modality, startISO, endISO]
  );
}
export interface SessionGroupCount {
  session_id: number;
  muscle_group: MuscleGroup;
  /** Sets logged for the exercises filed under this group; 0 when only added. */
  set_count: number;
  /** Position of the first exercise of this group in the session (`session_exercises.order`). */
  first_order: number;
}

/**
 * One row per (session, primary muscle group) for every exercise a session
 * lists, in one pass for the whole history (no per-session query). Each set
 * counts once, under its exercise's primary group in that session's snapshot:
 * the highest `counting_factor`, the first one on a tie (same rule as
 * `getStrengthRecords` and `primaryMuscleGroup`). The snapshot rows are copied
 * in index (alphabetical) order, so a tie is broken by the order the exercise
 * lists its groups in (`exercise_muscle_groups.rowid`), not by the snapshot's
 * rowid: a squat listed legs/glutes/core is a Pernas exercise, not Core.
 * Exercises with no group
 * (distance) are left out. A group whose exercises have no sets yet still
 * appears with `set_count` 0, so the session name matches the recording screen.
 * Pass `sessionId` to read a single session (the detail screen).
 */
export function getSessionGroupBreakdown(sessionId?: number): SessionGroupCount[] {
  return db.getAllSync<SessionGroupCount>(
    `WITH primary_group AS (
       SELECT se.session_id, se.exercise_id, se."order" AS ord,
              (SELECT sm.muscle_group
               FROM session_exercise_muscle_groups sm
               WHERE sm.session_exercise_id = se.id
                 AND sm.counting_factor = (
                   SELECT MAX(sm2.counting_factor)
                   FROM session_exercise_muscle_groups sm2
                   WHERE sm2.session_exercise_id = se.id
                 )
               ORDER BY COALESCE(
                          (SELECT emg.rowid FROM exercise_muscle_groups emg
                           WHERE emg.muscle_group = sm.muscle_group
                             AND emg.exercise_id = (
                               SELECT se2.exercise_id FROM session_exercises se2
                               WHERE se2.id = sm.session_exercise_id)),
                          1000000000),
                        sm.rowid
               LIMIT 1) AS muscle_group
       FROM session_exercises se
       WHERE ? IS NULL OR se.session_id = ?
     ),
     set_counts AS (
       SELECT session_id, exercise_id, COUNT(*) AS n
       FROM sets
       GROUP BY session_id, exercise_id
     )
     SELECT pg.session_id AS session_id,
            pg.muscle_group AS muscle_group,
            COALESCE(SUM(sc.n), 0) AS set_count,
            MIN(pg.ord) AS first_order
     FROM primary_group pg
     LEFT JOIN set_counts sc
       ON sc.session_id = pg.session_id AND sc.exercise_id = pg.exercise_id
     WHERE pg.muscle_group IS NOT NULL
     GROUP BY pg.session_id, pg.muscle_group
     ORDER BY pg.session_id, first_order`,
    [sessionId ?? null, sessionId ?? null]
  );
}


/** Same weighting as getMuscleSeriesInRange, scoped to a single session
 *  instead of a date range/modality — used by the live recording screen and
 *  the finished-session detail view, both of which already know the session. */
export function getMuscleSeriesForSession(sessionId: number): MuscleSeriesRaw[] {
  return db.getAllSync<MuscleSeriesRaw>(
    `SELECT sm.muscle_group AS muscle_group, SUM(sm.counting_factor) AS total_series
     FROM sets st
     JOIN session_exercises se ON se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     JOIN session_exercise_muscle_groups sm ON sm.session_exercise_id = se.id
     WHERE st.session_id = ?
     GROUP BY sm.muscle_group
     ORDER BY total_series DESC`,
    [sessionId]
  );
}

export function getStrengthRecords(modality: Modality = "musculacao"): StrengthRecord[] {
  // muscle_groups comes from a scalar subquery for the same reason getSetsInRange
  // uses one: joining the groups would emit a row per (record, muscle_group) pair
  // and break the one-row-per-exercise contract this function's callers rely on.
  // It reads exercise_muscle_groups (the exercise's CURRENT config) rather than the
  // per-session snapshot — an all-time record belongs under the group the exercise
  // trains today, not under whatever it was tagged as on the day it was set.
  //
  // One group per record: the first one the exercise lists among those it
  // emphasises most. A bench press tagged chest 1× / triceps ½× is a chest
  // record. Seeded exercises carry every group at 1×, so keeping all the
  // top-factor groups listed a back squat (legs, glutes, core) three times,
  // once as a Core record. "Highest factor" rather than a literal `= 1` so an
  // exercise configured entirely at ½× still files under its own first group
  // instead of vanishing into "Sem grupo". Insertion order (rowid) is the order
  // the exercise lists its groups in.
  const rows = db.getAllSync<Omit<StrengthRecord, "muscle_groups"> & { muscle_groups_csv: string | null }>(
    `SELECT st.exercise_id,
            e.name AS exercise_name,
            st.weight_kg AS max_weight_kg,
            st.reps AS reps_at_max,
            s.date AS achieved_on,
            (SELECT emg.muscle_group
             FROM exercise_muscle_groups emg
             WHERE emg.exercise_id = st.exercise_id
               AND emg.counting_factor = (
                 SELECT MAX(emg2.counting_factor)
                 FROM exercise_muscle_groups emg2
                 WHERE emg2.exercise_id = st.exercise_id
               )
               ORDER BY emg.rowid
               LIMIT 1) AS muscle_groups_csv
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     JOIN exercises e ON e.id = st.exercise_id
     WHERE s.modality = ?
       AND st.weight_kg > 0
       AND st.weight_kg = (
         SELECT MAX(st2.weight_kg) FROM sets st2
         JOIN sessions s2 ON s2.id = st2.session_id
         WHERE st2.exercise_id = st.exercise_id AND s2.modality = ?
       )
     GROUP BY st.exercise_id
     ORDER BY max_weight_kg DESC`,
    [modality, modality]
  );
  return rows.map(({ muscle_groups_csv, ...rest }) => ({
    ...rest,
    muscle_groups: muscle_groups_csv ? muscle_groups_csv.split(",") : [],
  }));
}

/**
 * Every day an exercise was loaded, with that day's heaviest set. Deliberately
 * unbounded in time: deciding whether a lift set an all-time record last month
 * means knowing every load that came before it, so a windowed query would call
 * a debut a record. One row per exercise-day keeps that cheap — the running-max
 * pass over it lives in utils/recordsGamification.ts.
 */
export function getExerciseDailyMaxes(modality: Modality): ExerciseDailyMax[] {
  return db.getAllSync<ExerciseDailyMax>(
    `SELECT st.exercise_id, s.date, MAX(st.weight_kg) AS max_weight_kg
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE s.modality = ? AND st.weight_kg > 0
     GROUP BY st.exercise_id, s.date
     ORDER BY st.exercise_id ASC, s.date ASC`,
    [modality]
  );
}

// ─── Session logging ─────────────────────────────────────────────────────────

const placeholders = (n: number) => Array(n).fill("?").join(",");

/**
 * The sets each exercise had the last time it was trained, for the recorder's
 * "Anterior" column. Per exercise it picks the most recent OTHER session that
 * logged at least one set of that exact exercise (`date DESC, id DESC`), so a
 * different variation is a different exercise and never leaks in. Exercises
 * never trained elsewhere are absent from the map. Sets are ordered by
 * `set_number`.
 */
export function getPreviousSetsForExercises(
  sessionId: number,
  exerciseIds: number[]
): Map<number, WorkoutSet[]> {
  const result = new Map<number, WorkoutSet[]>();
  if (exerciseIds.length === 0) return result;
  const rows = db.getAllSync<WorkoutSet>(
    `SELECT st.*
     FROM sets st
     WHERE st.exercise_id IN (${placeholders(exerciseIds.length)})
       AND st.session_id = (
         SELECT s2.id
         FROM sessions s2
         WHERE s2.id <> ?
           AND EXISTS (
             SELECT 1 FROM sets st2
             WHERE st2.session_id = s2.id AND st2.exercise_id = st.exercise_id
           )
         ORDER BY s2.date DESC, s2.id DESC
         LIMIT 1
       )
     ORDER BY st.exercise_id, st.set_number, st.id`,
    [...exerciseIds, sessionId]
  );
  for (const row of rows) {
    const list = result.get(row.exercise_id);
    if (list) list.push(row);
    else result.set(row.exercise_id, [row]);
  }
  return result;
}

/**
 * Exercises trained within the last `days` days, most recently used first, for
 * the picker's "Recentes" chip. A day counts from today (`days` = 30 includes
 * the date 30 days ago). Ties on the date fall back to the newest session.
 */
export function getRecentExerciseIds(days = 30, limit = 30): number[] {
  const since = addDays(todayISO(), -days);
  return db
    .getAllSync<{ exercise_id: number }>(
      `SELECT st.exercise_id
       FROM sets st
       JOIN sessions s ON s.id = st.session_id
       WHERE s.date >= ?
       GROUP BY st.exercise_id
       ORDER BY MAX(s.date) DESC, MAX(s.id) DESC
       LIMIT ?`,
      [since, limit]
    )
    .map((r) => r.exercise_id);
}

/**
 * The heaviest `weight_kg` each exercise had BEFORE `sessionId`, within one
 * modality: sessions with an earlier date, or the same date and a smaller id.
 * The recorder compares today's max against it to tell a record from a tie,
 * so only loads above zero count. An exercise with no earlier load (a debut)
 * is absent from the map.
 */
export function getStrengthMaxBefore(
  sessionId: number,
  exerciseIds: number[],
  modality: Modality
): Map<number, number> {
  const result = new Map<number, number>();
  if (exerciseIds.length === 0) return result;
  const current = db.getFirstSync<{ date: string }>("SELECT date FROM sessions WHERE id = ?", [
    sessionId,
  ]);
  if (!current) return result;
  const rows = db.getAllSync<{ exercise_id: number; max_weight_kg: number }>(
    `SELECT st.exercise_id, MAX(st.weight_kg) AS max_weight_kg
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE st.exercise_id IN (${placeholders(exerciseIds.length)})
       AND s.modality = ?
       AND st.weight_kg > 0
       AND (s.date < ? OR (s.date = ? AND s.id < ?))
     GROUP BY st.exercise_id`,
    [...exerciseIds, modality, current.date, current.date, sessionId]
  );
  for (const row of rows) result.set(row.exercise_id, row.max_weight_kg);
  return result;
}

export interface StrengthSessionMax {
  session_id: number;
  date: string;
  modality: Modality;
  exercise_id: number;
  exercise_name: string;
  max_weight_kg: number;
}

/**
 * The heaviest load of each exercise in each session, oldest first (date, then
 * session id: the order `getStrengthMaxBefore` calls "before"). One read for the
 * whole history; `sessionRecordEvents` replays it to find the records. Only
 * loads above zero count, like the finish summary.
 */
export function getStrengthSessionMaxes(): StrengthSessionMax[] {
  return db.getAllSync<StrengthSessionMax>(
    `SELECT st.session_id AS session_id, s.date AS date, s.modality AS modality,
            st.exercise_id AS exercise_id, e.name AS exercise_name,
            MAX(st.weight_kg) AS max_weight_kg
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     JOIN exercises e ON e.id = st.exercise_id
     WHERE st.weight_kg > 0
     GROUP BY st.session_id, st.exercise_id
     ORDER BY s.date ASC, st.session_id ASC, st.exercise_id ASC`,
    []
  );
}

/** The most recent date each exercise was logged on, for the picker's "há 5 dias". */
export function getExerciseLastUsedDates(): Map<number, string> {
  const rows = db.getAllSync<{ exercise_id: number; last_date: string }>(
    `SELECT st.exercise_id, MAX(s.date) AS last_date
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     GROUP BY st.exercise_id`,
    []
  );
  return new Map(rows.map((r) => [r.exercise_id, r.last_date]));
}

export interface LastStrengthSession {
  session_id: number;
  date: string;
  name: string | null;
  modality: Modality;
  split_id: number | null;
  unit_id: number | null;
  unit_label: string | null;
  /** Exercises that logged sets, in the order they appear in the session. */
  exercise_ids: number[];
}

/**
 * The latest session of a strength-category modality that has at least one set
 * ("Repetir último treino"). Empty sessions and distance sessions are skipped.
 * `excludeSessionId` keeps the session being recorded from offering itself.
 */
export function getLastStrengthSession(excludeSessionId?: number): LastStrengthSession | null {
  const modalities = modalitiesOfCategory("strength").map((m) => m.key);
  const row = db.getFirstSync<Omit<LastStrengthSession, "exercise_ids">>(
    `SELECT s.id AS session_id, s.date, s.name, s.modality, s.split_id, s.unit_id,
            ru.label AS unit_label
     FROM sessions s
     LEFT JOIN routine_units ru ON ru.id = s.unit_id
     WHERE s.modality IN (${placeholders(modalities.length)})
       AND s.id <> ?
       AND EXISTS (SELECT 1 FROM sets st WHERE st.session_id = s.id)
     ORDER BY s.date DESC, s.id DESC
     LIMIT 1`,
    [...modalities, excludeSessionId ?? -1]
  );
  if (!row) return null;
  const ids = db.getAllSync<{ exercise_id: number }>(
    `SELECT st.exercise_id
     FROM sets st
     LEFT JOIN session_exercises se
       ON se.session_id = st.session_id AND se.exercise_id = st.exercise_id
     WHERE st.session_id = ?
     GROUP BY st.exercise_id
     ORDER BY COALESCE(se."order", 1000000), MIN(st.id)`,
    [row.session_id]
  );
  return { ...row, exercise_ids: ids.map((r) => r.exercise_id) };
}

/** Records for one distance modality. Values stay canonical (km, seconds-per-km);
 *  the caller formats them for the modality's display units. */
export function getDistanceRecords(modality: Modality): DistanceRecords {
  const longestDistance = db.getFirstSync<{ v: number; on: string }>(
    `SELECT st.distance_km AS v, s.date AS "on"
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE s.modality = ? AND st.distance_km IS NOT NULL AND st.distance_km > 0
     ORDER BY st.distance_km DESC
     LIMIT 1`,
    [modality]
  );

  const fastestPace = db.getFirstSync<{ v: number; on: string }>(
    `SELECT st.pace_sec AS v, s.date AS "on"
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE s.modality = ? AND st.pace_sec IS NOT NULL AND st.pace_sec > 0
     ORDER BY st.pace_sec ASC
     LIMIT 1`,
    [modality]
  );

  const longestDuration = db.getFirstSync<{ v: number; on: string }>(
    `SELECT st.duration_sec AS v, s.date AS "on"
     FROM sets st
     JOIN sessions s ON s.id = st.session_id
     WHERE s.modality = ? AND st.duration_sec IS NOT NULL AND st.duration_sec > 0
     ORDER BY st.duration_sec DESC
     LIMIT 1`,
    [modality]
  );

  return {
    longest_distance_km: longestDistance?.v ?? null,
    longest_distance_on: longestDistance?.on ?? null,
    fastest_pace_sec: fastestPace?.v ?? null,
    fastest_pace_on: fastestPace?.on ?? null,
    longest_duration_sec: longestDuration?.v ?? null,
    longest_duration_on: longestDuration?.on ?? null,
  };
}

export function getSessionDatesByModality(modality: Modality): string[] {
  const rows = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT s.date AS date
     FROM sessions s
     WHERE s.modality = ?
       AND EXISTS (SELECT 1 FROM sets WHERE session_id = s.id)
     ORDER BY s.date DESC`,
    [modality]
  );
  return rows.map((r) => r.date);
}

// ─── User profile ───────────────────────────────────────────────────────────────

export function getUserProfile(): UserProfile {
  return db.getFirstSync<UserProfile>("SELECT * FROM user_profile WHERE id = 1", [])!;
}

export function updateUserProfile(
  patch: Partial<
    Pick<UserProfile, "name" | "username" | "photo_uri" | "cover_photo_uri" | "birthdate" | "training_start_date">
  >
): void {
  const fields = Object.keys(patch) as (keyof typeof patch)[];
  if (fields.length === 0) return;
  const setClauses = fields.map((f) => `${f} = ?`).join(", ");
  const values = fields.map((f) => patch[f] ?? null);
  db.runSync(`UPDATE user_profile SET ${setClauses} WHERE id = 1`, values);
}

// ─── Device preferences (user_meta) ─────────────────────────────────────────────

/**
 * Generic key/value reads against `user_meta`. This table predates the typed
 * tables and deliberately stays out of the export payload, which makes it the
 * right home for device-local preferences (theme, and whatever comes next)
 * rather than training data.
 *
 * Tolerates a missing table: on a brand-new install the theme is read before
 * runMigrations() has created anything.
 */
export function getMeta(key: string): string | null {
  try {
    return (
      db.getFirstSync<{ value: string }>("SELECT value FROM user_meta WHERE key = ?", [key])
        ?.value ?? null
    );
  } catch {
    return null;
  }
}

export function setMeta(key: string, value: string): void {
  db.runSync("INSERT OR REPLACE INTO user_meta (key, value) VALUES (?, ?)", [key, value]);
}


export function deleteMeta(key: string): void {
  db.runSync("DELETE FROM user_meta WHERE key = ?", [key]);
}

/** Removes every meta key that starts with `prefix` (the prefix has no LIKE wildcards). */
export function deleteMetaWithPrefix(prefix: string): void {
  db.runSync("DELETE FROM user_meta WHERE substr(key, 1, ?) = ?", [prefix.length, prefix]);
}

// ─── Coach: outbox, analysis cache, unsent sessions ─────────────────────────────

export type OutboxKind = "session" | "catalog" | "routine" | "bootstrap" | "decision";

export interface OutboxRow {
  id: number;
  kind: OutboxKind;
  entity_key: string;
  payload_json: string;
  status: "pending" | "dead";
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
}

/**
 * Queues (or replaces) the one pending item of a `(kind, entity_key)`: a newer
 * request for the same entity overwrites the older one and resets its retry
 * state, even when the older one was dead (the user fixed the data and edited).
 */
export function upsertOutbox(kind: OutboxKind, entityKey: string, payloadJson: string, nowIso: string): void {
  db.runSync(
    `INSERT INTO api_outbox (kind, entity_key, payload_json, status, attempts, next_attempt_at, last_error, created_at)
     VALUES (?, ?, ?, 'pending', 0, ?, NULL, ?)
     ON CONFLICT(kind, entity_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       status = 'pending',
       attempts = 0,
       next_attempt_at = excluded.next_attempt_at,
       last_error = NULL`,
    [kind, entityKey, payloadJson, nowIso, nowIso]
  );
}

export function getOutboxItem(kind: OutboxKind, entityKey: string): OutboxRow | null {
  return (
    db.getFirstSync<OutboxRow>("SELECT * FROM api_outbox WHERE kind = ? AND entity_key = ?", [kind, entityKey]) ??
    null
  );
}

const OUTBOX_TIER_SQL = `CASE kind WHEN 'bootstrap' THEN 0 WHEN 'decision' THEN 1 WHEN 'catalog' THEN 2 WHEN 'routine' THEN 2
                        WHEN 'session' THEN 3 ELSE 4 END`;

/** Pending items in send order: bootstrap, decisions, catalog/routine, then sessions. */
export function listPendingOutbox(): OutboxRow[] {
  return db.getAllSync<OutboxRow>(`SELECT * FROM api_outbox WHERE status = 'pending' ORDER BY ${OUTBOX_TIER_SQL}, id`);
}

export function listDeadOutbox(): OutboxRow[] {
  return db.getAllSync<OutboxRow>("SELECT * FROM api_outbox WHERE status = 'dead' ORDER BY id");
}

export function countPendingOutbox(): number {
  return db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM api_outbox WHERE status = 'pending'")?.n ?? 0;
}

export function deleteOutbox(id: number): void {
  db.runSync("DELETE FROM api_outbox WHERE id = ?", [id]);
}

export function clearOutbox(): void {
  db.runSync("DELETE FROM api_outbox");
}

export function recordOutboxRetry(id: number, attempts: number, nextAttemptAt: string, error: string): void {
  db.runSync("UPDATE api_outbox SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?", [
    attempts,
    nextAttemptAt,
    error,
    id,
  ]);
}

export function markOutboxDead(id: number, error: string): void {
  db.runSync("UPDATE api_outbox SET status = 'dead', last_error = ? WHERE id = ?", [error, id]);
}

/** Puts a dead item back in the queue (the user chose to retry it). */
export function reviveOutbox(id: number, nowIso: string): void {
  db.runSync(
    "UPDATE api_outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL WHERE id = ?",
    [nowIso, id]
  );
}

export interface CoachCacheRow {
  id: string;
  session_uuid: string | null;
  kind: "session" | "explain_exercise" | "proposal" | "exercise_status";
  status: string;
  json: string;
  updated_at: string;
}

export function upsertCoachCache(row: CoachCacheRow): void {
  db.runSync(
    `INSERT INTO coach_analyses_cache (id, session_uuid, kind, status, json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET session_uuid = excluded.session_uuid, kind = excluded.kind,
       status = excluded.status, json = excluded.json, updated_at = excluded.updated_at`,
    [row.id, row.session_uuid, row.kind, row.status, row.json, row.updated_at]
  );
}

/** Newest cached row of a kind for a session (or, for explain_exercise, for the uuid stored in session_uuid). */
export function getCoachCache(kind: CoachCacheRow["kind"], key: string): CoachCacheRow | null {
  return (
    db.getFirstSync<CoachCacheRow>(
      `SELECT * FROM coach_analyses_cache WHERE kind = ? AND session_uuid = ?
       ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
      [kind, key]
    ) ?? null
  );
}

export function clearCoachCache(): void {
  db.runSync("DELETE FROM coach_analyses_cache");
}

/**
 * Finished strength sessions with at least one set that were never handed to
 * the Coach (no outbox item, no cached send/analysis). `recent` marks the ones
 * that ended at/after `sinceIso` (the app was closed between finishing and
 * sending: they deserve an analysis); the rest were registered later with an
 * older date, or imported, and only need to reach the server as data.
 */
export function listUnsentCoachSessions(sinceIso: string): { uuid: string; recent: boolean }[] {
  return db
    .getAllSync<{ uuid: string; recent: number }>(
      `SELECT s.uuid AS uuid, (s.end_time IS NOT NULL AND s.end_time >= ?) AS recent
       FROM sessions s
       WHERE s.modality = 'musculacao' AND s.uuid IS NOT NULL AND s.end_time IS NOT NULL
         AND EXISTS (SELECT 1 FROM sets st WHERE st.session_id = s.id)
         AND NOT EXISTS (SELECT 1 FROM coach_analyses_cache c WHERE c.session_uuid = s.uuid AND c.kind = 'session')
         AND NOT EXISTS (SELECT 1 FROM api_outbox o WHERE o.kind = 'session' AND o.entity_key = s.uuid)
       ORDER BY s.end_time`,
      [sinceIso]
    )
    .map((r) => ({ uuid: r.uuid, recent: !!r.recent }));
}

/**
 * Records that these sessions reached the server (inside a bootstrap), so they
 * are not queued again and an edit knows it has to be re-sent.
 */
export function markCoachSessionsSent(uuids: string[], nowIso: string): void {
  for (const uuid of uuids) {
    db.runSync(
      `INSERT INTO coach_analyses_cache (id, session_uuid, kind, status, json, updated_at)
       SELECT ?, ?, 'session', 'sent', '{}', ?
       WHERE NOT EXISTS (SELECT 1 FROM coach_analyses_cache WHERE session_uuid = ? AND kind = 'session')`,
      [`sent:${uuid}`, uuid, nowIso, uuid]
    );
  }
}

/**
 * When the outbox should wake up next: the earliest retry time of the lowest
 * kind still owed (a higher kind waits for it, so its own time is irrelevant).
 */
export function nextOutboxAttemptAt(): string | null {
  return (
    db.getFirstSync<{ at: string | null }>(
      `SELECT MIN(next_attempt_at) AS at FROM api_outbox
       WHERE status = 'pending' AND ${OUTBOX_TIER_SQL} = (
         SELECT MIN(${OUTBOX_TIER_SQL}) FROM api_outbox WHERE status = 'pending')`
    )?.at ?? null
  );
}

/** The split/unit a session was started from, as the Coach API names them. */
export function getSessionRoutineRef(sessionUuid: string): { splitUuid: string; unitOrdinal: number } | null {
  const row = db.getFirstSync<{ split_uuid: string; ordinal: number }>(
    `SELECT rs.uuid AS split_uuid, ru.ordinal AS ordinal
     FROM sessions s
     JOIN routine_splits rs ON rs.id = s.split_id
     JOIN routine_units ru ON ru.id = s.unit_id
     WHERE s.uuid = ?`,
    [sessionUuid]
  );
  return row ? { splitUuid: row.split_uuid, unitOrdinal: row.ordinal } : null;
}

/** What the history upload carries, for the "248 sessões · 72 exercícios" line. */
export function getCoachUploadCounts(): { sessions: number; exercises: number } {
  return {
    sessions: db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM sessions")?.n ?? 0,
    exercises: db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM exercises")?.n ?? 0,
  };
}

// ── Coach: post-session check-in and cached analyses (F4.4) ──────────────

export interface SessionCheckin {
  session_rpe: number | null;
  sleep: number | null;
  readiness: number | null;
  soreness: number | null;
  stress: number | null;
  pain_region: string | null;
  pain_text: string | null;
  notes: string | null;
}

export const EMPTY_CHECKIN: SessionCheckin = {
  session_rpe: null,
  sleep: null,
  readiness: null,
  soreness: null,
  stress: null,
  pain_region: null,
  pain_text: null,
  notes: null,
};

export function isCheckinEmpty(c: SessionCheckin): boolean {
  return Object.values(c).every((v) => v == null || (typeof v === "string" && v.trim() === ""));
}

export function getSessionCheckin(sessionId: number): SessionCheckin | null {
  return (
    db.getFirstSync<SessionCheckin>(
      `SELECT session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes
       FROM session_checkins WHERE session_id = ?`,
      [sessionId]
    ) ?? null
  );
}

/** Saves the check-in; an empty one removes the row (skipping saves nothing). Returns whether a row exists. */
export function saveSessionCheckin(sessionId: number, c: SessionCheckin, nowIso: string): boolean {
  if (isCheckinEmpty(c)) {
    db.runSync("DELETE FROM session_checkins WHERE session_id = ?", [sessionId]);
    return false;
  }
  db.runSync(
    `INSERT INTO session_checkins (session_id, session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET session_rpe = excluded.session_rpe, sleep = excluded.sleep,
       readiness = excluded.readiness, soreness = excluded.soreness, stress = excluded.stress,
       pain_region = excluded.pain_region, pain_text = excluded.pain_text, notes = excluded.notes`,
    [
      sessionId,
      c.session_rpe,
      c.sleep,
      c.readiness,
      c.soreness,
      c.stress,
      c.pain_region,
      c.pain_text?.trim() || null,
      c.notes?.trim() || null,
      nowIso,
    ]
  );
  return true;
}

export function getSessionByUuid(uuid: string): Session | null {
  return db.getFirstSync<Session>("SELECT * FROM sessions WHERE uuid = ?", [uuid]) ?? null;
}

/** Cached AI analyses (done) of the last days, newest first: source of the "Coach:" target line. */
export function listDoneSessionAnalyses(sinceIso: string): CoachCacheRow[] {
  return db.getAllSync<CoachCacheRow>(
    `SELECT * FROM coach_analyses_cache WHERE kind = 'session' AND status = 'done' AND updated_at >= ?
     ORDER BY updated_at DESC`,
    [sinceIso]
  );
}

export function getExerciseUuidById(exerciseId: number): string | null {
  return db.getFirstSync<{ uuid: string }>("SELECT uuid FROM exercises WHERE id = ?", [exerciseId])?.uuid ?? null;
}

export function getExerciseIdByUuid(uuid: string): number | null {
  return db.getFirstSync<{ id: number }>("SELECT id FROM exercises WHERE uuid = ?", [uuid])?.id ?? null;
}

// ── Coach proposals: applying and undoing (F5.2) ─────────────────────────

export interface CatalogEntry {
  id: number;
  uuid: string;
  name: string;
  modality: string;
  is_archived: number;
}

/** Every exercise of the catalog, archived included (the caller filters). */
export function listCatalogForCoach(): CatalogEntry[] {
  return db.getAllSync<CatalogEntry>("SELECT id, uuid, name, modality, is_archived FROM exercises WHERE uuid IS NOT NULL");
}

export function getUnitByOrdinal(splitId: number, ordinal: number): RoutineUnit | null {
  return (
    db.getFirstSync<RoutineUnit>("SELECT * FROM routine_units WHERE split_id = ? AND ordinal = ?", [splitId, ordinal]) ??
    null
  );
}

export function getUnitById(unitId: number): RoutineUnit | null {
  return db.getFirstSync<RoutineUnit>("SELECT * FROM routine_units WHERE id = ?", [unitId]) ?? null;
}

/** The plain row (all target columns) of an exercise inside a unit, or null. */
export function getUnitExerciseRow(unitId: number, exerciseId: number): RoutineUnitExercise | null {
  return (
    db.getFirstSync<RoutineUnitExercise>(
      "SELECT * FROM routine_unit_exercises WHERE unit_id = ? AND exercise_id = ? ORDER BY \"order\" LIMIT 1",
      [unitId, exerciseId]
    ) ?? null
  );
}

export function getUnitExerciseRowById(id: number): RoutineUnitExercise | null {
  return db.getFirstSync<RoutineUnitExercise>("SELECT * FROM routine_unit_exercises WHERE id = ?", [id]) ?? null;
}

export function setUnitExerciseExercise(id: number, exerciseId: number): void {
  db.runSync("UPDATE routine_unit_exercises SET exercise_id = ? WHERE id = ?", [exerciseId, id]);
}

/** Program weeks that override a unit keep their own exercise list: the swap follows them. Returns the ids moved. */
export function repointProgramEntries(unitId: number, fromExerciseId: number, toExerciseId: number): number[] {
  const ids = db
    .getAllSync<{ id: number }>("SELECT id FROM program_entries WHERE unit_id = ? AND exercise_id = ?", [unitId, fromExerciseId])
    .map((r) => r.id);
  for (const id of ids) db.runSync("UPDATE program_entries SET exercise_id = ? WHERE id = ?", [toExerciseId, id]);
  return ids;
}

export function repointProgramEntriesByIds(ids: number[], exerciseId: number): void {
  for (const id of ids) db.runSync("UPDATE program_entries SET exercise_id = ? WHERE id = ?", [exerciseId, id]);
}

export function countSessionsOfSplit(splitId: number): number {
  return db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE split_id = ?", [splitId])?.n ?? 0;
}

/** True when anything still points at the exercise: history, a routine or a program. */
export function isExerciseInUse(exerciseId: number): boolean {
  const n = (sql: string) => db.getFirstSync<{ n: number }>(sql, [exerciseId])?.n ?? 0;
  return (
    n("SELECT COUNT(*) AS n FROM sets WHERE exercise_id = ?") +
      n("SELECT COUNT(*) AS n FROM session_exercises WHERE exercise_id = ?") +
      n("SELECT COUNT(*) AS n FROM routine_unit_exercises WHERE exercise_id = ?") +
      n("SELECT COUNT(*) AS n FROM program_entries WHERE exercise_id = ?") +
      n("SELECT COUNT(*) AS n FROM exercises WHERE parent_exercise_id = ?") >
    0
  );
}

export function deleteExerciseRow(exerciseId: number): void {
  db.runSync("DELETE FROM exercises WHERE id = ?", [exerciseId]);
}

export function setExerciseMuscleFactor(exerciseId: number, group: string, factor: number): void {
  db.runSync("UPDATE exercise_muscle_groups SET counting_factor = ? WHERE exercise_id = ? AND muscle_group = ?", [
    factor,
    exerciseId,
    group,
  ]);
}

export interface AppliedProposalRow {
  proposal_id: string;
  kind: string;
  applied_at: string;
  undo_json: string;
  reverted_at: string | null;
}

export function insertAppliedProposal(row: { proposal_id: string; kind: string; applied_at: string; undo_json: string }): void {
  db.runSync(
    // No upsert: a second record for the same proposal would overwrite the data that undoes the first.
    "INSERT INTO coach_applied_proposals (proposal_id, kind, applied_at, undo_json, reverted_at) VALUES (?, ?, ?, ?, NULL)",
    [row.proposal_id, row.kind, row.applied_at, row.undo_json]
  );
}

export function getAppliedProposal(proposalId: string): AppliedProposalRow | null {
  return (
    db.getFirstSync<AppliedProposalRow>("SELECT * FROM coach_applied_proposals WHERE proposal_id = ?", [proposalId]) ??
    null
  );
}

/** Newest first; undone ones included (they show as "desfeita"). */
export function listAppliedProposals(limit: number): AppliedProposalRow[] {
  return db.getAllSync<AppliedProposalRow>("SELECT * FROM coach_applied_proposals ORDER BY applied_at DESC, rowid DESC LIMIT ?", [
    limit,
  ]);
}

export function markAppliedProposalReverted(proposalId: string, iso: string): void {
  db.runSync("UPDATE coach_applied_proposals SET reverted_at = ? WHERE proposal_id = ?", [iso, proposalId]);
}

/** The schedule as the Coach validates against it: active splits, their units and the exercises in each. */
export function listRoutineSnapshot(): {
  splitUuid: string;
  mode: string;
  name: string;
  ordinal: number;
  label: string;
  exerciseUuid: string | null;
}[] {
  return db.getAllSync(
    `SELECT rs.uuid AS splitUuid, rs.mode AS mode, rs.name AS name, ru.ordinal AS ordinal, ru.label AS label, e.uuid AS exerciseUuid
     FROM routine_splits rs
     JOIN routine_units ru ON ru.split_id = rs.id
     LEFT JOIN routine_unit_exercises rue ON rue.unit_id = ru.id
     LEFT JOIN exercises e ON e.id = rue.exercise_id
     WHERE rs.archived_at IS NULL AND rs.modality = 'musculacao'
     ORDER BY rs."order", ru.ordinal, rue."order"`,
    []
  );
}

/** Splits the Coach replaced, most recent first, with the proposal that archived each. */
export function getSplitArchiveOrigin(splitUuid: string): { proposal_id: string; undo_json: string; reverted_at: string | null } | null {
  const rows = db.getAllSync<{ proposal_id: string; undo_json: string; reverted_at: string | null }>(
    "SELECT proposal_id, undo_json, reverted_at FROM coach_applied_proposals WHERE kind = 'split' ORDER BY applied_at DESC, rowid DESC",
    []
  );
  for (const r of rows) {
    try {
      const undo = JSON.parse(r.undo_json) as { archivedSplitUuid?: string | null };
      if (undo.archivedSplitUuid === splitUuid) return r;
    } catch {
      // Unreadable undo data: not a match.
    }
  }
  return null;
}
