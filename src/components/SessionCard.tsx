import { useState } from "react";
import { Image, View, type LayoutChangeEvent } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { SessionSummary } from "@/types";
import {
  cardA11yLabel,
  cardMeta,
  cardNumbers,
  moreGroupsLabel,
  type CardBar,
} from "@/utils/sessionCard";
import { recordsTitle } from "@/utils/sessionSummary";

interface Props {
  session: SessionSummary;
  /** `sessionDisplayName` of this session. */
  title: string;
  recordCount?: number;
  bars?: CardBar[];
  /** Groups that did not fit in the bars ("+1 grupo"). */
  moreGroups?: number;
  inProgress?: boolean;
  onPress: () => void;
}

const WEEKDAYS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MONTHS = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];

/** Card text area (card width minus border, padding and date column) from which the bars sit at the right. */
const WIDE_TEXT_AREA = 520;
const CHROME = 2 + 40 + 60;

export function SessionCard({
  session,
  title,
  recordCount = 0,
  bars = [],
  moreGroups = 0,
  inProgress = false,
  onPress,
}: Props) {
  const [width, setWidth] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const wide = width - CHROME >= WIDE_TEXT_AREA;
  const compact = width > 0 && width < 480;
  const date = new Date(session.date + "T00:00:00");
  const numbers = cardNumbers(session);
  const meta = cardMeta(title, session);

  const barsView =
    bars.length > 0 ? (
      <View
        aria-hidden
        importantForAccessibility="no-hide-descendants"
        className={wide ? "w-[210px] shrink-0 gap-1.5" : "mt-3 gap-1.5"}
      >
        {bars.map((bar) => (
          <View key={bar.label} className="flex-row items-center gap-2">
            <Text className="w-[72px] text-xs text-ink-soft" numberOfLines={1}>
              {bar.label}
            </Text>
            <View
              role="progressbar"
              aria-valuenow={Math.round(bar.ratio * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary-soft"
            >
              <View className="h-1.5 rounded-full bg-secondary" style={{ width: `${Math.round(bar.ratio * 100)}%` }} />
            </View>
            <Text className="font-data w-5 text-right text-[11px] text-ink-soft">{bar.sets}</Text>
          </View>
        ))}
        {moreGroups > 0 && <Text className="text-xs text-ink-mute">{moreGroupsLabel(moreGroups)}</Text>}
      </View>
    ) : null;

  return (
    <Button
      variant="plain"
      size="none"
      accessibilityLabel={cardA11yLabel({ title, session, numbers, recordCount, bars, inProgress })}
      onPress={onPress}
      onLayout={onLayout}
      className="mb-3 flex-col items-stretch justify-start overflow-hidden rounded-xl border border-surface-border bg-surface-card"
    >
      {session.cover_photo_uri && (
        <Image source={{ uri: session.cover_photo_uri }} style={{ width: "100%", height: 144 }} resizeMode="cover" />
      )}
      <View className={compact ? "flex-row gap-4 p-4" : "flex-row gap-5 p-5"}>
        <View className="w-10 items-center border-r border-surface-border pr-3.5">
          <Text className="text-[10px] font-bold tracking-widest text-ink-soft">{WEEKDAYS[date.getDay()]}</Text>
          <Text className="my-0.5 font-display text-[32px] text-ink">{date.getDate()}</Text>
          <Text className="text-xs text-ink-soft">{MONTHS[date.getMonth()]}</Text>
        </View>
        <View className={wide ? "min-w-0 flex-1 flex-row gap-6" : "min-w-0 flex-1"}>
          <View className="min-w-0 flex-1">
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <Text className="shrink text-base font-semibold text-ink" numberOfLines={2}>
                {title}
              </Text>
              {recordCount > 0 && (
                <Badge variant="outline" className="border-transparent bg-gold-soft">
                  <Text className="text-xs font-medium text-gold-ink">★ {recordsTitle(recordCount)}</Text>
                </Badge>
              )}
              {inProgress && (
                <Badge variant="outline">
                  <Text className="text-xs font-medium text-ink-soft">Em andamento</Text>
                </Badge>
              )}
            </View>
            {meta ? <Text className="mt-1 text-xs text-ink-soft">{meta}</Text> : null}
            {numbers.length > 0 && (
              <View className="mt-3 flex-row flex-wrap gap-x-6 gap-y-2">
                {numbers.map((n) => (
                  <View key={n.label}>
                    <View className="flex-row items-baseline gap-1">
                      <Text className={compact ? "font-data text-xl text-ink" : "font-data text-[22px] text-ink"}>
                        {n.value}
                      </Text>
                      {n.unit ? <Text className="text-xs text-ink-soft">{n.unit}</Text> : null}
                    </View>
                    <Text className="text-[10px] font-semibold tracking-widest text-ink-mute">{n.label}</Text>
                  </View>
                ))}
              </View>
            )}
            {!wide && barsView}
            {session.notes ? (
              <Text className="mt-2 text-xs italic text-ink-soft" numberOfLines={1}>
                {session.notes}
              </Text>
            ) : null}
          </View>
          {wide && barsView}
        </View>
      </View>
    </Button>
  );
}
