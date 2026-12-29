import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { RestTimer } from "@/hooks/useRestTimer";
import { cn } from "@/lib/utils";
import { REST_STEP_SEC, formatRestClock } from "@/utils/sessionLogging";

interface Props {
  rest: RestTimer;
  /** Desktop shows it as a block inside the side panel instead of a bar. */
  block?: boolean;
  className?: string;
}

/**
 * The optional rest after a set: remaining time, ±15 s and "Pular". It never
 * blocks the screen. When the time is up it says so for a moment, in green
 * (done, not a record).
 */
export function RestBar({ rest, block = false, className }: Props) {
  if (rest.status === "idle") return null;

  if (rest.status === "done") {
    return (
      <View
        className={cn(
          "min-h-14 flex-row items-center justify-center gap-2 bg-accent-green-soft px-4",
          block && "rounded-xl",
          className,
        )}
      >
        <Icon name="check-circle" size={20} className="text-accent-green" />
        <Text className="text-base font-semibold text-ink">
          Descanso concluído
        </Text>
      </View>
    );
  }

  return (
    <View
      className={cn(
        "min-h-14 flex-row items-center gap-1 border-t border-border bg-card px-4",
        block && "rounded-xl border",
        className,
      )}
    >
      <View className="mr-auto">
        <Text className="text-[11px] font-semibold uppercase tracking-widest text-ink-mute">
          Descanso
        </Text>
        <Text className="font-data text-[22px] leading-7 text-ink">
          {formatRestClock(rest.remainingSec)}
        </Text>
      </View>
      <Button
        variant="ghost"
        size="sm"
        className="h-11"
        aria-label={`Diminuir descanso em ${REST_STEP_SEC} segundos`}
        onPress={() => rest.adjust(-REST_STEP_SEC)}
      >
        <Text className="font-data">−{REST_STEP_SEC}s</Text>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-11"
        aria-label={`Aumentar descanso em ${REST_STEP_SEC} segundos`}
        onPress={() => rest.adjust(REST_STEP_SEC)}
      >
        <Text className="font-data">+{REST_STEP_SEC}s</Text>
      </Button>
      <Button variant="outline" size="sm" className="h-11" onPress={rest.skip}>
        <Text>Pular</Text>
      </Button>
    </View>
  );
}
