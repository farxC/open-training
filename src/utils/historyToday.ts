import { addDays, weekday } from "@/utils/cycle";
import { shortDate, suggestedEntries } from "@/utils/newSession";
import type { RoutineSplit, RoutineUnit } from "@/types";

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export type TodayKind = "recording" | "planned" | "done" | "no-anchor" | "rest" | "no-split";

export type TodayActionId =
  | "continue"
  | "start"
  | "view"
  | "open-routine"
  | "register-anyway"
  | "repeat"
  | "register";

export interface TodayAction {
  id: TodayActionId;
  /** Button text on the desktop column. */
  label: string;
  /** Link text on the compact mobile row (before the "›"). */
  shortLabel: string;
  /** Full-width carmine button; the rest are outline. */
  primary: boolean;
  /** Screen reader label of the whole control. */
  a11yLabel: string;
}

export interface TodayModel {
  kind: TodayKind;
  /** "HOJE · ABC", "TREINO EM ANDAMENTO", "HOJE". */
  overline: string;
  title: string;
  /** Green ✓ before the title (done today). */
  titleDone: boolean;
  /** Second line; null when the state has none. */
  detail: string | null;
  action: TodayAction | null;
  /** More planned entries today: "+1 previsto". */
  morePlanned: number;
  /** "Montar rotina" link of the no-split state. */
  buildRoutineLink: boolean;
}

export interface PlannedEntry {
  split: Pick<RoutineSplit, "name" | "mode" | "anchor_date">;
  unit: Pick<RoutineUnit, "id" | "label"> | null;
  status: "workout" | "rest";
}

export interface TodayInput {
  today: string;
  recording: {
    /** `sessionDisplayName` of the live session. */
    title: string;
    /** Running time ("23:41"), null when the timer has not started. */
    elapsedLabel: string | null;
    setsDone: number;
    /** Whole minutes, for the screen reader. */
    elapsedMinutes: number | null;
  } | null;
  splitCount: number;
  planned: PlannedEntry[];
  override: "trained" | "rest" | null;
  sessions: { id: number; date: string; unit_id: number | null }[];
  /** `suggestionDetail` of the entry shown. */
  entryDetail: string | null;
  /** The next suggested day within a week. */
  next: { label: string; daysAhead: number } | null;
  /** The last strength workout, for "Repetir último". */
  last: { title: string; date: string } | null;
}

/** "amanhã", or the short weekday ("ter") for 2..7 days ahead. */
export function nextWhenLabel(today: string, daysAhead: number): string {
  if (daysAhead === 1) return "amanhã";
  return WEEKDAY_SHORT[weekday(addDays(today, daysAhead))];
}

/**
 * First suggested day in the next 7 days ("Dia B · amanhã"), or null. The
 * caller passes the routine's `scheduleForDate`.
 */
export function findNextEntry(
  today: string,
  scheduleForDate: (date: string) => { planned: PlannedEntry[]; override: "trained" | "rest" | null },
): { label: string; daysAhead: number } | null {
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const { planned, override } = scheduleForDate(addDays(today, ahead));
    const entry = suggestedEntries(planned, override)[0];
    if (entry?.unit) return { label: entry.unit.label, daysAhead: ahead };
  }
  return null;
}

function nextLine(input: TodayInput): string | null {
  if (!input.next) return null;
  return `Próximo: ${input.next.label} · ${nextWhenLabel(input.today, input.next.daysAhead)}`;
}

