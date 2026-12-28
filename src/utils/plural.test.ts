import { pluralize } from "./plural";

describe("pluralize", () => {
  it("uses the singular for exactly one", () => {
    expect(pluralize(1, "sessão", "sessões")).toBe("1 sessão");
    expect(pluralize(1, "recorde", "recordes")).toBe("1 recorde");
  });

  it("uses the plural for zero and for many", () => {
    expect(pluralize(0, "sessão", "sessões")).toBe("0 sessões");
    expect(pluralize(2, "recorde", "recordes")).toBe("2 recordes");
  });
});
