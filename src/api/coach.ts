import { Platform } from "react-native";
import { api, apiRequest } from "./client";
import { clearConnection, saveConnection } from "./connection";
import { enqueueBootstrap, flushOutbox } from "./outbox";
import { clearCoachCache, clearOutbox, deleteMeta, deleteMetaWithPrefix } from "../db/queries";
import { KEEP_META_PREFIX, type CoachProposal } from "../coach/proposalTypes";
import type {
  AnalysesList,
  Analysis,
  CoachDevice,
  CoachModel,
  CoachSettings,
  ExerciseStatus,
  HealthResponse,
  OpenRouterKeyStatus,
  OpenRouterKeyTest,
  PairResponse,
  PairingCode,
} from "./types";

// One function per endpoint the Coach screens use. Only the pairing calls take
// an explicit base URL (the server is not connected yet); everything else goes
// to the connected server with the device token.

export function devicePlatform(): "ios" | "android" | "web" {
  return Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web";
}

export const coach = {
  health: (baseUrl: string) => api.get<HealthResponse>("/v1/health", { baseUrl, auth: false }),

  getSettings: () => api.get<CoachSettings>("/v1/me/settings"),
  putSettings: (s: Partial<CoachSettings>) => api.put<CoachSettings>("/v1/me/settings", s),

  getKey: () => api.get<OpenRouterKeyStatus>("/v1/me/openrouter-key"),
  putKey: (key: string) => api.put<OpenRouterKeyStatus>("/v1/me/openrouter-key", { key }),
  deleteKey: () => api.del<void>("/v1/me/openrouter-key"),
  testKey: () => api.post<OpenRouterKeyTest>("/v1/me/openrouter-key/test"),
  models: () => api.get<CoachModel[]>("/v1/coach/models"),

  devices: () => api.get<CoachDevice[]>("/v1/devices"),
  revokeDevice: (id: string) => api.del<void>(`/v1/devices/${encodeURIComponent(id)}`),
  newPairingCode: () => api.post<PairingCode>("/v1/pairing-codes"),

  analyses: (query: string) => api.get<AnalysesList>(`/v1/analyses${query}`),
  retryAnalysis: (id: string) => api.post<Analysis>(`/v1/analyses/${encodeURIComponent(id)}/retry`),
  /** Newest analysis of a session, with response, detection and usage. */
  sessionAnalysis: async (sessionUuid: string): Promise<Analysis | null> => {
    const res = await api.get<AnalysesList>(`/v1/analyses?session=${encodeURIComponent(sessionUuid)}&kind=session&limit=1`);
    return res.analyses[0] ?? null;
  },
  exerciseStatuses: () => api.get<ExerciseStatus[]>("/v1/exercises/status"),
  exerciseStatus: (uuid: string) => api.get<ExerciseStatus>(`/v1/exercises/${encodeURIComponent(uuid)}/status`),
  explainExercise: (exerciseUuid: string) =>
    api.post<{ analysisId: string; status: string }>("/v1/coach/explain-exercise", { exerciseUuid }),
  latestExplanation: async (exerciseUuid: string): Promise<Analysis | null> => {
    const res = await api.get<AnalysesList>(
      `/v1/analyses?kind=explain_exercise&exercise=${encodeURIComponent(exerciseUuid)}&limit=1`
    );
    return res.analyses[0] ?? null;
  },
  proposeSwap: (input: { exerciseUuid: string; splitUuid: string; unitOrdinal: number; reason?: string }) =>
    api.post<{ analysisId: string; status: string }>("/v1/coach/propose-swap", input),
  proposeSplit: (input: { replaceSplitUuid?: string | null; reason?: string; keepExerciseUuids?: string[] }) =>
    api.post<{ analysisId: string; status: string }>("/v1/coach/propose-split", input),
  /** One analysis with its response, proposals and usage. */
  analysis: (id: string) => api.get<Analysis>(`/v1/analyses/${encodeURIComponent(id)}`),
  pendingProposals: async (): Promise<CoachProposal[]> =>
    (await api.get<{ proposals: CoachProposal[] }>("/v1/proposals?status=pending")).proposals,
  analysisContext: (id: string) => api.get<unknown>(`/v1/analyses/${encodeURIComponent(id)}/context`),
};

/**
 * Pairs this device and queues the history upload (bootstrap). The pairing code
 * is not kept anywhere; the token goes straight to the keystore.
 */
export async function connectToCoach(input: { url: string; code: string; deviceName: string }): Promise<void> {
  const res = await apiRequest<PairResponse>("POST", "/v1/pair", {
    baseUrl: input.url,
    auth: false,
    body: { code: input.code, deviceName: input.deviceName, platform: devicePlatform() },
  });
  await saveConnection(input.url, res.deviceId, res.deviceToken, new Date().toISOString());
  enqueueBootstrap();
  // Not awaited: the user keeps using the app while the history goes up.
  void flushOutbox();
}

/** Forgets everything Coach-related on this device. Workout data is never touched. */
export function wipeLocalCoachState(): void {
  clearOutbox();
  clearCoachCache();
  for (const key of ["coach.catalog_hash", "coach.routine_hash", "coach.connected_at", "coach.last_sync", "ui.evolucao_tab"]) {
    deleteMeta(key);
  }
  deleteMetaWithPrefix(KEEP_META_PREFIX);
}

/** Revokes this device on the server (best effort), then drops the local state. */
export async function disconnectCoach(opts: { flushFirst?: boolean } = {}): Promise<void> {
  if (opts.flushFirst) await flushOutbox();
  try {
    const devices = await coach.devices();
    const me = devices.find((d) => d.current);
    if (me) await coach.revokeDevice(me.id);
  } catch {
    // Offline or already revoked: disconnecting locally is what matters.
  }
  await clearConnection();
  wipeLocalCoachState();
}

/** DELETE /v1/me (everything of this user on the API), then the same local cleanup. */
export async function deleteCoachAccount(): Promise<void> {
  await api.del<void>("/v1/me");
  await clearConnection();
  wipeLocalCoachState();
}
