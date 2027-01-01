import type { ExerciseConfig, Modality, SplitMode } from "@/types";
import type { HealthImport } from "../health/types";
import { validateHealthImport } from "../health/model";
import type { FitImport } from "../fit/types";
import { validateFitImport } from "../fit/validate";

// v7: exercises can now reference a parent exercise (variations) and mark
// themselves as the parent's default. Bumping this means older backup files
// (format 6 and earlier) are rejected outright rather than silently importing
// with no way to tell "no parent" from "predates this field" — see
// validateExportPayload below.
// v8 includes Health Connect snapshots. v7 remains readable; older clients reject
// v8 instead of silently dropping imported health data on a subsequent export.
// v9 adds FIT snapshots, while still reading v7 and v8 backups.
// v10 adds the Coach check-in of a session and `archived_at` of a split, while
// still reading v7 to v9 (both fields are optional on read). The Coach outbox,
// its analysis cache, the device token and the API URL are never exported.
export const CURRENT_EXPORT_FORMAT_VERSION = 10;
export const READABLE_EXPORT_FORMAT_VERSIONS: readonly number[] = [7, 8, 9, 10];

/** Post-session check-in (Coach). Every field is optional. */
export interface ExportedCheckin {
  session_rpe: number | null;
  sleep: number | null;
  readiness: number | null;
  soreness: number | null;
  stress: number | null;
  pain_region: string | null;
  pain_text: string | null;
  notes: string | null;
  created_at: string;
}

export interface ExportedExerciseMuscleGroup {
  muscle_group: string;
  counting_factor: number;
}

export interface ExportedExercise {
  uuid: string;
  name: string;
  muscle_groups: ExportedExerciseMuscleGroup[];
  equipment: string;
  type: string;
  is_custom: 0 | 1;
  modality: Modality;
  config: ExerciseConfig;
  is_archived: 0 | 1;
  /** References another exercise in this same payload's `exercises` array by
   *  its uuid — null for a root exercise. Uuid-based, like every other
   *  cross-entity export reference, since raw ids aren't meaningful across
   *  databases. */
  parent_exercise_uuid: string | null;
  is_default_variation: 0 | 1;
}

export interface ExportedSet {
  exercise_uuid: string;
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
}

export interface ExportedSessionExercise {
  exercise_uuid: string;
  order: number;
  /** Snapshot of the config this exercise was logged with — independent of the
   *  exercise's current default, so a restored backup keeps its history frozen. */
  config: ExerciseConfig;
  /** Snapshot of the muscle groups and counting factors it was logged with. */
  muscle_groups: ExportedExerciseMuscleGroup[];
}

export interface ExportedSession {
  fitImport?: FitImport;
  healthConnect?: HealthImport;
  uuid: string;
  date: string;
  name: string | null;
  notes: string | null;
  duration_seconds: number | null;
  start_time: string | null;
  end_time: string | null;
  modality: Modality;
  sets: ExportedSet[];
  /** Optional: absent in backups made before exercise ordering existed. */
  exercises?: ExportedSessionExercise[];
  /** v10: the Coach check-in; absent when none was filled or before v10. */
  checkin?: ExportedCheckin | null;
}

export interface ExportedUnitExercise {
  exercise_uuid: string;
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
}

export interface ExportedUnit {
  ordinal: number;
  label: string;
  exercises: ExportedUnitExercise[];
}

export interface ExportedSplit {
  uuid: string;
  name: string;
  mode: SplitMode;
  modality: Modality;
  anchor_date: string | null;
  rest_weekdays: number[];
  order: number;
  units: ExportedUnit[];
  /** v10: when a Coach proposal replaced this split; absent/null = active. */
  archived_at?: string | null;
}

export interface ExportedProgramEntry {
  exercise_uuid: string;
  unit_ordinal: number;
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
}

export interface ExportedProgramWeek {
  week_number: number;
  label: string | null;
  entries: ExportedProgramEntry[];
}

