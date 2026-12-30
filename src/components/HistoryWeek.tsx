import { useMemo } from "react";
import { View } from "react-native";
import { Card } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { SessionSummary } from "@/types";
import {
  compareVolume,
  currentStreak,
  formatTonnes,
  priorWeeksAverage,
  weekA11yLabel,
  weekDays,
  weekStart,
  weekSummaryText,
  weekTotals,
  type WeekDay,
} from "@/utils/historyWeek";
import { addDays } from "@/utils/cycle";

/** One day of the strip: a 28 px cell and its letter. The strip is read as one sentence. */
function DayCell({ day, size }: { day: WeekDay; size: number }) {
  const border = day.isToday
    ? "border-2 border-brand-500"
    : day.trained
      ? "border border-transparent"
      : day.isFuture
        ? "border border-dashed border-ink-mute"
        : "border border-ink-mute";
  return (
    <View aria-hidden className="flex-1 items-center gap-1">
      <View className={cn("w-full rounded-md", border, day.trained && "bg-accent-green")} style={{ height: size }} />
      {size >= 24 && <Text className="text-[10px] font-semibold text-ink-mute">{day.letter}</Text>}
    </View>
  );
}

/** The 7 cells of the week, shared by the desktop block and the compact mobile one. */
export function WeekStrip({
  days,
  label,
  size = 28,
  gap = 6,
  decorative = false,
}: {
  days: WeekDay[];
  label: string;
  size?: number;
  gap?: number;
  /** The parent already carries the label: the strip itself is hidden from readers. */
  decorative?: boolean;
}) {
  return (
    <View
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": label, accessibilityLabel: label })}
      className="flex-row"
      style={{ gap }}
    >
      {days.map((day) => (
        <DayCell key={day.date} day={day} size={size} />
      ))}
    </View>
  );
}

/** Everything the week blocks derive from the sessions, in one place. */
export function useWeekOverview(sessions: SessionSummary[], today: string) {
  return useMemo(() => {
    const days = weekDays(sessions, today);
    const range = { start: weekStart(today), end: addDays(weekStart(today), 6) };
    const totals = weekTotals(sessions, range);
    const streak = currentStreak(sessions, today);
    const prior = priorWeeksAverage(sessions, today, 4);
    return { days, totals, streak, prior, label: weekA11yLabel(days, totals.sessions, streak) };
  }, [sessions, today]);
}

type Overview = ReturnType<typeof useWeekOverview>;

/** The "Semana" block of the desktop side column. */
export function HistoryWeekCard({ overview }: { overview: Overview }) {
  const { days, totals, streak, prior, label } = overview;
  const comparison = prior ? compareVolume(totals.volumeKg, prior) : null;
  const showDistance = totals.distanceSessions > 0 || (prior?.hasDistance ?? false);
  const empty = totals.sessions === 0;
  const volumeLabel = `Volume da semana ${formatTonnes(totals.volumeKg)}${comparison ? `, ${comparison.legend}` : ""}`;

  return (
    <Card className="gap-3 px-4 py-4 shadow-none">
      <View className="flex-row items-center justify-between gap-2">
        <Text role="heading" aria-level={2} className="text-xs font-semibold uppercase tracking-widest text-ink-mute">
          Semana
        </Text>
        {streak > 0 && (
          <Text className="text-xs text-ink-soft">
            {streak} {streak === 1 ? "dia seguido" : "dias seguidos"}
          </Text>
        )}
      </View>
      <WeekStrip days={days} label={label} />
      {empty ? (
        <View className="gap-1">
          <Text className="text-sm text-ink-soft">Nenhum treino nesta semana ainda.</Text>
          {prior && prior.averageVolumeKg > 0 && (
            <Text className="text-xs text-ink-mute">
              Média {prior.weeks === 1 ? "da semana anterior" : `das ${prior.weeks} anteriores`}:{" "}
              {formatTonnes(prior.averageVolumeKg)}
            </Text>
          )}
        </View>
      ) : (
        <View className="gap-2">
          <View
            className="flex-row items-baseline justify-between gap-2"
            role="group"
            aria-label={volumeLabel}
            accessibilityLabel={volumeLabel}
          >
            <Text className="text-sm text-ink-soft">{weekSummaryText(totals.sessions, 0)}</Text>
            <Text className="font-data text-sm text-ink">{formatTonnes(totals.volumeKg)}</Text>
          </View>
          {comparison && (
            <>
              <View
                role="progressbar"
                aria-label="Volume da semana em relação à média"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(comparison.percent, 100)}
                className="h-1.5 overflow-hidden rounded-full bg-secondary-soft"
              >
                <View className="h-1.5 rounded-full bg-secondary" style={{ width: `${Math.round(comparison.fill * 100)}%` }} />
              </View>
              <Text className="text-xs text-ink-mute">{comparison.legend}</Text>
            </>
          )}
          {!prior && <Text className="text-xs text-ink-mute">Primeira semana: a média aparece na próxima.</Text>}
        </View>
      )}
      {showDistance && (
        <View className="flex-row items-baseline justify-between gap-2">
          <Text className="text-sm text-ink-soft">Distância</Text>
          <Text className="font-data text-sm text-ink">
            {totals.distanceKm > 0 ? `${totals.distanceKm.toFixed(1).replace(".", ",")}\u00A0km` : "—"}
          </Text>
        </View>
      )}
    </Card>
  );
}
