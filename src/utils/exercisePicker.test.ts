import { DEFAULT_EXERCISE_CONFIG } from "@/data/exerciseConfig";
import type { Equipment, Exercise, Modality, MuscleGroup } from "@/types";
import {
  buildPickerRows,
  chipGroups,
  equipmentChoices,
  exerciseMeta,
  normalizeSearch,
  primaryGroupLabel,
  primaryMuscleGroup,
  resultsLabel,
  showCreateOption,
  type PickerFilters,
} from "./exercisePicker";

let nextId = 1;
function ex(
  name: string,
  groups: [MuscleGroup, number][],
  extra: Partial<Exercise> & { equipment?: Equipment; modality?: Modality } = {}
): Exercise {
  return {
    id: nextId++,
    name,
    equipment: "barbell",
    type: "compound",
    is_custom: 0,
    modality: "musculacao",
    uuid: `u-${name}`,
    is_archived: 0,
    parent_exercise_id: null,
    is_default_variation: 0,
    muscle_groups: groups.map(([muscle_group, counting_factor]) => ({ muscle_group, counting_factor })),
    config: DEFAULT_EXERCISE_CONFIG,
    ...extra,
  };
}

const base: PickerFilters = {
  search: "",
  chip: "all",
  equipment: null,
  recentIds: [],
  expandedRootIds: new Set(),
};

const names = (rows: ReturnType<typeof buildPickerRows>["rows"]) =>
  rows.map((r) => (r.kind === "header" ? `# ${r.label}` : r.exercise.name));

describe("primaryMuscleGroup", () => {
  it("takes the group with the highest factor, the first on a tie", () => {
    expect(primaryMuscleGroup(ex("Supino", [["triceps", 0.5], ["chest", 1]]))).toBe("chest");
    expect(primaryMuscleGroup(ex("Agachamento", [["legs", 1], ["glutes", 1], ["core", 1]]))).toBe("legs");
    expect(primaryMuscleGroup(ex("Corrida", []))).toBeNull();
  });
});

describe("a squat seeded legs, glutes, core at 1x (E2E: it filed under Core)", () => {
  // getExercises hands the groups over in seed order, so legs comes first.
  const squat = ex("Barbell Back Squat", [["legs", 1], ["glutes", 1], ["core", 1]]);
  const rows = (chip: PickerFilters["chip"]) => buildPickerRows([squat], { ...base, search: "squat", chip });

  it("is labelled Pernas", () => {
    expect(primaryGroupLabel(squat)).toBe("Pernas");
  });

  it("is found by the Pernas chip and not by the Core chip", () => {
    expect(rows("legs").count).toBe(1);
    expect(rows("core").count).toBe(0);
  });
});

describe("normalizeSearch", () => {
  it("ignores case and accents", () => {
    expect(normalizeSearch("  Tríceps Francês ")).toBe("triceps frances");
  });
});

