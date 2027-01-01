import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { POLL_LIMIT_MS, POLL_MS } from "@/hooks/useSessionAnalysis";
import type { Analysis } from "@/api/types";

export interface ExerciseExplanation {
  analysis: Analysis | null;
  /** An explanation was asked for and has not finished yet. */
  working: boolean;
  timedOut: boolean;
  /** The request itself failed (no connection, key missing, rate limit). */
  error: ApiError | null;
  loaded: boolean;
  ask: () => Promise<void>;
  retry: () => Promise<void>;
  reload: () => void;
}

const isWorking = (a: Analysis | null) => !!a && (a.status === "queued" || a.status === "running");

/** The latest "Explicar" answer of an exercise; polls every 2 s (up to 2 min) after it was requested. */
export function useExerciseExplanation(exerciseUuid: string, enabled: boolean): ExerciseExplanation {
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const startedAt = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const latest = await coach.latestExplanation(exerciseUuid);
      if (!alive.current) return null;
      setAnalysis(latest);
      return latest;
    } catch (e) {
      if (alive.current && e instanceof ApiError) setError(e);
      return null;
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, [exerciseUuid]);

  useEffect(() => {
    if (enabled) void load();
    else setLoaded(true);
  }, [enabled, load]);

  // Poll until the analysis that was asked for is no longer queued/running.
  useEffect(() => {
    if (!waitingFor && !isWorking(analysis)) return;
    if (!startedAt.current) startedAt.current = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt.current > POLL_LIMIT_MS) {
        setTimedOut(true);
        setWaitingFor(null);
        return;
      }
      void load().then((a) => {
        if (a && (waitingFor ? a.id === waitingFor : true) && !isWorking(a)) {
          setWaitingFor(null);
          startedAt.current = 0;
        }
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waitingFor, analysis, load]);

  const ask = useCallback(async () => {
    setError(null);
    setTimedOut(false);
    try {
      const res = await coach.explainExercise(exerciseUuid);
      startedAt.current = Date.now();
      setWaitingFor(res.analysisId);
      await load();
    } catch (e) {
      if (e instanceof ApiError) setError(e);
    }
  }, [exerciseUuid, load]);

  const retry = useCallback(async () => {
    if (!analysis) return ask();
    setError(null);
    try {
      await coach.retryAnalysis(analysis.id);
      startedAt.current = Date.now();
      setTimedOut(false);
      setWaitingFor(analysis.id);
      await load();
    } catch (e) {
      // 422: already up to date, just read the current state.
      if (e instanceof ApiError && e.code !== "validation_failed") setError(e);
      await load();
    }
  }, [analysis, ask, load]);

  return { analysis, working: !!waitingFor || isWorking(analysis), timedOut, error, loaded, ask, retry, reload: () => void load() };
}
