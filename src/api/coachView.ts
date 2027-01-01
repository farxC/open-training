import type { Analysis, DetectionEvidence, ExerciseDetection, ExerciseStatus, SessionAnalysisResponse } from "./types";

// Pure display logic of the Coach screens (SPEC §0.2, §3, S4, S10): verdict
// badges, support lines, "Próxima vez" text and the status catalog. No React
// here, so it is unit-tested in the "app" jest project.

export type VerdictKey =
  | "progressing"
  | "consolidating"
  | "stalled"
  | "stalled_effort_rising"
  | "stalled_with_reserve"
  | "stalled_effort_unknown"
  | "regressing"
  | "insufficient_data";

export type BadgeTone = "green" | "neutral" | "amber" | "blue" | "red";

export interface VerdictMeta {
  label: string;
  icon: string;
  tone: BadgeTone;
  /** Position in the "attention order" of the Coach list (0 = most urgent). */
  attention: number;
}

export const VERDICTS: Record<VerdictKey, VerdictMeta> = {
  regressing: { label: "Regredindo", icon: "trending-down", tone: "red", attention: 0 },
  stalled_effort_rising: { label: "Esforço subindo", icon: "arrow-up-bold-circle-outline", tone: "amber", attention: 1 },
  stalled: { label: "Platô", icon: "pause-circle-outline", tone: "amber", attention: 2 },
  stalled_effort_unknown: { label: "Sem esforço registrado", icon: "help-circle-outline", tone: "neutral", attention: 3 },
  stalled_with_reserve: { label: "Com margem", icon: "arrow-up-circle-outline", tone: "blue", attention: 4 },
  consolidating: { label: "Consolidando", icon: "approximately-equal", tone: "neutral", attention: 5 },
  progressing: { label: "Progredindo", icon: "trending-up", tone: "green", attention: 6 },
  insufficient_data: { label: "Poucos dados", icon: "dots-horizontal-circle-outline", tone: "neutral", attention: 7 },
};

const FROM_AI_VERDICT: Record<string, VerdictKey> = {
  progredindo: "progressing",
  consolidando: "consolidating",
  estagnado: "stalled",
  estagnado_esforco: "stalled_effort_rising",
  estagnado_com_margem: "stalled_with_reserve",
  estagnado_sem_esforco_registrado: "stalled_effort_unknown",
  regredindo: "regressing",
  dados_insuficientes: "insufficient_data",
};

/** Accepts `detection.state` (Go) or the AI `verdict`; they are the same set. */
export function toVerdictKey(value: string | null | undefined): VerdictKey | null {
  if (!value) return null;
  if (value in VERDICTS) return value as VerdictKey;
  return FROM_AI_VERDICT[value] ?? null;
}

export const STALLED_KEYS: VerdictKey[] = ["stalled", "stalled_effort_rising", "stalled_with_reserve", "stalled_effort_unknown"];

export function isStalledKey(key: VerdictKey | null): boolean {
  return key != null && STALLED_KEYS.includes(key);
}

export type CoachFilter = "all" | "stalled" | "regressing" | "progressing";

export function matchesFilter(key: VerdictKey | null, filter: CoachFilter): boolean {
  if (filter === "all") return true;
  if (filter === "stalled") return isStalledKey(key);
  if (filter === "regressing") return key === "regressing";
  return key === "progressing";
}

/** Pt-BR number: comma decimal, at most `digits` places, no trailing ",0". */
export function ptNum(n: number, digits = 1): string {
  const s = n.toFixed(digits);
  const trimmed = digits > 0 ? s.replace(/\.?0+$/, "") : s;
  return trimmed.replace(".", ",");
}

function signedPct(n: number): string {
  const v = ptNum(Math.abs(n), 1);
  return `${n < 0 ? "−" : "+"}${v}%`;
}

const DAY_MS = 86_400_000;

function daysBetween(a: string, b: string): number {
  return Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY_MS));
}

function lastOf<T>(list: T[] | undefined): T | undefined {
  return list && list.length > 0 ? list[list.length - 1] : undefined;
}

