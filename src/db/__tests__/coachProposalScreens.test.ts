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
import { applyProposal, undoProposal } from "../../coach/applyProposal";
import { listArchivedSplits, restoreArchivedSplit } from "../../coach/archivedSplits";
import {
  appliedTitle,
  describeUndo,
  listActiveSplits,
  listSwapPlaces,
  loadSplitView,
  loadSwapBefore,
  parseUndo,
  recallKeep,
  rememberKeep,
} from "../../coach/proposalData";
import type { ProposalTarget, SplitProposal, SwapProposal } from "../../coach/proposalTypes";
import {
  addUnitExercise,
  createExercise,
  createSplit,
  createUnit,
  deleteMetaWithPrefix,
  getAppliedProposal,
  getSplitByUuid,
  getSplits,
  setSplitArchivedAt,
} from "../queries";

const NOW = new Date("2027-01-01T12:00:00.000Z");
const TARGET: ProposalTarget = { sets: 3, repsMin: 8, repsMax: 12, weightKg: 40, rir: 2, toFailure: false };

function ex(name: string) {
  return createExercise({ name, equipment: "barbell", type: "compound", is_custom: 1, modality: "musculacao", muscle_groups: ["chest"] });
}

function unitRow(unitId: number, exerciseId: number, order: number) {
  return addUnitExercise({
    unit_id: unitId, exercise_id: exerciseId, order, target_sets: 4, target_reps: 10, target_reps_max: 12, target_weight_kg: 60,
    target_distance_km: null, target_duration_min: null, run_type: null, target_pace_sec: null, interval_reps: null,
    interval_work_sec: null, interval_work_km: null, interval_rest_sec: null,
  });
}

let bench: { id: number; uuid: string };
let fly: { id: number; uuid: string };
let splitId: number;
let splitUuid: string;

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
  const unitId = createUnit({ split_id: splitId, ordinal: 0, label: "Peito" });
  unitRow(unitId, bench.id, 0);
});

const swap = (): SwapProposal => ({
  replace: { splitUuid, unitOrdinal: 0, exerciseUuid: bench.uuid },
  with: { catalogUuid: fly.uuid },
  target: TARGET,
  rationale: "Troca para variar o estímulo.",
});

const newSplit = (): SplitProposal => ({
  replaceSplitUuid: splitUuid,
  name: "Upper/Lower",
  mode: "cyclic",
  restWeekdays: [0, 1, 2],
  units: [
    { ordinal: 0, label: "Superior", exercises: [{ ref: { catalogUuid: bench.uuid }, target: TARGET }] },
    { ordinal: 1, label: "Inferior", exercises: [{ ref: { catalogUuid: fly.uuid }, target: TARGET }] },
  ],
  rationale: "Quatro dias por semana.",
  changes: ["Supino reto continua"],
});

describe("places and active splits", () => {
  it("lists the units that hold the exercise, and none for an archived split", () => {
    expect(listSwapPlaces(bench.uuid)).toEqual([{ splitUuid, splitName: "ABC", unitOrdinal: 0, unitLabel: "Peito" }]);
    expect(listSwapPlaces(fly.uuid)).toEqual([]);
    setSplitArchivedAt(splitId, NOW.toISOString());
    expect(listSwapPlaces(bench.uuid)).toEqual([]);
    expect(listActiveSplits()).toEqual([]);
  });

  it("lists active splits with their distinct exercises", () => {
    expect(listActiveSplits()).toEqual([{ splitUuid, name: "ABC", exercises: [{ uuid: bench.uuid, name: "Supino reto" }] }]);
  });
});

describe("swap screen data and undo text", () => {
  it("reads the before card from the routine, then from the undo data once applied", () => {
    const before = loadSwapBefore(swap(), null);
    expect(before).toMatchObject({ splitName: "ABC", unitLabel: "Peito", exerciseName: "Supino reto", target: "4 × 10–12 · 60 kg" });
    expect(applyProposal("p1", swap(), { now: NOW })).toMatchObject({ ok: true });
    const undo = parseUndo(getAppliedProposal("p1")!.undo_json);
    expect(undo?.kind).toBe("swap");
    const after = loadSwapBefore(swap(), undo as never);
    expect(after.target).toBe("4 × 10–12 · 60 kg");
    expect(appliedTitle(getAppliedProposal("p1")!)).toBe("Troca em 01/01: Supino reto → Crucifixo");
  });

  it("describes the undo and reports why it cannot be done", () => {
    applyProposal("p1", swap(), { now: NOW });
    expect(describeUndo("p1")).toMatchObject({ title: "Voltar Supino reto para Peito?", confirm: "Desfazer" });
    undoProposal("p1", { now: NOW });
    expect(describeUndo("p1")).toEqual({ blocked: "Não dá para desfazer: a mudança já foi desfeita." });
    expect(describeUndo("nope")).toEqual({ blocked: "Não dá para desfazer: a mudança não foi encontrada neste aparelho." });
  });
});

describe("split screen data, archive list and restore", () => {
  it("shows the replaced split, lists it as archived with its origin and restores it", () => {
    const res = applyProposal("p2", newSplit(), { now: NOW, daysPerWeek: 4 });
    const created = (res as { appliedSplitUuid: string }).appliedSplitUuid;
    expect(loadSplitView(splitUuid)?.units[0].exercises[0]).toMatchObject({ uuid: bench.uuid, name: "Supino reto" });
    expect(describeUndo("p2")).toMatchObject({ title: "Voltar para ABC?", message: "O split Upper/Lower será apagado." });
    expect(appliedTitle(getAppliedProposal("p2")!)).toBe("Split em 01/01: Upper/Lower");

    const archived = listArchivedSplits();
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({
      uuid: splitUuid,
      name: "ABC",
      units: 1,
      origin: { proposalId: "p2", replacedBy: "Upper/Lower", undoable: true },
    });

    restoreArchivedSplit(archived[0].id);
    expect(getSplits().map((s) => s.uuid).sort()).toEqual([created, splitUuid].sort());
    expect(listArchivedSplits()).toEqual([]);
    expect(getSplitByUuid(splitUuid)?.archived_at ?? null).toBeNull();
  });

  it("an archived split with no Coach origin shows only the date", () => {
    setSplitArchivedAt(splitId, NOW.toISOString());
    expect(listArchivedSplits()[0]).toMatchObject({ name: "ABC", origin: null });
  });
});

describe("exercises asked to keep", () => {
  it("are remembered per analysis, only while they are still in the catalog, and forgotten with the Coach state", () => {
    const a = ex("Agachamento");
    const b = ex("Remada");
    rememberKeep("an-1", [a.uuid, b.uuid]);
    expect(recallKeep("an-1")).toEqual([a.uuid, b.uuid]);
    expect(recallKeep("an-2")).toEqual([]);
    mockDb.runSync("DELETE FROM exercises WHERE id = ?", [b.id]);
    expect(recallKeep("an-1")).toEqual([a.uuid]);
    rememberKeep("an-3", []);
    expect(recallKeep("an-3")).toEqual([]);
    deleteMetaWithPrefix("coach.keep.");
    expect(recallKeep("an-1")).toEqual([]);
  });
});
