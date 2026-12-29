import { muscleGroupLabel } from "@/data/muscleGroups";
import { distanceDisplay, formatEffortInput, isDistanceModality, modalityLabel, toDisplayDistance } from "@/data/modalities";
import type { SessionSummary } from "@/types";
import { formatThousands, recordsTitle } from "@/utils/sessionSummary";

export interface GroupCountInput {
  muscle_group: string;
  set_count: number;
  first_order: number;
}

export interface CardBar {
  label: string;
  sets: number;
  /** 0..1 against the biggest group of the same card. */
  ratio: number;
}

/**
 * The bars of a strength card: at most `limit` groups by set count (the order
 * they entered the session on a tie), each set counted once under its primary
 * group. `more` is how many groups did not fit ("+1 grupo").
 */
export function cardBars(groups: GroupCountInput[], limit = 3): { bars: CardBar[]; more: number } {
  const used = groups
    .filter((g) => g.set_count > 0)
    .sort((a, b) => b.set_count - a.set_count || a.first_order - b.first_order);
  const top = used.slice(0, limit);
  const max = top[0]?.set_count ?? 0;
  return {
    bars: top.map((g) => ({
      label: muscleGroupLabel(g.muscle_group),
      sets: g.set_count,
      ratio: max > 0 ? g.set_count / max : 0,
    })),
    more: used.length - top.length,
  };
}

/** "+1 grupo" / "+2 grupos". */
export function moreGroupsLabel(more: number): string {
  return `+${more} ${more === 1 ? "grupo" : "grupos"}`;
}

type DurationFields = Pick<SessionSummary, "duration_seconds" | "total_set_duration_sec">;

/** Time of the workout: what was saved at the end, else the sum of its parts. */
export function sessionDurationSec(session: DurationFields): number | null {
  if ((session.duration_seconds ?? 0) > 0) return session.duration_seconds;
  if ((session.total_set_duration_sec ?? 0) > 0) return session.total_set_duration_sec;
  return null;
}

/** Whole minutes of a card, rounded, never 0: the one number the text and the spoken label share. */
function cardMinutes(totalSec: number): number {
  return Math.max(1, Math.round(totalSec / 60));
}

/** 3120 → "52 min" (2202 → "37 min"). */
export function durationMinutesLabel(totalSec: number): string {
  return `${cardMinutes(totalSec)} min`;
}

/** The same minutes, spoken: 2202 → "37 minutos", 3900 → "1 hora e 5 minutos". */
export function spokenCardDuration(totalSec: number): string {
  const total = cardMinutes(totalSec);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hours = h > 0 ? `${h} ${h === 1 ? "hora" : "horas"}` : "";
  const mins = m > 0 ? `${m} ${m === 1 ? "minuto" : "minutos"}` : "";
  return [hours, mins].filter(Boolean).join(" e ");
}

/** 1 → "1 exercício", 5 → "5 exercícios". */
export function exerciseCountLabel(count: number): string {
  return `${count} ${count === 1 ? "exercício" : "exercícios"}`;
}

/**
 * Seconds per km of a distance session: the logged parts when there are any,
 * else the saved duration. Null without a distance or a time.
 */
export function sessionPaceSec(
  session: Pick<SessionSummary, "duration_seconds" | "total_set_duration_sec" | "total_distance_km">,
): number | null {
  const km = session.total_distance_km ?? 0;
  if (km <= 0) return null;
  const seconds =
    (session.total_set_duration_sec ?? 0) > 0 ? session.total_set_duration_sec : session.duration_seconds;
  if (!seconds || seconds <= 0) return null;
  return seconds / km;
}

export interface CardNumber {
  value: string;
  unit: string;
  label: string;
}

/**
 * The big numbers of a card. Strength: volume and sets (none without sets).
 * Distance: distance and pace or speed (never "1 exercício").
 */
export function cardNumbers(
  session: Pick<
    SessionSummary,
    "modality" | "total_volume" | "set_count" | "total_distance_km" | "duration_seconds" | "total_set_duration_sec"
  >,
): CardNumber[] {
  if (isDistanceModality(session.modality)) {
    const km = session.total_distance_km ?? 0;
    if (km <= 0) return [];
    const display = distanceDisplay(session.modality);
    const shown = toDisplayDistance(km, session.modality) ?? 0;
    const numbers: CardNumber[] = [
      {
        value: display.distanceUnit === "m" ? String(Math.round(shown)) : shown.toFixed(1).replace(".", ","),
        unit: display.distanceUnit,
        label: "DISTÂNCIA",
      },
    ];
    const pace = sessionPaceSec(session);
    const effort = pace == null ? "" : formatEffortInput(pace, session.modality);
    if (effort) {
      numbers.push({
        value: effort,
        unit: display.effortSuffix.trim(),
        label: display.effortMode === "speed" ? "VELOCIDADE" : "RITMO",
      });
    }
    return numbers;
  }
  if (session.set_count <= 0) return [];
  return [
    { value: formatThousands(session.total_volume ?? 0), unit: "kg", label: "VOLUME" },
    { value: String(session.set_count), unit: "", label: "SÉRIES" },
  ];
}

/** "Musculação · 52 min · 5 exercícios": the modality only when the title is not it. */
export function cardMeta(
  title: string,
  session: Pick<SessionSummary, "modality" | "set_count" | "exercise_names"> & DurationFields,
): string {
  const parts: (string | null)[] = [modalityLabel(session.modality) === title ? null : modalityLabel(session.modality)];
  const duration = sessionDurationSec(session);
  parts.push(duration != null ? durationMinutesLabel(duration) : null);
  if (!isDistanceModality(session.modality)) {
    const count = session.exercise_names.length;
    if (session.set_count <= 0) parts.push("sem séries");
    else if (count > 0) parts.push(exerciseCountLabel(count));
  }
  return parts.filter((part): part is string => part != null).join(" · ");
}

const WEEKDAYS_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MONTHS_LONG = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** "segunda 28 de dezembro". */
export function spokenCardDate(dateISO: string): string {
  const d = new Date(`${dateISO}T00:00:00`);
  return `${WEEKDAYS_LONG[d.getDay()]} ${d.getDate()} de ${MONTHS_LONG[d.getMonth()]}`;
}

/** One sentence for the screen reader: the bars are not read one by one. */
export function cardA11yLabel(input: {
  title: string;
  session: Pick<SessionSummary, "date" | "modality" | "set_count" | "total_volume" | "exercise_names"> &
    DurationFields;
  numbers: CardNumber[];
  recordCount: number;
  bars: CardBar[];
  inProgress: boolean;
}): string {
  const { title, session, numbers, recordCount, bars, inProgress } = input;
  const parts = [title, spokenCardDate(session.date)];
  if (inProgress) parts.push("em andamento");
  if (recordCount > 0) parts.push(recordsTitle(recordCount));
  const duration = sessionDurationSec(session);
  if (duration != null) parts.push(spokenCardDuration(duration));
  if (!isDistanceModality(session.modality)) {
    const count = session.exercise_names.length;
    if (session.set_count <= 0) parts.push("sem séries");
    else if (count > 0) parts.push(exerciseCountLabel(count));
  }
  for (const n of numbers) {
    const unit = n.unit ? ` ${n.unit}` : "";
    parts.push(`${n.label.toLowerCase()} ${n.value}${unit}`);
  }
  let text = parts.join(", ");
  if (bars.length > 0) {
    text += `. ${bars.map((b, i) => `${b.label} ${b.sets}${i === 0 ? (b.sets === 1 ? " série" : " séries") : ""}`).join(", ")}.`;
  }
  return text;
}
