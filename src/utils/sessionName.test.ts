import { sessionContextLine, sessionDisplayName } from "./sessionName";

const base = { name: null, unitLabel: null, groupLabels: [] as string[], splitName: null };

describe("sessionDisplayName (SPEC §2.2)", () => {
  it("free strength workout with no exercise yet is the modality", () => {
    const s = { ...base, modality: "musculacao" as const };
    expect(sessionDisplayName(s)).toBe("Musculação");
    expect(sessionContextLine(s)).toBe("Treino livre");
  });

  it("free strength workout is named by its first two groups, in order", () => {
    const chestTriceps = { ...base, modality: "musculacao" as const, groupLabels: ["Peito", "Tríceps", "Peito"] };
    expect(sessionDisplayName(chestTriceps)).toBe("Peito & Tríceps");
    expect(sessionContextLine(chestTriceps)).toBe("Musculação · treino livre");
    const three = { ...base, modality: "musculacao" as const, groupLabels: ["Peito", "Pernas", "Bíceps"] };
    expect(sessionDisplayName(three)).toBe("Peito & Pernas");
  });

  it("a split day wins over the groups", () => {
    const s = {
      ...base,
      modality: "musculacao" as const,
      unitLabel: "Dia A · Peito",
      splitName: "ABC",
      groupLabels: ["Peito", "Tríceps"],
    };
    expect(sessionDisplayName(s)).toBe("Dia A · Peito");
    expect(sessionContextLine(s)).toBe("Musculação · ABC");
  });

  it("the name the user gave wins over everything and is trimmed", () => {
    const s = {
      ...base,
      modality: "musculacao" as const,
      name: "  Treino da praia ",
      unitLabel: "Dia A · Peito",
      splitName: "ABC",
      groupLabels: ["Peito"],
    };
    expect(sessionDisplayName(s)).toBe("Treino da praia");
    expect(sessionContextLine(s)).toBe("Musculação · ABC");
  });

  it("a blank name does not count", () => {
    const s = { ...base, modality: "musculacao" as const, name: "   ", unitLabel: "Dia B" };
    expect(sessionDisplayName(s)).toBe("Dia B");
  });

  it("free run is just the modality; groups never apply to distance workouts", () => {
    const s = { ...base, modality: "corrida" as const, groupLabels: ["Corrida"] };
    expect(sessionDisplayName(s)).toBe("Corrida");
    expect(sessionContextLine(s)).toBe("Treino livre");
  });

  it("a named run of a split keeps the modality and the split in the line", () => {
    const s = { ...base, modality: "corrida" as const, unitLabel: "Longão", splitName: "Plano 10k" };
    expect(sessionDisplayName(s)).toBe("Longão");
    expect(sessionContextLine(s)).toBe("Corrida · Plano 10k");
  });

  it("the line never repeats the title", () => {
    const named = { ...base, modality: "musculacao" as const, name: "Musculação" };
    expect(sessionContextLine(named)).toBe("Treino livre");
  });
});
