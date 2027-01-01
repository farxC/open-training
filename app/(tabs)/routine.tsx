import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { RoutineCalendar } from "@/components/RoutineCalendar";
import { DayDetailModal } from "@/components/DayDetailModal";
import { ActionButton } from "@/components/ui/ActionButton";
import { Button } from "@/components/ui/button";
import { getArchivedSplits } from "@/db/queries";
import { useRoutine } from "@/hooks/useRoutine";
import { useSessions } from "@/hooks/useSessions";
import { modalityLabel } from "@/data/modalities";
import { todayISO } from "@/utils/cycle";
import { useTheme, ThemeColors, useThemedStyles } from "@/theme";
import { pluralize } from "@/utils/plural";
import { ScreenContainer } from "@/components/ui/ScreenContainer";

export default function RoutineScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const routine = useRoutine();
  const { sessions, refresh: refreshSessions } = useSessions();
  const trainedDates = useMemo(
    () => new Set(sessions.map((session) => session.date)),
    [sessions],
  );
  const { refreshAll } = routine;
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const [monthDate, setMonthDate] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(todayISO);
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [archivedCount, setArchivedCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      refreshAll();
      refreshSessions();
      setArchivedCount(getArchivedSplits().length);
    }, [refreshAll, refreshSessions]),
  );
  const schedule = routine.scheduleForDate(selectedDate);
  const selectedTrained =
    schedule.override === "trained" || trainedDates.has(selectedDate);
  const workouts = schedule.planned.filter(
    (entry) => entry.status === "workout" && entry.unit,
  );

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors["surface"] }}
      edges={["top"]}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <ScreenContainer
          title="Rotina"
          actions={
            <ActionButton
              label="Novo split"
              icon="plus"
              onPress={() => router.push("/routine/new-split")}
            />
          }
        >
        <View style={{ flexDirection: desktop ? "row" : "column", gap: 24 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <RoutineCalendar
              monthDate={monthDate}
              selectedDate={selectedDate}
              scheduleForDate={routine.scheduleForDate}
              trainedDates={trainedDates}
              onPrevMonth={() =>
                setMonthDate(
                  new Date(
                    monthDate.getFullYear(),
                    monthDate.getMonth() - 1,
                    1,
                  ),
                )
              }
              onNextMonth={() =>
                setMonthDate(
                  new Date(
                    monthDate.getFullYear(),
                    monthDate.getMonth() + 1,
                    1,
                  ),
                )
              }
              onSelectDate={setSelectedDate}
            />
          </View>
          <View style={desktop ? { width: 290, gap: 20 } : { gap: 20 }}>
            <View style={styles.selectedDay}>
              <Text className="font-sans" style={styles.label}>
                {selectedDate === todayISO()
                  ? "HOJE"
                  : selectedDate.split("-").reverse().join("/")}
              </Text>
              {workouts.length > 0 ? (
                workouts.map((entry) => (
                  <View key={entry.split.id} style={{ marginTop: 12 }}>
                    <Text
                      className="font-display"
                      style={{ color: colors["ink"], fontSize: 24 }}
                    >
                      {entry.unit!.label}
                    </Text>
                    <Text
                      className="font-sans"
                      style={[styles.caption, { marginTop: 6 }]}
                    >
                      {pluralize(
                        (routine.exercisesByUnit[entry.unit!.id] ?? []).length,
                        "exercício",
                        "exercícios",
                      )}{" "}
                      · {entry.split.name}
                    </Text>
                  </View>
                ))
              ) : (
                <Text
                  className="font-sans"
                  style={{ color: colors["ink"], fontSize: 16, marginTop: 12 }}
                >
                  Nenhum treino previsto
                </Text>
              )}
              {(schedule.override || selectedTrained) && (
                <Text
                  className="font-sans"
                  style={[
                    styles.caption,
                    {
                      marginTop: 12,
                      color:
                        selectedTrained
                          ? colors["accent-green"]
                          : colors["secondary"],
                    },
                  ]}
                >
                  {selectedTrained
                    ? "Treino realizado"
                    : "Descanso registrado"}
                </Text>
              )}
              <View style={{ marginTop: 18 }}>
                <ActionButton
                  label="Ver e editar dia"
                  variant="secondary"
                  icon="calendar-edit"
                  onPress={() => setEditingDate(selectedDate)}
                />
              </View>
            </View>
            <View style={styles.panel}>
              <Text className="font-sans" style={styles.label}>
                SEUS SPLITS
              </Text>
              {routine.splits.length === 0 ? (
                <View style={{ gap: 12, marginTop: 14 }}>
                  <Text className="font-sans" style={styles.caption}>
                    Nenhum split ainda. Use “Novo split” para organizar os treinos no calendário.
                  </Text>
                </View>
              ) : (
                routine.splits.map((split) => (
                  <Button
                    variant="plain"
                    size="none"
                    key={split.id}
                    accessibilityLabel={`Editar split ${split.name}`}
                    onPress={() => router.push(`/routine/${split.id}`)}
                    className="flex-col items-start"
                    style={{
                      paddingVertical: 16,
                      alignItems: "flex-start",
                      borderBottomWidth: 1,
                      borderColor: colors["surface-border"],
                    }}
                  >
                    <Text
                      className="font-sans"
                      style={{
                        color: colors["ink"],
                        fontSize: 14,
                        fontWeight: "600",
                      }}
                    >
                      {split.name}
                    </Text>
                    <Text
                      className="font-sans"
                      style={[styles.caption, { marginTop: 5 }]}
                    >
                      {modalityLabel(split.modality)} ·{" "}
                      {split.mode === "cyclic" ? "Cíclico" : "Semanal"}
                    </Text>
                  </Button>
                ))
              )}
              {archivedCount > 0 && (
                <Button
                  variant="plain"
                  size="none"
                  accessibilityLabel={`Splits arquivados, ${archivedCount}`}
                  onPress={() => router.push("/routine/archived")}
                  className="flex-col items-start"
                  style={{ paddingVertical: 16, alignItems: "flex-start", minHeight: 44 }}
                >
                  <Text className="font-sans" style={[styles.caption, { fontWeight: "600" }]}>
                    {`Splits arquivados (${archivedCount}) ›`}
                  </Text>
                </Button>
              )}
            </View>
          </View>
        </View>
        </ScreenContainer>
      </ScrollView>
      <DayDetailModal
        dateISO={editingDate}
        schedule={editingDate ? routine.scheduleForDate(editingDate) : null}
        exercisesByUnit={routine.exercisesByUnit}
        onClose={() => setEditingDate(null)}
        onRenameUnit={routine.renameUnit}
        onAddExercise={routine.addExercise}
        onRemoveExercise={routine.removeExercise}
        onUpdateTargets={routine.updateExerciseTargets}
        onReorderExercises={routine.reorderExercises}
        onSetOverride={routine.markOverride}
        onClearOverride={routine.clearOverrideMark}
      />
    </SafeAreaView>
  );
}
const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
  label: {
    color: colors["ink-soft"],
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.4,
  },
  caption: { color: colors["ink-soft"], fontSize: 12, lineHeight: 18 },
  selectedDay: {
    backgroundColor: colors["surface-elevated"],
    borderRadius: 12,
    padding: 22,
  },
  panel: {
    backgroundColor: colors["surface-card"],
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors["surface-border"],
    padding: 22,
  },
});
