import { sessionRecordEvents, type SessionMaxRow } from "./sessionRecords";

const row = (
  session_id: number,
  date: string,
  exercise_id: number,
  max_weight_kg: number,
  modality = "musculacao",
): SessionMaxRow => ({
  session_id,
  date,
  modality,
  exercise_id,
  exercise_name: exercise_id === 1 ? "Supino" : "Agachamento",
  max_weight_kg,
});

describe("sessionRecordEvents", () => {
  it("treats the first load as a debut, not a record", () => {
    const { recordCountBySession, latestRecords } = sessionRecordEvents([row(1, "2026-03-01", 1, 80)]);
    expect(recordCountBySession.size).toBe(0);
    expect(latestRecords).toEqual([]);
  });

  it("counts only a load strictly above the best so far; a tie is not a record", () => {
    const { recordCountBySession, latestRecords } = sessionRecordEvents([
      row(1, "2026-03-01", 1, 80),
      row(2, "2026-03-08", 1, 80),
      row(3, "2026-03-15", 1, 82.5),
      row(4, "2026-03-22", 1, 70),
    ]);
    expect([...recordCountBySession]).toEqual([[3, 1]]);
    expect(latestRecords).toEqual([
      { sessionId: 3, exerciseId: 1, name: "Supino", weightKg: 82.5, deltaKg: 2.5, date: "2026-03-15" },
    ]);
  });

  it("uses the session id as the tiebreak on the same date", () => {
    const { recordCountBySession } = sessionRecordEvents([
      row(2, "2026-03-08", 1, 100),
      row(1, "2026-03-08", 1, 80),
    ]);
    expect([...recordCountBySession]).toEqual([[2, 1]]);
  });

  it("keeps a running best per modality and exercise", () => {
    const { recordCountBySession } = sessionRecordEvents([
      row(1, "2026-03-01", 1, 80, "musculacao"),
      row(2, "2026-03-02", 1, 90, "caminhada"), // another modality: its own debut
      row(3, "2026-03-03", 1, 85, "musculacao"),
    ]);
    expect([...recordCountBySession]).toEqual([[3, 1]]);
  });

  it("keeps one latest record per exercise, most recent first", () => {
    const { recordCountBySession, latestRecords } = sessionRecordEvents([
      row(1, "2026-03-01", 1, 80),
      row(2, "2026-03-01", 2, 100),
      row(3, "2026-03-08", 1, 85),
      row(4, "2026-03-15", 2, 105),
      row(5, "2026-03-22", 1, 90),
    ]);
    expect(latestRecords.map((r) => [r.exerciseId, r.sessionId, r.weightKg, r.deltaKg])).toEqual([
      [1, 5, 90, 5],
      [2, 4, 105, 5],
    ]);
    expect(recordCountBySession.get(5)).toBe(1);
    expect(recordCountBySession.get(3)).toBe(1);
  });

  it("counts several records in one session", () => {
    const { recordCountBySession } = sessionRecordEvents([
      row(1, "2026-03-01", 1, 80),
      row(1, "2026-03-01", 2, 100),
      row(2, "2026-03-08", 1, 82.5),
      row(2, "2026-03-08", 2, 102.5),
    ]);
    expect(recordCountBySession.get(2)).toBe(2);
  });

  it("rounds the delta to 2 decimals", () => {
    const { latestRecords } = sessionRecordEvents([row(1, "2026-03-01", 1, 80.1), row(2, "2026-03-08", 1, 80.35)]);
    expect(latestRecords[0].deltaKg).toBe(0.25);
  });
});
