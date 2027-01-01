// jest.mock calls must precede the imports that use them.
/* eslint-disable import/first */
import { createInMemoryDb } from "./testDb";
import { CREATE_INDEXES, CREATE_TABLES } from "../schema";
import type { DbHandle } from "../dbHandle";

let mockDb: DbHandle;
let mockToken: string | null = null;

jest.mock("../client", () => ({
  get db() {
    return mockDb;
  },
}));
jest.mock("../../api/token", () => ({
  getToken: async () => mockToken,
  setToken: async (t: string) => {
    mockToken = t;
  },
  clearToken: async () => {
    mockToken = null;
  },
}));
jest.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));

import { saveConnection } from "../../api/connection";
import { flushOutbox } from "../../api/outbox";
import { applyProposal, rejectProposal, undoBlockedReason, undoProposal } from "../../coach/applyProposal";
import { validateSplit, validateSwap } from "../../coach/validateProposal";
import type { ProposalTarget, SplitProposal, SwapProposal } from "../../coach/proposalTypes";
import {
  addUnitExercise,
  createExercise,
  createSplit,
  createUnit,
  deleteUnit,
  getAppliedProposal,
  getArchivedSplits,
  getExerciseIdByUuid,
  getSplitByUuid,
  getSplits,
  getUnitExercises,
  getUnits,
  listPendingOutbox,
  getSplitArchiveOrigin,
  updateSplit,
} from "../queries";

const NOW = new Date("2027-01-01T12:00:00.000Z");
const TARGET: ProposalTarget = { sets: 3, repsMin: 8, repsMax: 12, weightKg: 40, rir: 2, toFailure: false };

function ex(name: string, group: "chest" | "back" | "legs" = "chest") {
  return createExercise({ name, equipment: "barbell", type: "compound", is_custom: 1, modality: "musculacao", muscle_groups: [group] });
}

function unitRow(unitId: number, exerciseId: number, order: number, sets = 4, reps = 10) {
  return addUnitExercise({
    unit_id: unitId,
    exercise_id: exerciseId,
    order,
    target_sets: sets,
    target_reps: reps,
    target_reps_max: 12,
    target_weight_kg: 60,
    target_distance_km: null,
    target_duration_min: null,
    run_type: null,
    target_pace_sec: null,
    interval_reps: null,
    interval_work_sec: null,
    interval_work_km: null,
    interval_rest_sec: null,
  });
}

let bench: { id: number; uuid: string };
let fly: { id: number; uuid: string };
let splitId: number;
let splitUuid: string;
let unitId: number;

beforeEach(async () => {
  mockDb = await createInMemoryDb();
  for (const ddl of CREATE_TABLES) mockDb.execSync(ddl);
  for (const ddl of CREATE_INDEXES) mockDb.execSync(ddl);
  mockToken = null;
  await saveConnection("http://coach.test", "dev-1", "tok-secret", NOW.toISOString());
  bench = ex("Supino reto");
  fly = ex("Crucifixo");
  splitId = createSplit({ name: "ABC", mode: "cyclic", modality: "musculacao" });
  splitUuid = mockDb.getFirstSync<{ uuid: string }>("SELECT uuid FROM routine_splits WHERE id = ?", [splitId])!.uuid;
  unitId = createUnit({ split_id: splitId, ordinal: 0, label: "Peito" });
  unitRow(unitId, bench.id, 0);
});

const swap = (over: Partial<SwapProposal> = {}): SwapProposal => ({
  replace: { splitUuid, unitOrdinal: 0, exerciseUuid: bench.uuid },
  with: { catalogUuid: fly.uuid },
  target: TARGET,
  rationale: "Troca para variar o estímulo do peitoral.",
  ...over,
});

const newSplit = (over: Partial<SplitProposal> = {}): SplitProposal => ({
  replaceSplitUuid: splitUuid,
  name: "Upper/Lower",
  mode: "cyclic",
  restWeekdays: [0],
  units: [
    { ordinal: 0, label: "Superior", exercises: [{ ref: { catalogUuid: bench.uuid }, target: TARGET }] },
    { ordinal: 1, label: "Inferior", exercises: [{ ref: { catalogUuid: fly.uuid }, target: TARGET }] },
  ],
  rationale: "Quatro dias por semana, duas vezes cada grupo.",
  changes: ["Supino reto continua"],
  ...over,
});

