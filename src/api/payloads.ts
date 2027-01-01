import {
  buildExportedExercises,
  buildExportedSession,
  buildExportedSessions,
  buildExportedSplits,
} from "../db/importExportApply";
import type { ExportedCheckin, ExportedExercise, ExportedSession, ExportedSplit } from "../db/importExport";
import { getSessionRoutineRef } from "../db/queries";
import { SCHEMA_VERSION } from "../db/schema";
import type { CheckinBody } from "./types";

// Builders for what the app sends. The server reads the export format up to v9
// and ignores what it does not know, so these are v9-shaped: no check-in inside
// the session (it travels apart), no raw FIT / Health Connect samples (large and
// private, the Coach never uses them) and split `archived` as a boolean.

const SERVER_EXPORT_FORMAT = 9;

type CoachSession = Omit<ExportedSession, "fitImport" | "healthConnect" | "checkin">;

function forServer(s: ExportedSession): CoachSession {
  const { fitImport: _fit, healthConnect: _health, checkin: _checkin, ...rest } = s;
  void _fit;
  void _health;
  void _checkin;
  return rest;
}

type CoachSplit = Omit<ExportedSplit, "archived_at"> & { archived: boolean };

function splitForServer(sp: ExportedSplit): CoachSplit {
  const { archived_at, ...rest } = sp;
  return { ...rest, archived: archived_at != null };
}

export function checkinBody(c: ExportedCheckin | null | undefined): CheckinBody | null {
  if (!c) return null;
  const body: CheckinBody = {
    sessionRpe: c.session_rpe,
    sleep: c.sleep,
    readiness: c.readiness,
    soreness: c.soreness,
    stress: c.stress,
    painRegion: c.pain_region,
    painText: c.pain_text,
    notes: c.notes,
  };
  return Object.values(body).every((v) => v == null || v === "") ? null : body;
}

/** The exercises a session refers to, plus their parents (variations point at them). */
function exercisesOfSession(s: ExportedSession, all: ExportedExercise[]): ExportedExercise[] {
  const byUuid = new Map(all.map((e) => [e.uuid, e]));
  const wanted = new Set<string>([
    ...s.sets.map((x) => x.exercise_uuid),
    ...(s.exercises ?? []).map((x) => x.exercise_uuid),
  ]);
  const out = new Map<string, ExportedExercise>();
  const queue = [...wanted];
  while (queue.length) {
    const uuid = queue.pop() as string;
    const e = byUuid.get(uuid);
    if (!e || out.has(uuid)) continue;
    out.set(uuid, e);
    if (e.parent_exercise_uuid) queue.push(e.parent_exercise_uuid);
  }
  return [...out.values()];
}

export interface SessionRequestBody {
  session: CoachSession;
  /** Always sent: the server never has to guess what an exercise was. */
  exercises: ExportedExercise[];
  routineRef: { splitUuid: string; unitOrdinal: number } | null;
  checkin: CheckinBody | null;
  analyze: boolean;
}

/** null when the session no longer exists locally. */
export function buildSessionRequest(sessionUuid: string, analyze: boolean): SessionRequestBody | null {
  const s = buildExportedSession(sessionUuid);
  if (!s) return null;
  const { exercises } = buildExportedExercises();
  return {
    session: forServer(s),
    exercises: exercisesOfSession(s, exercises),
    routineRef: getSessionRoutineRef(sessionUuid),
    checkin: checkinBody(s.checkin),
    analyze,
  };
}

export function buildCatalogBody(): { exercises: ExportedExercise[] } {
  return { exercises: buildExportedExercises().exercises };
}

export function buildRoutineBody(): { splits: CoachSplit[] } {
  const { exerciseUuidById } = buildExportedExercises();
  return { splits: buildExportedSplits(exerciseUuidById).map(splitForServer) };
}

export function buildBootstrapBody() {
  const { exercises, exerciseUuidById } = buildExportedExercises();
  return {
    exportFormatVersion: SERVER_EXPORT_FORMAT,
    exportedAt: new Date().toISOString(),
    appSchemaVersion: SCHEMA_VERSION,
    exercises,
    sessions: buildExportedSessions(exerciseUuidById).map(forServer),
    routineSplits: buildExportedSplits(exerciseUuidById).map(splitForServer),
  };
}

/** Cheap change detector (FNV-1a) for catalog / routine: not a security hash. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length}:${h.toString(16)}`;
}
