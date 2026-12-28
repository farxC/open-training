import { Text, View } from "react-native";
import { CartesianChart, Line } from "victory-native";
import { useTheme } from "@/theme";

type DataPoint = Record<string, unknown> & {
  week: string;
  volume_kg: number;
  x: number;
};

interface Props {
  data: { week: string; volume_kg: number }[];
}

export function VolumeChartImpl({ data }: Props) {
  const { colors } = useTheme();
  if (data.length === 0) {
    return (
      <View className="h-48 items-center justify-center bg-surface-card rounded-2xl">
        <Text className="font-sans text-ink-mute text-sm">Sem dados ainda</Text>
      </View>
    );
  }

  const chartData: DataPoint[] = data.map((d, i) => ({
    x: i,
    volume_kg: d.volume_kg,
    week: d.week,
  }));

  return (
    <View className="h-48 bg-surface-card rounded-2xl p-3">
      <Text className="font-sans text-ink-mute text-xs mb-2 uppercase tracking-wider">
        Volume per week (kg)
      </Text>
      <CartesianChart data={chartData} xKey="x" yKeys={["volume_kg"]}>
        {({ points }) => (
          <Line
            points={points.volume_kg}
            color={colors["secondary"]}
            strokeWidth={2}
            animate={{ type: "timing", duration: 400 }}
          />
        )}
      </CartesianChart>
    </View>
  );
}
