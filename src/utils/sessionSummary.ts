import { formatDecimal } from "@/utils/sessionLogging";

export interface SummarySet {
  exercise_id: number;
  weight_kg: number;
  reps: number;
}

export interface SessionRecord {
  exerciseId: number;
  weightKg: number;
  /** Increase over the previous best, always above zero. */
  deltaKg: number;
}

export interface SessionSummary {
  setCount: number;
  volumeKg: number;
  /** Strictly above the previous best (SPEC §2.7): a tie is not a record. */
  records: SessionRecord[];
  /** Exercises whose first loaded set is this session: shown neutrally. */
  debutExerciseIds: number[];
}

/**
 * Totals for the finish dialog. `maxBefore` is `getStrengthMaxBefore`: the best
 * load of each exercise in earlier sessions; an exercise absent from it is a
 * debut (the first mark sets the bar, it does not raise it).
 */
export function summarizeSession(
  sets: SummarySet[],
  maxBefore: Map<number, number>,
): SessionSummary {
  let volumeKg = 0;
  const best = new Map<number, number>();
  for (const set of sets) {
    volumeKg += set.weight_kg * set.reps;
    if (set.weight_kg > 0) {
      best.set(set.exercise_id, Math.max(best.get(set.exercise_id) ?? 0, set.weight_kg));
    }
  }
  const records: SessionRecord[] = [];
  const debutExerciseIds: number[] = [];
  for (const [exerciseId, weightKg] of best) {
    const before = maxBefore.get(exerciseId);
    if (before == null) debutExerciseIds.push(exerciseId);
    else if (weightKg > before) {
      records.push({ exerciseId, weightKg, deltaKg: Math.round((weightKg - before) * 100) / 100 });
    }
  }
  return { setCount: sets.length, volumeKg: Math.round(volumeKg), records, debutExerciseIds };
}

/** 8420 → "8.420" (pt-BR thousands separator, no Intl needed). */
export function formatThousands(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** "82,5 kg (+2,5)". */
export function recordLabel(record: Pick<SessionRecord, "weightKg" | "deltaKg">): string {
  return `${formatDecimal(record.weightKg)} kg (+${formatDecimal(record.deltaKg)})`;
}

/** "2 recordes" / "1 recorde". */
export function recordsTitle(count: number): string {
  return `${count} ${count === 1 ? "recorde" : "recordes"}`;
}

/** "1 primeira marca: X" / "2 primeiras marcas: X, Y". */
export function debutsLabel(names: string[]): string {
  const head = names.length === 1 ? "1 primeira marca" : `${names.length} primeiras marcas`;
  return `${head}: ${names.join(", ")}`;
}

/** Seconds as "52:00", or "1:05:00" from one hour on. Empty when unknown. */
export function formatFinishClock(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return "";
  const sec = Math.round(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Reads "m:ss", "h:mm:ss" or plain seconds; null when blank or invalid. */
export function parseFinishClock(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  const parts = t.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p.trim()))) return null;
  const nums = parts.map((p) => parseInt(p, 10));
  if (nums.length === 1) return nums[0];
  if (nums.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

/** Spoken duration: "52 minutos", "1 hora e 5 minutos", "40 segundos". */
export function spokenDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec} ${sec === 1 ? "segundo" : "segundos"}`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const hours = h > 0 ? `${h} ${h === 1 ? "hora" : "horas"}` : "";
  const mins = m > 0 ? `${m} ${m === 1 ? "minuto" : "minutos"}` : "";
  return [hours, mins].filter(Boolean).join(" e ");
}

/** "PEITO & TRÍCEPS" for the dialog header, at most two groups. */
export function headerGroups(labels: string[]): string {
  return Array.from(new Set(labels)).slice(0, 2).join(" & ").toUpperCase();
}

export type FinishSaveStep = "warn-empty" | "need-duration" | "save";

/**
 * What "Salvar treino" does next. Nothing logged is the bigger question, so
 * the warning comes before the duration requirement; the user is never
 * blocked twice in a row for the wrong reason.
 */
export function nextFinishStep(
  setCount: number,
  emptyConfirmed: boolean,
  durationMissing: boolean,
): FinishSaveStep {
  if (setCount === 0 && !emptyConfirmed) return "warn-empty";
  if (durationMissing) return "need-duration";
  return "save";
}
