import { useState, type ComponentProps } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useRoutine } from "@/hooks/useRoutine";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { MonthCalendar } from "@/components/MonthCalendar";
import { ExercisePickerModal } from "@/components/ExercisePickerModal";
import { SessionRecording } from "@/components/SessionRecording";
import { SessionFinishModal, type FinishSummary } from "@/components/SessionFinishModal";
import { ModalityCardGrid } from "@/components/ModalityCardGrid";
import {
  formatDistanceValue,
  formatEffort,
  isDistanceModality,
  modalityConfig,
} from "@/data/modalities";
import {
  getExercises,
  getSessionById,
  updateSession,
  getSessionPhotos,
  addSessionPhoto,
  removeSessionPhoto,
  getSetsBySession,
  getStrengthMaxBefore,
} from "@/db/queries";
import { notify } from "@/components/AppModal";
import { dateToISO, todayISO } from "@/utils/cycle";
import type {
  Exercise,
  Modality,
  RoutineSplit,
  RoutineUnit,
  RoutineUnitExercise,
  SessionPhoto,
} from "@/types";
import { useTheme } from "@/theme";
import type { ThemeColors } from "@/theme";
import { initialFinishDuration } from "@/utils/sessionDuration";
import { headerGroups, summarizeSession } from "@/utils/sessionSummary";
import { primaryGroupLabel } from "@/utils/exercisePicker";

type MciName = ComponentProps<typeof MaterialCommunityIcons>["name"];

/** A function of the palette, not a frozen object: a module constant would keep
 *  serving the light surface after a theme switch. */
const stepIconCircle = (colors: ThemeColors) => ({
  width: 60,
  height: 60,
  borderRadius: 30,
  backgroundColor: colors["surface-elevated"],
  alignItems: "center" as const,
  justifyContent: "center" as const,
  marginBottom: 16,
});

type Step =
  | "modality"
  | "splitChoice"
  | "resolvedDay"
  | "changeUnit"
  | "details";
const SPLIT_STEPS: Step[] = ["splitChoice", "resolvedDay", "details"];

