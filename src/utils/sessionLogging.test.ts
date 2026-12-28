import {
  clampRestSec,
  currentExerciseIndex,
  formatDecimal,
  formatRestClock,
  formatStopwatch,
  initialRowCount,
  parseDecimal,
  prefillFor,
  previousLabel,
  progressLabel,
  restRemainingSec,
  sanitizeDecimal,
  spokenRest,
  spokenStopwatch,
  targetLabel,
} from "./sessionLogging";

describe("rest clock", () => {
  it("clamps to 0:15..10:00", () => {
    expect(clampRestSec(0)).toBe(15);
    expect(clampRestSec(75)).toBe(75);
    expect(clampRestSec(9999)).toBe(600);
  });

  it("counts down from timestamps and never goes negative", () => {
    expect(restRemainingSec(10_000, 0)).toBe(10);
    expect(restRemainingSec(10_000, 9_500)).toBe(1);
    expect(restRemainingSec(10_000, 20_000)).toBe(0);
  });

  it("formats and speaks rest lengths", () => {
    expect(formatRestClock(90)).toBe("1:30");
    expect(formatRestClock(9)).toBe("0:09");
    expect(formatRestClock(600)).toBe("10:00");
    expect(spokenRest(90)).toBe("1 minuto e 30 segundos");
    expect(spokenRest(120)).toBe("2 minutos");
  });
});

describe("decimal input", () => {
  it("accepts a comma or a dot and keeps one separator", () => {
    expect(sanitizeDecimal("82,5")).toBe("82,5");
    expect(sanitizeDecimal("82.5.3")).toBe("82.53");
    expect(sanitizeDecimal("8a2")).toBe("82");
    expect(sanitizeDecimal("8,", 0)).toBe("8");
    expect(sanitizeDecimal("8,55", 1)).toBe("8,5");
  });

  it("parses both separators and treats junk as zero", () => {
    expect(parseDecimal("82,5")).toBe(82.5);
    expect(parseDecimal("82.5")).toBe(82.5);
    expect(parseDecimal("")).toBe(0);
    expect(parseDecimal(",")).toBe(0);
  });

  it("formats with a comma and hides zero", () => {
    expect(formatDecimal(82.5)).toBe("82,5");
    expect(formatDecimal(80)).toBe("80");
    expect(formatDecimal(0)).toBe("");
    expect(formatDecimal(null)).toBe("");
  });
});

describe("previousLabel", () => {
  it("shows weight × reps, bodyweight and none", () => {
    expect(previousLabel({ weight_kg: 80, reps: 8 })).toBe("80 × 8");
    expect(previousLabel({ weight_kg: 82.5, reps: 6 })).toBe("82,5 × 6");
    expect(previousLabel({ weight_kg: 0, reps: 12 })).toBe("× 12");
    expect(previousLabel(undefined)).toBe("—");
  });
});

describe("rows and prefill", () => {
  it("opens with the largest of saved, planned and previous sets", () => {
    expect(initialRowCount({ savedSets: 0, targetSets: null, previousSets: 0 })).toBe(1);
    expect(initialRowCount({ savedSets: 2, targetSets: 4, previousSets: 3 })).toBe(4);
    expect(initialRowCount({ savedSets: 5, targetSets: 4, previousSets: 3 })).toBe(5);
    expect(initialRowCount({ savedSets: 0, targetSets: 0, previousSets: 3 })).toBe(3);
  });

  const previous = [
    { weight_kg: 80, reps: 8 },
    { weight_kg: 80, reps: 7 },
  ];

  it("prefers plan targets over the previous session", () => {
    expect(prefillFor(0, { target_weight_kg: 82.5, target_reps: 6 }, previous)).toEqual({
      weight: "82,5",
      reps: "6",
    });
  });

  it("falls back to the same set number, then the last set, then empty", () => {
    expect(prefillFor(1, undefined, previous)).toEqual({ weight: "80", reps: "7" });
    expect(prefillFor(5, undefined, previous)).toEqual({ weight: "80", reps: "7" });
    expect(prefillFor(0, undefined, [])).toEqual({ weight: "", reps: "" });
  });

  it("mixes sources per field", () => {
    expect(prefillFor(0, { target_weight_kg: null, target_reps: 10 }, previous)).toEqual({
      weight: "80",
      reps: "10",
    });
  });
});

describe("labels", () => {
  it("writes the target", () => {
    expect(
      targetLabel({ target_sets: 4, target_reps: 8, target_reps_max: null, target_weight_kg: 82.5 }),
    ).toBe("Meta: 4×8 @ 82,5 kg");
    expect(
      targetLabel({ target_sets: 3, target_reps: 8, target_reps_max: 10, target_weight_kg: null }),
    ).toBe("Meta: 3×8–10");
    expect(
      targetLabel({ target_sets: 0, target_reps: 8, target_reps_max: null, target_weight_kg: null }),
    ).toBeNull();
  });

  it("writes progress and clocks", () => {
    expect(progressLabel(8, 18)).toBe("8/18 séries");
    expect(formatStopwatch(1421)).toBe("23:41");
    expect(formatStopwatch(3725)).toBe("1:02:05");
    expect(spokenStopwatch(1421)).toBe("23 minutos e 41 segundos");
    expect(spokenStopwatch(3725)).toBe("1 hora, 2 minutos e 5 segundos");
    expect(spokenStopwatch(0)).toBe("0 segundos");
  });

  it("finds the current exercise", () => {
    expect(
      currentExerciseIndex([
        { done: 3, total: 3 },
        { done: 1, total: 3 },
      ]),
    ).toBe(1);
    expect(currentExerciseIndex([{ done: 3, total: 3 }])).toBe(-1);
  });
});