describe("archived splits leave the schedule", () => {
  it("getSplits lists only active splits; archived ones are listed apart", () => {
    const other = createSplit({ name: "Outro", mode: "weekly", modality: "musculacao" });
    expect(getSplits().map((s) => s.id)).toEqual([splitId, other]);
    mockDb.runSync("UPDATE routine_splits SET archived_at = ? WHERE id = ?", [NOW.toISOString(), splitId]);
    expect(getSplits().map((s) => s.id)).toEqual([other]);
    expect(getArchivedSplits().map((s) => s.id)).toEqual([splitId]);
  });
});

describe("swap", () => {
  it("replaces the exercise and targets, records the undo data and queues decision before routine", () => {
    const res = applyProposal("prop-1", swap(), { now: NOW });
    expect(res).toMatchObject({ ok: true, createdExerciseUuids: [] });
    const row = getUnitExercises(unitId)[0];
    expect(row.exercise_id).toBe(fly.id);
    expect(row).toMatchObject({ target_sets: 3, target_reps: 8, target_reps_max: 12, target_weight_kg: 40 });
    expect(getAppliedProposal("prop-1")).toMatchObject({ kind: "swap", reverted_at: null });
    const kinds = listPendingOutbox().map((o) => o.kind);
    expect(kinds.indexOf("decision")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("decision")).toBeLessThan(kinds.indexOf("routine"));
    expect(JSON.parse(listPendingOutbox().find((o) => o.kind === "decision")!.payload_json)).toEqual({
      proposalId: "prop-1",
      decision: "accepted",
    });
  });

  it("undo restores the previous exercise and targets", () => {
    applyProposal("prop-1", swap(), { now: NOW });
    expect(undoProposal("prop-1", { now: NOW })).toEqual({ ok: true });
    const row = getUnitExercises(unitId)[0];
    expect(row.exercise_id).toBe(bench.id);
    expect(row).toMatchObject({ target_sets: 4, target_reps: 10, target_reps_max: 12, target_weight_kg: 60 });
    expect(getAppliedProposal("prop-1")!.reverted_at).not.toBeNull();
    expect(listPendingOutbox().filter((o) => o.kind === "decision").map((o) => o.entity_key).sort()).toEqual([
      "prop-1:accepted",
      "prop-1:reverted",
    ]);
    expect(undoProposal("prop-1").ok).toBe(false);
  });

  it("creates a new exercise with half factors and removes it on undo when it was never used", () => {
    const res = applyProposal(
      "prop-2",
      swap({
        with: {
          new: {
            name: "Peck deck unilateral",
            muscleGroups: [
              { group: "chest", factor: 1 },
              { group: "shoulders", factor: 0.5 },
            ],
            equipment: "machine",
            type: "isolation",
            howTo: "Sente e junte os braços.",
          },
        },
      }),
      { now: NOW }
    );
    expect(res.ok && res.createdExerciseUuids).toHaveLength(1);
    const newId = getExerciseIdByUuid((res as { createdExerciseUuids: string[] }).createdExerciseUuids[0])!;
    expect(
      mockDb.getAllSync("SELECT muscle_group, counting_factor FROM exercise_muscle_groups WHERE exercise_id = ? ORDER BY muscle_group", [newId])
    ).toEqual([
      { muscle_group: "chest", counting_factor: 1 },
      { muscle_group: "shoulders", counting_factor: 0.5 },
    ]);
    undoProposal("prop-2", { now: NOW });
    expect(getExerciseIdByUuid((res as { createdExerciseUuids: string[] }).createdExerciseUuids[0])).toBeNull();
  });

  it("keeps a created exercise on undo when a set already uses it", () => {
    const res = applyProposal(
      "prop-3",
      swap({
        with: { new: { name: "Crossover baixo", muscleGroups: [{ group: "chest", factor: 1 }], equipment: "cable", type: "isolation", howTo: "" } },
      }),
      { now: NOW }
    ) as { createdExerciseUuids: string[] };
    const newId = getExerciseIdByUuid(res.createdExerciseUuids[0])!;
    mockDb.runSync("INSERT INTO sessions (date, modality, uuid) VALUES ('2027-01-02', 'musculacao', 's-1')", []);
    const sid = mockDb.getFirstSync<{ id: number }>("SELECT id FROM sessions WHERE uuid = 's-1'", [])!.id;
    mockDb.runSync("INSERT INTO sets (session_id, exercise_id, set_number, reps, weight_kg) VALUES (?, ?, 1, 10, 20)", [sid, newId]);
    expect(undoProposal("prop-3", { now: NOW }).ok).toBe(true);
    expect(getExerciseIdByUuid(res.createdExerciseUuids[0])).toBe(newId);
  });

  it("follows the swap into program weeks and back", () => {
    mockDb.runSync("INSERT INTO training_programs (split_id, name, total_weeks) VALUES (?, 'P', 4)", [splitId]);
    const prog = mockDb.getFirstSync<{ id: number }>("SELECT id FROM training_programs", [])!.id;
    mockDb.runSync("INSERT INTO program_weeks (program_id, week_number) VALUES (?, 1)", [prog]);
    const week = mockDb.getFirstSync<{ id: number }>("SELECT id FROM program_weeks", [])!.id;
    mockDb.runSync("INSERT INTO program_entries (week_id, unit_id, exercise_id, target_sets) VALUES (?, ?, ?, 5)", [week, unitId, bench.id]);
    applyProposal("prop-8", swap(), { now: NOW });
    expect(mockDb.getFirstSync("SELECT exercise_id, target_sets FROM program_entries", [])).toEqual({ exercise_id: fly.id, target_sets: 5 });
    undoProposal("prop-8", { now: NOW });
    expect(mockDb.getFirstSync("SELECT exercise_id FROM program_entries", [])).toEqual({ exercise_id: bench.id });
  });

  it("refuses to undo when the unit was deleted", () => {
    applyProposal("prop-1", swap(), { now: NOW });
    deleteUnit(unitId);
    expect(undoBlockedReason("prop-1")).toMatch(/apagado/);
    expect(undoProposal("prop-1")).toMatchObject({ ok: false });
  });

  it("rejects a swap whose exercise is no longer in the routine, and changes nothing", () => {
    mockDb.runSync("DELETE FROM routine_unit_exercises WHERE unit_id = ?", [unitId]);
    const res = applyProposal("prop-4", swap(), { now: NOW });
    expect(res.ok).toBe(false);
    expect(getAppliedProposal("prop-4")).toBeNull();
    expect(listPendingOutbox().some((o) => o.kind === "decision")).toBe(false);
  });
});

