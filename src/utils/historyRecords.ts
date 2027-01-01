import { daysBetween } from "@/utils/cycle";
import { formatAgo } from "@/utils/recordsGamification";
import { formatDecimal } from "@/utils/sessionLogging";
import type { RecordEvent } from "@/utils/sessionRecords";

export const RECORDS_EMPTY_TEXT = "Nenhum recorde ainda. Supere a carga de um exercício já registrado para ver aqui.";

/** Rows of "Últimos recordes": 5 on a wide window, 3 below it. */
export function recordsLimit(viewportWidth: number): number {
  return viewportWidth >= 1200 ? 5 : 3;
}

export interface RecordRow {
  exerciseId: number;
  name: string;
  /** "82,5 kg" */
  load: string;
  /** "há 6 dias" */
  ago: string;
  /** "Supino reto, recorde 82,5 kg, há 6 dias" */
  a11yLabel: string;
}

/** The newest `limit` record events as rows, relative to `today`. */
export function recordRows(events: RecordEvent[], today: string, limit: number): RecordRow[] {
  return events.slice(0, limit).map((event) => {
    const load = `${formatDecimal(event.weightKg)} kg`;
    const ago = formatAgo(Math.max(0, daysBetween(event.date, today)));
    return {
      exerciseId: event.exerciseId,
      name: event.name,
      load,
      ago,
      a11yLabel: `${event.name}, recorde ${load}, ${ago}`,
    };
  });
}
