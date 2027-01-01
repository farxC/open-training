import {
  countdownLabel,
  defaultDeviceName,
  estimateAnalysisCostUsd,
  filterModels,
  formatUsd,
  isCompletePairingCode,
  isLocalHttpHost,
  maskPairingCode,
  maskedKey,
  needsHttpsWarning,
  normalizeApiUrl,
  pairingCodeValue,
  priceLine,
  spokenKey,
  timeAgo,
  validDeviceName,
} from "./coachFormat";
import type { CoachModel } from "./types";

const model = (id: string, name: string, p: number, c: number): CoachModel => ({
  id,
  name,
  contextLength: 128000,
  promptPricePerMTok: p,
  completionPricePerMTok: c,
});

describe("normalizeApiUrl", () => {
  it("assumes https, trims and drops the trailing slash", () => {
    expect(normalizeApiUrl("  treino.meuservidor.com/ ")).toBe("https://treino.meuservidor.com");
    expect(normalizeApiUrl("http://192.168.0.5:8080///")).toBe("http://192.168.0.5:8080");
    expect(normalizeApiUrl("https://host/api/")).toBe("https://host/api");
  });
  it("rejects empty and non-http addresses", () => {
    expect(normalizeApiUrl("   ")).toBeNull();
    expect(normalizeApiUrl("ftp://host")).toBeNull();
  });
});

describe("plain http warning", () => {
  it("only local addresses are fine over http", () => {
    for (const u of ["http://localhost:8080", "http://127.0.0.1", "http://10.0.0.2", "http://192.168.1.9", "http://172.16.0.1", "http://172.31.9.9"]) {
      expect(isLocalHttpHost(u)).toBe(true);
      expect(needsHttpsWarning(u)).toBe(false);
    }
    expect(needsHttpsWarning("http://172.32.0.1")).toBe(true);
    expect(needsHttpsWarning("http://treino.example.com")).toBe(true);
    expect(needsHttpsWarning("https://treino.example.com")).toBe(false);
  });
});

describe("pairing code mask", () => {
  it("uppercases, adds the hyphen after 4 and caps at 8", () => {
    expect(maskPairingCode("abcd")).toBe("ABCD");
    expect(maskPairingCode("abcde")).toBe("ABCD-E");
    expect(maskPairingCode("abcd-efgh-extra")).toBe("ABCD-EFGH");
    expect(maskPairingCode(" ab cd_ef gh ")).toBe("ABCD-EFGH");
  });
  it("sends 8 characters without the hyphen", () => {
    expect(pairingCodeValue("ABCD-EFGH")).toBe("ABCDEFGH");
    expect(isCompletePairingCode("ABCD-EFG")).toBe(false);
    expect(isCompletePairingCode("ABCD-EFGH")).toBe(true);
  });
});

describe("key masking", () => {
  it("never shows more than the last four characters", () => {
    expect(maskedKey("a1B2")).toBe("•••• a1B2");
    expect(maskedKey(null)).toBe("");
    expect(spokenKey("a1B2")).toBe("Chave do OpenRouter terminada em a, 1, B, 2");
  });
});

describe("device name", () => {
  it("defaults by platform and validates 3–40 characters", () => {
    expect(defaultDeviceName("android")).toBe("Android");
    expect(defaultDeviceName("ios")).toBe("iPhone");
    expect(defaultDeviceName("ios", true)).toBe("iPad");
    expect(defaultDeviceName("web")).toBe("Navegador");
    expect(validDeviceName("ab")).toBe(false);
    expect(validDeviceName("Android")).toBe(true);
    expect(validDeviceName("x".repeat(41))).toBe(false);
  });
});

describe("prices", () => {
  it("formats dollars in pt-BR", () => {
    expect(formatUsd(4.2)).toBe("US$ 4,20");
    expect(formatUsd(0.004)).toBe("US$ 0,004");
    expect(formatUsd(0.0001)).toBe("< US$ 0,001");
    expect(formatUsd(0)).toBe("US$ 0,00");
  });
  it("estimates one analysis from 12k in + 1.5k out tokens", () => {
    expect(estimateAnalysisCostUsd({ promptPricePerMTok: 1, completionPricePerMTok: 5 })).toBeCloseTo(0.0195, 6);
    expect(priceLine({ promptPricePerMTok: 0.15, completionPricePerMTok: 0.6 })).toBe(
      "US$ 0,15 / 1M entrada · US$ 0,60 / 1M saída"
    );
  });
  it("filters, searches and sorts models", () => {
    const list = [
      model("a/pricey", "Pricey", 5, 15),
      model("b/cheap", "Cheap", 0.15, 0.6),
      model("c/free", "Free one", 0, 0),
    ];
    expect(filterModels(list, { query: "", filter: "all", sort: "price" }).map((m) => m.id)).toEqual([
      "c/free",
      "b/cheap",
      "a/pricey",
    ]);
    expect(filterModels(list, { query: "", filter: "free", sort: "price" }).map((m) => m.id)).toEqual(["c/free"]);
    expect(filterModels(list, { query: "", filter: "cheap", sort: "name" }).map((m) => m.id)).toEqual(["b/cheap", "c/free"]);
    expect(filterModels(list, { query: "PRIC", filter: "all", sort: "name" }).map((m) => m.id)).toEqual(["a/pricey"]);
    expect(filterModels(list, { query: "zzz", filter: "all", sort: "name" })).toEqual([]);
  });
});

describe("time", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  it("relative labels", () => {
    expect(timeAgo("2027-01-01T11:59:40Z", now)).toBe("agora");
    expect(timeAgo("2027-01-01T11:55:00Z", now)).toBe("há 5 min");
    expect(timeAgo("2027-01-01T09:00:00Z", now)).toBe("há 3 h");
    expect(timeAgo("2026-12-30T12:00:00Z", now)).toBe("há 2 dias");
    expect(timeAgo(null, now)).toBe("nunca");
  });
  it("pairing code countdown", () => {
    expect(countdownLabel("2027-01-01T12:14:59Z", now)).toBe("14:59");
    expect(countdownLabel("2027-01-01T11:00:00Z", now)).toBe("0:00");
  });
});
