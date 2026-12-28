/** "1 sessão" / "2 sessões". Portuguese takes the singular only for exactly one. */
export function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
