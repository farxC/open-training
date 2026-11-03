import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useTheme } from "@/theme";

export function SectionHeader({
  title,
  right,
}: {
  title: string;
  right?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        marginBottom: 14,
      }}
    >
      <Text
        className="font-display"
        style={{
          color: colors["ink"],
          fontSize: 22,
          letterSpacing: -0.5,
          flex: 1,
        }}
      >
        {title}
      </Text>
      {right}
    </View>
  );
}