describe("split", () => {
  it("creates the split, archives the replaced one, anchors a cyclic split today", () => {
    const res = applyProposal("prop-5", newSplit(), { now: NOW, daysPerWeek: 4 });
    expect(res).toMatchObject({ ok: true });
    const uuid = (res as { appliedSplitUuid: string }).appliedSplitUuid;
    const created = getSplitByUuid(uuid)!;
    expect(created).toMatchObject({ name: "Upper/Lower", mode: "cyclic", rest_weekdays: [0], anchor_date: "2027-01-01" });
    expect(getUnits(created.id).map((u) => [u.ordinal, u.label])).toEqual([
      [0, "Superior"],
      [1, "Inferior"],
    ]);
    expect(getSplits().map((s) => s.uuid)).toEqual([uuid]);
    expect(getArchivedSplits().map((s) => s.uuid)).toEqual([splitUuid]);
    expect(getSplitArchiveOrigin(splitUuid)?.proposal_id).toBe("prop-5");
    const dec = listPendingOutbox().find((o) => o.kind === "decision")!;
    expect(JSON.parse(dec.payload_json)).toMatchObject({ decision: "accepted", appliedSplitUuid: uuid });
  });

  it("undo unarchives the previous split and deletes the new one when it has no sessions", () => {
    const res = applyProposal("prop-5", newSplit(), { now: NOW }) as { appliedSplitUuid: string };
    expect(undoProposal("prop-5", { now: NOW })).toEqual({ ok: true });
    expect(getSplitByUuid(res.appliedSplitUuid)).toBeNull();
    expect(getSplits().map((s) => s.uuid)).toEqual([splitUuid]);
    expect(getArchivedSplits()).toEqual([]);
  });

  it("undo archives (never deletes) a new split that already has sessions", () => {
    const res = applyProposal("prop-5", newSplit(), { now: NOW }) as { appliedSplitUuid: string };
    const created = getSplitByUuid(res.appliedSplitUuid)!;
    mockDb.runSync("INSERT INTO sessions (date, modality, uuid, split_id) VALUES ('2027-01-02', 'musculacao', 's-2', ?)", [created.id]);
    expect(undoProposal("prop-5", { now: NOW }).ok).toBe(true);
    expect(getSplitByUuid(res.appliedSplitUuid)?.archived_at).toBeTruthy();
    expect(getSplits().map((s) => s.uuid)).toEqual([splitUuid]);
  });

  it("cannot be undone after the previous split was deleted", () => {
    applyProposal("prop-5", newSplit(), { now: NOW });
    mockDb.runSync("DELETE FROM routine_splits WHERE uuid = ?", [splitUuid]);
    expect(undoBlockedReason("prop-5")).toMatch(/split anterior/);
  });

  it("weekly splits keep their weekdays and the first split has nothing to archive", () => {
    mockDb.runSync("DELETE FROM routine_splits", []);
    const res = applyProposal(
      "prop-6",
      newSplit({
        replaceSplitUuid: null,
        mode: "weekly",
        restWeekdays: [],
        units: [
          { ordinal: 1, label: "Segunda", exercises: [{ ref: { catalogUuid: bench.uuid }, target: TARGET }] },
          { ordinal: 4, label: "Quinta", exercises: [{ ref: { catalogUuid: fly.uuid }, target: TARGET }] },
        ],
      }),
      { now: NOW }
    ) as { appliedSplitUuid: string };
    const created = getSplitByUuid(res.appliedSplitUuid)!;
    expect(getUnits(created.id).map((u) => u.ordinal)).toEqual([1, 4]);
    expect(created.anchor_date).toBeNull();
    expect(getArchivedSplits()).toEqual([]);
  });

  it("archived splits keep working in the unit list (read-only view needs them)", () => {
    applyProposal("prop-5", newSplit(), { now: NOW });
    updateSplit(splitId, { name: "ABC" });
    expect(getUnits(splitId)).toHaveLength(1);
  });
});

