import type { CoachModel } from "./types";

// Pure helpers of the Coach screens (no database, no network): input masks,
// URL rules, price estimates and pt-BR formatting.

/** Tokens assumed for one session analysis (design §11/§14): context ceiling and max output. */
export const EST_PROMPT_TOKENS = 12_000;
export const EST_COMPLETION_TOKENS = 1_500;

/**
 * "  Treino.Example.com:8080/ " → "https://Treino.Example.com:8080". Without a
 * scheme https is assumed. Null when what is left is not an http(s) address.
 */
export function normalizeApiUrl(input: string): string | null {
  let text = input.trim().replace(/\s+/g, "");
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  text = text.replace(/\/+$/, "");
  try {
    const u = new URL(text);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
    if (u.pathname !== "/" && u.pathname !== "") return u.origin + u.pathname.replace(/\/+$/, "");
    return u.origin;
  } catch {
    return null;
  }
}

/** localhost, loopback and the private IPv4 ranges: where plain http is acceptable. */
export function isLocalHttpHost(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    if (h === "localhost" || h.endsWith(".local")) return true;
    if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
    const m = /^172\.(\d+)\./.exec(h);
    return !!m && Number(m[1]) >= 16 && Number(m[1]) <= 31;
  } catch {
    return false;
  }
}

/** True when the address is http and outside the local network. */
export function needsHttpsWarning(url: string): boolean {
  return url.startsWith("http://") && !isLocalHttpHost(url);
}

/** Uppercases, drops everything but letters/digits, caps at 8 and shows "ABCD-EFGH". */
export function maskPairingCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/** What the API receives: the 8 characters, no hyphen. */
export function pairingCodeValue(masked: string): string {
  return masked.replace(/-/g, "");
}

export function isCompletePairingCode(masked: string): boolean {
  return pairingCodeValue(masked).length === 8;
}

export function defaultDeviceName(platform: "ios" | "android" | "web", isTablet = false): string {
  if (platform === "android") return "Android";
  if (platform === "ios") return isTablet ? "iPad" : "iPhone";
  return "Navegador";
}

export function validDeviceName(name: string): boolean {
  const n = name.trim();
  return n.length >= 3 && n.length <= 40;
}

/** Only the last four characters of the OpenRouter key are ever shown. */
export function maskedKey(last4: string | null | undefined): string {
  return last4 ? `•••• ${last4}` : "";
}

export function spokenKey(last4: string | null | undefined): string {
  return last4 ? `Chave do OpenRouter terminada em ${last4.split("").join(", ")}` : "Sem chave do OpenRouter";
}

const nf = (n: number, digits: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "US$ 0,004", "US$ 4,20"; below a tenth of a cent "< US$ 0,001". */
export function formatUsd(n: number): string {
  if (n === 0) return "US$ 0,00";
  if (n < 0.001) return "< US$ 0,001";
  if (n < 0.01) return `US$ ${nf(n, 3)}`;
  return `US$ ${nf(n, 2)}`;
}

export function estimateAnalysisCostUsd(m: Pick<CoachModel, "promptPricePerMTok" | "completionPricePerMTok">): number {
  return (EST_PROMPT_TOKENS * m.promptPricePerMTok + EST_COMPLETION_TOKENS * m.completionPricePerMTok) / 1_000_000;
}

export function isFreeModel(m: Pick<CoachModel, "promptPricePerMTok" | "completionPricePerMTok">): boolean {
  return m.promptPricePerMTok === 0 && m.completionPricePerMTok === 0;
}

export function priceLine(m: Pick<CoachModel, "promptPricePerMTok" | "completionPricePerMTok">): string {
  return `${formatUsd(m.promptPricePerMTok)} / 1M entrada · ${formatUsd(m.completionPricePerMTok)} / 1M saída`;
}

export type ModelFilter = "all" | "free" | "cheap";
export type ModelSort = "price" | "name";

export function filterModels(
  models: CoachModel[],
  opts: { query: string; filter: ModelFilter; sort: ModelSort }
): CoachModel[] {
  const q = opts.query.trim().toLowerCase();
  const out = models.filter((m) => {
    if (q && !m.name.toLowerCase().includes(q) && !m.id.toLowerCase().includes(q)) return false;
    if (opts.filter === "free") return isFreeModel(m);
    if (opts.filter === "cheap") return m.promptPricePerMTok <= 1;
    return true;
  });
  return out.sort((a, b) =>
    opts.sort === "name"
      ? a.name.localeCompare(b.name, "pt-BR")
      : estimateAnalysisCostUsd(a) - estimateAnalysisCostUsd(b) || a.name.localeCompare(b.name, "pt-BR")
  );
}

/** "agora", "há 5 min", "há 3 h", "há 2 dias". */
export function timeAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "nunca";
  const sec = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return "agora";
  const min = Math.round(sec / 60);
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "há 1 dia" : `há ${d} dias`;
}

/** "30/12" from an ISO instant or date. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Short host label for the Ajustes card: "treino.meuservidor.com". */
export function hostLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Countdown "14:59" for the pairing code sheet. */
export function countdownLabel(expiresAt: string, now: Date = new Date()): string {
  const sec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now.getTime()) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
