import { parseClock } from "@/data/modalities";
import { initialFinishDuration, readFinishDuration } from "./sessionDuration";

describe("initialFinishDuration", () => {
  it("uses the timer for strength sessions", () => {
    expect(initialFinishDuration({ isDistance: false, timerElapsedSec: 3125, setDurationsSec: [] })).toBe(3125);
  });

  it("ignores set durations on strength sessions", () => {
    expect(initialFinishDuration({ isDistance: false, timerElapsedSec: 60, setDurationsSec: [30, 30] })).toBe(60);
  });

  it("sums the sets of a distance session whose timer never ran", () => {
    expect(initialFinishDuration({ isDistance: true, timerElapsedSec: 0, setDurationsSec: [1500, null, 300] })).toBe(1800);
  });

  it("falls back to the timer when no set has a duration", () => {
    expect(initialFinishDuration({ isDistance: true, timerElapsedSec: 900, setDurationsSec: [null, 0] })).toBe(900);
  });

  it("is 0 only when nothing is known", () => {
    expect(initialFinishDuration({ isDistance: true, timerElapsedSec: 0, setDurationsSec: [] })).toBe(0);
    expect(initialFinishDuration({ isDistance: false, timerElapsedSec: -5, setDurationsSec: [] })).toBe(0);
  });
});

describe("readFinishDuration", () => {
  it("accepts m:ss and plain seconds", () => {
    expect(readFinishDuration("52:05", parseClock)).toEqual({ seconds: 3125, empty: false });
    expect(readFinishDuration("90", parseClock)).toEqual({ seconds: 90, empty: false });
  });

  it("flags blank, unparsable and zero as empty", () => {
    for (const text of ["", "  ", "abc", "0:00", "0"]) {
      expect(readFinishDuration(text, parseClock)).toEqual({ seconds: 0, empty: true });
    }
  });
});
