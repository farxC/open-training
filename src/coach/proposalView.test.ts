import {
  compareSplit,
  composeReason,
  estimateProposalCostUsd,
  formatRowTarget,
  formatTarget,
  proposalScreenState,
  requestFailure,
  settingsSummary,
  sortByName,
  unitHeading,
  splitHeadline,
  targetChanges,
  type CurrentSplitView,
} from "./proposalView";
import type { ProposalTarget, SplitProposal } from "./proposalTypes";

const T: ProposalTarget = { sets: 3, repsMin: 8, repsMax: 10, weightKg: 28, rir: 2, toFailure: false };

describe("texts", () => {
  it("formats targets like 'Próxima vez'", () => {
    expect(formatTarget(T)).toBe("3 × 8–10 · 28 kg · ~2 na reserva");
    expect(formatTarget({ ...T, repsMax: 8, weightKg: 27.5, rir: null, toFailure: true })).toBe("3 × 8 · 27,5 kg · até a falha");
    expect(formatTarget({ ...T, weightKg: null, rir: null })).toBe("3 × 8–10");
    expect(formatRowTarget({ target_sets: 4, target_reps: 6, target_reps_max: 8, target_weight_kg: 80 })).toBe("4 × 6–8 · 80 kg");
    expect(formatRowTarget({ target_sets: 4, target_reps: 6, target_reps_max: null, target_weight_kg: null })).toBe("4 × 6");
  });

  it("composes the reason as 'chip: text', trimmed and capped", () => {
    expect(composeReason("Incômodo", " dor no cotovelo ", 200)).toBe("Incômodo: dor no cotovelo");
    expect(composeReason("Quero variar", "", 200)).toBe("Quero variar");
    expect(composeReason(null, "só texto", 200)).toBe("só texto");
    expect(composeReason(null, "  ", 200)).toBeUndefined();
    expect(composeReason(null, "x".repeat(400), 200)).toHaveLength(200);
  });

  it("describes what changed for screen readers", () => {
    const before = { target_sets: 4, target_reps: 6, target_reps_max: 8, target_weight_kg: 80 };
    const c = targetChanges(before, T);
    expect(c).toMatchObject({ sets: true, reps: true, weight: true });
    expect(c.spoken[0]).toBe("mudou de 4 séries para 3");
    expect(targetChanges({ ...before, target_sets: 3, target_reps: 8, target_reps_max: 10, target_weight_kg: 28 }, T)).toMatchObject({
      sets: false,
      reps: false,
      weight: false,
    });
  });

  it("estimates a split as dearer than a swap", () => {
    const m = { promptPricePerMTok: 1, completionPricePerMTok: 5 };
    expect(estimateProposalCostUsd(m, "swap")).toBeCloseTo(0.0195);
    expect(estimateProposalCostUsd(m, "split")).toBeCloseTo(0.027);
  });
});

const split = (over: Partial<SplitProposal> = {}): SplitProposal => ({
  replaceSplitUuid: "s-old",
  name: "Upper/Lower 4×",
  mode: "weekly",
  restWeekdays: [],
  units: [
    { ordinal: 1, label: "Upper A", exercises: [{ ref: { catalogUuid: "bench" }, target: T }, { ref: { catalogUuid: "row" }, target: T }] },
    {
      ordinal: 4,
      label: "Upper B",
      exercises: [
        {
          ref: { new: { name: "Supino no cabo", muscleGroups: [{ group: "chest", factor: 1 }], equipment: "cable", type: "compound", howTo: "" } },
          target: T,
        },
      ],
    },
  ],
  rationale: "",
  changes: [],
  ...over,
});

const current: CurrentSplitView = {
  splitUuid: "s-old",
  name: "PPL",
  units: [{ ordinal: 0, label: "Push", exercises: [{ uuid: "bench", name: "Supino reto", target: "" }, { uuid: "fly", name: "Crucifixo", target: "" }] }],
};

describe("split comparison", () => {
  it("marks exercises against the whole current split and lists what leaves", () => {
    const names: Record<string, string> = { bench: "Supino reto", row: "Remada" };
    const c = compareSplit(split(), current, (u) => names[u] ?? u);
    expect(c.units.map((u) => u.exercises.map((e) => [e.name, e.mark]))).toEqual([
      [
        ["Supino reto", "kept"],
        ["Remada", "added"],
      ],
      [["Supino no cabo", "new"]],
    ]);
    expect(c.leaving).toEqual(["Crucifixo"]);
    expect(c.newCount).toBe(1);
  });

  it("with no current split everything from the catalog is an addition", () => {
    const c = compareSplit(split(), null, (u) => u);
    expect(c.units[0].exercises.every((e) => e.mark === "added")).toBe(true);
    expect(c.leaving).toEqual([]);
  });

  it("writes the header for weekly and cyclic splits", () => {
    expect(splitHeadline(split())).toBe("Semanal · seg, qui · descanso ter, qua, sex, sáb, dom");
    expect(splitHeadline(split({ mode: "cyclic", restWeekdays: [0, 6] }))).toBe("Cíclico · ciclo de 2 unidades · descanso dom, sáb");
  });
});

describe("screen state", () => {
  const base = { analysisWorking: false, analysisFailed: false, status: "pending" as const, appliedHere: false, revertedHere: false };
  it("follows the analysis first, then this device, then the server", () => {
    expect(proposalScreenState({ ...base, analysisWorking: true })).toBe("analyzing");
    expect(proposalScreenState({ ...base, analysisFailed: true, status: null })).toBe("error");
    expect(proposalScreenState(base)).toBe("pending");
    expect(proposalScreenState({ ...base, appliedHere: true })).toBe("applied");
    expect(proposalScreenState({ ...base, appliedHere: true, revertedHere: true })).toBe("reverted");
    expect(proposalScreenState({ ...base, status: "expired" })).toBe("expired");
    expect(proposalScreenState({ ...base, status: "rejected" })).toBe("rejected");
    expect(proposalScreenState({ ...base, status: "accepted" })).toBe("applied");
    expect(proposalScreenState({ ...base, status: null })).toBe("error");
  });
});

describe("S7 and S8 helpers", () => {
  it("summarises the settings", () => {
    expect(settingsSummary({ goal: "hipertrofia", daysPerWeek: 4, sessionMinutes: 75 })).toBe("Hipertrofia · 4 dias · 75 min");
    expect(settingsSummary({ goal: null, daysPerWeek: 1, sessionMinutes: null })).toBe("1 dia");
    expect(settingsSummary(null)).toBe("");
  });
  it("sorts names ignoring accents and case", () => {
    expect(sortByName([{ name: "Remada" }, { name: "agachamento" }, { name: "Álbum" }]).map((x) => x.name)).toEqual([
      "agachamento",
      "Álbum",
      "Remada",
    ]);
  });
  it("heads units by weekday or by position", () => {
    expect(unitHeading("weekly", { ordinal: 1, label: "Upper A" })).toBe("SEG · UPPER A");
    expect(unitHeading("cyclic", { ordinal: 0, label: "Push" })).toBe("UNIDADE 1 · PUSH");
  });
  it("explains request failures", () => {
    expect(requestFailure("needs_key").settings).toBe(true);
    expect(requestFailure("rate_limited").text).toMatch(/hora/);
    expect(requestFailure("network").text).toMatch(/Sem conexão/);
    expect(requestFailure("internal", "Falhou.").text).toBe("Falhou.");
  });
});
