import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  REST_DEFAULT_SEC,
  REST_DONE_VISIBLE_MS,
  clampRestSec,
  formatRestClock,
  restRemainingSec,
} from "@/utils/sessionLogging";

export type RestStatus = "idle" | "running" | "done";

export interface RestTimer {
  status: RestStatus;
  remainingSec: number;
  /** Message for the polite live region: only the two moments that matter. */
  announcement: string;
  start: (exerciseId: number) => void;
  adjust: (deltaSec: number) => void;
  skip: () => void;
}

/**
 * Optional rest between sets. Timestamp based (`endAt`), so a backgrounded app
 * or a throttled tab catches up on the next tick instead of drifting. It never
 * blocks anything: it only shows a bar. The length is remembered per exercise
 * for the rest of the session.
 */
export function useRestTimer(options?: { onDone?: () => void }): RestTimer {
  const onDoneRef = useRef(options?.onDone);
  onDoneRef.current = options?.onDone;

  const [status, setStatus] = useState<RestStatus>("idle");
  const [remainingSec, setRemainingSec] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const endAt = useRef(0);
  const durationSec = useRef(REST_DEFAULT_SEC);
  const exerciseId = useRef<number | null>(null);
  const perExercise = useRef(new Map<number, number>());
  const doneTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDoneTimeout = () => {
    if (doneTimeout.current) clearTimeout(doneTimeout.current);
    doneTimeout.current = null;
  };

  const finish = useCallback(() => {
    setStatus("done");
    setRemainingSec(0);
    setAnnouncement("Descanso concluído");
    onDoneRef.current?.();
    clearDoneTimeout();
    doneTimeout.current = setTimeout(() => {
      setStatus("idle");
      setAnnouncement("");
    }, REST_DONE_VISIBLE_MS);
  }, []);

  const tick = useCallback(() => {
    const left = restRemainingSec(endAt.current, Date.now());
    if (left <= 0) finish();
    else setRemainingSec(left);
  }, [finish]);

  useEffect(() => {
    if (status !== "running") return;
    const interval = setInterval(tick, 250);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") tick();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [status, tick]);

  useEffect(() => clearDoneTimeout, []);

  const start = useCallback((id: number) => {
    clearDoneTimeout();
    exerciseId.current = id;
    durationSec.current = perExercise.current.get(id) ?? REST_DEFAULT_SEC;
    endAt.current = Date.now() + durationSec.current * 1000;
    setRemainingSec(durationSec.current);
    setStatus("running");
    setAnnouncement(`Descanso de ${formatRestClock(durationSec.current)} iniciado`);
  }, []);

  const adjust = useCallback(
    (deltaSec: number) => {
      if (status !== "running") return;
      const next = clampRestSec(durationSec.current + deltaSec);
      endAt.current += (next - durationSec.current) * 1000;
      durationSec.current = next;
      if (exerciseId.current != null) perExercise.current.set(exerciseId.current, next);
      tick();
    },
    [status, tick],
  );

  const skip = useCallback(() => {
    clearDoneTimeout();
    setStatus("idle");
    setAnnouncement("");
  }, []);

  return { status, remainingSec, announcement, start, adjust, skip };
}
