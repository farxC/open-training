import { createInMemoryDb } from "./testDb";
import { CREATE_INDEXES, CREATE_TABLES } from "../schema";
import type { DbHandle } from "../dbHandle";

let mockDb: DbHandle;

jest.mock("../client", () => ({
  get db() {
    return mockDb;
  },
}));

import { applyImport, buildExportPayload } from "../importExportApply";
import { CURRENT_EXPORT_FORMAT_VERSION, validateExportPayload } from "../importExport";
import type { ExportPayload } from "../importExport";
import { DEFAULT_EXERCISE_CONFIG } from "../../data/exerciseConfig";
import { CONFIG_COLUMN_LIST } from "../configColumns";
import { rowToConfig } from "../configColumns";

beforeEach(async () => {
  mockDb = await createInMemoryDb();
  for (const ddl of CREATE_TABLES) mockDb.execSync(ddl);
  for (const ddl of CREATE_INDEXES) mockDb.execSync(ddl);
});

/** A payload whose exercise config predates the newest config dimensions —
 *  hand-built payloads and older backups both look like this. Typed loosely on
 *  purpose: the point is that runtime input isn't guaranteed key-complete. */
function payloadWithPartialConfig(): ExportPayload {
  return {
    exportFormatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: "2026-08-01T00:00:00.000Z",
    appSchemaVersion: 17,
    exercises: [
      {
        uuid: "ex-uuid-1",
        name: "Supino reto",
        muscle_groups: [{ muscle_group: "chest", counting_factor: 1 }],
        equipment: "barbell",
        type: "compound",
        is_custom: 0,
        modality: "musculacao",
        // Only the pre-grip/bodyweight dimensions.
        config: {
          resistance_curve: "descending",
          load_type: "free",
          pulley_type: null,
          laterality: "bilateral",
          rom: "full",
          uses_bench: 1,
          bench_angle_degrees: 30,
        },
      },
    ],
    routineSplits: [],
    sessions: [
      {
        uuid: "se-uuid-1",
        date: "2026-07-30",
        name: "Peito",
        notes: null,
        modality: "musculacao",
        start_time: null,
        end_time: null,
        sets: [
          {
            exercise_uuid: "ex-uuid-1",
            set_number: 1,
            reps: 10,
            weight_kg: 60,
            rpe: null,
            rir: null,
            notes: null,
            distance_km: null,
            duration_sec: null,
            pace_sec: null,
            failure: 0,
          },
        ],
        // No per-exercise config snapshot at all — the other way a payload can
        // arrive short of the current shape.
        exercises: [{ exercise_uuid: "ex-uuid-1", order: 0 }],
      },
    ],
    trainingPrograms: [],
  } as unknown as ExportPayload;
}

describe("applyImport tolerates configs missing the newest dimensions", () => {
  it("imports without a driver-level bind error", () => {
    expect(() => applyImport(payloadWithPartialConfig())).not.toThrow();

    const summary = mockDb.getFirstSync<{ exercises: number; sessions: number; sets: number }>(
      `SELECT (SELECT COUNT(*) FROM exercises) AS exercises,
              (SELECT COUNT(*) FROM sessions) AS sessions,
              (SELECT COUNT(*) FROM sets) AS sets`,
      []
    );
    expect(summary).toEqual({ exercises: 1, sessions: 1, sets: 1 });
  });

  it("fills the absent config columns from the defaults, keeping the ones supplied", () => {
    applyImport(payloadWithPartialConfig());

    const row = mockDb.getFirstSync<Record<string, unknown>>(
      `SELECT ${CONFIG_COLUMN_LIST} FROM exercise_config`,
      []
    );
    const config = rowToConfig(row as never);
    expect(config.uses_bench).toBe(1);
    expect(config.bench_angle_degrees).toBe(30);
    expect(config.grip_type).toBe(DEFAULT_EXERCISE_CONFIG.grip_type);
    expect(config.grip_width).toBe(DEFAULT_EXERCISE_CONFIG.grip_width);
    expect(config.uses_bodyweight).toBe(DEFAULT_EXERCISE_CONFIG.uses_bodyweight);
    expect(config.load_mode).toBe(DEFAULT_EXERCISE_CONFIG.load_mode);
  });

  it("writes a full snapshot row for a session exercise that carries no config", () => {
    applyImport(payloadWithPartialConfig());

    const row = mockDb.getFirstSync<Record<string, unknown>>(
      `SELECT ${CONFIG_COLUMN_LIST} FROM session_exercise_config`,
      []
    );
    expect(row).not.toBeNull();
    expect(rowToConfig(row as never)).toEqual(DEFAULT_EXERCISE_CONFIG);
  });
});