describe("buildPickerRows", () => {
  const bench = ex("Supino reto", [["chest", 1], ["triceps", 0.5]]);
  const squat = ex("Agachamento", [["legs", 1], ["glutes", 1], ["core", 1]], { equipment: "barbell" });
  const curl = ex("Rosca direta", [["biceps", 1]], { equipment: "dumbbell" });
  const all = [bench, squat, curl];

  it("lists each exercise once, under its primary group, in app order", () => {
    const { rows, count } = buildPickerRows(all, base);
    expect(names(rows)).toEqual([
      "# Peito", "Supino reto",
      "# Bíceps", "Rosca direta",
      "# Pernas", "Agachamento",
    ]);
    expect(count).toBe(3);
  });

  it("filters by a group chip on the primary group only", () => {
    expect(names(buildPickerRows(all, { ...base, chip: "triceps" }).rows)).toEqual([]);
    expect(names(buildPickerRows(all, { ...base, chip: "chest" }).rows)).toEqual(["Supino reto"]);
  });

  it("combines group and equipment with AND, and search narrows both", () => {
    expect(names(buildPickerRows(all, { ...base, equipment: "dumbbell" }).rows)).toEqual([
      "# Bíceps", "Rosca direta",
    ]);
    expect(names(buildPickerRows(all, { ...base, chip: "chest", equipment: "dumbbell" }).rows)).toEqual([]);
    expect(buildPickerRows(all, { ...base, search: "AGACH", equipment: "barbell" }).count).toBe(1);
    expect(buildPickerRows(all, { ...base, search: "agach", equipment: "dumbbell" }).count).toBe(0);
  });

  it("shows recents in most-recent-first order without headers", () => {
    const { rows } = buildPickerRows(all, { ...base, chip: "recent", recentIds: [curl.id, bench.id] });
    expect(names(rows)).toEqual(["Rosca direta", "Supino reto"]);
  });

  it("search is flat and finds a variation whose parent does not match", () => {
    const parent = ex("Supino reto 2", [["chest", 1]]);
    const variation = ex("Barra guiada", [["chest", 1]], { parent_exercise_id: parent.id });
    const { rows, count } = buildPickerRows([parent, variation], { ...base, search: "guiada" });
    expect(names(rows)).toEqual(["Barra guiada"]);
    expect(count).toBe(1);
  });

  it("offers variations expanded under their root, adding the default one from the root row", () => {
    const root = ex("Remada", [["back", 1]]);
    const v1 = ex("Remada curvada", [["back", 1]], { parent_exercise_id: root.id });
    const v2 = ex("Remada cavalinho", [["back", 1]], { parent_exercise_id: root.id, is_default_variation: 1 });
    const collapsed = buildPickerRows([root, v1, v2], base).rows;
    expect(names(collapsed)).toEqual(["# Costas", "Remada"]);
    const row = collapsed[1];
    expect(row.kind === "exercise" && row.variationCount).toBe(2);
    expect(row.kind === "exercise" && row.target.id).toBe(v2.id);

    const open = buildPickerRows([root, v1, v2], { ...base, expandedRootIds: new Set([root.id]) });
    expect(names(open.rows)).toEqual(["# Costas", "Remada", "Remada", "Remada curvada", "Remada cavalinho"]);
    expect(open.count).toBe(1);
  });
});

describe("chips", () => {
  it("lists only groups and equipment that exist, in app order", () => {
    const list = [
      ex("A", [["legs", 1]], { equipment: "machine" }),
      ex("B", [["chest", 1]], { equipment: "barbell" }),
    ];
    expect(chipGroups(list)).toEqual(["chest", "legs"]);
    expect(equipmentChoices(list)).toEqual(["barbell", "machine"]);
  });
});

describe("exerciseMeta", () => {
  const bench = ex("Supino", [["chest", 1]]);

  it("joins group, equipment, variations and last use", () => {
    expect(
      exerciseMeta(bench, { variationCount: 2, lastUsedISO: "2026-12-23", todayISO: "2026-12-28" })
    ).toBe("Peito · Barra · 2 variações · há 5 dias");
  });

  it("leaves out the last use when the exercise was never used", () => {
    expect(exerciseMeta(bench, { todayISO: "2026-12-28" })).toBe("Peito · Barra");
  });

  it("names the modality for an endurance exercise and skips the equipment", () => {
    const run = ex("Corrida livre", [], { modality: "corrida", equipment: "bodyweight" });
    expect(exerciseMeta(run, { lastUsedISO: "2026-12-27", todayISO: "2026-12-28" })).toBe("Corrida · ontem");
  });
});

describe("resultsLabel", () => {
  it("pluralizes", () => {
    expect(resultsLabel(1)).toBe("1 resultado");
    expect(resultsLabel(2)).toBe("2 resultados");
  });
});

describe("showCreateOption", () => {
  it("offers Criar only for a search with no results", () => {
    expect(showCreateOption("supino", 0)).toBe(true);
    expect(showCreateOption("supino", 3)).toBe(false);
    expect(showCreateOption("", 0)).toBe(false);
    expect(showCreateOption("  ", 0)).toBe(false);
  });
});
