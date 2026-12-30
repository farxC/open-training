import { findNextEntry, nextWhenLabel, todayModel, type PlannedEntry, type TodayInput } from "./historyToday";

const TODAY = "2026-12-29"; // Tuesday

const split = (name = "ABC", over: Partial<PlannedEntry["split"]> = {}): PlannedEntry["split"] => ({
  name,
  mode: "cyclic",
  anchor_date: "2026-12-01",
  ...over,
});
const workout = (label = "Dia B · Costas", name = "ABC"): PlannedEntry => ({
  split: split(name),
  unit: { id: 7, label },
  status: "workout",
});

const base = (over: Partial<TodayInput> = {}): TodayInput => ({
  today: TODAY,
  recording: null,
  splitCount: 1,
  planned: [workout()],
  override: null,
  sessions: [],
  entryDetail: "6 exercícios · semana 2 do Bloco",
  next: { label: "Dia C", daysAhead: 1 },
  last: null,
  ...over,
});

describe("nextWhenLabel", () => {
  it("says tomorrow, then the short weekday", () => {
    expect(nextWhenLabel(TODAY, 1)).toBe("amanhã");
    expect(nextWhenLabel(TODAY, 2)).toBe("qui");
    expect(nextWhenLabel(TODAY, 5)).toBe("dom");
  });
});

describe("findNextEntry", () => {
  it("takes the first suggested day within 7 days", () => {
    const schedule = (date: string) =>
      date === "2026-12-31"
        ? { planned: [workout("Dia C")], override: null }
        : { planned: [{ ...workout(), unit: null, status: "rest" as const }], override: null };
    expect(findNextEntry(TODAY, schedule)).toEqual({ label: "Dia C", daysAhead: 2 });
  });

  it("skips a day marked as rest and gives up after a week", () => {
    expect(findNextEntry(TODAY, () => ({ planned: [workout()], override: "rest" }))).toBeNull();
  });
});

describe("todayModel", () => {
  it("0: in progress wins over everything", () => {
    const m = todayModel(
      base({ recording: { title: "Peito & Tríceps", elapsedLabel: "23:41", setsDone: 7, elapsedMinutes: 23 } }),
    );
    expect(m).toMatchObject({
      kind: "recording",
      overline: "TREINO EM ANDAMENTO",
      title: "Peito & Tríceps",
      detail: "23:41 · 7 séries feitas",
    });
    expect(m.action).toMatchObject({
      id: "continue",
      primary: false,
      a11yLabel: "Continuar treino em andamento: Peito & Tríceps, 23 minutos",
    });
  });

  it("0: a timer that did not start says so", () => {
    const m = todayModel(
      base({ recording: { title: "Musculação", elapsedLabel: null, setsDone: 1, elapsedMinutes: null } }),
    );
    expect(m.detail).toBe("não iniciado · 1 série feita");
    expect(m.action?.a11yLabel).toBe("Continuar treino em andamento: Musculação");
  });

  it("1: planned, with the extra planned count", () => {
    const m = todayModel(base({ planned: [workout(), workout("Corrida leve", "Corrida")] }));
    expect(m).toMatchObject({
      kind: "planned",
      overline: "HOJE · ABC",
      title: "Dia B · Costas",
      detail: "6 exercícios · semana 2 do Bloco",
      morePlanned: 1,
    });
    expect(m.action).toMatchObject({ id: "start", primary: true, a11yLabel: "Começar treino de hoje: Dia B · Costas" });
  });

  it("2: done today when a session of that day exists", () => {
    const m = todayModel(base({ sessions: [{ id: 41, date: TODAY, unit_id: 7 }] }));
    expect(m).toMatchObject({
      kind: "done",
      title: "Feito: Dia B · Costas",
      titleDone: true,
      detail: "Próximo: Dia C · amanhã",
    });
    expect(m.action).toMatchObject({ id: "view", a11yLabel: "Ver treino de hoje: Dia B · Costas" });
  });

  it("2: another day of the split, or yesterday, is not done", () => {
    expect(todayModel(base({ sessions: [{ id: 1, date: TODAY, unit_id: 99 }] })).kind).toBe("planned");
    expect(todayModel(base({ sessions: [{ id: 1, date: "2026-12-28", unit_id: 7 }] })).kind).toBe("planned");
  });

  it("2: marked as trained without a session has no action", () => {
    const m = todayModel(base({ planned: [{ ...workout(), unit: null, status: "rest" }], override: "trained" }));
    expect(m.kind).toBe("done");
    expect(m.action).toBeNull();
  });

  it("3: a cyclic split without a start date", () => {
    const m = todayModel(
      base({ planned: [{ split: split("ABC", { anchor_date: null }), unit: null, status: "rest" }] }),
    );
    expect(m).toMatchObject({
      kind: "no-anchor",
      title: "Defina quando o Dia A cai",
      detail: "Sem data de início, o split não prevê treinos.",
    });
    expect(m.action?.id).toBe("open-routine");
  });

  it("4: rest day, from the plan or the override", () => {
    const rest: PlannedEntry = { ...workout(), unit: null, status: "rest" };
    const m = todayModel(base({ planned: [rest] }));
    expect(m).toMatchObject({ kind: "rest", title: "Dia de descanso", detail: "Próximo: Dia C · amanhã" });
    expect(m.action).toMatchObject({ id: "register-anyway", label: "Registrar mesmo assim", shortLabel: "Registrar" });
    expect(todayModel(base({ override: "rest" })).kind).toBe("rest");
    expect(todayModel(base({ planned: [rest], next: null })).detail).toBeNull();
  });

  it("5: no split, with and without a last workout", () => {
    const none = todayModel(base({ splitCount: 0, planned: [] }));
    expect(none).toMatchObject({ kind: "no-split", overline: "HOJE", title: "Sem rotina", detail: null, buildRoutineLink: true });
    expect(none.action?.id).toBe("register");
    const withLast = todayModel(
      base({ splitCount: 0, planned: [], last: { title: "Peito & Tríceps", date: "2026-12-26" } }),
    );
    expect(withLast.detail).toBe("Último: Peito & Tríceps · 26/12");
    expect(withLast.action).toMatchObject({ id: "repeat", shortLabel: "Repetir último" });
  });
});
