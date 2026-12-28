import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { progressLabel, progressSpoken } from "@/utils/sessionLogging";

interface Props {
  done: number;
  total: number;
  className?: string;
}

/** Thin green bar plus "8/18 séries". Green means done, never a record. */
export function SessionProgress({ done, total, className }: Props) {
  const ratio = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <View
      role="progressbar"
      aria-label={progressSpoken(done, total)}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      accessibilityValue={{ min: 0, max: total, now: done }}
      className={cn("flex-row items-center gap-3", className)}
    >
      <View className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <View
          className="h-2 rounded-full bg-accent-green"
          style={{ width: `${ratio * 100}%` }}
        />
      </View>
      <Text className="font-data text-xs text-ink-mute">
        {progressLabel(done, total)}
      </Text>
    </View>
  );
}
