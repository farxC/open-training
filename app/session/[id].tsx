import { useMemo, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { Image, Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useSession } from "@/hooks/useSessions";
import {
  addSessionExercise,
  addSessionPhoto,
  deleteSession,
  getExercises,
  getMuscleSeriesForSession,
  getSessionExercise,
  moveSessionPhoto,
  removeSessionExercise,
  removeSessionPhoto,
  reorderSessionExercises,
  swapSessionExerciseVariation,
  updateSession,
  VariationAlreadyInSessionError,
} from "@/db/queries";
import { confirmAction, notify } from "@/components/AppModal";
import { VariationSwapModal } from "@/components/VariationSwapModal";
import { ScreenHeader } from "@/components/ScreenHeader";
import { MonthCalendar } from "@/components/MonthCalendar";
import { PhotoAttachment } from "@/components/PhotoAttachment";
import { ExercisePickerModal } from "@/components/ExercisePickerModal";
import { SetLogger } from "@/components/SetLogger";
import { DistanceSessionForm } from "@/components/DistanceSessionForm";
import { DistanceSessionSplits } from "@/components/DistanceSessionSplits";
import { HealthMetrics } from "@/components/HealthMetrics";
import { FitMetrics } from "@/components/FitMetrics";
import { SortableExerciseList } from "@/components/SortableExerciseList";
import { ExerciseSessionCard } from "@/components/ExerciseSessionCard";
import { MuscleSeriesSessionCard } from "@/components/MuscleSeriesSessionCard";
import {
  distanceDisplay,
  formatClock,
  isDistanceModality,
  isStrengthCategory,
  modalityConfig,
  modalityLabel,
  parseClock,
  toDisplayDistance,
} from "@/data/modalities";
import { dateToISO } from "@/utils/cycle";
import { sessionDisplayName } from "@/utils/sessionName";
import { getSessionGroupBreakdown } from "@/db/queries";
import { muscleGroupLabel } from "@/data/muscleGroups";
import { toMuscleSeriesRows } from "@/utils/analyticsAgg";
import type { Exercise, Modality, WorkoutSet } from "@/types";
import { useTheme } from "@/theme";
import { CoachSessionCard } from "@/components/coach/CoachSessionCard";
import { isCoachConnected } from "@/api/connection";
import { enqueueSession, flushOutbox } from "@/api/outbox";

/** The stat strip wants a bare number (its unit sits on the line below), so it
 *  can't use formatDistanceValue — that one carries the unit with it. */
function formatDistanceNumber(km: number, modality: Modality): string {
  const shown = toDisplayDistance(km, modality) ?? 0;
  return distanceDisplay(modality).distanceUnit === "m" ? String(Math.round(shown)) : shown.toFixed(1);
}

const WEEKDAY_ABBREVS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTH_ABBREVS = [
  "jan", "fev", "mar", "abr", "mai", "jun",
  "jul", "ago", "set", "out", "nov", "dez",
];

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return `${WEEKDAY_ABBREVS[d.getDay()]}, ${d.getDate()} ${MONTH_ABBREVS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Inserts "." every 3 digits from the right — pt-BR thousands separator. Avoids toLocaleString (Hermes support is spotty). */
function formatThousands(n: number): string {
  const rounded = Math.round(n);
  const sign = rounded < 0 ? "-" : "";
  const digits = String(Math.abs(rounded));
  const withDots = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return sign + withDots;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function groupByExercise(
  sets: (WorkoutSet & { exercise_name: string })[]
): Record<string, (WorkoutSet & { exercise_name: string })[]> {
  const groups: Record<string, (WorkoutSet & { exercise_name: string })[]> = {};
  for (const set of sets) {
    if (!groups[set.exercise_name]) groups[set.exercise_name] = [];
    groups[set.exercise_name].push(set);
  }
  return groups;
}

interface ExerciseGroup {
  id: number;
  name: string;
}

export default function SessionDetailScreen() {
  const { colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session, refresh } = useSession(Number(id));

  const [editing, setEditing] = useState(false);
  const [exerciseGroups, setExerciseGroups] = useState<ExerciseGroup[]>([]);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [dateModalMonth, setDateModalMonth] = useState(() => new Date());
  const [nameText, setNameText] = useState("");
  const [notesText, setNotesText] = useState("");
  const [durationText, setDurationText] = useState("");
  const [swapTarget, setSwapTarget] = useState<{ sessionExerciseId: number; exerciseId: number } | null>(null);

  const groupLabels = useMemo(
    () => (session ? getSessionGroupBreakdown(session.id).map((g) => muscleGroupLabel(g.muscle_group)) : []),
    [session],
  );

  if (!session) {
    return (
      <SafeAreaView className="flex-1 bg-surface">
        <ScreenHeader title="Sessão" fallbackHref="/" />
        <View className="flex-1 items-center justify-center">
          <Text className="font-sans text-ink-mute">Sessão não encontrada.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const handleDelete = () => {
    confirmAction("Excluir sessão?", "Esta ação não pode ser desfeita.", "Excluir", () => {
      deleteSession(session.id);
      router.back();
    });
  };

  const enterEdit = () => {
    setNameText(session.name ?? "");
    setNotesText(session.notes ?? "");
    setDurationText(formatClock(session.duration_seconds));
    const seen = new Set<number>();
    const groups: ExerciseGroup[] = [];
    for (const s of session.sets) {
      if (!seen.has(s.exercise_id)) {
        seen.add(s.exercise_id);
        groups.push({ id: s.exercise_id, name: s.exercise_name });
      }
    }
    setExerciseGroups(groups);
    setEditing(true);
  };

  const exitEdit = () => {
    setEditing(false);
    refresh();
    // An edited strength session is sent again (no new analysis): the server marks the analysis stale.
    // This includes sessions the Coach only got inside the first history upload.
    if (isCoachConnected() && session.uuid && session.modality === "musculacao") {
      enqueueSession(session.uuid, { analyze: false });
      void flushOutbox();
    }
  };

  const confirmDate = (newDate: string) => {
    updateSession(session.id, { date: newDate });
    setDateModalVisible(false);
    refresh();
  };

  const grouped = groupByExercise(session.sets);
  // Batched once per render rather than per-card: whether a logged exercise
  // belongs to a variation family, and if so its parent + siblings.
  const allExercises = getExercises({ include_archived: true });
  const exerciseById = new Map(allExercises.map((e) => [e.id, e]));
  const familyOf = (exerciseId: number): Exercise[] | null => {
    const exercise = exerciseById.get(exerciseId);
    if (!exercise) return null;
    const rootId = exercise.parent_exercise_id ?? exercise.id;
    const root = exerciseById.get(rootId);
    if (!root) return null;
    const siblings = allExercises.filter((e) => e.parent_exercise_id === rootId);
    if (siblings.length === 0) return null;
    return [root, ...siblings];
  };
  const swapFamily = swapTarget ? familyOf(swapTarget.exerciseId) : null;

  const handleSelectVariation = (newExercise: Exercise) => {
    if (!swapTarget) return;
    const { sessionExerciseId } = swapTarget;
    setSwapTarget(null);
    confirmAction(
      "Trocar variação?",
      "Os sets já registrados serão migrados para a nova variação.",
      "Trocar",
      () => {
        try {
          swapSessionExerciseVariation(sessionExerciseId, newExercise.id);
          refresh();
        } catch (err) {
          if (err instanceof VariationAlreadyInSessionError) {
            notify("Variação já presente", "Essa variação já está nesta sessão.");
            return;
          }
          throw err;
        }
      }
    );
  };
  const totalVolume = session.sets.reduce((sum, s) => sum + s.reps * s.weight_kg, 0);
  const totalDistance = session.sets.reduce((sum, s) => sum + (s.distance_km ?? 0), 0);
  const exerciseCount = Object.keys(grouped).length;
  const muscleSeries = toMuscleSeriesRows(getMuscleSeriesForSession(session.id));
  // Sessions are single-modality, so the logger choice is a session-level decision.
  const isDistance = isDistanceModality(session.modality);

  const contextParts: string[] = [];
  if (session.split_name) contextParts.push(session.split_name);
  if (session.unit_label) contextParts.push(session.unit_label);

  return (
    <SafeAreaView className="flex-1 bg-surface">
      <ScreenHeader
        title={sessionDisplayName({
          name: session.name,
          modality: session.modality,
          unitLabel: session.unit_label,
          groupLabels,
        })}
        fallbackHref="/"
        right={
          <View className="flex-row items-center" style={{ gap: 14 }}>
            <TouchableOpacity accessibilityRole="button" onPress={editing ? exitEdit : enterEdit} className="p-1">
              <Text className="font-sans text-ink-soft text-sm font-medium">{editing ? "Concluir" : "Editar"}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir" onPress={handleDelete} className="p-1">
              <MaterialCommunityIcons name="trash-can-outline" size={20} color={colors["accent-red"]} />
            </TouchableOpacity>
          </View>
        }
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {editing ? (
          <View className="px-5 pt-5">
            <View className="flex-row items-center" style={{ gap: 6 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: colors[modalityConfig(session.modality).dotToken],
                }}
              />
              <Text
                className="font-sans text-ink-soft"
                style={{ fontSize: 11, fontWeight: "700", letterSpacing: 1.2 }}
              >
                {modalityLabel(session.modality).toUpperCase()}
                {contextParts.length > 0 ? ` · ${contextParts.join(" · ").toUpperCase()}` : ""}
              </Text>
            </View>

            <View style={{ marginTop: 16 }}>
              <Text
                className="font-sans text-ink-mute text-center"
                style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 5 }}
              >
                NOME DA SESSÃO
              </Text>
              <TextInput
                value={nameText}
                onChangeText={setNameText}
                onBlur={() => updateSession(session.id, { name: nameText.trim() || null })}
                placeholder="Ex.: Treino de pernas pesado"
                placeholderTextColor={colors["ink-faint"]}
                className="font-display text-ink text-center"
                style={{
                  fontSize: 16,
                  fontWeight: "600",
                  paddingVertical: 5,
                  borderBottomWidth: 1.5,
                  borderBottomColor: colors["surface-border"],
                }}
              />
            </View>

            <View
              className="flex-row items-center justify-center"
              style={{ gap: 20, marginTop: 16 }}
            >
              <TouchableOpacity accessibilityRole="button" onPress={() => setDateModalVisible(true)}>
                <Text
                  className="font-sans text-ink-soft"
                  style={{ fontSize: 13, textDecorationLine: "underline" }}
                >
                  {formatDate(session.date)}
                </Text>
              </TouchableOpacity>
              <View className="flex-row items-center" style={{ gap: 6 }}>
                <Text className="font-sans text-ink-mute" style={{ fontSize: 11 }}>Duração</Text>
                <TextInput className="font-sans"
                  value={durationText}
                  onChangeText={setDurationText}
                  onBlur={() =>
                    updateSession(session.id, { duration_seconds: parseClock(durationText) ?? 0 })
                  }
                  placeholder="m:ss"
                  placeholderTextColor={colors["ink-faint"]}
                  style={{
                    fontSize: 13,
                    minWidth: 44,
                    textAlign: "center",
                    borderBottomWidth: 1,
                    borderBottomColor: colors["surface-border"],
                  }}
                />
              </View>
            </View>

            <TextInput
              value={notesText}
              onChangeText={setNotesText}
              onBlur={() => updateSession(session.id, { notes: notesText.trim() || null })}
              placeholder="Observações (opcional)"
              placeholderTextColor={colors["ink-faint"]}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              className="font-sans bg-surface-elevated text-ink rounded-xl px-4 py-3"
              style={{ borderWidth: 1, borderColor: colors["surface-border"], marginTop: 20 }}
            />

            <View style={{ marginTop: 20 }}>
              {/* Same split as the new-session wizard: a distance session is its own
                  single activity, so editing it is a plain form — no list to reorder,
                  nothing to add, and no way to remove the one thing being logged. */}
              {isDistance ? (
                exerciseGroups[0] && (
                  <DistanceSessionForm
                    sessionId={session.id}
                    exerciseId={exerciseGroups[0].id}
                    modality={session.modality}
                  />
                )
              ) : (
                <>
                  <SortableExerciseList
                    data={exerciseGroups}
                    keyExtractor={(group) => String(group.id)}
                    onReorder={(reordered) => {
                      setExerciseGroups(reordered);
                      reorderSessionExercises(session.id, reordered.map((g) => g.id));
                    }}
                    renderItem={({ item: group, index, dragHandleIcon, DragHandle }) => (
                      <SetLogger
                        exerciseId={group.id}
                        exerciseName={group.name}
                        sessionId={session.id}
                        onRemoveExercise={() => {
                          removeSessionExercise(session.id, group.id);
                          setExerciseGroups((prev) => prev.filter((g) => g.id !== group.id));
                        }}
                        dragHandleIcon={dragHandleIcon}
                        DragHandle={DragHandle}
                        index={index}
                        padToPlan={false}
                      />
                    )}
                  />

                  <TouchableOpacity accessibilityRole="button"
                    className="py-3 rounded-xl items-center mb-6"
                    style={{ borderWidth: 1, borderColor: colors["surface-border"], borderStyle: "dashed" }}
                    onPress={() => setPickerVisible(true)}
                  >
                    <Text className="font-sans text-ink text-sm font-medium">+ Adicionar exercícios</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>

            <View style={{ marginBottom: 12 }}>
              <PhotoAttachment
                photos={session.photos.map((p) => ({ id: p.id, uri: p.uri }))}
                onAdd={(uri) => {
                  addSessionPhoto(session.id, uri);
                  refresh();
                }}
                onRemove={(photoId) => {
                  removeSessionPhoto(photoId);
                  refresh();
                }}
                onMove={(photoId, direction) => {
                  moveSessionPhoto(session.id, photoId, direction);
                  refresh();
                }}
              />
            </View>
          </View>
        ) : (
          <>
            {session.photos.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 4, paddingHorizontal: 4 }}
              >
                {session.photos.map((photo) => (
                  <Image
                    key={photo.id}
                    source={{ uri: photo.uri }}
                    style={{ width: 320, height: 224, borderRadius: 16 }}
                    resizeMode="cover"
                  />
                ))}
              </ScrollView>
            )}

            <View className="px-5 pt-5">
              {/* Masthead */}
              <View className="flex-row items-center" style={{ gap: 6 }}>
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: colors[modalityConfig(session.modality).dotToken],
                  }}
                />
                <Text
                  className="font-sans text-ink-soft"
                  style={{ fontSize: 11, fontWeight: "700", letterSpacing: 1.2 }}
                >
                  {modalityLabel(session.modality).toUpperCase()}
                  {contextParts.length > 0 ? ` · ${contextParts.join(" · ").toUpperCase()}` : ""}
                </Text>
              </View>

              <Text className="font-sans text-ink-mute" style={{ fontSize: 13, marginTop: 4 }}>
                {formatDate(session.date)}
              </Text>

              {/* Stat strip */}
              <View
                className="flex-row"
                style={{
                  borderTopWidth: 1,
                  borderBottomWidth: 1,
                  borderColor: colors["surface-border"],
                  paddingVertical: 12,
                  marginTop: 16,
                }}
              >
                <View className="flex-1">
                  <Text
                    style={{
                      color: colors["ink"],
                      fontSize: 18,
                      fontFamily: "JetBrains Mono",
                    }}
                  >
                    {isDistance
                      ? formatDistanceNumber(totalDistance, session.modality)
                      : formatThousands(totalVolume)}
                  </Text>
                  <Text className="font-sans" style={{ color: colors["ink-soft"], fontSize: 10, fontWeight: "700", letterSpacing: 1, marginTop: 2 }}>
                    {isDistance
                      ? distanceDisplay(session.modality).distanceUnit.toUpperCase()
                      : "KG · VOLUME"}
                  </Text>
                </View>
                <View style={{ width: 1, backgroundColor: colors["surface-border"] }} />
                <View className="flex-1 items-center">
                  <Text
                    style={{
                      color: colors["ink"],
                      fontSize: 18,
                      fontFamily: "JetBrains Mono",
                    }}
                  >
                    {formatDuration(session.duration_seconds)}
                  </Text>
                  <Text className="font-sans" style={{ color: colors["ink-soft"], fontSize: 10, fontWeight: "700", letterSpacing: 1, marginTop: 2 }}>
                    DURAÇÃO
                  </Text>
                </View>
                <View style={{ width: 1, backgroundColor: colors["surface-border"] }} />
                <View className="flex-1 items-end">
                  <Text
                    style={{
                      color: colors["ink"],
                      fontSize: 18,
                      fontFamily: "JetBrains Mono",
                    }}
                  >
                    {isDistance ? session.sets.length : exerciseCount}
                  </Text>
                  <Text className="font-sans" style={{ color: colors["ink-soft"], fontSize: 10, fontWeight: "700", letterSpacing: 1, marginTop: 2 }}>
                    {isDistance ? "PARCIAIS" : "EXERCÍCIOS"}
                  </Text>
                </View>
              </View>

              <HealthMetrics sessionId={session.id} />
              <FitMetrics sessionId={session.id} />

              {session.notes && (
                <View
                  style={{ borderLeftWidth: 2, borderLeftColor: colors["ink-faint"], marginTop: 16 }}
                  className="pl-3"
                >
                  <Text className="font-sans text-ink-soft italic" style={{ fontSize: 14, lineHeight: 20 }}>
                    {session.notes}
                  </Text>
                </View>
              )}

              {session.modality === "musculacao" && session.uuid && session.sets.length > 0 && (
                <View style={{ marginTop: 16 }}>
                  <CoachSessionCard sessionId={session.id} sessionUuid={session.uuid} />
                </View>
              )}

              {isStrengthCategory(session.modality) && muscleSeries.length > 0 && (
                <View style={{ marginTop: 20 }}>
                  <MuscleSeriesSessionCard data={muscleSeries} />
                </View>
              )}

              <View style={{ marginTop: 20 }}>
                {isDistance ? <DistanceSessionSplits sets={session.sets} modality={session.modality} /> : Object.entries(grouped).map(([exerciseName, sets], groupIndex) => {
                  const exerciseId = sets[0].exercise_id;
                  const eligible = familyOf(exerciseId) !== null;
                  return (
                    <ExerciseSessionCard
                      key={exerciseName}
                      exerciseId={exerciseId}
                      exerciseName={exerciseName}
                      ordinal={groupIndex + 1}
                      sets={sets}
                      modality={session.modality}
                      onSwapVariation={
                        eligible
                          ? () => {
                              const se = getSessionExercise(session.id, exerciseId);
                              if (se) setSwapTarget({ sessionExerciseId: se.id, exerciseId });
                            }
                          : undefined
                      }
                    />
                  );
                })}

                {session.sets.length === 0 && (
                  <Text className="font-sans text-ink-mute text-center mt-8">
                    {isDistance ? "Nenhuma parcial registrada." : "Nenhum set registrado."}
                  </Text>
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <ExercisePickerModal
        visible={pickerVisible}
        modality={session.modality}
        onConfirm={(exs) => {
          const fresh = exs.filter((e) => !exerciseGroups.some((p) => p.id === e.id));
          fresh.forEach((e, i) => addSessionExercise(session.id, e.id, exerciseGroups.length + i));
          setExerciseGroups((prev) => [...prev, ...fresh.map((e) => ({ id: e.id, name: e.name }))]);
          setPickerVisible(false);
        }}
        onClose={() => setPickerVisible(false)}
      />

      {swapTarget && swapFamily && (
        <VariationSwapModal
          visible
          currentExerciseId={swapTarget.exerciseId}
          family={swapFamily}
          onSelect={handleSelectVariation}
          onClose={() => setSwapTarget(null)}
        />
      )}

      <Modal
        visible={dateModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDateModalVisible(false)}
      >
        <SafeAreaView className="flex-1 bg-surface">
          <View className="flex-row items-center px-4 py-3">
            <Text className="text-ink font-display font-semibold text-2xl flex-1" style={{ letterSpacing: -0.4 }}>
              Data da sessão
            </Text>
            <TouchableOpacity accessibilityRole="button" onPress={() => setDateModalVisible(false)}>
              <Text className="font-sans text-ink-soft text-base">Cancelar</Text>
            </TouchableOpacity>
          </View>
          <View className="px-4">
            <MonthCalendar
              monthDate={dateModalMonth}
              onMonthChange={setDateModalMonth}
              selectedDate={session.date}
              onSelectDate={confirmDate}
            />
            <TouchableOpacity accessibilityRole="button"
              className="mt-4 py-3 rounded-xl items-center bg-brand-500"
              onPress={() => confirmDate(dateToISO(new Date()))}
            >
              <Text className="font-sans text-brand-ink text-sm font-semibold">Usar hoje</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
