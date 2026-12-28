import { EQUIPMENT_LABELS, EQUIPMENT_OPTIONS, TYPE_LABELS, TYPE_OPTIONS } from "./exerciseMeta";
import { MODALITY_CATEGORIES } from "./modalities";
import { MUSCLE_LABELS } from "./muscleGroups";

// The interface is in Portuguese; exercise names are the only English left.
const ENGLISH = [
  "Chest",
  "Back",
  "Traps",
  "Shoulders",
  "Legs",
  "Glutes",
  "Calves",
  "Core ",
  "Full Body",
  "Endurance",
  "Compound",
  "Isolation",
  "Barbell",
  "Machine",
  "Cable",
];

describe("pt-BR labels", () => {
  const all = [
    ...Object.values(MUSCLE_LABELS),
    ...Object.values(EQUIPMENT_LABELS),
    ...Object.values(TYPE_LABELS),
    ...MODALITY_CATEGORIES.map((category) => category.label),
  ];

  it("has a label for every equipment and type option", () => {
    for (const equipment of EQUIPMENT_OPTIONS) expect(EQUIPMENT_LABELS[equipment]).toBeTruthy();
    for (const type of TYPE_OPTIONS) expect(TYPE_LABELS[type]).toBeTruthy();
  });

  it("keeps English words out of muscle group, equipment, type and category labels", () => {
    for (const label of all) expect(ENGLISH).not.toContain(label);
  });

  it("names the muscle groups in Portuguese", () => {
    expect(MUSCLE_LABELS.chest).toBe("Peito");
    expect(MUSCLE_LABELS.glutes).toBe("Glúteos");
    expect(MUSCLE_LABELS.full_body).toBe("Corpo inteiro");
  });
});
