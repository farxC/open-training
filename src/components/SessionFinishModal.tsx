import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Easing, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { useDialogLayout } from "@/components/ui/dialogLayout";
import { Input } from "@/components/ui/input";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Text } from "@/components/ui/text";
import { useReduceMotion } from "@/hooks/useReduceMotion";
import { useTheme } from "@/theme";
import { readFinishDuration } from "@/utils/sessionDuration";
import { formatDecimal } from "@/utils/sessionLogging";
import {
  debutsLabel,
  formatFinishClock,
  formatThousands,
  nextFinishStep,
  parseFinishClock,
  recordLabel,
  recordsTitle,
  spokenDuration,
} from "@/utils/sessionSummary";

export interface FinishSummary {
  setCount: number;
  volumeKg: number;
  /** Total distance of a distance session; null for strength, which shows volume. */
  distanceKm: number | null;
  /** "PEITO & TRÍCEPS", empty when the session has no muscle groups. */
  groups: string;
  records: { name: string; weightKg: number; deltaKg: number }[];
  debutNames: string[];
}

interface SessionFinishModalProps {
  visible: boolean;
  /** 0 when the timer never ran: the field then starts empty and is required. */
  initialDurationSec: number;
  summary: FinishSummary;
  saving: boolean;
  error: string | null;
  /** "Voltar ao treino": closes without saving, nothing is lost. */
  onCancel: () => void;
  onConfirm: (durationSeconds: number) => void;
}

/** The Radix dialog props only exist on web; native ignores them. */
function webDialogProps(handlers: {
  onEscapeKeyDown: (e: Event) => void;
  onOpenAutoFocus: (e: Event) => void;
}): object {
  return Platform.OS === "web" ? handlers : {};
}

/**
 * "Concluir": the closing summary of a session (duration, volume, sets,
 * records) and the one field that is still needed, the duration. Escape, the
 * Android Back button and the scrim all mean "Voltar ao treino", except while
 * saving.
 */
export function SessionFinishModal(props: SessionFinishModalProps) {
  const { visible, onCancel, saving } = props;
  return (
    <Dialog open={visible} onOpenChange={(open) => !open && !saving && onCancel()}>
      <FinishContent {...props} />
    </Dialog>
  );
}