export interface ExportedProgram {
  uuid: string;
  split_uuid: string;
  name: string;
  total_weeks: number;
  is_active: boolean;
  order: number;
  setup_week_number: number | null;
  started_at: string | null;
  weeks: ExportedProgramWeek[];
}

export interface ExportPayload {
  exportFormatVersion: number;
  exportedAt: string;
  appSchemaVersion: number;
  exercises: ExportedExercise[];
  sessions: ExportedSession[];
  routineSplits: ExportedSplit[];
  trainingPrograms: ExportedProgram[];
}

/** Throws with a user-facing (pt-BR) message on anything that isn't a well-formed export file. */
export function validateExportPayload(data: unknown): ExportPayload {
  if (typeof data !== "object" || data === null) {
    throw new Error("Arquivo de backup inválido: conteúdo não é um objeto JSON.");
  }
  const payload = data as Partial<ExportPayload>;
  if (typeof payload.exportFormatVersion !== "number" || !READABLE_EXPORT_FORMAT_VERSIONS.includes(payload.exportFormatVersion)) {
    throw new Error(
      `Arquivo de backup em formato não suportado (versão ${String(payload.exportFormatVersion)}).`
    );
  }
  if (
    !Array.isArray(payload.exercises) ||
    !Array.isArray(payload.sessions) ||
    !Array.isArray(payload.routineSplits) ||
    !Array.isArray(payload.trainingPrograms)
  ) {
    throw new Error("Arquivo de backup inválido: uma ou mais seções de dados estão ausentes.");
  }
  const healthIds = new Set<string>();
  const healthUuids = new Set<string>();
  const fitKeys = new Set<string>();
  const fitHashes = new Set<string>();
  const fitUuids = new Set<string>();
  for (const session of payload.sessions) {
    if (session.fitImport !== undefined) {
      validateFitImport(session.fitImport);
      const { uuid, activity } = session.fitImport;
      if (session.modality !== "corrida" || fitKeys.has(activity.activityKey) || fitHashes.has(activity.fileHash) || fitUuids.has(uuid)) {
        throw new Error("Vínculo FIT duplicado ou em modalidade inválida no backup.");
      }
      fitKeys.add(activity.activityKey); fitHashes.add(activity.fileHash); fitUuids.add(uuid);
    }
    if (session.healthConnect !== undefined) {
      validateHealthImport(session.healthConnect);
      if (session.modality !== "corrida") throw new Error("Dados de corrida vinculados a outra modalidade no backup.");
      const link = session.healthConnect;
      const key = JSON.stringify([link.sourceScope, link.workout.origin, link.workout.externalId]);
      if (healthIds.has(key) || healthUuids.has(link.uuid)) throw new Error("Corrida do Health Connect duplicada no backup.");
      healthIds.add(key);
      healthUuids.add(link.uuid);
    }
  }
  return payload as ExportPayload;
}

export interface ExerciseMergePlan {
  toInsert: ExportedExercise[];
  /** Imported exercise uuid -> local exercise id (already present, either by uuid or by name). */
  matchedIds: Map<string, number>;
}

export function planExerciseMerge(
  existing: { id: number; uuid: string | null; name: string }[],
  imported: ExportedExercise[]
): ExerciseMergePlan {
  const idByUuid = new Map(existing.filter((e) => e.uuid).map((e) => [e.uuid as string, e.id]));
  const idByName = new Map(existing.map((e) => [e.name, e.id]));
  const toInsert: ExportedExercise[] = [];
  const matchedIds = new Map<string, number>();

  for (const ex of imported) {
    const byUuid = idByUuid.get(ex.uuid);
    if (byUuid !== undefined) {
      matchedIds.set(ex.uuid, byUuid);
      continue;
    }
    const byName = idByName.get(ex.name);
    if (byName !== undefined) {
      matchedIds.set(ex.uuid, byName);
      continue;
    }
    toInsert.push(ex);
  }

  return { toInsert, matchedIds };
}

export function planSessionMerge(
  existingUuids: Set<string>,
  imported: ExportedSession[]
): ExportedSession[] {
  return imported.filter((s) => !existingUuids.has(s.uuid));
}
