import {
  analysisNotice,
  countByFilter,
  effortReadingLine,
  isTargetFresh,
  matchesFilter,
  nextTargetLine,
  nextTargetSpoken,
  ptNum,
  rowSpokenLabel,
  ruleCounts,
  sendNotice,
  sortByAttention,
  supportLine,
  toVerdictKey,
} from "./coachView";

const ev = (date: string, topLoad: number, reps: number, rirTop: number | null = 0) => ({
  date, topLoad, repsAtTop: reps, rirTop, failureSets: 2, perf: null, e1rm: null, effort: null,
});

describe("coachView verdicts", () => {
  it("maps Go states and AI verdicts to the same keys", () => {
    expect(toVerdictKey("stalled")).toBe("stalled");
    expect(toVerdictKey("estagnado_com_margem")).toBe("stalled_with_reserve");
    expect(toVerdictKey("dados_insuficientes")).toBe("insufficient_data");
    expect(toVerdictKey("nope")).toBeNull();
  });

  it("filters stalled as Platô + Esforço subindo + Com margem + Sem esforço registrado", () => {
    const stalled = ["stalled", "stalled_effort_rising", "stalled_with_reserve", "stalled_effort_unknown"];
    for (const s of stalled) expect(matchesFilter(toVerdictKey(s), "stalled")).toBe(true);
    for (const s of ["progressing", "consolidating", "regressing", "insufficient_data"]) {
      expect(matchesFilter(toVerdictKey(s), "stalled")).toBe(false);
    }
    const rows = [{ state: "stalled" }, { state: "regressing" }, { state: "progressing" }, { state: "stalled_with_reserve" }];
    expect(countByFilter(rows)).toEqual({ all: 4, stalled: 2, regressing: 1, progressing: 1 });
  });

  it("sorts by attention order, then most recent session", () => {
    const rows = [
      { name: "a", state: "progressing", lastDate: "2026-12-29" },
      { name: "b", state: "stalled", lastDate: "2026-12-20" },
      { name: "c", state: "regressing", lastDate: "2026-12-01" },
      { name: "d", state: "stalled", lastDate: "2026-12-28" },
      { name: "e", state: "insufficient_data", lastDate: "2026-12-30" },
    ];
    expect(sortByAttention(rows).map((r) => r.name)).toEqual(["c", "d", "b", "a", "e"]);
  });
});

