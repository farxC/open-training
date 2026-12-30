export interface SessionMaxRow {
  session_id: number;
  date: string;
  modality: string;
  exercise_id: number;
  exercise_name: string;
  max_weight_kg: number;
}

export interface RecordEvent {
  sessionId: number;
  exerciseId: number;
  name: string;
  weightKg: number;
  /** Increase over the previous best, always above zero. */
  deltaKg: number;
  date: string;
}

export interface SessionRecordEvents {
  /** Records each session set; sessions without any are absent. */
  recordCountBySession: Map<number, number>;
  /** One per exercise, its latest record, most recent first. */
  latestRecords: RecordEvent[];
}

/**
 * Replays every session's best loads oldest first and keeps a running best per
 * (modality, exercise). A load strictly above it is a record; a tie is not, and
 * an exercise's first load is a debut that only sets the bar. It is the rule of
 * the finish summary (`summarizeSession` against `getStrengthMaxBefore`) applied
 * to the whole history at once. Order is date, then session id.
 */
export function sessionRecordEvents(rows: SessionMaxRow[]): SessionRecordEvents {
  const ordered = [...rows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.session_id - b.session_id,
  );
  const best = new Map<string, number>();
  const recordCountBySession = new Map<number, number>();
  const latestByExercise = new Map<number, RecordEvent>();
  for (const row of ordered) {
    if (!(row.max_weight_kg > 0)) continue;
    const key = `${row.modality}:${row.exercise_id}`;
    const before = best.get(key);
    if (before == null) {
      best.set(key, row.max_weight_kg);
      continue;
    }
    if (row.max_weight_kg > before) {
      best.set(key, row.max_weight_kg);
      recordCountBySession.set(row.session_id, (recordCountBySession.get(row.session_id) ?? 0) + 1);
      latestByExercise.set(row.exercise_id, {
        sessionId: row.session_id,
        exerciseId: row.exercise_id,
        name: row.exercise_name,
        weightKg: row.max_weight_kg,
        deltaKg: Math.round((row.max_weight_kg - before) * 100) / 100,
        date: row.date,
      });
    }
  }
  const latestRecords = [...latestByExercise.values()].sort(
    (a, b) => b.date.localeCompare(a.date) || b.sessionId - a.sessionId || a.exerciseId - b.exerciseId,
  );
  return { recordCountBySession, latestRecords };
}
