import { useCallback } from "react";
import { router, usePathname } from "expo-router";
import { useNewSessionSheet } from "@/context/NewSessionSheetContext";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { useElapsedSeconds } from "@/components/SessionTimer";
import { formatStopwatch } from "@/utils/sessionLogging";
import { resumeA11yLabel } from "@/utils/newSession";

/**
 * What the "+" of the tab bar and "Registrar treino" of the sidebar do: open
 * the new-session sheet, or go back to the workout already running.
 */
export function useRegisterWorkout() {
  const recorder = useSessionRecorder();
  const sheet = useNewSessionSheet();
  const pathname = usePathname();
  const inProgress = recorder.sessionId != null;
  const elapsedSec = useElapsedSeconds(inProgress ? recorder.startTime : null);

  const press = useCallback(() => {
    if (pathname === "/session/new") return;
    if (inProgress) router.push("/session/new");
    else sheet.open();
  }, [inProgress, pathname, sheet]);

  return {
    press,
    inProgress,
    /** "23:41", the running time, when a workout is in progress. */
    elapsedLabel: inProgress ? formatStopwatch(elapsedSec) : null,
    /** Running seconds, null when no workout is in progress or its timer has not started. */
    elapsedSec: inProgress && recorder.startTime ? elapsedSec : null,
    label: inProgress ? resumeA11yLabel(recorder.startTime ? elapsedSec : null) : "Registrar treino",
  };
}
