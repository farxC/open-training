import { useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  TextInput,
  View,
} from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useReduceMotion } from "@/hooks/useReduceMotion";
import { cn } from "@/lib/utils";
import {
  parseDecimal,
  sanitizeDecimal,
  setSummary,
} from "@/utils/sessionLogging";
import { useTheme } from "@/theme";

export type RowStatus = "pending" | "saving" | "done" | "error";

/** One line of the set table: what is on screen, saved or not. */
export interface RowDraft {
  key: string;
  /** Database id once the set is saved (✓); null while pending. */
  setId: number | null;
  weight: string;
  reps: string;
  rpe: string;
  rir: string;
  failure: boolean;
  /** Values came from the plan or the previous session; drawn muted until edited. */
  prefilled: boolean;
  status: RowStatus;
}

const focusRing = Platform.select({
  web: "outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
});

interface Props {
  draft: RowDraft;
  /** Coach's reserve hint ("~2") shown in the empty RIR field of a pending row. */
  rirPlaceholder?: string;
  /** Row position, 1-based. This is also the set number once checked. */
  number: number;
  exerciseName: string;
  previousText: string;
  showEffort: boolean;
  onChange: (patch: Partial<RowDraft>) => void;
  /** Persist edits of a saved row (blur or toggle). */
  onCommit: (patch?: Partial<RowDraft>) => void;
  onToggle: () => void;
}

/**
 * Nº · Anterior · kg · Reps · Feita. The ✓ is the only thing that saves a set:
 * a pending row lives on screen only, so a forgotten row never ends up in the
 * workout.
 */
