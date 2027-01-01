import { View } from "react-native";
import { router } from "expo-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { RECORDS_EMPTY_TEXT, type RecordRow } from "@/utils/historyRecords";

/** The "Últimos recordes" block of the desktop side column: one row per exercise. */
export function HistoryRecordsCard({ rows, showAgo }: { rows: RecordRow[]; showAgo: boolean }) {
  return (
    <Card className="gap-1 px-4 py-4 shadow-none">
      <Text
        role="heading"
        aria-level={2}
        className="mb-1 text-xs font-semibold uppercase tracking-widest text-ink-mute"
      >
        Últimos recordes
      </Text>
      {rows.length === 0 ? (
        <Text className="text-sm text-ink-mute">{RECORDS_EMPTY_TEXT}</Text>
      ) : (
        rows.map((row) => (
          <Button
            key={row.exerciseId}
            variant="ghost"
            size="none"
            className="h-11 justify-between gap-3 rounded-md px-1"
            accessibilityLabel={row.a11yLabel}
            onPress={() => router.push(`/exercises/${row.exerciseId}`)}
          >
            <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
              {row.name}
            </Text>
            <View className="flex-row items-baseline gap-2">
              <Text className="font-data text-sm text-gold-ink">{row.load}</Text>
              {showAgo && <Text className="text-[11px] text-ink-mute">{row.ago}</Text>}
            </View>
          </Button>
        ))
      )}
    </Card>
  );
}
