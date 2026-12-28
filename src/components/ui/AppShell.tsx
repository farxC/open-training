import { useEffect, useRef, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { router, usePathname } from "expo-router";
import { DesktopNavigation } from "./DesktopNavigation";
import { useTheme } from "@/theme";
import { navSectionForPath, resolveActiveNav, type NavSection } from "@/utils/navigation";

const navigation = [
  { page: "Histórico", icon: "view-day-outline" as const, href: "/" as const },
  {
    page: "Rotina",
    icon: "calendar-blank-outline" as const,
    href: "/routine" as const,
  },
  { page: "Evolução", icon: "chart-line" as const, href: "/profile" as const },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  const desktop = width >= 960;
  // Detail screens (an exercise, a session) keep highlighting the section the
  // user came from; only screens that belong to a section update it.
  const lastSection = useRef<NavSection | null>(null);
  const active = resolveActiveNav(pathname, lastSection.current);
  useEffect(() => {
    const section = navSectionForPath(pathname);
    if (section && section !== "inherit") lastSection.current = section;
  }, [pathname]);

  return (
    <View
      style={{ flex: 1, flexDirection: "row", backgroundColor: colors["surface"] }}
    >
      {desktop && (
        <DesktopNavigation
          items={navigation}
          current={active === "Ajustes" ? null : active}
          settingsActive={active === "Ajustes"}
          onCreate={() => router.push("/session/new")}
          onSettings={() => router.push("/settings")}
          onSelect={(page) => {
            const item = navigation.find((entry) => entry.page === page);
            if (item) router.navigate(item.href);
          }}
        />
      )}
      <View
        style={{
          flex: 1,
          minWidth: 0,
          paddingHorizontal: desktop ? 28 : 0,
          paddingVertical: desktop ? 22 : 0,
        }}
      >
        <View
          style={{
            flex: 1,
            width: "100%",
            maxWidth: 1140,
            alignSelf: "center",
          }}
        >
          {children}
        </View>
      </View>
    </View>
  );
}
