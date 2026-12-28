import { recentDays } from "./recentDays";

describe("recentDays", () => {
  it("ends on today, on the right", () => {
    const days = recentDays(new Date(2026, 11, 28, 22, 30), 14);
    expect(days).toHaveLength(14);
    expect(days[13]).toBe("2026-12-28");
    expect(days[0]).toBe("2026-12-15");
  });

  it("crosses month and year boundaries", () => {
    expect(recentDays(new Date(2027, 0, 2), 4)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("keeps the local day late in the evening (toISOString would roll to the next day in UTC)", () => {
    expect(recentDays(new Date(2026, 5, 10, 23, 59), 1)).toEqual(["2026-06-10"]);
  });
});
