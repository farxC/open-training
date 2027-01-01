/** Sections of the desktop sidebar. */
export type NavSection = "Histórico" | "Rotina" | "Evolução" | "Ajustes";

/** Screens that belong to whichever section the user came from. */
const INHERITS = ["/exercises", "/session", "/coach/analysis"] as const;

function startsWithSegment(pathname: string, segment: string): boolean {
  return pathname === segment || pathname.startsWith(`${segment}/`);
}

/**
 * Section a path belongs to, "inherit" for detail screens that can be opened
 * from several sections, or null when no item should be highlighted (the new
 * session form, which has its own primary button, and unknown routes).
 */
export function navSectionForPath(pathname: string): NavSection | "inherit" | null {
  if (pathname === "/" || pathname === "/index") return "Histórico";
  if (startsWithSegment(pathname, "/routine")) return "Rotina";
  if (pathname === "/profile") return "Evolução";
  // Coach: analysis screens belong to wherever they were opened from (INHERITS, below).
  if (startsWithSegment(pathname, "/coach/analysis")) return "inherit";
  if (["/coach/connect", "/coach/settings", "/coach/sent-data"].includes(pathname)) return "Ajustes";
  if (pathname === "/coach" || startsWithSegment(pathname, "/coach/new-split") || startsWithSegment(pathname, "/coach/proposal")) {
    return "Evolução";
  }
  if (["/settings", "/import-fit", "/health-connect"].includes(pathname)) return "Ajustes";
  if (pathname === "/session/new") return null;
  if (INHERITS.some((segment) => startsWithSegment(pathname, segment))) return "inherit";
  return null;
}

/**
 * Item to highlight. A session or exercise detail keeps the section the user
 * came from; with no origin (a deep link) it falls back to the section it is
 * most often reached from.
 */
export function resolveActiveNav(
  pathname: string,
  lastSection: NavSection | null,
): NavSection | null {
  const section = navSectionForPath(pathname);
  if (section !== "inherit") return section;
  if (lastSection) return lastSection;
  return pathname.startsWith("/exercises") ? "Evolução" : "Histórico";
}
