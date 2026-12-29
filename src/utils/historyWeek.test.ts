import {
  compareVolume,
  currentStreak,
  formatTonnes,
  priorWeeksAverage,
  weekA11yLabel,
  weekDays,
  weekStart,
  weekSummaryText,
  weekTotals,
} from "./historyWeek";

const s = (date: string, volume = 0, km: number | null = null) => ({
  date,
  total_volume: volume,
  total_distance_km: km,
});

// 2026-12-28 is a Monday.
describe("weekStart", () => {
  it("is the Monday of the week", () => {
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
    expect(weekStart("2026-12-30")).toBe("2026-12-28");
    expect(weekStart("2027-01-03")).toBe("2026-12-28");
    expect(weekStart("2027-01-04")).toBe("2027-01-04");
  });
});

describe("weekDays", () => {
  it("lists Monday to Sunday with today, future and trained days", () => {
    const days = weekDays([{ date: "2026-12-28" }, { date: "2026-12-30" }, { date: "2026-12-20" }], "2026-12-30");
    expect(days.map((d) => d.date)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(days.map((d) => d.trained)).toEqual([true, false, true, false, false, false, false]);
    expect(days.map((d) => d.isToday)).toEqual([false, false, true, false, false, false, false]);
    expect(days.map((d) => d.isFuture)).toEqual([false, false, false, true, true, true, true]);
    expect(days.map((d) => d.letter).join("")).toBe("STQQSSD");
  });

  it("counts a Sunday as the end of the previous week", () => {
    expect(weekDays([], "2027-01-03")[0].date).toBe("2026-12-28");
  });
});

describe("currentStreak", () => {
  it("counts up to yesterday when today is not trained yet", () => {
    expect(currentStreak([{ date: "2026-12-26" }, { date: "2026-12-27" }], "2026-12-28")).toBe(2);
  });
  it("adds today when it was trained", () => {
    expect(currentStreak([{ date: "2026-12-27" }, { date: "2026-12-28" }], "2026-12-28")).toBe(2);
  });
  it("breaks on a missed day and ignores two sessions on one day", () => {
    expect(currentStreak([{ date: "2026-12-26" }, { date: "2026-12-28" }, { date: "2026-12-28" }], "2026-12-28")).toBe(1);
    expect(currentStreak([{ date: "2026-12-20" }], "2026-12-28")).toBe(0);
    expect(currentStreak([], "2026-12-28")).toBe(0);
  });
});

describe("weekTotals", () => {
  it("sums sessions, volume and distance of the range, ends included", () => {
    const totals = weekTotals(
      [s("2026-12-27", 100), s("2026-12-28", 1000), s("2026-12-30", 500, null), s("2026-12-31", 0, 5.5), s("2027-01-04", 9)],
      { start: "2026-12-28", end: "2027-01-03" },
    );
    expect(totals).toEqual({ sessions: 3, volumeKg: 1500, distanceKm: 5.5, distanceSessions: 1 });
  });
});

describe("priorWeeksAverage", () => {
  const today = "2026-12-30"; // week of 2026-12-28

  it("is null without a complete prior week", () => {
    expect(priorWeeksAverage([], today)).toBeNull();
    expect(priorWeeksAverage([s("2026-12-28", 800)], today)).toBeNull();
  });

  it("averages only the weeks since the first session", () => {
    const sessions = [s("2026-12-15", 3000), s("2026-12-22", 1000)];
    const prior = priorWeeksAverage(sessions, today)!;
    expect(prior.weeks).toBe(2);
    expect(prior.range).toEqual({ start: "2026-12-14", end: "2026-12-27" });
    expect(prior.averageVolumeKg).toBe(2000);
    expect(prior.hasDistance).toBe(false);
  });

  it("counts a later week without training as 0", () => {
    const prior = priorWeeksAverage([s("2026-12-07", 4000), s("2026-12-21", 2000)], today)!;
    expect(prior.weeks).toBe(3);
    expect(prior.averageVolumeKg).toBe(2000);
  });

  it("caps at 4 weeks and flags distance work", () => {
    const sessions = [s("2026-10-01", 100000), s("2026-12-02", 4000), s("2026-12-23", 0, 6)];
    const prior = priorWeeksAverage(sessions, today)!;
    expect(prior.weeks).toBe(4);
    expect(prior.range.start).toBe("2026-11-30");
    expect(prior.averageVolumeKg).toBe(1000);
    expect(prior.hasDistance).toBe(true);
  });
});

describe("formatTonnes", () => {
  it("uses tonnes from 1000 kg", () => {
    expect(formatTonnes(21340)).toBe("21,3\u00A0t");
    expect(formatTonnes(1000)).toBe("1,0\u00A0t");
    expect(formatTonnes(842)).toBe("842\u00A0kg");
    expect(formatTonnes(0)).toBe("0\u00A0kg");
  });
});

describe("compareVolume", () => {
  const prior = (averageVolumeKg: number, weeks = 4) => ({
    weeks,
    range: { start: "", end: "" },
    averageVolumeKg,
    hasDistance: false,
  });

  it("shows the share of the average below it", () => {
    const c = compareVolume(14600, prior(20300))!;
    expect(c.percent).toBe(72);
    expect(c.fill).toBeCloseTo(0.719, 2);
    expect(c.legend).toBe("72% da média das 4 semanas anteriores (20,3\u00A0t)");
  });

  it("says above average from 100% and caps the meter", () => {
    const c = compareVolume(22700, prior(20300))!;
    expect(c.fill).toBe(1);
    expect(c.legend).toBe("Acima da média: +12% (20,3\u00A0t)");
  });

  it("has singular wording and no comparison against a zero average", () => {
    expect(compareVolume(500, prior(1000, 1))!.legend).toBe("50% da média da semana anterior (1,0\u00A0t)");
    expect(compareVolume(500, prior(0))).toBeNull();
  });
});

describe("week summary text", () => {
  it("joins sessions and streak", () => {
    expect(weekSummaryText(3, 2)).toBe("3 sessões · 2 dias seguidos");
    expect(weekSummaryText(1, 1)).toBe("1 sessão · 1 dia seguido");
    expect(weekSummaryText(0, 0)).toBe("0 sessões");
  });

  it("reads the strip in one sentence", () => {
    const days = weekDays([{ date: "2026-12-28" }, { date: "2026-12-29" }], "2026-12-31");
    expect(weekA11yLabel(days, 2, 0)).toBe(
      "Semana: treinou segunda e terça. Hoje, quinta, sem treino. 2 sessões.",
    );
    expect(weekA11yLabel(weekDays([], "2026-12-31"), 0, 0)).toBe(
      "Semana: nenhum treino ainda. Hoje, quinta, sem treino. 0 sessões.",
    );
  });
});
