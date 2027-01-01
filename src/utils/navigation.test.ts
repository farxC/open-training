import { navSectionForPath, resolveActiveNav } from "./navigation";

describe("resolveActiveNav", () => {
  it("highlights the section of each main route", () => {
    expect(resolveActiveNav("/", null)).toBe("Histórico");
    expect(resolveActiveNav("/routine", null)).toBe("Rotina");
    expect(resolveActiveNav("/routine/abc", null)).toBe("Rotina");
    expect(resolveActiveNav("/routine/program/week/1", null)).toBe("Rotina");
    expect(resolveActiveNav("/profile", null)).toBe("Evolução");
  });

  it("highlights Ajustes for settings and the screens it opens", () => {
    expect(resolveActiveNav("/settings", null)).toBe("Ajustes");
    expect(resolveActiveNav("/import-fit", null)).toBe("Ajustes");
    expect(resolveActiveNav("/health-connect", null)).toBe("Ajustes");
  });

  it("keeps the origin section on exercise and session details", () => {
    expect(resolveActiveNav("/exercises/42", "Evolução")).toBe("Evolução");
    expect(resolveActiveNav("/exercises/42", "Histórico")).toBe("Histórico");
    expect(resolveActiveNav("/session/7", "Histórico")).toBe("Histórico");
    expect(resolveActiveNav("/session/7", "Rotina")).toBe("Rotina");
  });

  it("falls back to a default section on a deep link", () => {
    expect(resolveActiveNav("/exercises/42/variations", null)).toBe("Evolução");
    expect(resolveActiveNav("/session/7", null)).toBe("Histórico");
  });

  it("highlights nothing on the new session form or an unknown route", () => {
    expect(resolveActiveNav("/session/new", "Rotina")).toBeNull();
    expect(resolveActiveNav("/nao-existe", "Rotina")).toBeNull();
    expect(resolveActiveNav("/routines", null)).toBeNull();
  });

  it("marks details as inherited", () => {
    expect(navSectionForPath("/exercises/1")).toBe("inherit");
    expect(navSectionForPath("/session/9")).toBe("inherit");
  });

  it("places the Coach screens in their sections", () => {
    expect(resolveActiveNav("/coach", null)).toBe("Evolução");
    expect(resolveActiveNav("/coach/new-split", null)).toBe("Evolução");
    expect(resolveActiveNav("/coach/proposal/abc", null)).toBe("Evolução");
    expect(resolveActiveNav("/coach/connect", null)).toBe("Ajustes");
    expect(resolveActiveNav("/coach/settings", null)).toBe("Ajustes");
    expect(resolveActiveNav("/coach/sent-data", null)).toBe("Ajustes");
  });

  it("keeps the origin section on the Coach analysis screen", () => {
    expect(resolveActiveNav("/coach/analysis/session/x", "Rotina")).toBe("Rotina");
    expect(resolveActiveNav("/coach/analysis/session/x", null)).toBe("Histórico");
  });
});
