import { dateToISO } from "@/utils/cycle";

/** The last `count` local dates ending at `today`, oldest first (today is last). */
export function recentDays(today: Date, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    date.setDate(date.getDate() - (count - 1 - index));
    return dateToISO(date);
  });
}