function formatDatePill(dateISO: string): string {
  if (dateISO === todayISO()) return "Hoje";
  const d = new Date(dateISO + "T00:00:00");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function describeTarget(t: RoutineUnitExercise, modality: Modality): string {
  if (t.target_distance_km) {
    const effort = formatEffort(t.target_pace_sec, modality);
    return `${formatDistanceValue(t.target_distance_km, modality)}${effort ? ` · ${effort}` : ""}`;
  }
  if (!t.target_sets) return "—";
  const reps = t.target_reps_max
    ? `${t.target_reps}–${t.target_reps_max}`
    : `${t.target_reps}`;
  const weight = t.target_weight_kg ? ` @ ${t.target_weight_kg}kg` : "";
  return `${t.target_sets}×${reps} reps${weight}`;
}

const EMPTY_FINISH_SUMMARY: FinishSummary = {
  setCount: 0,
  volumeKg: 0,
  distanceKm: null,
  groups: "",
  records: [],
  debutNames: [],
};

export default function NewSessionScreen() {
  const { colors } = useTheme();
  const r = useRoutine();
  const recorder = useSessionRecorder();
  const params = useLocalSearchParams<{ splitId?: string }>();
  const initialSplit =
    recorder.sessionId == null
      ? r.splits.find((entry) => String(entry.id) === params.splitId)
      : undefined;
  const initialEntry = initialSplit
    ? r
        .scheduleForDate(todayISO())
        .planned.find((entry) => entry.split.id === initialSplit.id)
    : undefined;
  const initialTargets =
    initialSplit && initialEntry?.unit
      ? r.resolvedTargetsForUnit(initialEntry.unit, initialSplit, todayISO())
      : undefined;

  // A leftover session from a previous "New session" attempt that got dismissed
  // without hitting Cancelar/Descartar (e.g. modal swipe-down) stays alive in
  // SessionRecorderContext. Resume it directly instead of showing the modality
  // picker again and silently reusing its (possibly different) modality/data.
  const resumedSession =
    recorder.sessionId != null ? getSessionById(recorder.sessionId) : null;

  const [step, setStep] = useState<Step>(() =>
    recorder.sessionId != null
      ? "details"
      : initialSplit
        ? "resolvedDay"
        : "modality",
  );
  const [date, setDate] = useState(() => resumedSession?.date ?? todayISO());
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [dateModalMonth, setDateModalMonth] = useState(() => new Date());

  const [modality, setModality] = useState<Modality>(() =>
    recorder.sessionId != null
      ? recorder.modality
      : (initialSplit?.modality ?? "musculacao"),
  );
  const [splitId, setSplitId] = useState<number | null>(
    () => recorder.splitId ?? initialSplit?.id ?? null,
  );
  const [resolvedUnit, setResolvedUnit] = useState<RoutineUnit | null>(
    initialEntry?.unit ?? null,
  );
  const [resolvedStatus, setResolvedStatus] = useState<"workout" | "rest">(
    initialEntry?.status ?? "rest",
  );
  const [programWeekId, setProgramWeekId] = useState<number | null>(
    () => recorder.programWeekId ?? initialTargets?.programWeekId ?? null,
  );
  const [resolvedExercises, setResolvedExercises] = useState<
    RoutineUnitExercise[]
  >(initialTargets?.exercises ?? []);

  const [name, setName] = useState(() => resumedSession?.name ?? "");
  const [notes, setNotes] = useState(() => resumedSession?.notes ?? "");
  const [photos, setPhotos] = useState<SessionPhoto[]>(() =>
    recorder.sessionId != null ? getSessionPhotos(recorder.sessionId) : [],
  );
  const [pickerVisible, setPickerVisible] = useState(false);
  const [finishModalVisible, setFinishModalVisible] = useState(false);
  const [finishInitialDuration, setFinishInitialDuration] = useState(0);
  const [finishSummary, setFinishSummary] = useState<FinishSummary>(EMPTY_FINISH_SUMMARY);
  const [finishSaving, setFinishSaving] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const split =
    splitId != null ? (r.splits.find((s) => s.id === splitId) ?? null) : null;

  // The details step *is* the recording screen now — there's no separate page to hop
  // to just to add exercises. Reaching it lazily creates the live session (once) so
  // SetLogger/DistanceSessionForm below can log real sets immediately, exactly like /session/record used to.
  const goToDetails = (params: {
    modality: Modality;
    splitId: number | null;
    unitId: number | null;
    programWeekId: number | null;
    exercises: RoutineUnitExercise[];
  }) => {
    if (recorder.sessionId == null) {
      const modalityExercises = getExercises({ modality: params.modality });
      const exerciseById = new Map<number, Exercise>(
        modalityExercises.map((e) => [e.id, e]),
      );
      const items: { exercise: Exercise; targets?: RoutineUnitExercise }[] =
        params.exercises
          .map((t) => {
            const exercise = exerciseById.get(t.exercise_id);
            return exercise ? { exercise, targets: t } : null;
          })
          .filter(
            (x): x is { exercise: Exercise; targets: RoutineUnitExercise } =>
              x != null,
          );

      // Distance modalities have no exercise picker — the session just *is* the
      // activity — so seed it with the modality's auto-provisioned exercise when
      // the day didn't already resolve one. Matched by name so a modality with
      // extra custom exercises still lands on the canonical one.
      if (
        isDistanceModality(params.modality) &&
        items.length === 0 &&
        modalityExercises.length > 0
      ) {
        const defaultName = modalityConfig(params.modality).defaultExerciseName;
        const seeded =
          modalityExercises.find((e) => e.name === defaultName) ??
          modalityExercises[0];
        items.push({ exercise: seeded });
      }

      recorder.startResolvedSession({
        date,
        modality: params.modality,
        splitId: params.splitId,
        unitId: params.unitId,
        programWeekId: params.programWeekId,
        name: null,
        notes: null,
        photoUris: [],
        exercises: items,
      });
    }
    setStep("details");
  };

  const handleNameChange = (v: string) => {
    setName(v);
    if (recorder.sessionId != null)
      updateSession(recorder.sessionId, { name: v.trim() || null });
  };

  const handleAddPhoto = (uri: string) => {
    if (recorder.sessionId == null) return;
    addSessionPhoto(recorder.sessionId, uri);
    setPhotos(getSessionPhotos(recorder.sessionId));
  };

  const handleRemovePhoto = (id: number) => {
    removeSessionPhoto(id);
    if (recorder.sessionId != null)
      setPhotos(getSessionPhotos(recorder.sessionId));
  };

  const applyEntryForSplit = (targetSplit: RoutineSplit, forDate: string) => {
    const entry =
      r
        .scheduleForDate(forDate)
        .planned.find((p) => p.split.id === targetSplit.id) ?? null;
    if (entry?.unit) {
      const { exercises, programWeekId: pwId } = r.resolvedTargetsForUnit(
        entry.unit,
        targetSplit,
        forDate,
      );
      setResolvedUnit(entry.unit);
      setResolvedStatus("workout");
      setProgramWeekId(pwId);
      setResolvedExercises(exercises);
    } else {
      setResolvedUnit(null);
      setResolvedStatus("rest");
      setProgramWeekId(null);
      setResolvedExercises([]);
    }
  };

  const chooseModality = (m: Modality) => {
    setModality(m);
    const splitsForModality = r.splits.filter((s) => s.modality === m);
    if (splitsForModality.length === 0) {
      setSplitId(null);
      setResolvedUnit(null);
      setResolvedStatus("rest");
      setProgramWeekId(null);
      setResolvedExercises([]);
      goToDetails({
        modality: m,
        splitId: null,
        unitId: null,
        programWeekId: null,
        exercises: [],
      });
    } else {
      setStep("splitChoice");
    }
  };

  const chooseSplit = (s: RoutineSplit) => {
    setSplitId(s.id);
    applyEntryForSplit(s, date);
    setStep("resolvedDay");
  };

  const skipSplit = () => {
    setSplitId(null);
    setResolvedUnit(null);
    setResolvedStatus("rest");
    setProgramWeekId(null);
    setResolvedExercises([]);
    goToDetails({
      modality,
      splitId: null,
      unitId: null,
      programWeekId: null,
      exercises: [],
    });
  };

  const chooseUnitManually = (unit: RoutineUnit) => {
    if (!split) return;
    const { exercises, programWeekId: pwId } = r.resolvedTargetsForUnit(
      unit,
      split,
      date,
    );
    setResolvedUnit(unit);
    setResolvedStatus("workout");
    setProgramWeekId(pwId);
    setResolvedExercises(exercises);
    goToDetails({
      modality,
      splitId,
      unitId: unit.id,
      programWeekId: pwId,
      exercises,
    });
  };

  const skipUnit = () => {
    setResolvedUnit(null);
    setResolvedStatus("rest");
    setProgramWeekId(null);
    setResolvedExercises([]);
    goToDetails({
      modality,
      splitId,
      unitId: null,
      programWeekId: null,
      exercises: [],
    });
  };

  const confirmDate = (newDate: string) => {
    setDate(newDate);
    if (recorder.sessionId != null)
      updateSession(recorder.sessionId, { date: newDate });
    setDateModalVisible(false);
    if (split) applyEntryForSplit(split, newDate);
    if (step === "changeUnit" || step === "resolvedDay") setStep("resolvedDay");
  };

  const handleFinish = () => {
    if (recorder.selectedExercises.length === 0) {
      notify(
        "Nenhum exercício",
        "Adicione ao menos um exercício antes de concluir.",
      );
      return;
    }
    const elapsed = recorder.startTime
      ? Math.max(
          0,
          Math.round((Date.now() - recorder.startTime.getTime()) / 1000),
        )
      : 0;
    const isDistance = isDistanceModality(modality);
    const sets =
      recorder.sessionId != null ? getSetsBySession(recorder.sessionId) : [];
    setFinishInitialDuration(
      initialFinishDuration({
        isDistance,
        timerElapsedSec: elapsed,
        setDurationsSec: sets.map((set) => set.duration_sec),
      }),
    );
    const exerciseIds = recorder.selectedExercises.map((e) => e.id);
    const summary = summarizeSession(
      sets,
      recorder.sessionId != null && !isDistance
        ? getStrengthMaxBefore(recorder.sessionId, exerciseIds, modality)
        : new Map(),
    );
    const nameOf = (id: number) =>
      recorder.selectedExercises.find((e) => e.id === id)?.name ?? "";
    setFinishSummary({
      setCount: summary.setCount,
      volumeKg: summary.volumeKg,
      distanceKm: isDistance
        ? sets.reduce((total, set) => total + (set.distance_km ?? 0), 0)
        : null,
      groups: isDistance
        ? ""
        : headerGroups(recorder.selectedExercises.map(primaryGroupLabel)),
      records: summary.records.map((record) => ({
        name: nameOf(record.exerciseId),
        weightKg: record.weightKg,
        deltaKg: record.deltaKg,
      })),
      debutNames: summary.debutExerciseIds.map(nameOf),
    });
    setFinishError(null);
    setFinishSaving(false);
    setFinishModalVisible(true);
  };

  const handleConfirmFinish = (durationSeconds: number) => {
    setFinishSaving(true);
    setFinishError(null);
    // Let the "Salvando…" state paint before the synchronous write.
    setTimeout(() => {
      try {
        recorder.finishSession(durationSeconds, notes);
      } catch {
        setFinishSaving(false);
        setFinishError("Não foi possível salvar. Tente de novo.");
        return;
      }
      setFinishModalVisible(false);
      setFinishSaving(false);
      router.replace("/");
    }, 0);
  };

  const handleDiscard = () => {
    if (recorder.sessionId != null) recorder.discardSession();
    router.replace("/");
  };

  const goBack = () => {
    if (step === "modality") router.back();
    else if (step === "splitChoice") setStep("modality");
    else if (step === "resolvedDay") setStep("splitChoice");
    else if (step === "changeUnit") setStep("resolvedDay");
  };

  const stepTitle: Record<Exclude<Step, "details">, string> = {
    modality: "Nova sessão",
    splitChoice: "Escolher split",
    resolvedDay: formatDatePill(date),
    changeUnit: "Trocar dia",
  };

  const showIndicator = step !== "modality";
  const indicatorPosition = step === "changeUnit" ? "resolvedDay" : step;

  const sharedModals = (
    <>
      <ExercisePickerModal
        visible={pickerVisible}
        modality={modality}
        excludeExerciseIds={recorder.selectedExercises.map((e) => e.id)}
        onConfirm={(exs) => recorder.addExercisesToSession(exs)}
        onClose={() => setPickerVisible(false)}
      />

      <SessionFinishModal
        visible={finishModalVisible}
        initialDurationSec={finishInitialDuration}
        summary={finishSummary}
        saving={finishSaving}
        error={finishError}
        onCancel={() => setFinishModalVisible(false)}
        onConfirm={handleConfirmFinish}
      />

      <Modal
        visible={dateModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDateModalVisible(false)}
      >
        <SafeAreaView className="flex-1 bg-surface">
          <View className="flex-row items-center px-4 py-3">
            <Text
              className="text-ink font-display font-semibold text-2xl flex-1"
              style={{ letterSpacing: -0.4 }}
            >
              Data da sessão
            </Text>
            <TouchableOpacity accessibilityRole="button" onPress={() => setDateModalVisible(false)}>
              <Text className="font-sans text-ink-soft text-base">
                Cancelar
              </Text>
            </TouchableOpacity>
          </View>
          <View className="px-4">
            <MonthCalendar
              monthDate={dateModalMonth}
              onMonthChange={setDateModalMonth}
              selectedDate={date}
              onSelectDate={confirmDate}
            />
            <TouchableOpacity accessibilityRole="button"
              className="mt-4 py-3 rounded-xl items-center bg-brand-500"
              onPress={() => confirmDate(dateToISO(new Date()))}
            >
              <Text className="font-sans text-brand-ink text-sm font-semibold">
                Usar hoje
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );

  if (step === "details") {
    return (
      <View className="flex-1 bg-surface">
        <SessionRecording
          modality={modality}
          date={date}
          split={split}
          unit={resolvedUnit}
          name={name}
          onNameChange={handleNameChange}
          notes={notes}
          onNotesChange={setNotes}
          photos={photos}
          onAddPhoto={handleAddPhoto}
          onRemovePhoto={handleRemovePhoto}
          onChangeDate={() => setDateModalVisible(true)}
          onOpenPicker={() => setPickerVisible(true)}
          onDiscard={handleDiscard}
          onFinish={handleFinish}
        />
        {sharedModals}
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-surface">
      <View
        style={{ flex: 1, width: "100%", maxWidth: 880, alignSelf: "center" }}
      >
        <View className="flex-row items-center px-4 py-3" style={{ gap: 8 }}>
          <Text
            className="text-ink font-display font-semibold text-2xl flex-1"
            style={{ letterSpacing: -0.4 }}
          >
            {stepTitle[step]}
          </Text>
          {step !== "modality" && (
            <TouchableOpacity accessibilityRole="button"
              className="px-2.5 py-1.5 rounded-full flex-row items-center"
              style={{ backgroundColor: colors["surface-elevated"], gap: 4 }}
              onPress={() => setDateModalVisible(true)}
            >
              <MaterialCommunityIcons
                name="calendar-blank-outline"
                size={14}
                color={colors["ink-soft"]}
              />
              <Text className="font-sans text-ink-soft text-xs font-medium">
                {formatDatePill(date)}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity accessibilityRole="button" onPress={goBack}>
            <Text className="font-sans text-ink-soft text-base">
              {step === "modality" ? "Cancelar" : "Voltar"}
            </Text>
          </TouchableOpacity>
        </View>

        {showIndicator && (
          <View className="flex-row px-4 mb-1" style={{ gap: 6 }}>
            {SPLIT_STEPS.map((s, i) => (
              <View
                key={s}
                style={{
                  flex: 1,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor:
                    i <= SPLIT_STEPS.indexOf(indicatorPosition)
                      ? colors["ink"]
                      : colors["surface-border"],
                }}
              />
            ))}
          </View>
        )}

        <KeyboardAvoidingView
          className="flex-1"
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {step === "modality" && (
              <>
                <Text
                  className="font-sans text-ink-mute text-xs mb-2"
                  style={{ letterSpacing: 1, fontWeight: "700" }}
                >
                  MODALIDADE
                </Text>
                <ModalityCardGrid onSelect={chooseModality} />
              </>
            )}

            {step === "splitChoice" && (
              <>
                <Text
                  className="font-sans text-ink-mute text-xs mb-2"
                  style={{ letterSpacing: 1, fontWeight: "700" }}
                >
                  SPLIT
                </Text>
                <View style={{ gap: 10 }}>
                  {r.splits
                    .filter((s) => s.modality === modality)
                    .map((s) => (
                      <SplitOption
                        key={s.id}
                        icon={modalityConfig(s.modality).icon as MciName}
                        label={s.name}
                        description={
                          s.mode === "cyclic" ? "Cíclico" : "Semanal"
                        }
                        onPress={() => chooseSplit(s)}
                      />
                    ))}
                </View>
                <TouchableOpacity accessibilityRole="button"
                  className="mt-4 py-3 rounded-xl items-center"
                  style={{
                    borderWidth: 1,
                    borderColor: colors["surface-border"],
                    borderStyle: "dashed",
                  }}
                  onPress={skipSplit}
                >
                  <Text className="font-sans text-ink text-sm font-medium">
                    Sessão livre, sem split
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {step === "resolvedDay" && split && (
              <View style={{ alignItems: "center" }}>
                {resolvedStatus === "workout" && resolvedUnit ? (
                  <>
                    <View
                      className="flex-row items-center self-center px-2.5 py-1 rounded-full mb-4"
                      style={{ backgroundColor: colors["accent-green-soft"], gap: 5 }}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: colors["accent-green"],
                        }}
                      />
                      <Text
                        className="font-sans"
                        style={{
                          color: colors["accent-green"],
                          fontSize: 12,
                          fontWeight: "700",
                        }}
                      >
                        {formatDatePill(date) === "Hoje"
                          ? "Hoje"
                          : formatDatePill(date)}
                      </Text>
                    </View>
                    <Text
                      className="text-ink font-display font-semibold text-xl mb-2"
                      style={{ textAlign: "center" }}
                    >
                      {resolvedUnit.label}
                    </Text>
                    {resolvedExercises.length > 0 ? (
                      <View style={{ width: "100%", gap: 8, marginBottom: 20 }}>
                        {resolvedExercises.map((ex) => (
                          <View
                            key={ex.id}
                            className="flex-row items-center justify-between px-4 py-3 rounded-2xl"
                            style={{
                              borderWidth: 1,
                              borderColor: colors["surface-border"],
                            }}
                          >
                            <Text className="font-sans text-ink text-sm font-medium">
                              {ex.exercise_name}
                            </Text>
                            <Text className="font-sans text-ink-mute text-xs">
                              {describeTarget(ex, modality)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : (
                      <Text
                        className="font-sans text-ink-mute text-sm mb-6"
                        style={{ textAlign: "center", maxWidth: 280 }}
                      >
                        Nenhum exercício definido ainda — adicione ao registrar.
                      </Text>
                    )}
                    <TouchableOpacity accessibilityRole="button"
                      className="py-3 rounded-xl items-center bg-brand-500"
                      style={{ width: "100%" }}
                      onPress={() =>
                        goToDetails({
                          modality,
                          splitId,
                          unitId: resolvedUnit?.id ?? null,
                          programWeekId,
                          exercises: resolvedExercises,
                        })
                      }
                    >
                      <Text className="font-sans text-brand-ink text-sm font-semibold">
                        Continuar com este treino
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button"
                      className="mt-4 py-2 items-center"
                      onPress={() => setStep("changeUnit")}
                    >
                      <Text className="font-sans text-ink-soft text-sm">
                        Trocar dia
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <View style={stepIconCircle(colors)}>
                      <MaterialCommunityIcons
                        name="weather-night"
                        size={26}
                        color={colors["ink"]}
                      />
                    </View>
                    <Text
                      className="text-ink font-display font-semibold text-xl mb-2"
                      style={{ textAlign: "center" }}
                    >
                      {formatDatePill(date) === "Hoje"
                        ? "Hoje"
                        : formatDatePill(date)}{" "}
                      é descanso em {split.name}
                    </Text>
                    <Text
                      className="font-sans text-ink-mute text-sm mb-7"
                      style={{ textAlign: "center", maxWidth: 280 }}
                    >
                      {!split.anchor_date
                        ? "Este split ainda não tem uma data de início definida."
                        : "Não há treino previsto neste dia."}
                    </Text>
                    <TouchableOpacity accessibilityRole="button"
                      className="py-3 rounded-xl items-center mb-3"
                      style={{
                        width: "100%",
                        borderWidth: 1,
                        borderColor: colors["surface-border"],
                        borderStyle: "dashed",
                      }}
                      onPress={() =>
                        goToDetails({
                          modality,
                          splitId,
                          unitId: resolvedUnit?.id ?? null,
                          programWeekId,
                          exercises: resolvedExercises,
                        })
                      }
                    >
                      <Text className="font-sans text-ink text-sm font-medium">
                        Registrar mesmo assim
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity accessibilityRole="button"
                      className="py-2 items-center"
                      onPress={() => setStep("changeUnit")}
                    >
                      <Text className="font-sans text-ink-soft text-sm">
                        Trocar dia
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            )}

            {step === "changeUnit" && split && (
              <>
                <Text
                  className="font-sans text-ink-mute text-xs mb-2"
                  style={{ letterSpacing: 1, fontWeight: "700" }}
                >
                  DIAS DE {split.name.toUpperCase()}
                </Text>
                <View style={{ gap: 10 }}>
                  {(r.unitsBySplit[split.id] ?? []).map((u) => (
                    <SplitOption
                      key={u.id}
                      icon="calendar-check-outline"
                      label={u.label}
                      description={
                        resolvedUnit?.id === u.id
                          ? "Dia inferido"
                          : "Trocar para este dia"
                      }
                      onPress={() => chooseUnitManually(u)}
                    />
                  ))}
                </View>
                <TouchableOpacity accessibilityRole="button"
                  className="mt-4 py-3 rounded-xl items-center"
                  style={{
                    borderWidth: 1,
                    borderColor: colors["surface-border"],
                    borderStyle: "dashed",
                  }}
                  onPress={skipUnit}
                >
                  <Text className="font-sans text-ink text-sm font-medium">
                    Sessão livre, sem unidade específica
                  </Text>
                </TouchableOpacity>
              </>
            )}

          </ScrollView>
        </KeyboardAvoidingView>
      </View>

      {sharedModals}
    </SafeAreaView>
  );
}

function SplitOption({
  icon,
  label,
  description,
  onPress,
}: {
  icon: MciName;
  label: string;
  description: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity accessibilityRole="button"
      className="flex-row items-center rounded-2xl px-4 py-3.5 bg-surface-card"
      style={{ borderWidth: 1, borderColor: colors["surface-border"], gap: 14 }}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: 21,
          backgroundColor: colors["surface"],
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <MaterialCommunityIcons name={icon} size={20} color={colors["ink-soft"]} />
      </View>
      <View style={{ flex: 1 }}>
        <Text className="font-sans text-ink text-sm font-semibold">
          {label}
        </Text>
        <Text className="font-sans text-ink-mute text-xs mt-0.5">
          {description}
        </Text>
      </View>
      <MaterialCommunityIcons
        name="chevron-right"
        size={20}
        color={colors["ink-faint"]}
      />
    </TouchableOpacity>
  );
}