function FinishContent({
  visible,
  initialDurationSec,
  summary,
  saving,
  error,
  onCancel,
  onConfirm,
}: SessionFinishModalProps) {
  const { colors } = useTheme();
  const layout = useDialogLayout();
  const insets = useSafeAreaInsets();
  const desktop = layout.desktop;
  const saveRef = useRef<View>(null);
  const savingRef = useRef(saving);
  savingRef.current = saving;

  const [durationText, setDurationText] = useState(formatFinishClock(initialDurationSec));
  const [touched, setTouched] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const hasTimer = initialDurationSec > 0;
  const isDistance = summary.distanceKm != null;
  // Nothing was logged: no celebration and no group header, just the way out.
  const hasSets = summary.setCount > 0;

  useEffect(() => {
    setDurationText(formatFinishClock(initialDurationSec));
  }, [initialDurationSec]);

  // The warning is a step of this same dialog, so a reopened Concluir starts on the form.
  useEffect(() => {
    if (!visible) setConfirmEmpty(false);
  }, [visible]);

  const { seconds, empty } = readFinishDuration(durationText, parseFinishClock);
  const showRequired = empty && touched;

  const save = () => onConfirm(seconds);

  // The button that was pressed unmounts when the step changes: keep the keyboard on the new one.
  useEffect(() => {
    if (confirmEmpty) saveRef.current?.focus();
  }, [confirmEmpty]);

  const handleSavePress = () => {
    const step = nextFinishStep(summary.setCount, confirmEmpty, empty);
    if (step === "warn-empty") {
      setConfirmEmpty(true);
    } else if (step === "need-duration") {
      // Back to the form, where the field explains what is missing.
      setConfirmEmpty(false);
      setTouched(true);
    } else {
      save();
    }
  };

  const handleEscape = useCallback((event: Event) => {
    if (savingRef.current) event.preventDefault();
  }, []);

  const handleOpenAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    saveRef.current?.focus();
  }, []);

  const kpiSpoken = [
    empty ? "Duração não informada" : `Duração ${spokenDuration(seconds)}`,
    summary.distanceKm != null
      ? `${formatDecimal(summary.distanceKm) || "0"} km`
      : `${formatThousands(summary.volumeKg)} kg de volume`,
    ...(isDistance ? [] : [`${summary.setCount} ${summary.setCount === 1 ? "série" : "séries"}`]),
  ].join(", ");

  const recordCount = summary.records.length;
  const kpis: { value: string; label: string }[] = [
    { value: empty ? "—" : formatFinishClock(seconds), label: "Duração" },
    summary.distanceKm != null
      ? { value: formatDecimal(summary.distanceKm) || "—", label: "km" }
      : { value: formatThousands(summary.volumeKg), label: "kg de volume" },
    // A distance session is one effort, not a count of sets.
    ...(isDistance
      ? []
      : [{ value: String(summary.setCount), label: summary.setCount === 1 ? "Série" : "Séries" }]),
  ];

  return (
    <>
      <SheetDialogContent
        desktopMaxWidth={480}
        aria-describedby={undefined}
        {...webDialogProps({ onEscapeKeyDown: handleEscape, onOpenAutoFocus: handleOpenAutoFocus })}
      >
        <ScrollView
          style={{ flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 24, paddingBottom: 24 + (desktop ? 0 : insets.bottom) }}
        >
          {confirmEmpty ? (
            <>
              <DialogTitle className="font-display text-[28px] leading-9 tracking-tight">
                Salvar treino sem séries?
              </DialogTitle>
              <Text className="mt-2 text-base text-ink-mute">Nenhuma série foi marcada.</Text>
              {error && (
                <Text role="alert" className="mt-4 text-sm text-accent-red">
                  {error}
                </Text>
              )}
              <View className={desktop ? "mt-6 flex-row justify-end gap-3" : "mt-6 flex-col gap-2"}>
                <Button
                  variant="ghost"
                  disabled={saving}
                  onPress={onCancel}
                  className={desktop ? "" : "h-11 w-full"}
                >
                  <Text>Voltar ao treino</Text>
                </Button>
                <Button
                  ref={saveRef}
                  disabled={saving}
                  onPress={handleSavePress}
                  className={desktop ? "min-w-[140px]" : "h-11 w-full"}
                >
                  {saving && <ActivityIndicator size={16} color={colors["brand-ink"]} />}
                  <Text>{saving ? "Salvando…" : "Salvar mesmo assim"}</Text>
                </Button>
              </View>
            </>
          ) : (
            <>
              {hasSets && (
                <Text className="text-xs font-semibold uppercase tracking-widest text-ink-mute">
                  {summary.groups ? `Treino concluído · ${summary.groups}` : "Treino concluído"}
                </Text>
              )}
              <DialogTitle className="mt-1 font-display text-[28px] leading-9 tracking-tight">
                {hasSets ? "Bom treino!" : "Concluir treino"}
              </DialogTitle>

              <View
                accessible
                aria-label={kpiSpoken}
                accessibilityLabel={kpiSpoken}
                className="mt-5 flex-row gap-3"
              >
                {kpis.map((kpi) => (
                  <Card key={kpi.label} className="flex-1 items-center gap-0 rounded-2xl px-2 py-3 shadow-none">
                    <Text className="font-data text-[22px] leading-7 text-ink">{kpi.value}</Text>
                    <Text className="mt-0.5 text-xs text-ink-mute">{kpi.label}</Text>
                  </Card>
                ))}
              </View>

              {recordCount > 0 && (
                <View
                  role="group"
                  aria-label={recordsTitle(recordCount)}
                  accessibilityLabel={recordsTitle(recordCount)}
                  className="mt-4 gap-2 rounded-xl bg-gold-soft p-3"
                >
                  <RecordGlow />
                  <Text className="text-sm font-semibold text-gold-ink">
                    <Text className="text-sm font-semibold text-gold">★ </Text>
                    {recordsTitle(recordCount)}
                  </Text>
                  {summary.records.map((record) => (
                    <View key={record.name} className="flex-row items-baseline justify-between gap-3">
                      <Text className="flex-1 text-sm text-gold-ink" numberOfLines={1}>
                        {record.name}
                      </Text>
                      <Text className="font-data text-sm text-gold-ink">{recordLabel(record)}</Text>
                    </View>
                  ))}
                </View>
              )}

              {summary.debutNames.length > 0 && (
                <Text className="mt-3 text-sm text-ink-mute">{debutsLabel(summary.debutNames)}</Text>
              )}

              <View className="mt-5">
                <Text className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-ink-mute">
                  Duração
                </Text>
                <Input
                  value={durationText}
                  onChangeText={(text) => {
                    setDurationText(text);
                    setTouched(true);
                  }}
                  placeholder="mm:ss"
                  keyboardType="numbers-and-punctuation"
                  autoCorrect={false}
                  editable={!saving}
                  aria-label="Duração da sessão em minutos e segundos"
                  aria-invalid={showRequired}
                  className={`font-data text-center ${showRequired ? "border-accent-red" : ""}`}
                  onSubmitEditing={handleSavePress}
                  returnKeyType="done"
                />
                <Text className="mt-1.5 text-xs text-ink-mute">
                  {durationHint(isDistance, hasTimer)}
                </Text>
                {showRequired && (
                  <Text role="alert" className="mt-1 text-sm text-accent-red">
                    Informe a duração para salvar.
                  </Text>
                )}
              </View>

              {error && (
                <Text role="alert" className="mt-4 text-sm text-accent-red">
                  {error}
                </Text>
              )}

              <View className={desktop ? "mt-6 flex-row justify-end gap-3" : "mt-6 flex-col gap-2"}>
                <Button
              variant="ghost"
              disabled={saving}
              onPress={onCancel}
              className={desktop ? "" : "h-11 w-full"}
            >
                  <Text>Voltar ao treino</Text>
                </Button>
                <Button
                  ref={saveRef}
                  disabled={saving}
                  onPress={handleSavePress}
                  className={desktop ? "min-w-[140px]" : "h-11 w-full"}
                >
                  {saving && <ActivityIndicator size={16} color={colors["brand-ink"]} />}
                  <Text>{saving ? "Salvando…" : "Salvar treino"}</Text>
                </Button>
              </View>
            </>
          )}
        </ScrollView>
      </SheetDialogContent>
    </>
  );
}

/** The line under the duration field: where the number came from. */
function durationHint(isDistance: boolean, hasTimer: boolean): string {
  if (isDistance) {
    return hasTimer
      ? "Calculada pela distância e o ritmo. Ajuste se precisar."
      : "Sem duração informada na corrida. Digite em minutos e segundos.";
  }
  return hasTimer
    ? "Calculada pelo cronômetro. Ajuste se precisar."
    : "Sem cronômetro nesta sessão. Digite a duração em minutos e segundos.";
}

/**
 * A gold wash that fades out over 600 ms, once, when the records block appears.
 * With reduced motion there is none: the gold block is already the signal.
 */
function RecordGlow() {
  const reduceMotion = useReduceMotion();
  const opacity = useRef(new Animated.Value(reduceMotion ? 0 : 0.4)).current;

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(0);
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: 600,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [opacity, reduceMotion]);

  return (
    <Animated.View
      aria-hidden
      pointerEvents="none"
      className="absolute inset-0 rounded-xl bg-gold"
      style={{ opacity }}
    />
  );
}
