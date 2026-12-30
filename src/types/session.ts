import type { ExerciseConfig, ExerciseMuscleGroup, Modality } from "./exercise";

export interface Session {
  id: number;
  date: string;
  name: string | null;
  notes: string | null;
  duration_seconds: number | null;
  start_time: string | null;
  end_time: string | null;
  /** @deprecated superseded by session_photos (multi-photo). Read-only; new code must not write it. */
  photo_uri: string | null;
  modality: Modality;
  split_id: number | null;
  unit_id: number | null;
  program_week_id: number | null;
  uuid: string;
}

export interface SessionPhoto {
  id: number;
  session_id: number;
  uri: string;
  order: number;
}

export interface SessionExercise {
  id: number;
  session_id: number;
  exercise_id: number;
  order: number;
  exercise_name?: string;
  /** Snapshot of the exercise's muscle groups and counting factors as they were
   *  when it was added to this session — not the exercise's current ones. */
  muscle_groups?: ExerciseMuscleGroup[];
  /** Snapshot of the exercise's config as of when it was added to this session.
   *  Independent of the exercise's current default: editing the default only
   *  affects sessions recorded from then on. */
  config: ExerciseConfig;
}

export interface WorkoutSet {
  id: number;
  session_id: number;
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
  /** True failure (couldn't complete the set), distinct from RIR 0 which is just "maybe". */
  failure: 0 | 1;
}

export interface SessionWithSets extends Session {
  sets: (WorkoutSet & { exercise_name: string })[];
  photos: SessionPhoto[];
  split_name: string | null;
  unit_label: string | null;
}

export interface SessionSummary extends Session {
  total_volume: number | null;
  total_distance_km: number | null;
  /** Sets logged in the session (0 for a strength workout saved without sets). */
  set_count: number;
  /** Sum of the per-set durations, for distance sessions logged in parts. */
  total_set_duration_sec: number | null;
  exercise_names: string[];
  cover_photo_uri: string | null;
}
