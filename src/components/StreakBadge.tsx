import { Text, View } from "react-native";
import { useTheme } from "@/theme";
import { recentDays } from "@/utils/recentDays";

interface Props {
  days: number;
  recentDates?: string[];
}
export function StreakBadge({ days, recentDates = [] }: Props) {
  const { colors } = useTheme();
  const trained = new Set(recentDates);
  // Local dates: toISOString() is UTC and shifts "today" in the evening west of Greenwich.
  const grid = recentDays(new Date(), 14).map((date, index) => ({ date, isToday: index === 13 }));
  return (
    <View
      style={{
        backgroundColor: colors["surface-card"],
        borderWidth: 1,
        borderColor: colors["surface-border"],
        borderRadius: 12,
        padding: 16,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 12,
        }}
      >
        <Text
          className="font-sans"
          style={{ fontSize: 13, color: colors["ink-soft"] }}
        >
          Sequência atual
        </Text>
        <Text
          className="font-sans"
          style={{ fontSize: 14, fontWeight: "600", color: colors["ink"] }}
        >
          {days} {days === 1 ? "dia" : "dias"}
        </Text>
      </View>
      <View style={{ flexDirection: "row", gap: 5 }}>
        {grid.map((day) => (
          <View
            key={day.date}
            accessibilityLabel={`${day.date}: ${trained.has(day.date) ? "treino realizado" : "sem treino"}`}
            style={{
              flex: 1,
              height: 14,
              borderRadius: 4,
              // Empty days get an outline in brand-300, the lightest tone that
              // keeps 3:1 against the card in both themes (surface-elevated
              // alone is ~1.1:1 and disappears). Today is the carmine one.
              backgroundColor: trained.has(day.date)
                ? colors["accent-green"]
                : "transparent",
              borderWidth: day.isToday ? 2 : 1,
              borderColor: day.isToday ? colors["brand-500"] : trained.has(day.date) ? colors["accent-green"] : colors["brand-300"],
            }}
          />
        ))}
      </View>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          marginTop: 8,
        }}
      >
        <Text
          className="font-sans"
          style={{ color: colors["ink-soft"], fontSize: 11 }}
        >
          Últimos 14 dias
        </Text>
        <Text
          className="font-sans"
          style={{ color: colors["ink-soft"], fontSize: 11 }}
        >
          Hoje
        </Text>
      </View>
    </View>
  );
}
