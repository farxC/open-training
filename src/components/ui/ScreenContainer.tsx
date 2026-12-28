import type { ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { useTheme } from "@/theme";

/** Widest the content of a main screen grows; AppShell caps the shell at the same value. */
export const SCREEN_MAX_WIDTH = 1140;

type Props = {
  /** Screen title, drawn at the same spot and size on every main screen. */
  title?: string;
  /** Right side of the title row: the one primary action of the screen, if any. */
  actions?: ReactNode;
  children?: ReactNode;
  /** Let the container grow to fill its parent (screens that scroll a list inside). */
  fill?: boolean;
  style?: ViewStyle;
};

/**
 * Column shared by the main screens (Histórico, Rotina, Evolução, Ajustes):
 * one max width, one horizontal padding and one title row, so the titles line
 * up when moving between sections.
 */
export function ScreenContainer({ title, actions, children, fill = false, style }: Props) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  return (
    <View style={[styles.container, fill && { flex: 1 }, style]}>
      {title && (
        <View style={styles.titleRow}>
          <Text
            accessibilityRole="header"
            className="font-display"
            style={[styles.title, { color: colors["ink"] }, width < 360 && { fontSize: 28 }]}
          >
            {title}
          </Text>
          {actions}
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    maxWidth: SCREEN_MAX_WIDTH,
    alignSelf: "center",
    paddingHorizontal: 20,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 14,
    paddingBottom: 20,
  },
  title: { fontSize: 32, letterSpacing: -1 },
});
