import { checkinSummary, clampCheckinText, NOTES_MAX, PAIN_TEXT_MAX, rpeAnchor, WELLNESS_ITEMS } from "./checkinScales";
import { EMPTY_CHECKIN } from "../db/queries";

jest.mock("../db/client", () => ({ db: {} }));

describe("check-in scales", () => {
  it("has five anchors for each 1–5 item and never a colour", () => {
    expect(WELLNESS_ITEMS.map((i) => i.field)).toEqual(["sleep", "readiness", "soreness", "stress"]);
    for (const item of WELLNESS_ITEMS) expect(item.anchors).toHaveLength(5);
  });

  it("names the effort anchors from light to maximal", () => {
    expect(rpeAnchor(1)).toBe("Muito leve");
    expect(rpeAnchor(7)).toBe("Difícil");
    expect(rpeAnchor(9)).toBe("Quase máximo");
    expect(rpeAnchor(10)).toBe("Máximo");
  });

  it("clamps free text to the server limits and drops pain text without a region", () => {
    const long = "x".repeat(900);
    const c = clampCheckinText({ ...EMPTY_CHECKIN, pain_region: "ombro", pain_text: long, notes: long });
    expect(c.pain_text).toHaveLength(PAIN_TEXT_MAX);
    expect(c.notes).toHaveLength(NOTES_MAX);
    expect(clampCheckinText({ ...EMPTY_CHECKIN, pain_text: "sobrou" }).pain_text).toBeNull();
  });

  it("summarises the answers in one line", () => {
    expect(checkinSummary(null)).toBe("");
    expect(checkinSummary({ ...EMPTY_CHECKIN, session_rpe: 8, sleep: 2, pain_region: "ombro" })).toBe(
      "esforço 8 · sono 2 · dor ou lesão"
    );
  });
});
