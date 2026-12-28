import { useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { formatStopwatch, spokenStopwatch } from "@/utils/sessionLogging";

const KEEP_AWAKE_TAG = "session-timer";

/** Seconds since `startTime` (0 before it starts), ticking each second and
 *  catching up when the app returns to the foreground. Only reads the clock. */
export function useElapsedSeconds(startTime: Date | null): number {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!startTime) {
      setElapsedSec(0);
      return;
    }
    const compute = () =>
      setElapsedSec(
        Math.max(0, Math.floor((Date.now() - startTime.getTime()) / 1000)),
      );
    compute();
    const interval = setInterval(compute, 1000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") compute();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [startTime]);

  return elapsedSec;
}

/**
 * The session clock of the recording screen: `useElapsedSeconds` and, while it
 * runs, keeps the screen awake.
 */
export function useSessionClock(startTime: Date | null): number {
  const elapsedSec = useElapsedSeconds(startTime);

  useEffect(() => {
    if (!startTime) return;
    // Keeping the screen on is a nicety. On the web the Wake Lock request is
    // rejected whenever the browser refuses it (hidden tab, no permission, API
    // missing), and deactivating a lock that never activated throws too. Left
    // unhandled, either one opens the dev error panel, so both fail silently.
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [startTime]);

  return elapsedSec;
}

interface Props {
  running: boolean;
  elapsedSec: number;
  /** Starts the clock by hand while it has not started yet. */
  onStart: () => void;
}

/**
 * "● 23:41" once the clock runs; a muted "00:00" before that which starts the
 * clock when tapped. The seconds are not announced as they change (a role
 * `timer` is not a live region); the label gives the time when it is read.
 */
export function SessionTimerBadge({ running, elapsedSec, onStart }: Props) {
  const content = (
    <Badge variant="outline" className="h-8 gap-2 px-3">
      {running && <View className="h-2 w-2 rounded-full bg-accent-green" />}
      <Text
        className={cn(
          "font-data text-sm",
          running ? "text-ink" : "text-ink-mute",
        )}
      >
        {formatStopwatch(elapsedSec)}
      </Text>
    </Badge>
  );
  if (running) {
    return (
      <View
        role="timer"
        aria-label={`Tempo de treino ${spokenStopwatch(elapsedSec)}`}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      aria-label="Iniciar cronômetro"
      onPress={onStart}
      hitSlop={8}
    >
      {content}
    </Pressable>
  );
}
