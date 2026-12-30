import {
  cardA11yLabel,
  cardBars,
  cardMeta,
  cardNumbers,
  durationMinutesLabel,
  moreGroupsLabel,
  spokenCardDuration,
  sessionDurationSec,
  sessionPaceSec,
} from "./sessionCard";
import type { SessionSummary } from "@/types";

type Fields = Pick<
  SessionSummary,
  | "date"
  | "modality"
  | "total_volume"
  | "set_count"
  | "total_distance_km"
  | "duration_seconds"
  | "total_set_duration_sec"
  | "exercise_names"
>;

const strength = (over: Partial<Fields> = {}): Fields => ({
  date: "2026-12-28",
  modality: "musculacao",
  total_volume: 8420,
  set_count: 18,
  total_distance_km: null,
  duration_seconds: 3120,
  total_set_duration_sec: null,
  exercise_names: ["Supino", "Tríceps", "Ombros", "A", "B"],
  ...over,
});
const run = (over: Partial<Fields> = {}): Fields => ({
  date: "2026-12-26",
  modality: "corrida",
  total_volume: 0,
  set_count: 1,
  total_distance_km: 6.2,
  duration_seconds: null,
  total_set_duration_sec: 2280,
  exercise_names: ["Corrida livre"],
  ...over,
});

describe("cardBars", () => {
  it("keeps the 3 biggest groups, ties by entry order, scaled to the biggest", () => {
    const { bars, more } = cardBars([
      { muscle_group: "shoulders", set_count: 2, first_order: 2 },
      { muscle_group: "chest", set_count: 10, first_order: 0 },
      { muscle_group: "triceps", set_count: 6, first_order: 1 },
      { muscle_group: "biceps", set_count: 2, first_order: 3 },
    ]);
    expect(bars.map((b) => [b.label, b.sets])).toEqual([
      ["Peito", 10],
      ["Tríceps", 6],
      ["Ombros", 2],
    ]);
    expect(bars.map((b) => b.ratio)).toEqual([1, 0.6, 0.2]);
    expect(more).toBe(1);
  });

  it("skips groups without sets and has no bars for an empty session", () => {
    expect(cardBars([{ muscle_group: "chest", set_count: 0, first_order: 0 }])).toEqual({ bars: [], more: 0 });
    expect(cardBars([])).toEqual({ bars: [], more: 0 });
  });

  it("labels the overflow", () => {
    expect(moreGroupsLabel(1)).toBe("+1 grupo");
    expect(moreGroupsLabel(2)).toBe("+2 grupos");
  });
});

describe("duration and pace", () => {
  it("prefers the saved duration and falls back to the parts", () => {
    expect(sessionDurationSec({ duration_seconds: 3000, total_set_duration_sec: 100 })).toBe(3000);
    expect(sessionDurationSec({ duration_seconds: null, total_set_duration_sec: 1800 })).toBe(1800);
    expect(sessionDurationSec({ duration_seconds: 0, total_set_duration_sec: null })).toBeNull();
  });

  it("paces from the parts first, then the saved duration, never without both", () => {
    expect(sessionPaceSec({ total_distance_km: 5, total_set_duration_sec: 1800, duration_seconds: 9999 })).toBe(360);
    expect(sessionPaceSec({ total_distance_km: 5, total_set_duration_sec: null, duration_seconds: 1500 })).toBe(300);
    expect(sessionPaceSec({ total_distance_km: 5, total_set_duration_sec: null, duration_seconds: null })).toBeNull();
    expect(sessionPaceSec({ total_distance_km: null, total_set_duration_sec: 600, duration_seconds: null })).toBeNull();
  });
});

describe("cardNumbers", () => {
  it("shows volume and sets for strength with sets, nothing without", () => {
    expect(cardNumbers(strength())).toEqual([
      { value: "8.420", unit: "kg", label: "VOLUME" },
      { value: "18", unit: "", label: "SÉRIES" },
    ]);
    expect(cardNumbers(strength({ set_count: 0, total_volume: null }))).toEqual([]);
  });

  it("shows distance and pace for a run", () => {
    expect(cardNumbers(run({ total_distance_km: 6.2, total_set_duration_sec: 2280 }))).toEqual([
      { value: "6,2", unit: "km", label: "DISTÂNCIA" },
      { value: "6:08", unit: "/km", label: "RITMO" },
    ]);
  });

  it("shows only the distance when there is no time", () => {
    expect(cardNumbers(run({ total_set_duration_sec: null, duration_seconds: null }))).toEqual([
      { value: "6,2", unit: "km", label: "DISTÂNCIA" },
    ]);
  });

  it("shows speed for cycling and metres for swimming", () => {
    const ride = cardNumbers(run({ modality: "ciclismo", total_distance_km: 28.4, total_set_duration_sec: 3600 }));
    expect(ride[0]).toEqual({ value: "28,4", unit: "km", label: "DISTÂNCIA" });
    expect(ride[1]).toMatchObject({ unit: "km/h", label: "VELOCIDADE" });
    const swim = cardNumbers(run({ modality: "natacao", total_distance_km: 1.5, total_set_duration_sec: 2700 }));
    expect(swim[0]).toEqual({ value: "1500", unit: "m", label: "DISTÂNCIA" });
    expect(swim[1]).toMatchObject({ unit: "/100m", label: "RITMO" });
  });
});