export function SetRow({
  draft,
  rirPlaceholder,
  number,
  exerciseName,
  previousText,
  showEffort,
  onChange,
  onCommit,
  onToggle,
}: Props) {
  const { colors } = useTheme();
  const repsRef = useRef<TextInput>(null);
  const { status } = draft;
  const done = status === "done";
  const saving = status === "saving";
  const failed = status === "error";
  const repsValue = parseDecimal(draft.reps);
  const weightValue = parseDecimal(draft.weight);
  const canCheck = done || repsValue > 0;

  // The ✓ pops from 0.92 to 1 when a set becomes done. With reduced motion only
  // the color changes. The first render is not a check, so it does not pop.
  const reduceMotion = useReduceMotion();
  const checkScale = useRef(new Animated.Value(1)).current;
  const wasDone = useRef(done);
  useEffect(() => {
    if (done && !wasDone.current && !reduceMotion) {
      checkScale.setValue(0.92);
      Animated.timing(checkScale, {
        toValue: 1,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }).start();
    }
    wasDone.current = done;
  }, [done, reduceMotion, checkScale]);

  const inputClass = cn(
    "font-data h-11 min-w-0 flex-1 rounded-lg border px-2 text-center text-xl",
    done ? "border-transparent bg-transparent" : "border-input bg-card",
    done || !draft.prefilled ? "text-ink" : "text-ink-mute",
    done && "font-semibold",
    focusRing,
  );

  const rowLabel = `Série ${number} de ${exerciseName}`;
  const checkLabel = done
    ? `${rowLabel}, ${setSummary(weightValue, repsValue)}, feita. Tocar para desmarcar`
    : canCheck
      ? `${rowLabel}, ${setSummary(weightValue, repsValue)}, marcar como feita`
      : `${rowLabel}, marcar como feita. Informe as reps`;

  return (
    <View>
      <View
        className={cn(
          "min-h-[52px] flex-row items-center gap-2 rounded-xl px-2",
          done && "bg-accent-green-soft",
        )}
      >
        <Text
          className={cn(
            "font-data w-6 text-center text-sm",
            done ? "text-ink" : "text-ink-mute",
          )}
        >
          {number}
        </Text>
        <Text
          className="font-data w-[68px] text-center text-xs text-ink-mute"
          numberOfLines={1}
        >
          {previousText}
        </Text>
        <TextInput
          className={inputClass}
          aria-label={`Peso da série ${number}, kg`}
          value={draft.weight}
          placeholder="kg"
          placeholderTextColor={colors["ink-mute"]}
          keyboardType="decimal-pad"
          editable={!saving}
          selectTextOnFocus
          returnKeyType="next"
          blurOnSubmit={false}
          onChangeText={(raw) =>
            onChange({ weight: sanitizeDecimal(raw), prefilled: false })
          }
          onBlur={() => done && onCommit()}
          onSubmitEditing={() => repsRef.current?.focus()}
        />
        <TextInput
          ref={repsRef}
          className={inputClass}
          aria-label={`Repetições da série ${number}`}
          value={draft.reps}
          placeholder="reps"
          placeholderTextColor={colors["ink-mute"]}
          keyboardType="number-pad"
          editable={!saving}
          selectTextOnFocus
          returnKeyType="done"
          onChangeText={(raw) =>
            onChange({ reps: sanitizeDecimal(raw, 0), prefilled: false })
          }
          onBlur={() => done && onCommit()}
          onSubmitEditing={() => {
            if (!done && canCheck) onToggle();
          }}
        />
        <Animated.View style={{ transform: [{ scale: checkScale }] }}>
          <Pressable
            role="checkbox"
            aria-checked={done}
            aria-disabled={!canCheck}
            aria-label={checkLabel}
            disabled={!canCheck || saving}
            onPress={onToggle}
            className={cn(
              "h-11 w-11 items-center justify-center rounded-full border-2",
              done && "border-accent-green bg-accent-green",
              !done && !failed && "border-ink-mute bg-transparent",
              failed && "border-accent-red bg-transparent",
              !canCheck && "opacity-50",
            )}
          >
            {saving ? (
              <ActivityIndicator size={16} color={colors["ink-mute"]} />
            ) : done ? (
              <Icon name="check" size={22} className="text-surface-card" />
            ) : failed ? (
              <Icon
                name="exclamation-thick"
                size={20}
                className="text-accent-red"
              />
            ) : null}
          </Pressable>
        </Animated.View>
      </View>

      {!done && repsValue === 0 && draft.weight !== "" && (
        <Text className="ml-10 text-xs text-ink-mute">Informe as reps</Text>
      )}
      {failed && (
        <Text className="ml-10 mt-1 text-xs text-accent-red">
          Não deu para salvar a série {number}. Toque no ✓ para tentar de novo.
        </Text>
      )}

      {showEffort && (
        <View className="flex-row flex-wrap items-center gap-2 pb-2 pl-10 pr-2 pt-1">
          <Text className="text-xs text-ink-mute">RPE</Text>
          <TextInput
            className={cn(
              "font-data h-11 w-14 rounded-lg border border-input bg-card px-1 text-center text-sm text-ink",
              focusRing,
            )}
            aria-label={`RPE da série ${number}`}
            value={draft.rpe}
            placeholder="—"
            placeholderTextColor={colors["ink-mute"]}
            keyboardType="decimal-pad"
            editable={!saving}
            onChangeText={(raw) => onChange({ rpe: sanitizeDecimal(raw, 1) })}
            onBlur={() => done && onCommit()}
          />
          <Text className="text-xs text-ink-mute">RIR</Text>
          <TextInput
            className={cn(
              "font-data h-11 w-14 rounded-lg border border-input bg-card px-1 text-center text-sm text-ink",
              focusRing,
            )}
            aria-label={`RIR da série ${number}`}
            value={draft.rir}
            placeholder={!done && rirPlaceholder ? rirPlaceholder : "—"}
            placeholderTextColor={colors["ink-mute"]}
            keyboardType="number-pad"
            editable={!saving}
            onChangeText={(raw) => onChange({ rir: sanitizeDecimal(raw, 0) })}
            onBlur={() => done && onCommit()}
          />
          <Pressable
            role="checkbox"
            aria-checked={draft.failure}
            aria-label={`Falha na série ${number}`}
            onPress={() => {
              const failure = !draft.failure;
              onChange({ failure });
              if (done) onCommit({ failure });
            }}
            className={cn(
              "h-11 items-center justify-center rounded-lg border px-3",
              draft.failure
                ? "border-accent-red bg-accent-red-soft"
                : "border-input bg-card",
            )}
          >
            <Text
              className={cn(
                "text-xs font-semibold",
                draft.failure ? "text-accent-red-ink" : "text-ink-mute",
              )}
            >
              Falha
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