/** The six states of the Hoje block (SPEC §3.2): the first one that applies. */
export function todayModel(input: TodayInput): TodayModel {
  const { recording, planned, override, sessions, today } = input;

  if (recording) {
    const time = recording.elapsedLabel ?? "não iniciado";
    const sets = `${recording.setsDone} ${recording.setsDone === 1 ? "série feita" : "séries feitas"}`;
    return {
      kind: "recording",
      overline: "TREINO EM ANDAMENTO",
      title: recording.title,
      titleDone: false,
      detail: `${time} · ${sets}`,
      action: {
        id: "continue",
        label: "Continuar",
        shortLabel: "Continuar",
        primary: false,
        a11yLabel: `Continuar treino em andamento: ${recording.title}${
          recording.elapsedMinutes != null
            ? `, ${recording.elapsedMinutes} ${recording.elapsedMinutes === 1 ? "minuto" : "minutos"}`
            : ""
        }`,
      },
      morePlanned: 0,
      buildRoutineLink: false,
    };
  }

  const entries = suggestedEntries(planned, override);
  const entry = entries[0];
  const splitName = entry?.split.name ?? planned[0]?.split.name;
  const overline = splitName ? `HOJE · ${splitName.toUpperCase()}` : "HOJE";

  if (entry?.unit) {
    const todaySession = sessions.find((s) => s.date === today && s.unit_id === entry.unit!.id);
    if (!todaySession) {
      return {
        kind: "planned",
        overline,
        title: entry.unit.label,
        titleDone: false,
        detail: input.entryDetail,
        action: {
          id: "start",
          label: "Começar",
          shortLabel: "Começar",
          primary: true,
          a11yLabel: `Começar treino de hoje: ${entry.unit.label}`,
        },
        morePlanned: entries.length - 1,
        buildRoutineLink: false,
      };
    }
    return {
      kind: "done",
      overline,
      title: `Feito: ${entry.unit.label}`,
      titleDone: true,
      detail: nextLine(input),
      action: {
        id: "view",
        label: "Ver treino",
        shortLabel: "Ver treino",
        primary: false,
        a11yLabel: `Ver treino de hoje: ${entry.unit.label}`,
      },
      morePlanned: 0,
      buildRoutineLink: false,
    };
  }

  if (override === "trained") {
    return {
      kind: "done",
      overline,
      title: "Feito: treino marcado",
      titleDone: true,
      detail: nextLine(input),
      action: null,
      morePlanned: 0,
      buildRoutineLink: false,
    };
  }

  if (input.splitCount > 0) {
    const noAnchor =
      override !== "rest" &&
      planned.length > 0 &&
      planned.every((p) => p.status === "rest") &&
      planned.some((p) => p.split.mode !== "weekly" && !p.split.anchor_date);
    if (noAnchor) {
      const cyclic = planned.find((p) => p.split.mode !== "weekly" && !p.split.anchor_date)!;
      return {
        kind: "no-anchor",
        overline: `HOJE · ${cyclic.split.name.toUpperCase()}`,
        title: "Defina quando o Dia A cai",
        titleDone: false,
        detail: "Sem data de início, o split não prevê treinos.",
        action: {
          id: "open-routine",
          label: "Abrir Rotina",
          shortLabel: "Abrir Rotina",
          primary: false,
          a11yLabel: "Abrir Rotina para definir a data de início do split",
        },
        morePlanned: 0,
        buildRoutineLink: false,
      };
    }
    return {
      kind: "rest",
      overline,
      title: "Dia de descanso",
      titleDone: false,
      detail: nextLine(input),
      action: {
        id: "register-anyway",
        label: "Registrar mesmo assim",
        shortLabel: "Registrar",
        primary: false,
        a11yLabel: "Registrar um treino mesmo assim",
      },
      morePlanned: 0,
      buildRoutineLink: false,
    };
  }

  const last = input.last;
  return {
    kind: "no-split",
    overline: "HOJE",
    title: "Sem rotina",
    titleDone: false,
    detail: last ? `Último: ${last.title} · ${shortDate(last.date)}` : null,
    action: last
      ? {
          id: "repeat",
          label: "Repetir último treino",
          shortLabel: "Repetir último",
          primary: false,
          a11yLabel: `Repetir último treino: ${last.title}`,
        }
      : {
          id: "register",
          label: "Registrar treino",
          shortLabel: "Registrar",
          primary: false,
          a11yLabel: "Registrar treino",
        },
    morePlanned: 0,
    buildRoutineLink: true,
  };
}
