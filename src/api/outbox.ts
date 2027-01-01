import { AppState } from "react-native";
import type { AppStateStatus } from "react-native";
import {
  countPendingOutbox,
  deleteOutbox,
  getMeta,
  getOutboxItem,
  listPendingOutbox,
  listUnsentCoachSessions,
  markCoachSessionsSent,
  markOutboxDead,
  nextOutboxAttemptAt,
  recordOutboxRetry,
  setMeta,
  upsertCoachCache,
  upsertOutbox,
} from "../db/queries";
import type { OutboxKind, OutboxRow } from "../db/queries";
import { api, ApiError, isTransientError } from "./client";
import { getConnection, isCoachConnected, notifyCoachChange, subscribeCoach } from "./connection";
import { buildBootstrapBody, buildCatalogBody, buildRoutineBody, buildSessionRequest, fingerprint } from "./payloads";
import type { SessionPostResponse } from "./types";

// Outbox: what the app owes the Coach API, sent in order and retried with
// backoff. Workout logging never waits for it. Payloads are built when an item
// is SENT (the outbox row only holds flags), so coalescing by (kind, entity_key)
// always sends the latest state and a deleted session simply drops out.

export const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000] as const;

export function backoffMs(attempts: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1];
}

const CATALOG_HASH = "coach.catalog_hash";
const ROUTINE_HASH = "coach.routine_hash";
const LAST_SYNC = "coach.last_sync";
const ALL = "all";

/** Lower tiers go first and block higher ones while they are not delivered. */
function tierOf(kind: OutboxKind): number {
  switch (kind) {
    case "bootstrap":
      return 0;
    case "decision":
      return 1; // before the routine PUT, which would expire the proposal it decides
    case "catalog":
    case "routine":
      return 2;
    case "session":
      return 3;
    default:
      return 4;
  }
}

export function enqueueBootstrap(now: Date = new Date()): void {
  upsertOutbox("bootstrap", ALL, "{}", now.toISOString());
}

/**
 * Tells the server what was decided about a proposal, then (for an acceptance or
 * an undo) that the routine changed. One row per decision: a later "reverted" never
 * replaces an "accepted" that was not delivered yet, they go out in order.
 */
export function enqueueDecision(
  proposalId: string,
  decision: "accepted" | "rejected" | "reverted",
  extra: { appliedSplitUuid?: string; createdExerciseUuids?: string[] },
  now: Date = new Date()
): void {
  if (!isCoachConnected()) return;
  const iso = now.toISOString();
  const body: { decision: string; appliedSplitUuid?: string; createdExerciseUuids?: string[] } = { decision: decision };
  if (extra.appliedSplitUuid) body.appliedSplitUuid = extra.appliedSplitUuid;
  if (extra.createdExerciseUuids?.length) body.createdExerciseUuids = extra.createdExerciseUuids;
  upsertOutbox("decision", `${proposalId}:${decision}`, JSON.stringify({ proposalId, ...body }), iso);
  if (decision !== "rejected") {
    upsertOutbox("catalog", ALL, "{}", iso);
    upsertOutbox("routine", ALL, "{}", iso);
  }
}

/** analyze is sticky while the item waits: a later edit never cancels a first analysis. */
export function enqueueSession(sessionUuid: string, opts: { analyze: boolean }, now: Date = new Date()): void {
  const existing = getOutboxItem("session", sessionUuid);
  let analyze = opts.analyze;
  if (existing && existing.status === "pending") {
    try {
      analyze = analyze || (JSON.parse(existing.payload_json) as { analyze?: boolean }).analyze === true;
    } catch {
      // Unreadable flags: keep the new one.
    }
  }
  upsertOutbox("session", sessionUuid, JSON.stringify({ analyze }), now.toISOString());
}

/**
 * Queues the catalog / routine when they differ from what the server last
 * received, and the finished strength sessions that were never handed over
 * (app closed during the check-in). Nothing to do while a bootstrap is waiting:
 * it carries all of it.
 */
export function syncCoachState(now: Date = new Date()): void {
  if (!isCoachConnected()) return;
  // A bootstrap that is waiting carries everything. A dead one (the server
  // rejected it) must not freeze the rest: sessions still go one by one.
  if (getOutboxItem("bootstrap", ALL)?.status === "pending") return;
  const iso = now.toISOString();
  // No baseline yet (the bootstrap never completed): it is what establishes it.
  const catalogSent = getMeta(CATALOG_HASH);
  const routineSent = getMeta(ROUTINE_HASH);
  if (catalogSent && fingerprint(buildCatalogBody()) !== catalogSent) upsertOutbox("catalog", ALL, "{}", iso);
  if (routineSent && fingerprint(buildRoutineBody()) !== routineSent) upsertOutbox("routine", ALL, "{}", iso);
  const since = getConnection()?.connectedAt;
  if (since) {
    // Without a baseline there is no bootstrap behind us, and "older" sessions
    // would be the whole history: only what just ended is picked up.
    const hasBaseline = !!catalogSent;
    for (const { uuid, recent } of listUnsentCoachSessions(since)) {
      if (recent) enqueueSession(uuid, { analyze: true }, now);
      else if (hasBaseline) enqueueSession(uuid, { analyze: false }, now);
    }
  }
}

