import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { isCoachConnected, needsRepairing, subscribeCoach } from "@/api/connection";
import { flushOutbox } from "@/api/outbox";
import { getCoachCache, getOutboxItem, upsertCoachCache } from "@/db/queries";
import type { Analysis } from "@/api/types";

export const POLL_MS = 2000;
export const POLL_LIMIT_MS = 120_000;

export interface SessionAnalysisState {
  analysis: Analysis | null;
  /** Something was handed over but the server has no analysis yet (or it is still queued). */
  waiting: boolean;
  /** Delivery state of the session in the outbox. */
  delivery: { queued: boolean; dead: boolean; offline: boolean; error: string | null };
  needsRepair: boolean;
  /** Polling ran past 2 minutes without a result. */
  timedOut: boolean;
  /** The last request failed for lack of connection (cached data may be showing). */
  apiError: ApiError | null;
  loaded: boolean;
  refresh: () => void;
  retry: (id: string) => Promise<void>;
  sendNow: () => Promise<void>;
}

function fromCache(sessionUuid: string): Analysis | null {
  const row = getCoachCache("session", sessionUuid);
  if (!row || row.status === "sent") return null;
  try {
    const parsed = JSON.parse(row.json) as Partial<Analysis>;
    if (!parsed || !parsed.id) return null;
    return {
      kind: "session",
      stale: false,
      sessionUuid,
      exerciseUuid: null,
      model: null,
      createdAt: row.updated_at,
      finishedAt: null,
      error: null,
      ...parsed,
      status: (parsed.status ?? row.status) as Analysis["status"],
    } as Analysis;
  } catch {
    return null;
  }
}

function isWorking(a: Analysis | null): boolean {
  return !!a && (a.status === "queued" || a.status === "running");
}

/**
 * The analysis of one session, polled every 2 s while it is not ready (up to
 * 2 min) and only while the screen is focused. It falls back to the cache when
 * the API is unreachable and never calls the network without Coach connected.
 */
export function useSessionAnalysis(sessionUuid: string | null): SessionAnalysisState {
  const [analysis, setAnalysis] = useState<Analysis | null>(() => (sessionUuid ? fromCache(sessionUuid) : null));
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [tick, setTick] = useState(0);
  const startedAt = useRef(Date.now());
  const focused = useRef(false);
  const inflight = useRef(false);
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;

  const bump = useCallback(() => setTick((t) => t + 1), []);

  const load = useCallback(async () => {
    if (!sessionUuid || !isCoachConnected() || inflight.current) {
      setLoaded(true);
      return;
    }
    inflight.current = true;
    try {
      const fresh = await coach.sessionAnalysis(sessionUuid);
      setApiError(null);
      if (fresh) {
        setAnalysis(fresh);
        upsertCoachCache({
          id: fresh.id,
          session_uuid: sessionUuid,
          kind: "session",
          status: fresh.status,
          json: JSON.stringify(fresh),
          updated_at: new Date().toISOString(),
        });
      }
    } catch (e) {
      if (e instanceof ApiError) setApiError(e);
    } finally {
      inflight.current = false;
      setLoaded(true);
      bump();
    }
  }, [sessionUuid, bump]);

  const item = sessionUuid ? getOutboxItem("session", sessionUuid) : null;
  const pending = item?.status === "pending";

  // Poll while focused and something is still to arrive.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      startedAt.current = Date.now();
      setTimedOut(false);
      void load();
      const timer = setInterval(() => {
        const a = analysisRef.current;
        const queued = sessionUuid ? getOutboxItem("session", sessionUuid)?.status === "pending" : false;
        if (!(isWorking(a) || queued)) return;
        if (Date.now() - startedAt.current > POLL_LIMIT_MS) {
          setTimedOut(true);
          return;
        }
        void load();
      }, POLL_MS);
      return () => {
        focused.current = false;
        clearInterval(timer);
      };
    }, [load, sessionUuid])
  );

  // The outbox finishing a send moves the delivery state without a request.
  useEffect(
    () =>
      subscribeCoach(() => {
        // A finished send leaves the analysis id in the cache: pick it up and read the server.
        if (sessionUuid && !analysisRef.current) {
          const cached = fromCache(sessionUuid);
          if (cached) {
            setAnalysis(cached);
            void load();
          }
        }
        bump();
      }),
    [bump, load, sessionUuid]
  );

  const refresh = useCallback(() => {
    startedAt.current = Date.now();
    setTimedOut(false);
    void load();
  }, [load]);

  const retry = useCallback(
    async (id: string) => {
      try {
        await coach.retryAnalysis(id);
      } catch (e) {
        // 422 = already up to date: just read the current state.
        if (!(e instanceof ApiError)) throw e;
        if (e.code !== "validation_failed") setApiError(e);
      }
      refresh();
    },
    [refresh]
  );

  const sendNow = useCallback(async () => {
    await flushOutbox();
    bump();
    refresh();
  }, [bump, refresh]);

  void tick;
  const waiting = isWorking(analysis) || pending;
  return {
    analysis,
    waiting,
    delivery: {
      queued: pending,
      dead: item?.status === "dead",
      offline: pending && (item?.attempts ?? 0) > 0,
      error: item?.status === "dead" ? item.last_error : null,
    },
    needsRepair: needsRepairing(),
    timedOut,
    apiError,
    loaded,
    refresh,
    retry,
    sendNow,
  };
}
