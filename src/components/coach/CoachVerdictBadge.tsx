import { Text, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { toVerdictKey, VERDICTS } from "@/api/coachView";
import { useTheme } from "@/theme";
import { toneColors } from "./CoachUi";

/**
 * The one verdict badge of SPEC §0.2: rules state (`detection.state`) and AI
 * verdict share it. Icon + text always; `compact` keeps the icon only, for
 * dense rows whose accessible label already carries the text.
 */
export function CoachVerdictBadge({ value, compact }: { value: string | null | undefined; compact?: boolean }) {
  const { colors } = useTheme();
  const key = toVerdictKey(value);
  if (!key) return null;
  const meta = VERDICTS[key];
  const { fg, bg } = toneColors(colors, meta.tone);
  return (
    <View
      accessible={!compact}
      accessibilityLabel={compact ? undefined : meta.label}
      importantForAccessibility={compact ? "no" : "auto"}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 24,
        paddingHorizontal: compact ? 6 : 10,
        borderRadius: 999,
        backgroundColor: bg,
        alignSelf: "flex-start",
      }}
    >
      <MaterialCommunityIcons name={meta.icon as never} size={14} color={fg} />
      {!compact && (
        <Text className="font-sans" style={{ color: fg, fontSize: 12, fontWeight: "600" }}>
          {meta.label}
        </Text>
      )}
    </View>
  );
}
