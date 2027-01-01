import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { isCoachConnected } from "@/api/connection";
import { getCoachCache, upsertCoachCache } from "@/db/queries";
import { POLL_LIMIT_MS, POLL_MS } from "@/hooks/useSessionAnalysis";
import type { Analysis } from "@/api/types";

export interface ProposalAnalysisState {
  analysis: Analysis | null;
  working: boolean;
  timedOut: boolean;
  /** The last request failed (no connection): cached data may be showing. */
  apiError: ApiError | null;
  loaded: boolean;
  reload: () => void;
  retry: () => Promise<void>;
}

const isWorking = (a: Analysis | null) => !!a && (a.status === "queued" || a.status === "running");

function fromCache(analysisId: string): Analysis | null {
  const row = getCoachCache("proposal", analysisId);
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.json) as Analysis;
    return parsed?.id ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * One proposal analysis (swap or split): polled every 2 s while it is working (up to 2 min).
 * A finished one is kept in the cache so the proposal still opens offline.
 */
export function useProposalAnalysis(analysisId: string): ProposalAnalysisState {
  const [analysis, setAnalysis] = useState<Analysis | null>(() => fromCache(analysisId));
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const startedAt = useRef(Date.now());
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;
  const alive = useRef(true);
  const inflight = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!isCoachConnected() || inflight.current) {
      setLoaded(true);
      return;
    }
    inflight.current = true;
    try {
      const fresh = await coach.analysis(analysisId);
      if (!alive.current) return;
      setApiError(null);
      setAnalysis(fresh);
      if (!isWorking(fresh)) {
        upsertCoachCache({
          id: `proposal:${analysisId}`,
          session_uuid: analysisId,
          kind: "proposal",
          status: fresh.status,
          json: JSON.stringify(fresh),
          updated_at: new Date().toISOString(),
        });
      }
    } catch (e) {
      if (alive.current && e instanceof ApiError) setApiError(e);
    } finally {
      inflight.current = false;
      if (alive.current) setLoaded(true);
    }
  }, [analysisId]);

  const reload = useCallback(() => {
    startedAt.current = Date.now();
    setTimedOut(false);
    void load();
  }, [load]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Poll while the analysis is not ready; the proposal status changes only through decisions, so stop afterwards.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!isWorking(analysisRef.current)) return;
      if (Date.now() - startedAt.current > POLL_LIMIT_MS) {
        setTimedOut(true);
        return;
      }
      void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const retry = useCallback(async () => {
    try {
      await coach.retryAnalysis(analysisId);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code !== "validation_failed") setApiError(e);
    }
    reload();
  }, [analysisId, reload]);

  return { analysis, working: isWorking(analysis), timedOut, apiError, loaded, reload, retry };
}