describe("cardMeta", () => {
  it("omits the modality when the title is it", () => {
    expect(cardMeta("Dia A · Peito", strength())).toBe("Musculação · 52 min · 5 exercícios");
    expect(cardMeta("Musculação", strength({ set_count: 0, exercise_names: [], duration_seconds: 2700 }))).toBe(
      "45 min · sem séries",
    );
    expect(cardMeta("Corrida", run())).toBe("38 min");
    expect(cardMeta("Longão", run())).toBe("Corrida · 38 min");
  });

  it("never says '1 exercício' for a distance workout", () => {
    expect(cardMeta("Longão", run())).not.toMatch(/exerc/);
  });

  it("singular exercise", () => {
    expect(cardMeta("Supino", strength({ exercise_names: ["Supino"] }))).toBe("Musculação · 52 min · 1 exercício");
  });
});

describe("cardA11yLabel", () => {
  it("is one sentence with the records and the groups", () => {
    const s = strength();
    const numbers = cardNumbers(s);
    const bars = cardBars([
      { muscle_group: "chest", set_count: 10, first_order: 0 },
      { muscle_group: "triceps", set_count: 6, first_order: 1 },
    ]).bars;
    const label = cardA11yLabel({ title: "Dia A · Peito", session: s, numbers, recordCount: 2, bars, inProgress: false });
    expect(label).toBe(
      "Dia A · Peito, segunda 28 de dezembro, 2 recordes, 52 minutos, 5 exercícios, volume 8.420 kg, séries 18. Peito 10 séries, Tríceps 6.",
    );
  });

  it("says a strength workout has no sets, and when it is in progress", () => {
    const s = strength({ set_count: 0, exercise_names: [], duration_seconds: null });
    const label = cardA11yLabel({
      title: "Musculação",
      session: s,
      numbers: [],
      recordCount: 0,
      bars: [],
      inProgress: true,
    });
    expect(label).toBe("Musculação, segunda 28 de dezembro, em andamento, sem séries");
  });

  it("announces the exercise count, singular too", () => {
    const label = (names: string[]) =>
      cardA11yLabel({
        title: "Treino",
        session: strength({ exercise_names: names }),
        numbers: [],
        recordCount: 0,
        bars: [],
        inProgress: false,
      });
    expect(label(["Supino", "Tríceps"])).toContain("52 minutos, 2 exercícios");
    expect(label(["Supino"])).toContain("52 minutos, 1 exercício");
  });

  it("speaks the same rounded duration as the visible text (36:42 → 37)", () => {
    const s = run({ total_set_duration_sec: 2202 });
    expect(durationMinutesLabel(2202)).toBe("37 min");
    expect(spokenCardDuration(2202)).toBe("37 minutos");
    const label = cardA11yLabel({ title: "Corrida", session: s, numbers: cardNumbers(s), recordCount: 0, bars: [], inProgress: false });
    expect(label).toContain("37 minutos");
    expect(label).not.toContain("36 minutos");
    expect(label).not.toContain("exerc");
    expect(cardMeta("Corrida", s)).toContain("37 min");
  });
});

describe("spokenCardDuration", () => {
  it("rounds like the visible label and never says zero", () => {
    expect(spokenCardDuration(20)).toBe("1 minuto");
    expect(spokenCardDuration(60)).toBe("1 minuto");
    expect(spokenCardDuration(3900)).toBe("1 hora e 5 minutos");
    expect(spokenCardDuration(7200)).toBe("2 horas");
    // 59 min 40 s shows "60 min" and is spoken as one hour.
    expect(durationMinutesLabel(3580)).toBe("60 min");
    expect(spokenCardDuration(3580)).toBe("1 hora");
  });
});