async function sendItem(item: OutboxRow): Promise<void> {
  switch (item.kind) {
    case "bootstrap": {
      const body = buildBootstrapBody();
      await api.post("/v1/sync/bootstrap", body, { timeoutMs: 120_000 });
      // The history went along: remember it, so an edit is re-sent and nothing is queued twice.
      markCoachSessionsSent(
        body.sessions.filter((s) => s.modality === "musculacao" && s.uuid).map((s) => s.uuid),
        new Date().toISOString()
      );
      setMeta(CATALOG_HASH, fingerprint(buildCatalogBody()));
      setMeta(ROUTINE_HASH, fingerprint(buildRoutineBody()));
      return;
    }
    case "catalog": {
      const body = buildCatalogBody();
      await api.put("/v1/catalog", body);
      setMeta(CATALOG_HASH, fingerprint(body));
      return;
    }
    case "routine": {
      const body = buildRoutineBody();
      await api.put("/v1/routine", body);
      setMeta(ROUTINE_HASH, fingerprint(body));
      return;
    }
    case "session": {
      let analyze = false;
      try {
        analyze = (JSON.parse(item.payload_json) as { analyze?: boolean }).analyze === true;
      } catch {
        // Flags unreadable: send without triggering an analysis.
      }
      const body = buildSessionRequest(item.entity_key, analyze);
      if (!body) return; // deleted locally before it was sent
      const res = await api.post<SessionPostResponse>("/v1/sessions", body);
      // Remembers the hand-over (and the analysis, when there is one) so the
      // session card works offline and the session is never queued again.
      upsertCoachCache({
        id: res.analysis?.id ?? `sent:${item.entity_key}`,
        session_uuid: item.entity_key,
        kind: "session",
        status: res.analysis?.status ?? "sent",
        json: JSON.stringify(res.analysis ?? {}),
        updated_at: new Date().toISOString(),
      });
      return;
    }
    case "decision": {
      const { proposalId, ...body } = JSON.parse(item.payload_json) as { proposalId: string; decision: string };
      try {
        await api.post(`/v1/proposals/${encodeURIComponent(proposalId)}/decision`, body);
      } catch (e) {
        // The proposal is gone on the server, or it is no longer in a state that takes this
        // decision (it expired while the phone was offline): nothing left to tell.
        if (e instanceof ApiError && (e.code === "not_found" || e.code === "validation_failed")) return;
        throw e;
      }
      return;
    }
    default:
      return;
  }
}

export interface FlushResult {
  sent: number;
  failed: number;
  dead: number;
  /** When to try again, if anything is still waiting. */
  nextAttemptAt: string | null;
}

const EMPTY: FlushResult = { sent: 0, failed: 0, dead: 0, nextAttemptAt: null };
let inFlight: Promise<FlushResult> | null = null;

/** One pass over the queue. Concurrent calls share the same pass. */
export function flushOutbox(now: Date = new Date()): Promise<FlushResult> {
  if (!isCoachConnected()) return Promise.resolve(EMPTY);
  if (inFlight) return inFlight;
  inFlight = runFlush(now).finally(() => {
    inFlight = null;
    notifyCoachChange();
  });
  return inFlight;
}

async function runFlush(now: Date): Promise<FlushResult> {
  syncCoachState(now);
  const result: FlushResult = { sent: 0, failed: 0, dead: 0, nextAttemptAt: null };
  const nowIso = now.toISOString();
  let blockedTier = Infinity;
  const note = (iso: string) => {
    if (!result.nextAttemptAt || iso < result.nextAttemptAt) result.nextAttemptAt = iso;
  };

  for (const item of listPendingOutbox()) {
    const tier = tierOf(item.kind);
    if (tier > blockedTier) break; // an earlier kind is still owed
    if (item.next_attempt_at > nowIso) {
      blockedTier = Math.min(blockedTier, tier);
      note(item.next_attempt_at);
      continue;
    }
    try {
      await sendItem(item);
      deleteOutbox(item.id);
      result.sent++;
      setMeta(LAST_SYNC, nowIso);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError("network", e instanceof Error ? e.message : "Falha de rede.");
      if (err.code === "unauthorized") {
        // client.ts already disconnected; the queue stays for the next pairing.
        return result;
      }
      if (isTransientError(err)) {
        const attempts = item.attempts + 1;
        const wait = Math.max(backoffMs(attempts), err.retryAfterSec * 1000);
        const next = new Date(now.getTime() + wait).toISOString();
        recordOutboxRetry(item.id, attempts, next, err.message);
        result.failed++;
        blockedTier = Math.min(blockedTier, tier);
        note(next);
        // No network / timeout / throttled: further requests would fail the same way.
        if (err.code === "network" || err.code === "timeout" || err.code === "rate_limited") break;
      } else {
        // The server rejected the payload itself (4xx): retrying cannot help.
        markOutboxDead(item.id, err.message);
        result.dead++;
      }
    }
  }
  return result;
}

/** Enqueue a finished session and send right away, outside the backoff timer. */
export async function sendSessionNow(sessionUuid: string, opts: { analyze: boolean }): Promise<FlushResult> {
  if (!isCoachConnected()) return EMPTY;
  enqueueSession(sessionUuid, opts);
  return flushOutbox();
}

/**
 * Starts the triggers (foreground, backoff timer). Returns the stop function.
 * The timer follows the queue, not just this runner's own passes: a send made
 * by a screen (end of workout, pairing, edit) that fails also leaves a retry
 * time, and `flushOutbox` announces every pass through `subscribeCoach`.
 */
export function startOutboxRunner(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const reschedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (stopped || !isCoachConnected()) return;
    const next = nextOutboxAttemptAt();
    if (!next) return;
    timer = setTimeout(run, Math.max(1000, new Date(next).getTime() - Date.now()));
  };
  const run = () => {
    timer = null;
    if (stopped || !isCoachConnected()) return;
    flushOutbox().then(reschedule, () => undefined);
  };

  const onChange = (state: AppStateStatus) => {
    if (state === "active") run();
  };
  const sub = AppState.addEventListener("change", onChange);
  const unsubscribe = subscribeCoach(reschedule);
  run();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    sub.remove();
    unsubscribe();
  };
}

export { countPendingOutbox };
