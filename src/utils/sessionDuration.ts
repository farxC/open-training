/**
 * Duration the finish dialog opens with.
 *
 * Strength sessions run on the session timer. Distance sessions (corrida and
 * friends) never start it: the form stores a duration per set instead, so the
 * dialog used to open at 0:00 right after the user typed distance and pace.
 */
export function initialFinishDuration(options: {
  isDistance: boolean;
  /** Seconds since the timer started, 0 when it never ran. */
  timerElapsedSec: number;
  /** duration_sec of each logged set. */
  setDurationsSec: (number | null)[];
}): number {
  const timer = Math.max(0, Math.round(options.timerElapsedSec));
  if (!options.isDistance) return timer;
  const fromSets = options.setDurationsSec.reduce<number>(
    (total, value) => total + (value != null && value > 0 ? value : 0),
    0,
  );
  return fromSets > 0 ? Math.round(fromSets) : timer;
}

/**
 * Reads the duration field of the finish dialog. `empty` means nothing usable
 * was typed (blank, unparsable or 0:00): saving that is allowed, but only after
 * the user has been told, so a forgotten field never silently becomes 0.
 */
export function readFinishDuration(
  text: string,
  parse: (text: string) => number | null,
): { seconds: number; empty: boolean } {
  const parsed = parse(text);
  const seconds = parsed != null && parsed > 0 ? parsed : 0;
  return { seconds, empty: seconds === 0 };
}
