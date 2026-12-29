import type { RoutineUnitExercise, WorkoutSet } from "@/types";

/** Rest between sets: fixed default, adjustable in 15 s steps (SPEC §2.4). */
export const REST_DEFAULT_SEC = 90;
export const REST_STEP_SEC = 15;
export const REST_MIN_SEC = 15;
export const REST_MAX_SEC = 600;
/** How long "Descanso concluído" stays on screen. */
export const REST_DONE_VISIBLE_MS = 3000;

export function clampRestSec(sec: number): number {
  return Math.min(REST_MAX_SEC, Math.max(REST_MIN_SEC, Math.round(sec)));
}

/** Whole seconds left, never negative. Timestamp based so a backgrounded app catches up. */
export function restRemainingSec(endAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((endAtMs - nowMs) / 1000));
}

/** 90 → "1:30", 600 → "10:00". */
export function formatRestClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Spoken form of a rest length: 90 → "1 minuto e 30 segundos". */
export function spokenRest(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const parts: string[] = [];
  if (m > 0) parts.push(`${m} ${m === 1 ? "minuto" : "minutos"}`);
  if (s > 0) parts.push(`${s} ${s === 1 ? "segundo" : "segundos"}`);
  return parts.join(" e ") || "0 segundos";
}

/**
 * Keeps what the user typed, accepting "," or "." as the decimal separator and
 * dropping everything else. The text stays in the user's own form so a
 * controlled input never rewrites a trailing separator mid-keystroke.
 */
export function sanitizeDecimal(raw: string, maxDecimals: number | null = null): string {
  let v = raw.replace(/[^0-9.,]/g, "");
  const first = v.search(/[.,]/);
  if (first === -1) return v;
  const sep = v[first];
  const intPart = v.slice(0, first);
  let decPart = v.slice(first + 1).replace(/[.,]/g, "");
  if (maxDecimals === 0) return intPart;
  if (maxDecimals != null) decPart = decPart.slice(0, maxDecimals);
  return `${intPart}${sep}${decPart}`;
}

/** "82,5" / "82.5" → 82.5; empty or invalid → 0. */
export function parseDecimal(text: string): number {
  const n = parseFloat(text.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 82.5 → "82,5", 80 → "80", 0 → "". */
export function formatDecimal(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "";
  const rounded = Math.round(value * 100) / 100;
  return String(rounded).replace(".", ",");
}

/** "Anterior" column: "80 × 8", "× 8" for bodyweight, "—" when there is nothing. */
export function previousLabel(set: Pick<WorkoutSet, "weight_kg" | "reps"> | undefined): string {
  if (!set || set.reps <= 0) return "—";
  return set.weight_kg > 0 ? `${formatDecimal(set.weight_kg)} × ${set.reps}` : `× ${set.reps}`;
}

/** Spoken form of one set: "82,5 kg × 8" / "8 repetições". */
export function setSummary(weightKg: number, reps: number): string {
  return weightKg > 0 ? `${formatDecimal(weightKg)} kg × ${reps}` : `${reps} repetições`;
}

/** SPEC §2.1: rows shown for an exercise when it opens. */
export function initialRowCount(input: {
  savedSets: number;
  targetSets: number | null | undefined;
  previousSets: number;
}): number {
  return Math.max(input.savedSets, input.targetSets ?? 0, input.previousSets, 1);
}

export interface PrefillValues {
  weight: string;
  reps: string;
}

/**
 * SPEC §2.2: plan targets first, then the previous session's set with the same
 * number (or its last one), else empty so the placeholders show.
 */
export function prefillFor(
  rowIndex: number,
  targets: Pick<RoutineUnitExercise, "target_weight_kg" | "target_reps"> | undefined,
  previous: Pick<WorkoutSet, "weight_kg" | "reps">[],
): PrefillValues {
  const fromPrevious = previous[rowIndex] ?? previous[previous.length - 1];
  const targetWeight = targets?.target_weight_kg ?? 0;
  const targetReps = targets?.target_reps ?? 0;
  const weight = targetWeight > 0 ? targetWeight : (fromPrevious?.weight_kg ?? 0);
  const reps = targetReps > 0 ? targetReps : (fromPrevious?.reps ?? 0);
  return { weight: formatDecimal(weight), reps: reps > 0 ? String(reps) : "" };
}

/** "Meta: 4×8 @ 82,5 kg" (a range reads "4×8–10"). Null when the plan has no sets. */
export function targetLabel(
  targets: Pick<
    RoutineUnitExercise,
    "target_sets" | "target_reps" | "target_reps_max" | "target_weight_kg"
  >,
): string | null {
  if (!targets.target_sets || targets.target_sets <= 0) return null;
  const reps = targets.target_reps_max
    ? `${targets.target_reps}–${targets.target_reps_max}`
    : `${targets.target_reps}`;
  const weight = targets.target_weight_kg ? ` @ ${formatDecimal(targets.target_weight_kg)} kg` : "";
  return `Meta: ${targets.target_sets}×${reps}${weight}`;
}

/** "8/18 séries" for the header, "0/3 séries" for a collapsed card. */
export function progressLabel(done: number, total: number): string {
  return `${done}/${total} séries`;
}

/** Screen-reader form: "8 de 18 séries". */
export function progressSpoken(done: number, total: number): string {
  return `${done} de ${total} séries`;
}

/** Stopwatch text: 1421 → "23:41", 3725 → "1:02:05". */
export function formatStopwatch(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Spoken stopwatch: 1421 → "23 minutos e 41 segundos". */
export function spokenStopwatch(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? "hora" : "horas"}`);
  if (m > 0) parts.push(`${m} ${m === 1 ? "minuto" : "minutos"}`);
  if (s > 0 || parts.length === 0) parts.push(`${s} ${s === 1 ? "segundo" : "segundos"}`);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`
    : parts[0];
}

/** Index of the first exercise that still has a pending row, or -1. */
export function currentExerciseIndex(progress: { done: number; total: number }[]): number {
  return progress.findIndex((p) => p.done < p.total);
}
