// jest.mock calls must precede the imports that use them.
/* eslint-disable import/first */
import { createInMemoryDb } from "./testDb";
import { CREATE_INDEXES, CREATE_TABLES } from "../schema";
import type { DbHandle } from "../dbHandle";

let mockDb: DbHandle;
jest.mock("../client", () => ({
  get db() {
    return mockDb;
  },
}));

import {
  EMPTY_CHECKIN,
  getExerciseIdByUuid,
  getExerciseUuidById,
  getSessionByUuid,
  getSessionCheckin,
  listDoneSessionAnalyses,
  saveSessionCheckin,
  upsertCoachCache,
} from "../queries";

beforeEach(async () => {
  mockDb = await createInMemoryDb();
  for (const ddl of CREATE_TABLES) mockDb.execSync(ddl);
  for (const ddl of CREATE_INDEXES) mockDb.execSync(ddl);
  mockDb.runSync("INSERT INTO sessions (date, modality, uuid) VALUES ('2027-01-01', 'musculacao', 'sess-1')", []);
});

const NOW = "2027-01-01T12:00:00.000Z";

describe("session check-in", () => {
  it("saves, reads and overwrites the answers of a session", () => {
    const id = getSessionByUuid("sess-1")!.id;
    expect(getSessionCheckin(id)).toBeNull();
    expect(saveSessionCheckin(id, { ...EMPTY_CHECKIN, session_rpe: 8, sleep: 2 }, NOW)).toBe(true);
    expect(getSessionCheckin(id)).toMatchObject({ session_rpe: 8, sleep: 2, stress: null });
    saveSessionCheckin(id, { ...EMPTY_CHECKIN, session_rpe: 6, pain_region: "ombro", pain_text: "  pontada  " }, NOW);
    expect(getSessionCheckin(id)).toMatchObject({ session_rpe: 6, sleep: null, pain_region: "ombro", pain_text: "pontada" });
  });

  it("an empty check-in stores nothing and clears an old one", () => {
    const id = getSessionByUuid("sess-1")!.id;
    saveSessionCheckin(id, { ...EMPTY_CHECKIN, readiness: 3 }, NOW);
    expect(saveSessionCheckin(id, EMPTY_CHECKIN, NOW)).toBe(false);
    expect(getSessionCheckin(id)).toBeNull();
  });
});

describe("cached analyses and exercise ids", () => {
  it("lists only done session analyses since a date, newest first", () => {
    const row = (id: string, kind: "session" | "explain_exercise", status: string, at: string) =>
      upsertCoachCache({ id, session_uuid: "sess-1", kind, status, json: "{}", updated_at: at });
    row("a-old", "session", "done", "2026-12-01T00:00:00.000Z");
    row("a-new", "session", "done", "2026-12-30T00:00:00.000Z");
    row("a-mid", "session", "done", "2026-12-20T00:00:00.000Z");
    row("a-run", "session", "running", "2026-12-31T00:00:00.000Z");
    row("a-exp", "explain_exercise", "done", "2026-12-31T00:00:00.000Z");
    expect(listDoneSessionAnalyses("2026-12-10T00:00:00.000Z").map((r) => r.id)).toEqual(["a-new", "a-mid"]);
  });

  it("maps exercise id and uuid both ways", () => {
    mockDb.runSync("INSERT INTO exercises (name, equipment, type, uuid) VALUES ('Supino reto', 'barbell', 'compound', 'ex-uuid-1')", []);
    const id = getExerciseIdByUuid("ex-uuid-1")!;
    expect(id).toBeGreaterThan(0);
    expect(getExerciseUuidById(id)).toBe("ex-uuid-1");
    expect(getExerciseIdByUuid("nope")).toBeNull();
  });
});
