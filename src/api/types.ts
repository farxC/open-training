import type { CoachProposal, SplitProposal, SwapProposal } from "../coach/proposalTypes";
// Wire types of the Coach API (design §8). The app decides by `error.code`,
// never by HTTP status or message.

export type ApiErrorCode =
  | "bad_request"
  | "unauthorized"
  | "not_found"
  | "payload_too_large"
  | "rate_limited"
  | "pairing_invalid"
  | "validation_failed"
  | "needs_key"
  | "needs_model"
  | "openrouter_invalid_key"
  | "openrouter_insufficient_credits"
  | "openrouter_budget_exceeded"
  | "openrouter_rate_limited"
  | "openrouter_unavailable"
  | "openrouter_model_unavailable"
  | "stale_analysis"
  | "ai_invalid_output"
  | "internal"
  // Client-side only: nothing came back from the server.
  | "network"
  | "timeout"
  | "not_connected";

export interface HealthResponse {
  status: string;
  version: string;
  rulesVersion: string;
}

export interface PairResponse {
  deviceToken: string;
  deviceId: string;
  userId: string;
}

export interface CoachSettings {
  model: string | null;
  goal: "hipertrofia" | "forca" | "manutencao" | null;
  daysPerWeek: number | null;
  sessionMinutes: number | null;
  limitations: string | null;
  birthYear: number | null;
  trainingStartDate: string | null;
}

export interface OpenRouterKeyStatus {
  configured: boolean;
  last4: string | null;
  status: string | null;
  lastCheckedAt: string | null;
}

export interface OpenRouterKeyTest {
  limit: number | null;
  limitRemaining: number | null;
  usage: number;
  isFreeTier: boolean;
}

export interface CoachModel {
  id: string;
  name: string;
  contextLength: number;
  promptPricePerMTok: number;
  completionPricePerMTok: number;
}

export interface CoachDevice {
  id: string;
  name: string;
  platform: string;
  createdAt: string;
  lastSeenAt: string | null;
  current?: boolean;
}

export interface PairingCode {
  code: string;
  expiresAt: string;
}

/** What the app sends as the check-in (camelCase on the wire). */
export interface CheckinBody {
  sessionRpe: number | null;
  sleep: number | null;
  readiness: number | null;
  soreness: number | null;
  stress: number | null;
  painRegion: string | null;
  painText: string | null;
  notes: string | null;
}

export type AnalysisStatus = "queued" | "running" | "done" | "failed" | "needs_key" | "needs_model";

export interface DetectionEvidence {
  date: string;
  topLoad: number | null;
  repsAtTop: number | null;
  rirTop: number | null;
  failureSets: number;
  perf: number | null;
  e1rm: number | null;
  effort: number | null;
}

export interface ExerciseDetection {
  exerciseUuid: string;
  name: string;
  state: string;
  loadMode?: string;
  metricKind?: string;
  severity?: string;
  defaultAction?: string;
  window?: { from: string; to: string; exposures: number; configChanged: boolean; orderChanged: boolean };
  evidence?: DetectionEvidence[];
  deltas?: {
    perfPct: number | null;
    e1rmPct: number | null;
    topLoadKg: number | null;
    effort: number | null;
    rirTop: number | null;
  };
  effortSignals?: { failureRate: number | null; effortLogged: boolean; flags: string[] };
}

export interface Detection {
  rulesVersion: string;
  exercises: ExerciseDetection[];
}

export interface SessionAnalysisResponse {
  summary: string;
  exercises: {
    exerciseUuid: string;
    verdict: string;
    effortReading: { rirTop: number | null; nearFailure: boolean; failureSets: number; comment: string };
    comment: string;
    nextTarget: { sets: number; repsMin: number; repsMax: number; weightKg: number | null } | null;
    citedMetrics: string[];
  }[];
  alerts: { kind: string; message: string }[];
  suggestedActions: { kind: string; exerciseUuid: string | null; reason: string }[];
}

export interface ExplainResponse {
  exerciseUuid: string;
  likelyCauses: string[];
  actions: { title: string; detail: string; kind: string }[];
  citedMetrics: string[];
}

export interface Analysis {
  id: string;
  kind: "session" | "explain_exercise" | "propose_swap" | "propose_split";
  status: AnalysisStatus;
  stale: boolean;
  sessionUuid: string | null;
  exerciseUuid: string | null;
  model: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: { code: string; message: string } | null;
  response?: SessionAnalysisResponse | ExplainResponse | SwapProposal | SplitProposal | null;
  detection?: Detection | null;
  /** Proposals this analysis produced (propose_swap / propose_split). */
  proposals?: CoachProposal[];
  usage?: {
    promptTokens: number | null;
    completionTokens: number | null;
    costUsd: number | null;
    model: string | null;
    promptVersion: string | null;
    rulesVersion: number;
  } | null;
}

export interface AnalysesList {
  analyses: Analysis[];
  proposals?: CoachProposal[];
}

/** Light shape the session POST returns under `analysis`. */
export interface SessionPostAnalysis {
  id: string;
  status: AnalysisStatus;
  stale: boolean;
  detection?: Detection | null;
}

export interface SessionPostResponse {
  sessionUuid: string;
  analysis: SessionPostAnalysis | null;
}

export interface ExerciseStatus {
  exerciseUuid: string;
  name: string;
  state: string;
  lastDate: string | null;
  evidence?: DetectionEvidence[];
  deltas?: ExerciseDetection["deltas"];
  configChanged?: boolean;
  severity?: string;
  defaultAction?: string;
  flags?: string[];
}
