import { recordRows, recordsLimit } from "./historyRecords";

const event = (exerciseId: number, name: string, weightKg: number, date: string) => ({
  sessionId: exerciseId,
  exerciseId,
  name,
  weightKg,
  deltaKg: 2.5,
  date,
});

describe("recordsLimit", () => {
  it("is 5 from 1200 and 3 below", () => {
    expect(recordsLimit(1920)).toBe(5);
    expect(recordsLimit(1200)).toBe(5);
    expect(recordsLimit(1199)).toBe(3);
    expect(recordsLimit(390)).toBe(3);
  });
});

describe("recordRows", () => {
  const events = [
    event(1, "Supino reto", 82.5, "2026-12-23"),
    event(2, "Agachamento", 100, "2026-12-28"),
    event(3, "Remada", 60, "2026-12-29"),
    event(4, "Terra", 120, "2026-11-01"),
  ];

  it("keeps the first rows in the order given, with load and age", () => {
    const rows = recordRows(events, "2026-12-29", 3);
    expect(rows.map((r) => r.name)).toEqual(["Supino reto", "Agachamento", "Remada"]);
    expect(rows[0]).toMatchObject({ exerciseId: 1, load: "82,5 kg", ago: "há 6 dias" });
    expect(rows[1].ago).toBe("ontem");
    expect(rows[2].ago).toBe("hoje");
  });

  it("reads each row in one sentence", () => {
    expect(recordRows(events, "2026-12-29", 1)[0].a11yLabel).toBe("Supino reto, recorde 82,5 kg, há 6 dias");
    expect(recordRows(events, "2026-12-29", 4)[3].a11yLabel).toBe("Terra, recorde 120 kg, há 1 mês");
  });

  it("is empty without events", () => {
    expect(recordRows([], "2026-12-29", 5)).toEqual([]);
  });
});