/** "há 5 semanas" / "há 9 dias" between the first and last exposure. */
export function spanLabel(evidence: DetectionEvidence[] | undefined): string {
  if (!evidence || evidence.length < 2) return "";
  const days = daysBetween(evidence[0].date, evidence[evidence.length - 1].date);
  if (days < 14) return ` há ${days} dias`;
  const weeks = Math.round(days / 7);
  return ` há ${weeks} semanas`;
}

/** Support line under the badge (SPEC §0.2 table), built from the numbers only. */
export function supportLine(s: Pick<ExerciseStatus, "state" | "evidence" | "deltas">): string {
  const key = toVerdictKey(s.state);
  const last = lastOf(s.evidence);
  const n = s.evidence?.length ?? 0;
  switch (key) {
    case "progressing":
      return s.deltas?.e1rmPct != null ? `e1RM ${signedPct(s.deltas.e1rmPct)} em ${n} sessões` : "Carga ou reps subindo";
    case "consolidating":
      return n > 1 ? `Estável nas últimas ${n} sessões` : "Estável";
    case "stalled":
      return last?.topLoad != null && last.repsAtTop != null
        ? `${ptNum(last.topLoad, 2)} kg × ${last.repsAtTop}${spanLabel(s.evidence)}, perto da falha`
        : "Carga parada, perto da falha";
    case "stalled_effort_rising":
      return "Mesma carga, esforço subindo";
    case "stalled_with_reserve":
      return last?.rirTop != null ? `Carga parada, sobrando ~${ptNum(last.rirTop, 1)} reps` : "Carga parada, com reps sobrando";
    case "stalled_effort_unknown":
      return "Carga parada; registre RIR ou falha";
    case "regressing":
      return s.deltas?.e1rmPct != null ? `e1RM ${signedPct(s.deltas.e1rmPct)} nas últimas sessões` : "Desempenho caindo";
    case "insufficient_data":
      return `${Math.min(n, 3)} de 4 sessões necessárias`;
    default:
      return "";
  }
}

/** Last session day as "ontem", "ter", "29/12". */
export function dayLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - d.getTime()) / DAY_MS);
  if (diff === 0) return "hoje";
  if (diff === 1) return "ontem";
  if (diff > 1 && diff < 7) return ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][d.getDay()];
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Sort for the Coach list: attention order, then the most recent session first. */
export function sortByAttention<T extends { state: string; lastDate: string | null }>(rows: T[]): T[] {
  const rank = (s: string) => VERDICTS[toVerdictKey(s) ?? "insufficient_data"].attention;
  return [...rows].sort((a, b) => rank(a.state) - rank(b.state) || (b.lastDate ?? "").localeCompare(a.lastDate ?? ""));
}

export function countByFilter(rows: { state: string }[]): Record<CoachFilter, number> {
  const out: Record<CoachFilter, number> = { all: rows.length, stalled: 0, regressing: 0, progressing: 0 };
  for (const r of rows) {
    const k = toVerdictKey(r.state);
    if (isStalledKey(k)) out.stalled++;
    if (k === "regressing") out.regressing++;
    if (k === "progressing") out.progressing++;
  }
  return out;
}

/** Accessible label of a list row: numbers spelled out, state as text. */
export function rowSpokenLabel(s: Pick<ExerciseStatus, "name" | "state" | "evidence" | "deltas" | "lastDate">): string {
  const key = toVerdictKey(s.state);
  const label = key ? VERDICTS[key].label : "";
  const line = supportLine(s)
    .replace(/ kg × (\d+)/, " quilos por $1")
    .replace(/e1RM/g, "e1RM")
    .replace("−", "menos ")
    .replace("+", "mais ");
  const day = dayLabel(s.lastDate);
  return [s.name, label, line, day ? `última sessão ${day}` : ""].filter(Boolean).join(", ");
}

// ── Próxima vez ──────────────────────────────────────────────────────────

export interface NextTargetLike {
  sets: number;
  repsMin: number;
  repsMax: number;
  weightKg: number | null;
}

/** The reserve wording the app derives from the rules (the server's target has no RIR field). */
export const RESERVE_TEXT = "deixe ~2 na reserva";
export const SAME_LOAD_NOTE = "Mesma carga, mais reserva: é a primeira coisa a tentar num platô.";

