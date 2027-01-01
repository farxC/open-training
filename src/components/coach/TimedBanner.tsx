import { useEffect } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "@/theme";

export interface BannerAction {
  label: string;
  onPress: () => void;
}

export interface BannerSpec {
  /** Changes with every new banner, so the timer restarts. */
  key: number;
  text: string;
  actions: BannerAction[];
}

export const BANNER_MS = 8000;

/** The temporary notice of S8 (there is no toast system): stays 8 s, then leaves. */
export function TimedBanner({ banner, onDismiss }: { banner: BannerSpec | null; onDismiss: () => void }) {
  const { colors } = useTheme();
  const key = banner?.key;
  useEffect(() => {
    if (key == null) return;
    const t = setTimeout(onDismiss, BANNER_MS);
    return () => clearTimeout(t);
  }, [key, onDismiss]);
  if (!banner) return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        left: 16,
        right: 16,
        bottom: 16,
        backgroundColor: colors["ink"],
        borderRadius: 14,
        paddingHorizontal: 16,
        paddingVertical: 6,
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 4,
      }}
    >
      <Text className="font-sans" style={{ flex: 1, minWidth: 140, color: colors["surface-card"], fontSize: 14, paddingVertical: 8 }}>
        {banner.text}
      </Text>
      {banner.actions.map((a) => (
        <TouchableOpacity
          key={a.label}
          accessibilityRole="button"
          accessibilityLabel={a.label}
          onPress={() => {
            onDismiss();
            a.onPress();
          }}
          style={{ minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: 8 }}
        >
          <Text className="font-sans" style={{ color: colors["surface-card"], fontSize: 14, fontWeight: "700", textDecorationLine: "underline" }}>
            {a.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
