import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { getCoachCache, upsertCoachCache } from "@/db/queries";
import type { ExerciseStatus } from "@/api/types";

const LIST_KEY = "all";

function readCache(): { rows: ExerciseStatus[]; at: string } | null {
  const row = getCoachCache("exercise_status", LIST_KEY);
  if (!row) return null;
  try {
    const rows = JSON.parse(row.json) as ExerciseStatus[];
    return Array.isArray(rows) ? { rows, at: row.updated_at } : null;
  } catch {
    return null;
  }
}

export interface ExerciseStatuses {
  rows: ExerciseStatus[];
  /** ISO time of the data on screen when it came from the cache (API unreachable). */
  cachedAt: string | null;
  loading: boolean;
  error: ApiError | null;
  /** The list has been read at least once (cache or API). */
  loaded: boolean;
  reload: () => void;
}

/** Status of every strength exercise: API when connected, last known list when it is not reachable. */
export function useExerciseStatuses(enabled: boolean): ExerciseStatuses {
  const [cache] = useState(readCache);
  const [rows, setRows] = useState<ExerciseStatus[]>(cache?.rows ?? []);
  const [cachedAt, setCachedAt] = useState<string | null>(cache?.at ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [loaded, setLoaded] = useState(!!cache);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(() => {
    if (!enabled) return;
    setLoading(true);
    coach
      .exerciseStatuses()
      .then((list) => {
        if (!alive.current) return;
        const at = new Date().toISOString();
        upsertCoachCache({
          id: `exercise_status:${LIST_KEY}`,
          session_uuid: LIST_KEY,
          kind: "exercise_status",
          status: "done",
          json: JSON.stringify(list),
          updated_at: at,
        });
        setRows(list);
        setCachedAt(null);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        setError(e instanceof ApiError ? e : new ApiError("internal", "Erro inesperado."));
        setCachedAt((prev) => prev ?? readCache()?.at ?? null);
      })
      .finally(() => {
        if (!alive.current) return;
        setLoading(false);
        setLoaded(true);
      });
  }, [enabled]);

  useFocusEffect(reload);
  return { rows, cachedAt: error ? (cachedAt ?? readCache()?.at ?? null) : null, loading, error, loaded, reload };
}

/** The status of one exercise from the last cached list (used while the API is unreachable). */
export function cachedExerciseStatus(exerciseUuid: string): ExerciseStatus | null {
  return readCache()?.rows.find((r) => r.exerciseUuid === exerciseUuid) ?? null;
}
