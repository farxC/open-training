import { Text, View } from "react-native";
import { useTheme } from "@/theme";

interface Props {
  label: string;
  value: string;
  deltaText?: string | null;
  better?: boolean | null;
}
export function ComparisonTile({ label, value, deltaText, better }: Props) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <Text
        className="font-sans"
        style={{
          color: colors["ink"],
          fontSize: 30,
          fontWeight: "600",
          letterSpacing: -1,
          fontVariant: ["tabular-nums"],
        }}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
      >
        {value}
      </Text>
      <Text className="font-sans" style={{ color: colors["ink-soft"], fontSize: 13 }}>
        {label}
      </Text>
      {deltaText && (
        <Text
          className="font-sans"
          style={{
            color:
              better === true
                ? colors["accent-green"]
                : better === false
                  ? colors["accent-red"]
                  : colors["ink-soft"],
            fontSize: 12,
            fontWeight: "600",
          }}
        >
          {deltaText}
        </Text>
      )}
    </View>
  );
}
