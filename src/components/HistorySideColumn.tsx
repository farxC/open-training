import { ScrollView, useWindowDimensions } from "react-native";
import { HistoryRecordsCard } from "@/components/HistoryRecords";
import { HistoryTodayCard, useHistoryToday } from "@/components/HistoryToday";
import { HistoryWeekCard, useWeekOverview } from "@/components/HistoryWeek";
import type { HistoryData } from "@/hooks/useHistoryData";
import type { useRoutine } from "@/hooks/useRoutine";
import type { SessionSummary } from "@/types";
import { todayISO } from "@/utils/cycle";
import { recordRows, recordsLimit } from "@/utils/historyRecords";

/** Width of the column (and the gap to the list) for a viewport width. */
export function sideColumnSize(viewportWidth: number): { width: number; gap: number } {
  return viewportWidth >= 1200 ? { width: 320, gap: 32 } : { width: 280, gap: 24 };
}

/**
 * Hoje, Semana and Últimos recordes beside the list. It sits outside the list
 * so it stays in view while the list scrolls, and it ignores the modality
 * filter. A first-time user (no session yet) sees only Hoje.
 */
export function HistorySideColumn({
  routine,
  sessions,
  history,
}: {
  routine: ReturnType<typeof useRoutine>;
  sessions: SessionSummary[];
  history: HistoryData;
}) {
  const { width } = useWindowDimensions();
  const size = sideColumnSize(width);
  const today = todayISO();
  const todayState = useHistoryToday({ routine, sessions, history });
  const overview = useWeekOverview(sessions, today);
  const rows = recordRows(history.latestRecords, today, recordsLimit(width));

  return (
    <ScrollView
      style={{ width: size.width, flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 14, paddingBottom: 32 }}
      showsVerticalScrollIndicator={false}
    >
      <HistoryTodayCard {...todayState} />
      {sessions.length > 0 && (
        <>
          <HistoryWeekCard overview={overview} />
          <HistoryRecordsCard rows={rows} showAgo={width >= 1200} />
        </>
      )}
    </ScrollView>
  );
}