describe("validation (§13)", () => {
  it("turns a duplicated new exercise into a reference to the existing one", () => {
    const res = validateSwap(
      swap({ with: { new: { name: "  CRUCIFIXO ", muscleGroups: [{ group: "chest", factor: 1 }], equipment: "dumbbell", type: "isolation", howTo: "" } } })
    );
    expect(res).toMatchObject({ ok: true, reused: [{ name: "Crucifixo", catalogUuid: fly.uuid }] });
    expect((res as { proposal: SwapProposal }).proposal.with).toEqual({ catalogUuid: fly.uuid });
  });

  it("matches names without accents or case", () => {
    const acc = ex("Elevação lateral", "back");
    const res = validateSwap(
      swap({ with: { new: { name: "elevacao LATERAL", muscleGroups: [{ group: "shoulders", factor: 1 }], equipment: "dumbbell", type: "isolation", howTo: "" } } })
    );
    expect(res).toMatchObject({ ok: true, reused: [{ catalogUuid: acc.uuid }] });
  });

  it.each([
    ["unknown catalog uuid", () => swap({ with: { catalogUuid: "nope" } })],
    ["same exercise", () => swap({ with: { catalogUuid: bench.uuid } })],
    ["bad target", () => swap({ target: { ...TARGET, repsMin: 13, repsMax: 12 } })],
    ["sets out of range", () => swap({ target: { ...TARGET, sets: 11 } })],
    ["rir out of range", () => swap({ target: { ...TARGET, rir: 6 } })],
    ["short name", () => swap({ with: { new: { name: "ab", muscleGroups: [{ group: "chest", factor: 1 }], equipment: "cable", type: "isolation", howTo: "" } } })],
    ["long howTo", () => swap({ with: { new: { name: "Crossover", muscleGroups: [{ group: "chest", factor: 1 }], equipment: "cable", type: "isolation", howTo: "x".repeat(401) } } })],
    ["deload text", () => swap({ rationale: "Faça uma semana leve antes." })],
    ["missing replace", () => swap({ replace: { splitUuid, unitOrdinal: 5, exerciseUuid: bench.uuid } })],
  ])("rejects a swap with %s", (_name, make) => {
    expect(validateSwap(make()).ok).toBe(false);
  });

  it("refuses an archived or non-strength catalog exercise", () => {
    mockDb.runSync("UPDATE exercises SET is_archived = 1 WHERE id = ?", [fly.id]);
    expect(validateSwap(swap()).ok).toBe(false);
    mockDb.runSync("UPDATE exercises SET is_archived = 0, modality = 'corrida' WHERE id = ?", [fly.id]);
    expect(validateSwap(swap()).ok).toBe(false);
  });

  it("checks the split rules", () => {
    expect(validateSplit(newSplit(), { daysPerWeek: 4 }).ok).toBe(true);
    expect(validateSplit(newSplit(), { daysPerWeek: 1 }).ok).toBe(false);
    expect(validateSplit(newSplit({ units: [] })).ok).toBe(false);
    expect(validateSplit(newSplit({ replaceSplitUuid: "gone" })).ok).toBe(false);
    const u = newSplit().units;
    expect(validateSplit(newSplit({ units: [u[0], { ...u[1], ordinal: 0 }] })).ok).toBe(false);
    expect(validateSplit(newSplit({ mode: "weekly", units: [{ ...u[0], ordinal: 7 }] })).ok).toBe(false);
    expect(validateSplit(newSplit({ units: [{ ...u[0], exercises: [] }] })).ok).toBe(false);
    const many = Array.from({ length: 11 }, () => u[0].exercises[0]);
    expect(validateSplit(newSplit({ units: [{ ...u[0], exercises: many }] })).ok).toBe(false);
    expect(validateSplit(newSplit({ changes: ["Inclui uma semana de descarga"] })).ok).toBe(false);
    expect(validateSplit(newSplit({ name: "Novo split para você" })).ok).toBe(true); // split talk is allowed when asked for
  });

  it("does not let a split replace an archived split", () => {
    mockDb.runSync("UPDATE routine_splits SET archived_at = ? WHERE id = ?", [NOW.toISOString(), splitId]);
    expect(validateSplit(newSplit()).ok).toBe(false);
  });
});