describe("coachView text", () => {
  it("formats numbers in pt-BR", () => {
    expect(ptNum(80, 2)).toBe("80");
    expect(ptNum(98.7)).toBe("98,7");
    expect(ptNum(2.5, 2)).toBe("2,5");
  });

  it("builds the support line from the numbers", () => {
    const evidence = [ev("2026-11-20", 80, 6), ev("2026-12-29", 80, 6)];
    expect(supportLine({ state: "stalled", evidence, deltas: undefined })).toBe("80 kg × 6 há 6 semanas, perto da falha");
    expect(supportLine({ state: "regressing", evidence, deltas: { perfPct: null, e1rmPct: -6, topLoadKg: null, effort: null, rirTop: null } })).toBe("e1RM −6% nas últimas sessões");
    expect(supportLine({ state: "insufficient_data", evidence: [ev("2026-12-29", 50, 8)], deltas: undefined })).toBe("1 de 4 sessões necessárias");
    expect(supportLine({ state: "stalled_with_reserve", evidence: [ev("2026-12-29", 20, 10, 3)], deltas: undefined })).toBe("Carga parada, sobrando ~3 reps");
  });

  it("spells the row label out for screen readers", () => {
    const label = rowSpokenLabel({
      name: "Supino reto", state: "stalled", lastDate: "2026-12-29",
      evidence: [ev("2026-11-20", 80, 6), ev("2026-12-29", 80, 6)], deltas: undefined,
    });
    expect(label).toContain("Supino reto, Platô, 80 quilos por 6");
  });

  it("writes the next target and the reading of effort", () => {
    expect(nextTargetLine({ sets: 3, repsMin: 6, repsMax: 8, weightKg: 80 }, true)).toBe("3 × 6–8 · 80 kg · deixe ~2 na reserva");
    expect(nextTargetLine({ sets: 3, repsMin: 8, repsMax: 8, weightKg: null }, false)).toBe("3 × 8");
    expect(nextTargetSpoken({ sets: 3, repsMin: 6, repsMax: 8, weightKg: 80 }, true)).toBe(
      "Alvo do Coach: 3 séries de 6 a 8 repetições, 80 quilos, deixe cerca de 2 repetições na reserva"
    );
    expect(effortReadingLine(ev("2026-12-29", 80, 6, 0))).toBe("Topo: 80 kg × 6 · 0 na reserva · 2 séries até a falha");
    expect(effortReadingLine(ev("2026-12-29", 80, 6, null))).toContain("esforço não registrado");
  });

  it("counts rule states in attention order", () => {
    expect(ruleCounts([{ state: "progressing" }, { state: "stalled" }, { state: "progressing" }])).toEqual([
      { key: "stalled", count: 1 },
      { key: "progressing", count: 2 },
    ]);
  });

  it("keeps a coach target for 21 days", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(isTargetFresh("2026-12-20T12:00:00Z", now)).toBe(true);
    expect(isTargetFresh("2026-12-01T12:00:00Z", now)).toBe(false);
  });

  it("never mentions deload in the catalog", () => {
    const all = JSON.stringify([
      analysisNotice({ status: "failed", stale: false, error: { code: "internal", message: "" } }, "a1B2"),
      analysisNotice({ status: "needs_key", stale: false, error: null }, null),
      sendNotice({ connected: true, needsRepair: false, dead: false, queued: true, offline: true, sending: false }),
    ]);
    expect(all).not.toMatch(/deload|semana leve|descarga/i);
  });
});

describe("coachView notices", () => {
  it("maps each analysis state to a notice with title and action", () => {
    expect(analysisNotice({ status: "done", stale: false, error: null }, null)).toBeNull();
    expect(
      analysisNotice({ status: "failed", stale: false, error: { code: "openrouter_model_unavailable", message: "x" } }, null)?.action
    ).toEqual({ label: "Escolher modelo", id: "choose_model" });
    expect(
      analysisNotice({ status: "failed", stale: true, error: { code: "stale_analysis", message: "x" } }, null)?.action
    ).toEqual({ label: "Reanalisar", id: "reanalyze" });
    // Unknown code: the server's own pt-BR message, not a fixed "see the logs".
    expect(
      analysisNotice({ status: "failed", stale: false, error: { code: "outra_coisa", message: "Mensagem do servidor." } }, null)?.text
    ).toBe("Mensagem do servidor.");
    expect(analysisNotice({ status: "queued", stale: false, error: null }, null)?.title).toBe("Analisando…");
    expect(analysisNotice({ status: "running", stale: false, error: null }, null, 121_000)?.title).toBe("Ainda analisando");
    expect(analysisNotice({ status: "needs_key", stale: false, error: null }, null)?.action?.id).toBe("add_key");
    expect(analysisNotice({ status: "needs_model", stale: false, error: null }, null)?.action?.id).toBe("choose_model");
    expect(analysisNotice({ status: "done", stale: true, error: null }, null)?.action?.id).toBe("reanalyze");
    const bad = analysisNotice({ status: "failed", stale: false, error: { code: "openrouter_invalid_key", message: "x" } }, "a1B2");
    expect(bad?.text).toContain("terminada em a1B2");
    const credits = analysisNotice({ status: "failed", stale: false, error: { code: "openrouter_insufficient_credits", message: "" } }, null);
    expect(credits?.secondary?.id).toBe("open_openrouter");
    const unknown = analysisNotice({ status: "failed", stale: false, error: { code: "???", message: "{json}" } }, null);
    expect(unknown?.title).toBe("Algo deu errado no servidor");
    expect(unknown?.text).not.toContain("{json}");
  });

  it("orders delivery notices: repair, refused, queued, sending", () => {
    const base = { connected: true, needsRepair: false, dead: false, queued: false, offline: false, sending: false };
    expect(sendNotice(base)).toBeNull();
    expect(sendNotice({ ...base, needsRepair: true, dead: true })?.id).toBe("repair");
    expect(sendNotice({ ...base, dead: true, queued: true })?.id).toBe("dead");
    expect(sendNotice({ ...base, queued: true, offline: true })?.id).toBe("queued");
    expect(sendNotice({ ...base, queued: true })?.id).toBe("sending");
  });
});

