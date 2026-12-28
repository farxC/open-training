import { Tabs, router } from "expo-router";
import { Pressable, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@/components/ui/text";
import { useRegisterWorkout } from "@/hooks/useRegisterWorkout";
import { useTheme } from "@/theme";

/**
 * The raised "+" in the middle of the bar. It opens the "Registrar treino"
 * sheet; while a workout runs it shows the time instead and goes back to it.
 */
function RegisterTabButton() {
  const { colors } = useTheme();
  const { press, elapsedLabel, label } = useRegisterWorkout();
  return (
    <View style={{ flex: 1, minWidth: 64, alignItems: "center" }}>
      <Pressable
        role="button"
        accessibilityRole="button"
        aria-label={label}
        accessibilityLabel={label}
        onPress={press}
        className="active:opacity-85"
        style={{
          width: 52,
          height: 52,
          marginTop: -12,
          borderRadius: 26,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors["brand-500"],
          shadowColor: colors.shadow,
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.25,
          shadowRadius: 8,
          elevation: 6,
        }}
      >
        {elapsedLabel ? (
          <>
            <Text aria-hidden className="font-data text-xs" style={{ color: colors["brand-ink"] }}>
              {elapsedLabel}
            </Text>
            <View
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                width: 12,
                height: 12,
                borderRadius: 6,
                borderWidth: 2,
                borderColor: colors["surface-card"],
                backgroundColor: colors["accent-green"],
              }}
            />
          </>
        ) : (
          <Ionicons name="add" size={28} color={colors["brand-ink"]} />
        )}
      </Pressable>
    </View>
  );
}

export default function TabLayout() {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = width >= 960;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors["surface"] },
        // The navigator's default height (49) clips the label, so the height is
        // explicit: border + top padding + icon + label + bottom padding.
        tabBarStyle: desktop
          ? { display: "none" }
          : {
              backgroundColor: colors["surface-card"],
              borderTopColor: colors["surface-border"],
              borderTopWidth: 1,
              height: 61 + Math.max(insets.bottom, 8),
              paddingBottom: Math.max(insets.bottom, 8),
              paddingTop: 8,
              overflow: "visible",
            },
        tabBarItemStyle: { minWidth: 64 },
        tabBarActiveTintColor: colors["brand-500"],
        tabBarInactiveTintColor: colors["ink-mute"],
        tabBarLabelStyle: { fontSize: 11, lineHeight: 14, fontWeight: "600" },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Histórico",
          tabBarIcon: ({ color }) => <Ionicons name="list-outline" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="routine"
        options={{
          title: "Rotina",
          tabBarIcon: ({ color }) => <Ionicons name="calendar-outline" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="register"
        options={{
          title: "Registrar treino",
          tabBarButton: () => <RegisterTabButton />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Evolução",
          tabBarIcon: ({ color }) => <Ionicons name="stats-chart-outline" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings-tab"
        options={{
          title: "Ajustes",
          tabBarIcon: ({ color }) => <Ionicons name="settings-outline" size={22} color={color} />,
        }}
        listeners={{
          tabPress: (event) => {
            event.preventDefault();
            router.push("/settings");
          },
        }}
      />
      {/* The old "Treino" tab: the "+" took its job. The route stays for old links. */}
      <Tabs.Screen name="workout" options={{ href: null }} />
    </Tabs>
  );
}
