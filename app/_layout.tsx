import "../global.css";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { HankenGrotesk_400Regular } from "@expo-google-fonts/hanken-grotesk/400Regular";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { AppShell } from "@/components/ui/AppShell";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppModalHost } from "@/components/AppModal";
import { SessionRecorderProvider } from "@/context/SessionRecorderContext";
import { startOutboxRunner } from "@/api/outbox";
import { initDatabase } from "@/db/client";
import { runMigrations } from "@/db/migrations";
import { ensureSkiaReady } from "@/skia/ensureSkiaReady";
import { ThemeProvider, useTheme } from "@/theme";

/**
 * Split out from RootLayout so the boot and error screens sit *inside*
 * ThemeProvider: the theme is known on the very first render, so the spinner
 * already appears in the right colors instead of flashing paper on a dark device.
 */
function RootLayoutInner() {
  const [fontsLoaded, fontError] = useFonts({
    "Hanken Grotesk": HankenGrotesk_400Regular,
    Fraunces: Fraunces_600SemiBold,
    "JetBrains Mono": JetBrainsMono_400Regular,
  });
  const [dbReady, setDbReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const { colors, scheme } = useTheme();

  useEffect(() => {
    // Skia's CanvasKit (WASM) runtime has no native equivalent to wait on — it's a
    // web-only async init, a no-op on native — so it waits alongside the DB the same
    // way. Without it, charts (VolumeChart) silently fail to draw once data exists.
    Promise.all([initDatabase(), ensureSkiaReady()])
      .then(() => {
        runMigrations();
        setDbReady(true);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[open-training] DB init failed:", msg);
        setInitError(msg);
      });
  }, []);

  // Coach: deliver what the outbox owes (foreground, backoff timer). A no-op
  // unless Coach is connected, so without it nothing touches the network.
  useEffect(() => {
    if (!dbReady) return;
    return startOutboxRunner();
  }, [dbReady]);

  // The status bar is the one piece of chrome Android hardcodes outside the JS
  // bundle (values/styles.xml pins it to #ffffff and values-night is empty), and
  // android/ is checked in, so app.json can't fix it without a prebuild. Setting
  // it here covers every platform at runtime instead.
  const statusBar = (
    <StatusBar style={scheme === "dark" ? "light" : "dark"} backgroundColor={colors.surface} />
  );

  if (initError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors["surface"],
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
        }}
      >
        {statusBar}
        <Text
          className="font-sans"
          style={{
            color: colors["accent-red"],
            fontWeight: "bold",
            marginBottom: 8,
          }}
        >
          Erro ao abrir os dados
        </Text>
        <Text
          className="font-sans"
          style={{ color: colors["ink-soft"], fontSize: 12, textAlign: "center" }}
        >
          {initError}
        </Text>
      </View>
    );
  }

  if (!dbReady || (!fontsLoaded && !fontError)) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors["surface"],
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {statusBar}
        <ActivityIndicator color={colors["ink"]} />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SessionRecorderProvider>
          <AppShell>
            {statusBar}
            <AppModalHost />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors["surface"] },
              }}
            >
              <Stack.Screen name="(tabs)" />
              <Stack.Screen
                name="session/new"
                options={{
                  presentation: "modal",
                  animation: "slide_from_bottom",
                }}
              />
              <Stack.Screen name="session/[id]" />
              <Stack.Screen name="exercises/[id]" />
              <Stack.Screen name="exercises/[id]/variations" />
              <Stack.Screen
                name="routine/new-split"
                options={{
                  presentation: "modal",
                  animation: "slide_from_bottom",
                }}
              />
              <Stack.Screen name="routine/[id]" />
              <Stack.Screen
                name="routine/program/new"
                options={{
                  presentation: "modal",
                  animation: "slide_from_bottom",
                }}
              />
              <Stack.Screen name="routine/program/[id]" />
              <Stack.Screen name="routine/program/week/[id]" />
            </Stack>
          </AppShell>
        </SessionRecorderProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <RootLayoutInner />
    </ThemeProvider>
  );
}