describe("outbox delivery", () => {
  it("sends the decision before the routine it changes, and drops a decision the server no longer knows", async () => {
    mockDb.runSync("INSERT INTO user_meta (key, value) VALUES ('coach.catalog_hash', 'x'), ('coach.routine_hash', 'x')", []);
    const urls: string[] = [];
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string, init: RequestInit) => {
      urls.push(`${init.method} ${url.replace("http://coach.test", "")}`);
      const gone = url.includes("/decision") && url.includes("gone");
      return {
        ok: !gone,
        status: gone ? 404 : 200,
        headers: { get: () => null },
        json: async () => (gone ? { error: { code: "not_found", message: "não encontrada" } } : {}),
      };
    });
    applyProposal("prop-9", swap(), { now: NOW });
    rejectProposal("gone", NOW);
    const res = await flushOutbox(NOW);
    expect(res).toMatchObject({ failed: 0, dead: 0 });
    const decisions = urls.filter((u) => u.includes("/decision"));
    expect([...decisions].sort()).toEqual(["POST /v1/proposals/gone/decision", "POST /v1/proposals/prop-9/decision"]);
    expect(urls.findIndex((u) => u.includes("/decision"))).toBeLessThan(urls.findIndex((u) => u.startsWith("PUT /v1/routine")));
    expect(listPendingOutbox()).toEqual([]);
  });
});

describe("refusal", () => {
  it("only queues the decision: routine and catalog stay as they are", () => {
    rejectProposal("prop-7", NOW);
    expect(listPendingOutbox().map((o) => o.kind)).toEqual(["decision"]);
  });
});
