import {
  debutsLabel,
  formatFinishClock,
  formatThousands,
  headerGroups,
  nextFinishStep,
  parseFinishClock,
  recordLabel,
  recordsTitle,
  spokenDuration,
  summarizeSession,
} from "./sessionSummary";

describe("summarizeSession", () => {
  it("sums volume and counts sets", () => {
    const sets = [
      { exercise_id: 1, weight_kg: 80, reps: 8 },
      { exercise_id: 1, weight_kg: 80, reps: 6 },
      { exercise_id: 2, weight_kg: 0, reps: 10 },
    ];
    const s = summarizeSession(sets, new Map([[1, 100]]));
    expect(s.setCount).toBe(3);
    expect(s.volumeKg).toBe(1120);
  });

  it("flags only a strictly higher load as a record", () => {
    const sets = [
      { exercise_id: 1, weight_kg: 82.5, reps: 5 },
      { exercise_id: 2, weight_kg: 60, reps: 5 },
    ];
    const s = summarizeSession(sets, new Map([[1, 80], [2, 60]]));
    expect(s.records).toEqual([{ exerciseId: 1, weightKg: 82.5, deltaKg: 2.5 }]);
    expect(s.debutExerciseIds).toEqual([]);
  });

  it("treats an exercise with no earlier load as a debut, never a record", () => {
    const s = summarizeSession([{ exercise_id: 3, weight_kg: 20, reps: 12 }], new Map());
    expect(s.records).toEqual([]);
    expect(s.debutExerciseIds).toEqual([3]);
  });

  it("ignores bodyweight sets for records and debuts", () => {
    const s = summarizeSession([{ exercise_id: 4, weight_kg: 0, reps: 15 }], new Map());
    expect(s.records).toEqual([]);
    expect(s.debutExerciseIds).toEqual([]);
  });
});

describe("formatting", () => {
  it("formats thousands with a dot", () => {
    expect(formatThousands(8420)).toBe("8.420");
    expect(formatThousands(950)).toBe("950");
    expect(formatThousands(1234567)).toBe("1.234.567");
  });

  it("labels records and debuts", () => {
    expect(recordLabel({ weightKg: 82.5, deltaKg: 2.5 })).toBe("82,5 kg (+2,5)");
    expect(recordsTitle(1)).toBe("1 recorde");
    expect(recordsTitle(2)).toBe("2 recordes");
    expect(debutsLabel(["Crucifixo"])).toBe("1 primeira marca: Crucifixo");
    expect(debutsLabel(["A", "B"])).toBe("2 primeiras marcas: A, B");
  });

  it("formats and parses the duration field", () => {
    expect(formatFinishClock(3120)).toBe("52:00");
    expect(formatFinishClock(3900)).toBe("1:05:00");
    expect(formatFinishClock(0)).toBe("");
    expect(parseFinishClock("52:00")).toBe(3120);
    expect(parseFinishClock("1:05:00")).toBe(3900);
    expect(parseFinishClock("90")).toBe(90);
    expect(parseFinishClock("")).toBeNull();
    expect(parseFinishClock("abc")).toBeNull();
    expect(parseFinishClock("1:2:3:4")).toBeNull();
  });

  it("speaks the duration", () => {
    expect(spokenDuration(3120)).toBe("52 minutos");
    expect(spokenDuration(3900)).toBe("1 hora e 5 minutos");
    expect(spokenDuration(40)).toBe("40 segundos");
  });

  it("builds the header groups", () => {
    expect(headerGroups(["Peito", "Tríceps", "Ombros", "Peito"])).toBe("PEITO & TRÍCEPS");
    expect(headerGroups([])).toBe("");
  });
});

describe("nextFinishStep", () => {
  it("warns about an empty session before asking for the duration", () => {
    expect(nextFinishStep(0, false, true)).toBe("warn-empty");
    expect(nextFinishStep(0, false, false)).toBe("warn-empty");
  });

  it("asks for the duration only after the empty warning was accepted", () => {
    expect(nextFinishStep(0, true, true)).toBe("need-duration");
    expect(nextFinishStep(0, true, false)).toBe("save");
  });

  it("never warns when there are sets", () => {
    expect(nextFinishStep(3, false, true)).toBe("need-duration");
    expect(nextFinishStep(3, false, false)).toBe("save");
  });
});