export function nextTargetLine(t: NextTargetLike, withReserve: boolean): string {
  const reps = t.repsMin === t.repsMax ? `${t.repsMin}` : `${t.repsMin}–${t.repsMax}`;
  const parts = [`${t.sets} × ${reps}`];
  if (t.weightKg != null) parts.push(`${ptNum(t.weightKg, 2)} kg`);
  if (withReserve) parts.push(RESERVE_TEXT);
  return parts.join(" · ");
}

export function nextTargetSpoken(t: NextTargetLike, withReserve: boolean): string {
  const reps = t.repsMin === t.repsMax ? `${t.repsMin} repetições` : `${t.repsMin} a ${t.repsMax} repetições`;
  const parts = [`${t.sets} ${t.sets === 1 ? "série" : "séries"} de ${reps}`];
  if (t.weightKg != null) parts.push(`${ptNum(t.weightKg, 2)} quilos`);
  if (withReserve) parts.push("deixe cerca de 2 repetições na reserva");
  return `Alvo do Coach: ${parts.join(", ")}`;
}

/** The rules' default action asks for more reserve at the same load. */
export function wantsMoreReserve(d: Pick<ExerciseDetection, "defaultAction"> | undefined | null): boolean {
  return d?.defaultAction === "increase_reserve";
}

/** "Topo: 80 kg × 6 · 0 na reserva · 2 séries até a falha" from the rules' evidence. */
export function effortReadingLine(ev: DetectionEvidence | undefined): string {
  if (!ev || ev.topLoad == null) return "";
  const top = `Topo: ${ptNum(ev.topLoad, 2)} kg${ev.repsAtTop != null ? ` × ${ev.repsAtTop}` : ""}`;
  const rir = ev.rirTop == null ? "esforço não registrado" : `${ptNum(ev.rirTop, 1)} na reserva`;
  const fails = `${ev.failureSets} ${ev.failureSets === 1 ? "série" : "séries"} até a falha`;
  return `${top} · ${rir} · ${fails}`;
}

// ── Catálogo de estados (SPEC §3) ────────────────────────────────────────

export type NoticeAction =
  | "connect"
  | "repair"
  | "retry"
  | "send_now"
  | "add_key"
  | "choose_model"
  | "swap_key"
  | "swap_model"
  | "open_openrouter"
  | "reanalyze"
  | "refresh"
  | "details";

export interface NoticeSpec {
  id: string;
  tone: "neutral" | "amber" | "red" | "green";
  icon: string;
  title: string;
  text?: string;
  action?: { label: string; id: NoticeAction };
  secondary?: { label: string; id: NoticeAction };
  /** Announced by screen readers (ready, error, no key). */
  live?: boolean;
  /** Working states that keep polling. */
  working?: boolean;
}

export const OPENROUTER_CREDITS_URL = "https://openrouter.ai/settings/credits";

const ERRORS: Record<string, NoticeSpec> = {
  openrouter_insufficient_credits: {
    id: "no_credits", tone: "amber", icon: "credit-card-off-outline", title: "Sem créditos no OpenRouter",
    text: "Adicione créditos na sua conta do OpenRouter e tente de novo.",
    action: { label: "Tentar de novo", id: "retry" }, secondary: { label: "Abrir OpenRouter", id: "open_openrouter" }, live: true,
  },
  openrouter_budget_exceeded: {
    id: "budget", tone: "amber", icon: "gauge-full", title: "Limite da chave atingido",
    text: "A chave chegou ao limite de gasto definido no OpenRouter.",
    action: { label: "Tentar de novo", id: "retry" }, secondary: { label: "Trocar chave", id: "swap_key" }, live: true,
  },
  openrouter_rate_limited: {
    id: "busy", tone: "neutral", icon: "timer-sand", title: "OpenRouter ocupado",
    text: "O Coach tenta de novo sozinho em instantes.",
  },
  openrouter_unavailable: {
    id: "down", tone: "neutral", icon: "cloud-alert", title: "OpenRouter indisponível",
    text: "Tentamos de novo sozinhos (até 3 vezes).", action: { label: "Tentar agora", id: "retry" },
  },
  openrouter_model_unavailable: {
    id: "model_unavailable", tone: "amber", icon: "robot-confused-outline", title: "Modelo indisponível",
    text: "O modelo escolhido não está disponível para esta chave ou não aceita saída estruturada.",
    action: { label: "Escolher modelo", id: "choose_model" }, live: true,
  },
  stale_analysis: {
    id: "stale_failed", tone: "amber", icon: "refresh", title: "Os dados mudaram durante a análise",
    text: "A sessão foi alterada enquanto o Coach trabalhava. Reanalise para usar os dados novos.",
    action: { label: "Reanalisar", id: "reanalyze" }, live: true,
  },
  ai_invalid_output: {
    id: "bad_output", tone: "amber", icon: "code-braces", title: "A IA respondeu fora do formato",
    text: "Tente de novo ou escolha outro modelo.",
    action: { label: "Tentar de novo", id: "retry" }, secondary: { label: "Trocar modelo", id: "swap_model" }, live: true,
  },
};