function variationPayload(): ExportPayload {
  return {
    exportFormatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: "2026-08-11T00:00:00.000Z",
    appSchemaVersion: 19,
    exercises: [
      {
        uuid: "root-uuid",
        name: "Supino Reto",
        muscle_groups: [{ muscle_group: "chest", counting_factor: 1 }],
        equipment: "barbell",
        type: "compound",
        is_custom: 0,
        modality: "musculacao",
        config: DEFAULT_EXERCISE_CONFIG,
        is_archived: 0,
        parent_exercise_uuid: null,
        is_default_variation: 0,
      },
      {
        uuid: "variation-uuid",
        name: "Supino com Halteres",
        muscle_groups: [{ muscle_group: "chest", counting_factor: 1 }],
        equipment: "dumbbell",
        type: "compound",
        is_custom: 1,
        modality: "musculacao",
        config: DEFAULT_EXERCISE_CONFIG,
        is_archived: 0,
        parent_exercise_uuid: "root-uuid",
        is_default_variation: 1,
      },
    ],
    routineSplits: [],
    sessions: [],
    trainingPrograms: [],
  };
}

describe("applyImport round-trips exercise variations", () => {
  it("resolves parent_exercise_uuid to the freshly-inserted parent's new local id", () => {
    applyImport(variationPayload());

    const rows = mockDb.getAllSync<{
      name: string;
      parent_exercise_id: number | null;
      is_default_variation: number;
    }>("SELECT name, parent_exercise_id, is_default_variation FROM exercises ORDER BY name", []);
    const root = rows.find((r) => r.name === "Supino Reto")!;
    const variation = rows.find((r) => r.name === "Supino com Halteres")!;
    const rootId = mockDb.getFirstSync<{ id: number }>("SELECT id FROM exercises WHERE name = 'Supino Reto'", [])!
      .id;

    expect(root.parent_exercise_id).toBeNull();
    expect(variation.parent_exercise_id).toBe(rootId);
    expect(variation.is_default_variation).toBe(1);
  });

  it("resolves parent_exercise_uuid to an already-existing local exercise matched by uuid", () => {
    mockDb.runSync(
      "INSERT INTO exercises (name, equipment, type, uuid) VALUES ('Supino Reto', 'barbell', 'compound', 'root-uuid')",
      []
    );
    mockDb.runSync("INSERT INTO exercise_config (exercise_id) SELECT id FROM exercises", []);
    const existingRootId = mockDb.getFirstSync<{ id: number }>(
      "SELECT id FROM exercises WHERE uuid = 'root-uuid'",
      []
    )!.id;

    applyImport(variationPayload());

    const variation = mockDb.getFirstSync<{ parent_exercise_id: number | null }>(
      "SELECT parent_exercise_id FROM exercises WHERE name = 'Supino com Halteres'",
      []
    );
    expect(variation!.parent_exercise_id).toBe(existingRootId);
    // The matched parent itself was never re-inserted — still exactly one row.
    const rootCount = mockDb.getFirstSync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM exercises WHERE name = 'Supino Reto'",
      []
    );
    expect(rootCount!.count).toBe(1);
  });
});

async function freshDb(): Promise<DbHandle> {
  const d = await createInMemoryDb();
  for (const ddl of CREATE_TABLES) d.execSync(ddl);
  for (const ddl of CREATE_INDEXES) d.execSync(ddl);
  return d;
}

