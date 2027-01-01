import type { Equipment, ExerciseType, MuscleGroup } from "../types/exercise";

// Shapes of the Coach proposals (design §12). The server validates the same
// rules (§13); the app validates again before applying anything.

export const MUSCLE_GROUP_VALUES: MuscleGroup[] = [
  "chest",
  "back",
  "traps",
  "shoulders",
  "biceps",
  "triceps",
  "legs",
  "femoral",
  "glutes",
  "calves",
  "adductor",
  "core",
  "cardio",
  "full_body",
];
export const EQUIPMENT_VALUES: Equipment[] = [
  "barbell",
  "dumbbell",
  "machine",
  "cable",
  "bodyweight",
  "kettlebell",
  "band",
  "other",
];
/** `user_meta` prefix where the exercises asked to keep are remembered per analysis, so "Pedir outra" can ask again with them. */
export const KEEP_META_PREFIX = "coach.keep.";

export const EXERCISE_TYPE_VALUES: ExerciseType[] = ["compound", "isolation"];

export interface NewExerciseSpec {
  name: string;
  muscleGroups: { group: MuscleGroup; factor: 0.5 | 1 }[];
  equipment: Equipment;
  type: ExerciseType;
  howTo: string;
}

export type ExerciseRef = { catalogUuid: string } | { new: NewExerciseSpec };

export interface ProposalTarget {
  sets: number;
  repsMin: number;
  repsMax: number;
  weightKg: number | null;
  rir: number | null;
  toFailure: boolean;
}

export interface SwapProposal {
  replace: { splitUuid: string; unitOrdinal: number; exerciseUuid: string };
  with: ExerciseRef;
  target: ProposalTarget;
  rationale: string;
}

export interface SplitProposalUnit {
  ordinal: number;
  label: string;
  exercises: { ref: ExerciseRef; target: ProposalTarget }[];
}

export interface SplitProposal {
  replaceSplitUuid: string | null;
  name: string;
  mode: "weekly" | "cyclic";
  restWeekdays: number[];
  units: SplitProposalUnit[];
  rationale: string;
  changes: string[];
}

export type ProposalKind = "swap" | "split";
export type ProposalStatus = "pending" | "accepted" | "rejected" | "reverted" | "expired";

/** A proposal as the API returns it. */
export interface CoachProposal {
  id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  payload: SwapProposal | SplitProposal;
  routineHash?: string | null;
  createdAt: string;
  decidedAt?: string | null;
  analysisId: string;
  /** What the app reported when it applied it. */
  applied?: { appliedSplitUuid: string | null; createdExerciseUuids: string[] } | null;
}

export function isNewRef(ref: ExerciseRef): ref is { new: NewExerciseSpec } {
  return "new" in ref;
}

/** What `coach_applied_proposals.undo_json` keeps so a change can be undone. */
export interface SwapUndo {
  kind: "swap";
  unitExerciseId: number;
  unitId: number;
  splitUuid: string;
  unitOrdinal: number;
  previousExerciseId: number;
  previousExerciseUuid: string;
  previousTarget: {
    target_sets: number;
    target_reps: number;
    target_reps_max: number | null;
    target_weight_kg: number | null;
  };
  appliedExerciseId: number;
  appliedExerciseUuid: string;
  createdExerciseId: number | null;
  createdExerciseUuid: string | null;
  programEntryIds: number[];
}

export interface SplitUndo {
  kind: "split";
  createdSplitId: number;
  createdSplitUuid: string;
  createdExerciseIds: number[];
  createdExerciseUuids: string[];
  archivedSplitId: number | null;
  archivedSplitUuid: string | null;
}

export type UndoData = SwapUndo | SplitUndo;