/** The server's pt-BR sentence, unless it looks like a raw payload or an essay. */
function serverMessage(message: string | undefined): string | null {
  const m = message?.trim();
  return m && m.length <= 200 && !/^[{[]/.test(m) ? m : null;
}

/** Notice for the state of an analysis (S4.1/S4.2), or null when it is ready and current. */
export function analysisNotice(a: Pick<Analysis, "status" | "stale" | "error">, last4: string | null, elapsedMs = 0): NoticeSpec | null {
  if (a.status === "queued" || a.status === "running") {
    if (elapsedMs > 120_000) {
      return {
        id: "still", tone: "neutral", icon: "timer-sand", title: "Ainda analisando",
        text: "A análise continua no servidor. Volte daqui a pouco.", action: { label: "Atualizar", id: "refresh" },
      };
    }
    return { id: "analyzing", tone: "neutral", icon: "timer-sand", title: "Analisando…", text: "Costuma levar menos de 1 minuto. Pode sair da tela.", working: true };
  }
  if (a.status === "needs_key") {
    return {
      id: "needs_key", tone: "amber", icon: "key-outline", title: "Falta a chave do OpenRouter",
      text: "Os números já estão prontos. Com a chave, o Coach comenta a sessão.",
      action: { label: "Adicionar chave", id: "add_key" }, live: true,
    };
  }
  if (a.status === "needs_model") {
    return {
      id: "needs_model", tone: "amber", icon: "robot-outline", title: "Escolha um modelo",
      text: "A chave está salva. Falta só escolher qual modelo vai analisar.",
      action: { label: "Escolher modelo", id: "choose_model" }, live: true,
    };
  }
  if (a.status === "failed") {
    const code = a.error?.code ?? "internal";
    if (code === "openrouter_invalid_key") {
      return {
        id: "bad_key", tone: "red", icon: "key-remove", title: "Chave recusada",
        text: `O OpenRouter não aceitou a chave${last4 ? ` terminada em ${last4}` : ""}.`,
        action: { label: "Trocar chave", id: "swap_key" }, live: true,
      };
    }
    return (
      ERRORS[code] ?? {
        id: "internal", tone: "red", icon: "alert-circle-outline", title: "Algo deu errado no servidor",
        // The server's own message is already in pt-BR; the fixed text is the last resort.
        text: serverMessage(a.error?.message) ?? "Tente de novo. Se continuar, veja os logs da API.",
        action: { label: "Tentar de novo", id: "retry" }, live: true,
      }
    );
  }
  if (a.stale) {
    return {
      id: "stale", tone: "amber", icon: "refresh", title: "Análise desatualizada",
      text: "A sessão ou o check-in mudou depois da análise.", action: { label: "Reanalisar", id: "reanalyze" },
    };
  }
  return null;
}

export interface SendState {
  connected: boolean;
  needsRepair: boolean;
  /** An outbox item of this session was refused (dead). */
  dead: boolean;
  /** An outbox item of this session is waiting. */
  queued: boolean;
  /** The last attempt failed for lack of connection. */
  offline: boolean;
  /** A request is in flight right now. */
  sending: boolean;
}

/** Notices about delivery come first (SPEC S4.1 priority order). */
export function sendNotice(s: SendState): NoticeSpec | null {
  if (s.needsRepair) {
    return {
      id: "repair", tone: "red", icon: "link-variant-off", title: "Este aparelho foi desconectado",
      text: "O token não vale mais. Conecte de novo com um código novo.", action: { label: "Conectar de novo", id: "repair" }, live: true,
    };
  }
  if (s.dead) {
    return {
      id: "dead", tone: "red", icon: "alert-circle-outline", title: "Envio recusado pela API",
      text: "A sessão não foi aceita. Veja o motivo em Configurações do Coach.", action: { label: "Ver detalhes", id: "details" }, live: true,
    };
  }
  if (s.queued && s.offline) {
    return {
      id: "queued", tone: "neutral", icon: "cloud-upload-outline", title: "Na fila",
      text: "Sem conexão com a API. Enviamos sozinhos quando ela voltar.", action: { label: "Tentar agora", id: "send_now" },
    };
  }
  if (s.queued || s.sending) {
    return { id: "sending", tone: "neutral", icon: "cloud-upload-outline", title: "Enviando sessão…", working: true };
  }
  return null;
}

/** "Pelas regras: ⏸ 1 platô · ↗ 3 progredindo" counts, in attention order. */
export function ruleCounts(exercises: { state: string }[]): { key: VerdictKey; count: number }[] {
  const map = new Map<VerdictKey, number>();
  for (const e of exercises) {
    const k = toVerdictKey(e.state);
    if (k) map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => VERDICTS[a.key].attention - VERDICTS[b.key].attention);
}

export function nextTargetCount(r: SessionAnalysisResponse | null | undefined): number {
  return r?.exercises.filter((e) => e.nextTarget != null).length ?? 0;
}

/** Only AI answers of the last 21 days still count as a target (S10). */
export const TARGET_MAX_AGE_DAYS = 21;

export function isTargetFresh(createdAtIso: string, now: Date = new Date()): boolean {
  return now.getTime() - new Date(createdAtIso).getTime() <= TARGET_MAX_AGE_DAYS * DAY_MS;
}

export interface CoachTarget {
  target: NextTargetLike;
  /** The rules asked for more reserve at the same load: shows "~2" as the RIR hint. */
  reserve: boolean;
  createdAt: string;
}

/**
 * The newest fresh AI target of one exercise, from cached analyses (newest first).
 * Anything older than 21 days, or without a target for the exercise, is ignored.
 */
export function findCoachTarget(rows: { json: string }[], exerciseUuid: string, now: Date = new Date()): CoachTarget | null {
  for (const row of rows) {
    let a: Partial<Analysis>;
    try {
      a = JSON.parse(row.json) as Partial<Analysis>;
    } catch {
      continue;
    }
    const response = a.response as SessionAnalysisResponse | null | undefined;
    if (a.status !== "done" || !response || !Array.isArray(response.exercises) || !a.createdAt) continue;
    if (!isTargetFresh(a.createdAt, now)) continue;
    const verdict = response.exercises.find((e) => e.exerciseUuid === exerciseUuid);
    if (!verdict?.nextTarget) continue;
    const detection = a.detection?.exercises?.find((e) => e.exerciseUuid === exerciseUuid);
    return { target: verdict.nextTarget, reserve: wantsMoreReserve(detection), createdAt: a.createdAt };
  }
  return null;
}

/** "há 3 h": how old the cached data on screen is. */
export function agoLabel(iso: string, now: Date = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "há menos de 1 min";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  return `há ${Math.floor(h / 24)} d`;
}

/** Empty-filter and "everyone has few data" checks of the Coach list. */
export function allInsufficient(rows: { state: string }[]): boolean {
  return rows.length > 0 && rows.every((r) => r.state === "insufficient_data");
}

/** The explanation may be asked again without a confirmation only after 24 h or once the state changed. */
export function canExplainAgain(
  explanation: { createdAt: string; state: string | null } | null,
  currentState: string,
  now: Date = new Date()
): boolean {
  if (!explanation) return true;
  if (explanation.state && explanation.state !== currentState) return true;
  return now.getTime() - new Date(explanation.createdAt).getTime() >= DAY_MS;
}
