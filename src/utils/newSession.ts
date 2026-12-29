import { weekIndexSince } from "@/utils/cycle";

/** "2026-12-26" → "26/12". */
export function shortDate(dateISO: string): string {
  const [, month = "", day = ""] = dateISO.split("-");
  return `${day}/${month}`;
}

/** The date chip text: "Hoje", or "26/12" for another day. */
export function dateChipLabel(dateISO: string, todayISO: string): string {
  return dateISO === todayISO ? "Hoje" : shortDate(dateISO);
}

/** Screen reader text of the date chip. */
export function dateChipA11yLabel(dateISO: string, todayISO: string): string {
  return `Data do treino: ${dateISO === todayISO ? "hoje" : shortDate(dateISO)}. Alterar`;
}

export function exerciseCountLabel(count: number): string {
  return `${count} ${count === 1 ? "exercício" : "exercícios"}`;
}

/** "Peito & Tríceps": the distinct labels, at most two, in first-seen order. */
export function groupsTitle(labels: string[]): string {
  return Array.from(new Set(labels)).slice(0, 2).join(" & ");
}

/**
 * Whether the suggested day was already trained on `dateISO`. It looks at the
 * day (unit) of the split, not at the split: after "Dia 2" the card for "Dia 1"
 * is still a suggestion, not "Feito hoje".
 */
export function isSuggestionDone(
  sessions: { date: string; unit_id: number | null }[],
  dateISO: string,
  unitId: number | null | undefined,
): boolean {
  if (unitId == null) return false;
  return sessions.some((s) => s.date === dateISO && s.unit_id === unitId);
}

/**
 * Plan entries worth suggesting for a day: workouts with a day to run, none when
 * the day is marked as rest.
 */
export function suggestedEntries<T extends { status: "workout" | "rest"; unit: unknown }>(
  planned: T[],
  override: "trained" | "rest" | null,
): T[] {
  if (override === "rest") return [];
  return planned.filter((entry) => entry.status === "workout" && entry.unit);
}

/**
 * "semana 1 do Bloco de força" while an active program covers the date, else
 * null. Mirrors the week lookup `resolvedTargetsForUnit` does.
 */
export function programWeekLabel(
  program: { name: string; total_weeks: number } | null,
  anchorDate: string | null,
  dateISO: string,
): string | null {
  if (!program || !anchorDate) return null;
  const index = weekIndexSince(anchorDate, dateISO);
  if (index < 0 || index >= program.total_weeks) return null;
  return `semana ${index + 1} do ${program.name}`;
}

/** "5 exercícios · semana 1 do Bloco de força". */
export function suggestionDetail(exerciseCount: number, weekLabel: string | null): string {
  return [exerciseCountLabel(exerciseCount), weekLabel].filter(Boolean).join(" · ");
}

/** "Dia B · Costas · 26/12 · 6 exercícios": the name is the one the history shows. */
export function repeatSubtitle(parts: { name: string; dateISO: string; exerciseCount: number }): string {
  return [parts.name, shortDate(parts.dateISO), exerciseCountLabel(parts.exerciseCount)]
    .filter(Boolean)
    .join(" · ");
}

/** Shown when creating the live session fails (the sheet and the Histórico's Hoje). */
export const START_ERROR = "Não foi possível começar o treino. Tente de novo.";

/** Whole minutes for the in-progress hint on the tab bar: 1421 s → 23. */
export function elapsedMinutes(totalSec: number): number {
  return Math.floor(Math.max(0, totalSec) / 60);
}

/**
 * Screen reader label of the "+" while a workout is running. `totalSec` is null
 * when the timer has not started (no time to announce).
 */
export function resumeA11yLabel(totalSec: number | null): string {
  if (totalSec == null) return "Voltar ao treino em andamento";
  const minutes = elapsedMinutes(totalSec);
  if (minutes === 0) return "Voltar ao treino em andamento, menos de 1 minuto";
  return `Voltar ao treino em andamento, ${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}
