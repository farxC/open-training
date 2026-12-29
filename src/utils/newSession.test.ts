import {
  dateChipA11yLabel,
  dateChipLabel,
  elapsedMinutes,
  exerciseCountLabel,
  groupsTitle,
  isSuggestionDone,
  programWeekLabel,
  repeatSubtitle,
  resumeA11yLabel,
  shortDate,
  suggestedEntries,
  suggestionDetail,
} from "./newSession";

describe("newSession", () => {
  it("formats dates for the chip", () => {
    expect(shortDate("2026-12-26")).toBe("26/12");
    expect(dateChipLabel("2026-12-28", "2026-12-28")).toBe("Hoje");
    expect(dateChipLabel("2026-12-26", "2026-12-28")).toBe("26/12");
    expect(dateChipA11yLabel("2026-12-28", "2026-12-28")).toBe("Data do treino: hoje. Alterar");
    expect(dateChipA11yLabel("2026-12-26", "2026-12-28")).toBe("Data do treino: 26/12. Alterar");
  });

  it("pluralizes exercises and joins groups", () => {
    expect(exerciseCountLabel(1)).toBe("1 exercício");
    expect(exerciseCountLabel(5)).toBe("5 exercícios");
    expect(groupsTitle(["Costas", "Bíceps", "Costas", "Core"])).toBe("Costas & Bíceps");
    expect(groupsTitle(["Peito"])).toBe("Peito");
    expect(groupsTitle([])).toBe("");
  });

  it("suggests workouts only, and none on a rest override", () => {
    const planned = [
      { id: 1, status: "workout" as const, unit: {} },
      { id: 2, status: "rest" as const, unit: null },
      { id: 3, status: "workout" as const, unit: null },
    ];
    expect(suggestedEntries(planned, null).map((p) => p.id)).toEqual([1]);
    expect(suggestedEntries(planned, "trained").map((p) => p.id)).toEqual([1]);
    expect(suggestedEntries(planned, "rest")).toEqual([]);
  });

  it("names the program week only inside the program", () => {
    const program = { name: "Bloco de força", total_weeks: 4 };
    expect(programWeekLabel(program, "2026-12-28", "2026-12-28")).toBe("semana 1 do Bloco de força");
    expect(programWeekLabel(program, "2026-12-28", "2027-01-05")).toBe("semana 2 do Bloco de força");
    expect(programWeekLabel(program, "2026-12-28", "2027-02-01")).toBeNull();
    expect(programWeekLabel(program, "2026-12-28", "2026-12-20")).toBeNull();
    expect(programWeekLabel(null, "2026-12-28", "2026-12-28")).toBeNull();
    expect(programWeekLabel(program, null, "2026-12-28")).toBeNull();
  });

  it("builds the suggestion and repeat lines", () => {
    expect(suggestionDetail(5, "semana 1 do Bloco de força")).toBe("5 exercícios · semana 1 do Bloco de força");
    expect(suggestionDetail(1, null)).toBe("1 exercício");
    expect(repeatSubtitle({ groups: "Costas & Bíceps", dateISO: "2026-12-26", exerciseCount: 6 })).toBe(
      "Costas & Bíceps · 26/12 · 6 exercícios",
    );
    expect(repeatSubtitle({ groups: "", dateISO: "2026-12-26", exerciseCount: 2 })).toBe("26/12 · 2 exercícios");
  });

  it("describes the running workout on the tab bar", () => {
    expect(elapsedMinutes(1421)).toBe(23);
    expect(elapsedMinutes(-5)).toBe(0);
    expect(resumeA11yLabel(1421)).toBe("Voltar ao treino em andamento, 23 minutos");
    expect(resumeA11yLabel(60)).toBe("Voltar ao treino em andamento, 1 minuto");
    expect(resumeA11yLabel(10)).toBe("Voltar ao treino em andamento, menos de 1 minuto");
    expect(resumeA11yLabel(null)).toBe("Voltar ao treino em andamento");
  });

  it("marks a suggestion done by day of the split, not by split", () => {
    const sessions = [{ date: "2026-12-28", unit_id: 2 }];
    expect(isSuggestionDone(sessions, "2026-12-28", 2)).toBe(true);
    expect(isSuggestionDone(sessions, "2026-12-28", 1)).toBe(false);
    expect(isSuggestionDone(sessions, "2026-12-27", 2)).toBe(false);
    expect(isSuggestionDone(sessions, "2026-12-28", null)).toBe(false);
  });
});
