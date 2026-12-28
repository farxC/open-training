import { useReducer, useState, type ComponentProps } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useRoutine } from "@/hooks/useRoutine";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { MonthCalendar } from "@/components/MonthCalendar";
import { PhotoAttachment } from "@/components/PhotoAttachment";
import { ExercisePickerModal } from "@/components/ExercisePickerModal";
import { ActionButton } from "@/components/ui/ActionButton";
import { SetLogger } from "@/components/SetLogger";
import { DistanceSessionForm } from "@/components/DistanceSessionForm";
import { SortableExerciseList } from "@/components/SortableExerciseList";
import { SessionTimer } from "@/components/SessionTimer";
import { SessionFinishModal } from "@/components/SessionFinishModal";
import { MuscleSeriesSessionCard } from "@/components/MuscleSeriesSessionCard";
import { ModalityCardGrid } from "@/components/ModalityCardGrid";
import {
  formatDistanceValue,
  formatEffort,
  isDistanceModality,
  isStrengthCategory,
  modalityConfig,
  modalityLabel,
} from "@/data/modalities";
import {
  getExercises,
  getSessionById,
  updateSession,
  getSessionPhotos,
  addSessionPhoto,
  removeSessionPhoto,
  getMuscleSeriesForSession,
  getSetsBySession,
} from "@/db/queries";
import { confirmAction, notify } from "@/components/AppModal";
import { dateToISO, todayISO } from "@/utils/cycle";
import { toMuscleSeriesRows } from "@/utils/analyticsAgg";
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
  const [showSessionInfo, setShowSessionInfo] = useState(false);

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
  const [nameFocused, setNameFocused] = useState(false);
  const [notes, setNotes] = useState(() => resumedSession?.notes ?? "");
  const [photos, setPhotos] = useState<SessionPhoto[]>(() =>
    recorder.sessionId != null ? getSessionPhotos(recorder.sessionId) : [],
  );
  const [pickerVisible, setPickerVisible] = useState(false);
  const [finishModalVisible, setFinishModalVisible] = useState(false);
  const [finishInitialDuration, setFinishInitialDuration] = useState(0);

  // Sets are persisted straight to SQLite by SetLogger/DistanceSessionForm (not the
  // recorder reducer), so this tick just forces a re-render to pick up the
  // latest getMuscleSeriesForSession() read after each mutation.
  const [, bumpSetsTick] = useReducer((c: number) => c + 1, 0);
  const muscleSeries =
    recorder.sessionId != null
      ? toMuscleSeriesRows(getMuscleSeriesForSession(recorder.sessionId))
      : [];

  const split =
    splitId != null ? (r.splits.find((s) => s.id === splitId) ?? null) : null;

  // Distance sessions carry exactly one auto-provisioned exercise (see goToDetails).
  // Read it defensively — the details step must still render if seeding found nothing.
  const distanceExercise = recorder.selectedExercises[0] ?? null;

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
    setFinishInitialDuration(
      initialFinishDuration({
        isDistance: isDistanceModality(modality),
        timerElapsedSec: elapsed,
        setDurationsSec:
          recorder.sessionId != null
            ? getSetsBySession(recorder.sessionId).map((set) => set.duration_sec)
            : [],
      }),
    );
    setFinishModalVisible(true);
  };

  const handleConfirmFinish = (durationSeconds: number) => {
    recorder.finishSession(durationSeconds, notes);
    setFinishModalVisible(false);
    router.replace("/");
  };

  const handleDiscard = () => {
    const hasData =
      recorder.selectedExercises.length > 0 ||
      notes.trim().length > 0 ||
      photos.length > 0 ||
      name.trim().length > 0;
    if (!hasData) {
      if (recorder.sessionId != null) recorder.discardSession();
      router.replace("/");
      return;
    }
    confirmAction(
      "Descartar sessão?",
      "Os dados serão perdidos.",
      "Descartar",
      () => {
        recorder.discardSession();
        router.replace("/");
      },
    );
  };

  const goBack = () => {
    if (step === "modality") router.back();
    else if (step === "splitChoice") setStep("modality");
    else if (step === "resolvedDay") setStep("splitChoice");
    else if (step === "changeUnit") setStep("resolvedDay");
  };

  const stepTitle: Record<Step, string> = {
    modality: "Nova sessão",
    splitChoice: "Escolher split",
    resolvedDay: formatDatePill(date),
    changeUnit: "Trocar dia",
    details: "Registrar treino",
  };

  const showIndicator = step !== "modality" && step !== "details";
  const indicatorPosition = step === "changeUnit" ? "resolvedDay" : step;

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
          {step !== "modality" && step !== "details" && (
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
          <TouchableOpacity accessibilityRole="button"
            onPress={step === "details" ? handleDiscard : goBack}
          >
            <Text className="font-sans text-ink-soft text-base">
              {step === "modality"
                ? "Cancelar"
                : step === "details"
                  ? "Descartar"
                  : "Voltar"}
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

            {step === "details" && (
              <View>
                <View style={{ marginBottom: 16 }}>
                  <SessionTimer
                    startTime={recorder.startTime}
                    onStart={recorder.startTimer}
                  />
                </View>

                {/* Compact modality context — was the big centered icon+badge, now tucked in the corner */}
                <View className="flex-row items-center mb-6" style={{ gap: 8 }}>
                  <View
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 15,
                      backgroundColor: colors["surface-elevated"],
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <MaterialCommunityIcons
                      name="notebook-outline"
                      size={15}
                      color={colors["ink"]}
                    />
                  </View>
                  <Text className="font-sans text-ink-soft text-xs font-medium">
                    {modalityLabel(modality)}
                    {split ? ` · ${split.name}` : " · livre"}
                    {resolvedUnit ? ` · ${resolvedUnit.label}` : ""}
                    {` · ${formatDatePill(date) === "Hoje" ? "hoje" : formatDatePill(date)}`}
                  </Text>
                </View>

                {/* A distance session is the activity itself — one auto-provisioned
                    exercise, nothing to pick, reorder or remove — so it gets a plain
                    form instead of the strength exercise list. */}
                {isDistanceModality(modality) ? (
                  distanceExercise && (
                    <DistanceSessionForm
                      sessionId={recorder.sessionId!}
                      exerciseId={distanceExercise.id}
                      modality={modality}
                      targets={
                        recorder.targetsByExerciseId[distanceExercise.id]
                      }
                      onSetsChanged={bumpSetsTick}
                    />
                  )
                ) : (
                  <>
                    <Text
                      className="font-sans text-ink-mute"
                      style={{
                        fontSize: 10,
                        fontWeight: "700",
                        letterSpacing: 1.2,
                        marginBottom: 10,
                      }}
                    >
                      EXERCÍCIOS
                      {recorder.selectedExercises.length > 0
                        ? ` · ${recorder.selectedExercises.length}`
                        : ""}
                    </Text>

                    <SortableExerciseList
                      data={recorder.selectedExercises}
                      keyExtractor={(exercise) => String(exercise.id)}
                      onReorder={(reordered) =>
                        recorder.reorderExercisesInSession(
                          reordered.map((e) => e.id),
                        )
                      }
                      renderItem={({
                        item: exercise,
                        index,
                        dragHandleIcon,
                        DragHandle,
                      }) => (
                        <SetLogger
                          exerciseId={exercise.id}
                          exerciseName={exercise.name}
                          sessionId={recorder.sessionId!}
                          targets={recorder.targetsByExerciseId[exercise.id]}
                          onRemoveExercise={() =>
                            recorder.removeExerciseFromSession(exercise.id)
                          }
                          dragHandleIcon={dragHandleIcon}
                          DragHandle={DragHandle}
                          index={index}
                          onSetsChanged={bumpSetsTick}
                        />
                      )}
                    />

                    <TouchableOpacity accessibilityRole="button"
                      className="py-3 rounded-xl items-center mb-6"
                      style={{
                        borderWidth: 1,
                        borderColor: colors["surface-border"],
                        borderStyle: "dashed",
                      }}
                      onPress={() => setPickerVisible(true)}
                    >
                      <Text className="font-sans text-ink text-sm font-medium">
                        + Adicionar exercícios
                      </Text>
                    </TouchableOpacity>
                  </>
                )}

                {isStrengthCategory(modality) && muscleSeries.length > 0 && (
                  <View style={{ marginBottom: 16 }}>
                    <MuscleSeriesSessionCard data={muscleSeries} />
                  </View>
                )}
                <ActionButton
                  label={
                    showSessionInfo
                      ? "Ocultar informações da sessão"
                      : "Nome e fotos da sessão"
                  }
                  icon="pencil-outline"
                  variant="ghost"
                  onPress={() => setShowSessionInfo((value) => !value)}
                />
                {showSessionInfo && (
                  <View style={{ marginTop: 16 }}>
                    <View style={{ alignItems: "center" }}>
                      <Text
                        className="font-sans text-ink-mute text-center"
                        style={{
                          fontSize: 10,
                          fontWeight: "700",
                          letterSpacing: 1.2,
                          marginBottom: 5,
                        }}
                      >
                        NOME DA SESSÃO
                      </Text>
                      <TextInput
                        value={name}
                        onChangeText={handleNameChange}
                        onFocus={() => setNameFocused(true)}
                        onBlur={() => setNameFocused(false)}
                        placeholder="Ex.: Treino de pernas pesado"
                        placeholderTextColor={colors["ink-faint"]}
                        className="font-display text-ink text-center"
                        style={{
                          width: "100%",
                          fontSize: 16,
                          fontWeight: "600",
                          letterSpacing: -0.1,
                          paddingVertical: 5,
                          marginBottom: 3,
                          borderBottomWidth: 1.5,
                          borderBottomColor: nameFocused
                            ? colors["ink"]
                            : colors["surface-border"],
                        }}
                      />
                      <Text
                        className="font-sans text-ink-faint text-center italic"
                        style={{ fontSize: 11, marginBottom: 20 }}
                      >
                        opcional
                      </Text>
                    </View>

                    <View style={{ marginBottom: 16 }}>
                      <PhotoAttachment
                        photos={photos.map((p) => ({ id: p.id, uri: p.uri }))}
                        onAdd={handleAddPhoto}
                        onRemove={handleRemovePhoto}
                      />
                    </View>
                  </View>
                )}

                <TextInput
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Observações (opcional)"
                  placeholderTextColor={colors["ink-faint"]}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                  className="font-sans bg-surface-elevated text-ink rounded-xl px-4 py-3 mb-6"
                  style={{ borderWidth: 1, borderColor: colors["surface-border"] }}
                />

                <ActionButton
                  label="Concluir treino"
                  icon="check"
                  onPress={handleFinish}
                />
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>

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
