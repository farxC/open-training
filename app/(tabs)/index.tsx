import { router } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { HistorySideColumn, sideColumnSize } from "@/components/HistorySideColumn";
import { SessionCard } from "@/components/SessionCard";
import {
  ActionButton,
  FilterChip,
} from "@/components/ui/ActionButton";
import { Button } from "@/components/ui/button";
import { useSessions } from "@/hooks/useSessions";
import { useRoutine } from "@/hooks/useRoutine";
import { useHistoryData } from "@/hooks/useHistoryData";
import { useRecorderContext } from "@/context/SessionRecorderContext";
import { MODALITIES } from "@/data/modalities";
import { todayISO } from "@/utils/cycle";
import type { Modality, SessionSummary } from "@/types";
import { useTheme, useThemedStyles } from "@/theme";
import type { ThemeColors } from "@/theme";
import { pluralize } from "@/utils/plural";
import { cardBars } from "@/utils/sessionCard";
import { sessionDisplayName } from "@/utils/sessionName";
import { ScreenContainer } from "@/components/ui/ScreenContainer";

const MONTHS = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

export default function FeedScreen() {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const { sessions, refresh } = useSessions();
  const routine = useRoutine();
  const { refreshAll } = routine;
  const { state: recorder } = useRecorderContext();
  const history = useHistoryData();
  const refreshHistory = history.refresh;
  const [filter, setFilter] = useState<Modality | null>(null);
  // The column needs 760 px of usable width (the expanded rail eats 134 px at 960),
  // so it follows the container, not the window. The first guess avoids a jump.
  const [usable, setUsable] = useState(() => Math.min(1140, width >= 960 ? width - 94 : width) - 40);
  const onLayout = (event: LayoutChangeEvent) => setUsable(Math.round(event.nativeEvent.layout.width));
  const wide = usable >= 760;
  const column = sideColumnSize(width);
  useFocusEffect(
    useCallback(() => {
      refresh();
      refreshAll();
      refreshHistory();
    }, [refresh, refreshAll, refreshHistory]),
  );

  const visible = filter
    ? sessions.filter((session) => session.modality === filter)
    : sessions;
  const available = MODALITIES.filter((modality) =>
    sessions.some((session) => session.modality === modality.key),
  );
  const schedule = routine.scheduleForDate(todayISO());
  const planned =
    schedule.override === "rest"
      ? []
      : schedule.planned.filter(
          (entry) => entry.status === "workout" && entry.unit,
        );
  const today = planned[0];
  const recording = recorder.isRecording;
  const start = () => router.push("/session/new");

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <ScreenContainer
        title="Histórico"
        fill
      >
        <View
          onLayout={onLayout}
          style={{ flex: 1, flexDirection: "row", gap: column.gap, minHeight: 0 }}
        >
        <FlatList<SessionSummary>
          style={{ flex: 1, minWidth: 0 }}
          data={visible}
          keyExtractor={(item) => String(item.id)}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 32 }}
          ListHeaderComponent={
            <>
              {!wide && (recording || today) && (
                <Button
                  variant="plain"
                  size="none"
                  accessibilityLabel={
                    recording
                      ? "Continuar treino em andamento"
                      : `Iniciar treino de hoje: ${today.unit!.label}`
                  }
                  onPress={
                    recording
                      ? start
                      : () =>
                          router.push({
                            pathname: "/session/new",
                            params: { splitId: String(today.split.id) },
                          })
                  }
                  className="justify-start"
                  style={styles.today}
                >
                  <MaterialCommunityIcons
                    name={recording ? "timer-outline" : "dumbbell"}
                    size={22}
                    color={colors["brand-500"]}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      className="font-sans"
                      style={styles.todayTitle}
                      numberOfLines={1}
                    >
                      {recording
                        ? "Treino em andamento"
                        : `Hoje · ${today.unit!.label}`}
                    </Text>
                    <Text
                      className="font-sans"
                      style={styles.caption}
                      numberOfLines={1}
                    >
                      {recording
                        ? pluralize(recorder.selectedExercises.length, "exercício", "exercícios")
                        : `${pluralize((routine.exercisesByUnit[today.unit!.id] ?? []).length, "exercício", "exercícios")} · ${today.split.name}${planned.length > 1 ? ` · +${planned.length - 1} ${planned.length - 1 === 1 ? "treino" : "treinos"} hoje` : ""}`}
                    </Text>
                  </View>
                  <Text className="font-sans" style={styles.todayAction}>
                    {recording ? "Continuar" : "Iniciar"}
                  </Text>
                  <MaterialCommunityIcons
                    name="arrow-right"
                    size={18}
                    color={colors["brand-500"]}
                  />
                </Button>
              )}
              {sessions.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filters}
                >
                  <FilterChip
                    label="Todos"
                    active={filter === null}
                    onPress={() => setFilter(null)}
                  />
                  {available.map((modality) => (
                    <FilterChip
                      key={modality.key}
                      label={modality.label}
                      active={filter === modality.key}
                      onPress={() => setFilter(modality.key)}
                    />
                  ))}
                </ScrollView>
              )}
            </>
          }
          renderItem={({ item, index }) => {
            const month = item.date.slice(0, 7);
            const newMonth =
              index === 0 || visible[index - 1].date.slice(0, 7) !== month;
            const unit =
              item.split_id == null
                ? undefined
                : routine.unitsBySplit[item.split_id]?.find(
                    (entry) => entry.id === item.unit_id,
                  );
            const bars = cardBars(history.groupsBySession.get(item.id) ?? []);
            return (
              <>
                {newMonth && (
                  <View style={styles.monthHeader}>
                    <Text className="font-sans" style={styles.month}>
                      {MONTHS[Number(item.date.slice(5, 7)) - 1].toUpperCase()}{" "}
                      {item.date.slice(0, 4)}
                    </Text>
                    <Text className="font-sans" style={styles.caption}>
                      {pluralize(
                        visible.filter((session) =>
                          session.date.startsWith(month),
                        ).length,
                        "sessão",
                        "sessões",
                      )}
                    </Text>
                  </View>
                )}
                <SessionCard
                  session={item}
                  title={sessionDisplayName({
                    name: item.name,
                    modality: item.modality,
                    unitLabel: unit?.label,
                    groupLabels: history.groupLabelsBySession.get(item.id) ?? [],
                  })}
                  recordCount={history.recordCountBySession.get(item.id) ?? 0}
                  bars={bars.bars}
                  moreGroups={bars.more}
                  inProgress={recorder.isRecording && recorder.sessionId === item.id}
                  onPress={() => router.push(`/session/${item.id}`)}
                />
              </>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialCommunityIcons
                name="notebook-outline"
                size={32}
                color={colors["ink-soft"]}
              />
              <Text
                className="font-display"
                style={{ color: colors["ink"], fontSize: 24, marginTop: 16 }}
              >
                Nenhum treino registrado
              </Text>
              <Text
                className="font-sans"
                style={[styles.caption, { marginTop: 8, marginBottom: 20 }]}
              >
                Seu histórico aparece aqui depois do primeiro treino.
              </Text>
              {/* Desktop has the sidebar's "Registrar treino"; a second primary
                  button here would repeat it. */}
              {!desktop && (
                <ActionButton
                  label="Registrar treino"
                  icon="plus"
                  onPress={start}
                />
              )}
            </View>
          }
        />
        {wide && <HistorySideColumn routine={routine} sessions={sessions} history={history} />}
        </View>
      </ScreenContainer>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors["surface"] },
  today: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors["surface-elevated"],
    borderRadius: 8,
    marginBottom: 20,
  },
  todayTitle: {
    color: colors["brand-500"],
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 3,
  },
  todayAction: { color: colors["brand-500"], fontSize: 12, fontWeight: "600" },
  caption: { fontSize: 12, color: colors["ink-soft"], lineHeight: 18 },
  filters: { gap: 8, paddingBottom: 20 },
  monthHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
    marginBottom: 12,
  },
  month: {
    fontSize: 10,
    letterSpacing: 1.4,
    fontWeight: "700",
    color: colors["ink-soft"],
  },
  empty: { alignItems: "center", paddingTop: 70, paddingHorizontal: 12 },
});