describe("findCoachTarget", () => {
  const { findCoachTarget } = require("./coachView");
  const now = new Date("2027-01-10T00:00:00.000Z");
  const row = (createdAt: string, extra: object = {}) => ({
    json: JSON.stringify({
      status: "done",
      createdAt,
      detection: { exercises: [{ exerciseUuid: "e1", defaultAction: "increase_reserve" }] },
      response: { exercises: [{ exerciseUuid: "e1", nextTarget: { sets: 3, repsMin: 6, repsMax: 8, weightKg: 80 } }] },
      ...extra,
    }),
  });

  it("returns the newest fresh target with the reserve hint from the rules", () => {
    const got = findCoachTarget([row("2027-01-08T00:00:00.000Z"), row("2027-01-01T00:00:00.000Z")], "e1", now);
    expect(got).toMatchObject({ target: { repsMin: 6, weightKg: 80 }, reserve: true });
  });

  it("ignores answers older than 21 days, other exercises and unfinished analyses", () => {
    expect(findCoachTarget([row("2026-12-01T00:00:00.000Z")], "e1", now)).toBeNull();
    expect(findCoachTarget([row("2027-01-08T00:00:00.000Z")], "e2", now)).toBeNull();
    expect(findCoachTarget([row("2027-01-08T00:00:00.000Z", { status: "running" })], "e1", now)).toBeNull();
    expect(findCoachTarget([{ json: "not json" }], "e1", now)).toBeNull();
  });
});

describe("agoLabel / allInsufficient / canExplainAgain", () => {
  const { agoLabel, allInsufficient, canExplainAgain } = require("./coachView");
  const now = new Date("2027-01-10T12:00:00.000Z");

  it("words the age of cached data", () => {
    expect(agoLabel("2027-01-10T11:59:40.000Z", now)).toBe("há menos de 1 min");
    expect(agoLabel("2027-01-10T11:15:00.000Z", now)).toBe("há 45 min");
    expect(agoLabel("2027-01-10T09:00:00.000Z", now)).toBe("há 3 h");
    expect(agoLabel("2027-01-07T12:00:00.000Z", now)).toBe("há 3 d");
    expect(agoLabel("garbage", now)).toBe("");
  });

  it("detects a list where every exercise still has too little data", () => {
    expect(allInsufficient([])).toBe(false);
    expect(allInsufficient([{ state: "insufficient_data" }, { state: "insufficient_data" }])).toBe(true);
    expect(allInsufficient([{ state: "insufficient_data" }, { state: "stalled" }])).toBe(false);
  });

  it("lets the explanation repeat after 24 h or when the state changed", () => {
    expect(canExplainAgain(null, "stalled", now)).toBe(true);
    expect(canExplainAgain({ createdAt: "2027-01-10T08:00:00.000Z", state: "stalled" }, "stalled", now)).toBe(false);
    expect(canExplainAgain({ createdAt: "2027-01-10T08:00:00.000Z", state: "stalled" }, "regressing", now)).toBe(true);
    expect(canExplainAgain({ createdAt: "2027-01-09T08:00:00.000Z", state: null }, "stalled", now)).toBe(true);
  });
});
