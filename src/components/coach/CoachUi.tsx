import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { ActionButton } from "@/components/ui/ActionButton";
import { useTheme } from "@/theme";

type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export const CARD = "bg-surface-card rounded-2xl p-4 border border-surface-border";

export function SectionLabel({ children }: { children: string }) {
  return (
    <Text
      accessibilityRole="header"
      className="font-sans text-ink-mute"
      style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 10 }}
    >
      {children}
    </Text>
  );
}

export function FieldLabel({ children }: { children: string }) {
  return (
    <Text
      className="font-sans text-ink-mute"
      style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 6, marginTop: 14 }}
    >
      {children}
    </Text>
  );
}

export type Tone = "neutral" | "amber" | "red" | "green" | "blue";

/** Token pairs (text / background) of each tone, from the SPEC's contrast table. */
export function toneColors(colors: Record<string, string>, tone: Tone) {
  switch (tone) {
    case "amber":
      return { fg: colors["accent-amber-ink"], bg: colors["accent-amber-soft"] };
    case "red":
      return { fg: colors["accent-red-ink"], bg: colors["accent-red-soft"] };
    case "green":
      return { fg: colors["accent-green"], bg: colors["accent-green-soft"] };
    case "blue":
      return { fg: colors["secondary"], bg: colors["secondary-soft"] };
    default:
      return { fg: colors["ink-soft"], bg: colors["surface-tint"] };
  }
}

/** Status dot + text: the colour never stands alone. */
export function StatusLine({ tone, text }: { tone: Tone; text: string }) {
  const { colors } = useTheme();
  const dot =
    tone === "green"
      ? colors["accent-green"]
      : tone === "amber"
        ? colors["accent-amber"]
        : tone === "red"
          ? colors["accent-red"]
          : colors["ink-mute"];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
      <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>
        {text}
      </Text>
    </View>
  );
}

interface NoticeProps {
  tone?: Tone;
  icon: IconName;
  title: string;
  text?: string;
  action?: { label: string; onPress: () => void; busy?: boolean };
  secondary?: { label: string; onPress: () => void };
  /** Announced by screen readers when it appears (errors, ready, no key). */
  live?: boolean;
}

/** `CoachStatusNotice` of the SPEC §3: icon, title, one line, at most two actions. */
export function CoachStatusNotice({ tone = "neutral", icon, title, text, action, secondary, live }: NoticeProps) {
  const { colors } = useTheme();
  const { fg, bg } = toneColors(colors, tone);
  return (
    <View
      accessibilityRole={live ? "alert" : undefined}
      accessibilityLiveRegion={live ? "polite" : undefined}
      style={{ backgroundColor: bg, borderRadius: 16, padding: 14, gap: 6 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <MaterialCommunityIcons name={icon} size={20} color={fg} />
        <Text className="font-sans" style={{ color: fg, fontWeight: "700", fontSize: 14, flex: 1 }}>
          {title}
        </Text>
      </View>
      {text ? (
        <Text className="font-sans" style={{ color: fg, fontSize: 13, lineHeight: 18 }}>
          {text}
        </Text>
      ) : null}
      {(action || secondary) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
          {action && (
            <View>
              <ActionButton label={action.busy ? "Aguarde…" : action.label} onPress={action.onPress} disabled={action.busy} />
            </View>
          )}
          {secondary && (
            <View>
              <ActionButton variant="secondary" label={secondary.label} onPress={secondary.onPress} />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

/** A tappable row of a card: title, optional detail lines and a chevron. */
export function CardRow({
  title,
  lines,
  onPress,
  right,
  accessibilityLabel,
}: {
  title: string;
  lines?: string[];
  onPress?: () => void;
  right?: ReactNode;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
      <View style={{ flex: 1 }}>
        <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>
          {title}
        </Text>
        {lines?.map((l) => (
          <Text key={l} className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 2 }}>
            {l}
          </Text>
        ))}
      </View>
      {right}
      {onPress && <MaterialCommunityIcons name="chevron-right" size={22} color={colors["ink-mute"]} />}
    </View>
  );
  if (!onPress) return body;
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} onPress={onPress}>
      {body}
    </TouchableOpacity>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <ActivityIndicator size="small" color={colors["ink"]} />
      {label ? (
        <Text className="font-sans text-ink-mute" style={{ fontSize: 13 }}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

/** Progress bar with `progressbar` semantics. `now` of `max`. */
export function ProgressBar({ now, max, label }: { now: number; max: number; label: string }) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now }}
      style={{ height: 8, borderRadius: 4, backgroundColor: colors["surface-tint"], overflow: "hidden" }}
    >
      <View style={{ width: `${Math.round((now / max) * 100)}%`, height: 8, backgroundColor: colors["brand-500"] }} />
    </View>
  );
}
