import { addDays, daysBetween, weekday } from "@/utils/cycle";
import type { SessionSummary } from "@/types";

type WeekSession = Pick<SessionSummary, "date" | "total_volume" | "total_distance_km">;

/** First letter of Monday..Sunday, for the strip under the cells. */
const WEEKDAY_LETTERS = ["S", "T", "Q", "Q", "S", "S", "D"];
const WEEKDAY_NAMES = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

/** Monday of the week of `iso` (weeks run Monday to Sunday, same as the Evolução tab). */
export function weekStart(iso: string): string {
  const sinceMonday = (weekday(iso) + 6) % 7;
  return addDays(iso, -sinceMonday);
}

export interface WeekDay {
  date: string;
  letter: string;
  /** "segunda", "terça"… */
  name: string;
  trained: boolean;
  isToday: boolean;
  isFuture: boolean;
}

/** The seven days of the week of `today`, Monday first. Any modality counts as training. */
export function weekDays(sessions: Pick<SessionSummary, "date">[], today: string): WeekDay[] {
  const start = weekStart(today);
  const trainedDates = new Set(sessions.map((s) => s.date));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    return {
      date,
      letter: WEEKDAY_LETTERS[i],
      name: WEEKDAY_NAMES[i],
      trained: trainedDates.has(date),
      isToday: date === today,
      isFuture: date > today,
    };
  });
}

/**
 * Days in a row with at least one session. It counts up to yesterday: a day
 * that is not over yet never breaks the streak, and today adds one if it was
 * trained (trained Saturday and Sunday, now Monday morning: 2, not 0).
 */
export function currentStreak(sessions: Pick<SessionSummary, "date">[], today: string): number {
  const trainedDates = new Set(sessions.map((s) => s.date));
  let day = trainedDates.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (trainedDates.has(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

export interface WeekTotals {
  sessions: number;
  volumeKg: number;
  distanceKm: number;
  /** Sessions that logged a distance, to know whether the distance row is worth showing. */
  distanceSessions: number;
}

/** Totals of the sessions between `start` and `end`, both included. */
export function weekTotals(sessions: WeekSession[], range: { start: string; end: string }): WeekTotals {
  const totals: WeekTotals = { sessions: 0, volumeKg: 0, distanceKm: 0, distanceSessions: 0 };
  for (const s of sessions) {
    if (s.date < range.start || s.date > range.end) continue;
    totals.sessions += 1;
    totals.volumeKg += s.total_volume ?? 0;
    const km = s.total_distance_km ?? 0;
    if (km > 0) {
      totals.distanceKm += km;
      totals.distanceSessions += 1;
    }
  }
  return totals;
}

export interface PriorWeeks {
  /** How many complete weeks entered the average (1..max). */
  weeks: number;
  range: { start: string; end: string };
  averageVolumeKg: number;
  /** Whether any of those weeks had a distance session. */
  hasDistance: boolean;
}

/**
 * The up to `max` complete weeks before the current one, counted from the week
 * of the first session (a week before the first workout is not "a week without
 * training"). A later week without training counts as 0. Null when there is no
 * complete week yet.
 */
export function priorWeeksAverage(sessions: WeekSession[], today: string, max = 4): PriorWeeks | null {
  if (sessions.length === 0) return null;
  const first = sessions.reduce((min, s) => (s.date < min ? s.date : min), sessions[0].date);
  const currentStart = weekStart(today);
  const firstWeek = weekStart(first);
  const available = Math.floor(daysBetween(firstWeek, currentStart) / 7);
  const weeks = Math.min(max, available);
  if (weeks <= 0) return null;
  const range = { start: addDays(currentStart, -7 * weeks), end: addDays(currentStart, -1) };
  const totals = weekTotals(sessions, range);
  return {
    weeks,
    range,
    averageVolumeKg: totals.volumeKg / weeks,
    hasDistance: totals.distanceSessions > 0,
  };
}

/** 21340 → "21,3 t"; 842 → "842 kg". The space is a no-break space, so the unit never wraps alone. */
export function formatTonnes(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(1).replace(".", ",")}\u00A0t`;
  return `${Math.round(kg)}\u00A0kg`;
}

export interface VolumeComparison {
  /** Width of the meter, 0..1. */
  fill: number;
  /** Whole percent of the average, for aria-valuenow (not capped). */
  percent: number;
  legend: string;
}

/**
 * "72% da média das 4 semanas anteriores (20,3 t)" or, from 100%,
 * "Acima da média: +12% (20,3 t)". Null when the average is 0 (only runs before).
 */
export function compareVolume(weekKg: number, prior: PriorWeeks): VolumeComparison | null {
  if (prior.averageVolumeKg <= 0) return null;
  const ratio = weekKg / prior.averageVolumeKg;
  const percent = Math.round(ratio * 100);
  const average = formatTonnes(prior.averageVolumeKg);
  const span = prior.weeks === 1 ? "da semana anterior" : `das ${prior.weeks} semanas anteriores`;
  const legend =
    percent >= 100
      ? `${percent === 100 ? "Na média" : `Acima da média: +${percent - 100}%`} (${average})`
      : `${percent}% da média ${span} (${average})`;
  return { fill: Math.min(ratio, 1), percent, legend };
}

/** "3 sessões · 2 dias seguidos"; the streak part is left out at 0. */
export function weekSummaryText(sessionCount: number, streak: number): string {
  const sessions = `${sessionCount} ${sessionCount === 1 ? "sessão" : "sessões"}`;
  if (streak <= 0) return sessions;
  return `${sessions} · ${streak} ${streak === 1 ? "dia seguido" : "dias seguidos"}`;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

/** "Semana: treinou segunda e quinta. Hoje, sábado, sem treino. 2 sessões, 1 dia seguido." */
export function weekA11yLabel(days: WeekDay[], sessionCount: number, streak: number): string {
  const trained = days.filter((d) => d.trained && !d.isToday).map((d) => d.name);
  const today = days.find((d) => d.isToday);
  const parts: string[] = [];
  parts.push(trained.length > 0 ? `Semana: treinou ${joinNames(trained)}.` : "Semana: nenhum treino ainda.");
  if (today) parts.push(`Hoje, ${today.name}, ${today.trained ? "treinou" : "sem treino"}.`);
  parts.push(`${weekSummaryText(sessionCount, streak).replace(" · ", ", ")}.`);
  return parts.join(" ");
}