function seedCoachData(): void {
  mockDb.runSync(
    "INSERT INTO exercises (name, equipment, type, uuid) VALUES ('Supino reto', 'barbell', 'compound', 'ex-1')",
    []
  );
  mockDb.runSync("INSERT INTO exercise_config (exercise_id) SELECT id FROM exercises", []);
  mockDb.runSync(
    "INSERT INTO sessions (id, date, name, modality, uuid) VALUES (1, '2026-12-28', 'Push', 'musculacao', 'sess-1')",
    []
  );
  mockDb.runSync("INSERT INTO sessions (id, date, name, modality, uuid) VALUES (2, '2026-12-29', 'Pull', 'musculacao', 'sess-2')", []);
  mockDb.runSync(
    `INSERT INTO session_checkins (session_id, session_rpe, sleep, readiness, soreness, stress, pain_region, pain_text, notes, created_at)
     VALUES (1, 8, 3, 4, 2, 1, 'ombro', 'pontada no supino', 'dormi mal', '2026-12-28T19:00:00.000Z')`,
    []
  );
  mockDb.runSync(
    `INSERT INTO routine_splits (id, name, mode, modality, rest_weekdays, "order", uuid, archived_at)
     VALUES (1, 'ABC', 'weekly', 'musculacao', '', 0, 'split-a', '2026-12-30T10:00:00.000Z')`,
    []
  );
  mockDb.runSync(
    `INSERT INTO routine_splits (id, name, mode, modality, rest_weekdays, "order", uuid) VALUES (2, 'PPL', 'weekly', 'musculacao', '', 1, 'split-b')`,
    []
  );
  // Coach-only local state that must never leave the device through a backup.
  mockDb.runSync(
    "INSERT INTO api_outbox (kind, entity_key, payload_json, next_attempt_at, created_at) VALUES ('session', 'sess-1', '{\"secret\":\"x\"}', 'x', 'x')",
    []
  );
  mockDb.runSync(
    "INSERT INTO coach_analyses_cache (id, session_uuid, kind, status, json, updated_at) VALUES ('a1', 'sess-1', 'session', 'done', '{\"cached\":1}', 'x')",
    []
  );
  mockDb.runSync("INSERT OR REPLACE INTO user_meta (key, value) VALUES ('api.url', 'http://coach.example')", []);
}

describe("export v10", () => {
  it("writes the check-in and archived_at, and nothing from the outbox, cache, token or URL", () => {
    return (async () => {
      seedCoachData();
      const payload = buildExportPayload();
      expect(payload.exportFormatVersion).toBe(10);
      const s1 = payload.sessions.find((s) => s.uuid === "sess-1")!;
      expect(s1.checkin).toEqual({
        session_rpe: 8, sleep: 3, readiness: 4, soreness: 2, stress: 1,
        pain_region: "ombro", pain_text: "pontada no supino", notes: "dormi mal",
        created_at: "2026-12-28T19:00:00.000Z",
      });
      expect(payload.sessions.find((s) => s.uuid === "sess-2")!.checkin).toBeNull();
      expect(payload.routineSplits.find((s) => s.uuid === "split-a")!.archived_at).toBe("2026-12-30T10:00:00.000Z");
      expect(payload.routineSplits.find((s) => s.uuid === "split-b")!.archived_at).toBeNull();
      const text = JSON.stringify(payload);
      for (const leak of ["secret", "cached", "coach.example", "api_outbox", "token", "api.url"]) {
        expect(text).not.toContain(leak);
      }
    })();
  });

  it("round-trips through JSON into a fresh database", async () => {
    seedCoachData();
    const payload = validateExportPayload(JSON.parse(JSON.stringify(buildExportPayload())));
    mockDb = await freshDb();
    applyImport(payload);

    const checkin = mockDb.getFirstSync<{ session_rpe: number; pain_region: string; notes: string; uuid: string }>(
      `SELECT c.session_rpe, c.pain_region, c.notes, s.uuid FROM session_checkins c JOIN sessions s ON s.id = c.session_id`,
      []
    );
    expect(checkin).toEqual({ session_rpe: 8, pain_region: "ombro", notes: "dormi mal", uuid: "sess-1" });
    const archived = mockDb.getAllSync<{ uuid: string; archived_at: string | null }>(
      "SELECT uuid, archived_at FROM routine_splits ORDER BY uuid",
      []
    );
    expect(archived).toEqual([
      { uuid: "split-a", archived_at: "2026-12-30T10:00:00.000Z" },
      { uuid: "split-b", archived_at: null },
    ]);
    for (const t of ["api_outbox", "coach_analyses_cache"]) {
      expect(mockDb.getFirstSync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`, [])!.n).toBe(0);
    }
  });

  it("still reads a v9 backup: no check-ins, splits stay active", () => {
    const payload = validateExportPayload({
      ...variationPayload(),
      exportFormatVersion: 9,
      routineSplits: [
        { uuid: "old-split", name: "Antigo", mode: "weekly", modality: "musculacao", anchor_date: null, rest_weekdays: [], order: 0, units: [] },
      ],
      sessions: [
        { uuid: "old-sess", date: "2026-01-01", name: null, notes: null, duration_seconds: null, start_time: null, end_time: null, modality: "musculacao", sets: [] },
      ],
    });
    const summary = applyImport(payload);
    expect(summary.sessionsAdded).toBe(1);
    expect(mockDb.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM session_checkins", [])!.n).toBe(0);
    expect(mockDb.getFirstSync<{ archived_at: string | null }>("SELECT archived_at FROM routine_splits", [])!.archived_at).toBeNull();
  });
});
