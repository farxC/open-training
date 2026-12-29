import { useEffect, useRef, useState, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { router, usePathname } from "expo-router";
import { PortalHost } from "@rn-primitives/portal";
import { DesktopNavigation } from "./DesktopNavigation";
import { NewSessionSheet } from "@/components/NewSessionSheet";
import { NewSessionSheetProvider } from "@/context/NewSessionSheetContext";
import { useRegisterWorkout } from "@/hooks/useRegisterWorkout";
import { SIDEBAR_EXPANDED_WIDTH, SIDEBAR_RAIL_WIDTH, SidebarWidthContext } from "./dialogLayout";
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
  return (
    <NewSessionSheetProvider>
      <Shell>{children}</Shell>
    </NewSessionSheetProvider>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const register = useRegisterWorkout();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  const desktop = width >= 960;
  const [expanded, setExpanded] = useState(false);
  // Detail screens (an exercise, a session) keep highlighting the section the
  // user came from; only screens that belong to a section update it.
  const lastSection = useRef<NavSection | null>(null);
  const active = resolveActiveNav(pathname, lastSection.current);
  useEffect(() => {
    const section = navSectionForPath(pathname);
    if (section && section !== "inherit") lastSection.current = section;
  }, [pathname]);

  return (
    <SidebarWidthContext.Provider
      value={expanded ? SIDEBAR_EXPANDED_WIDTH : SIDEBAR_RAIL_WIDTH}
    >
    <View
      style={{ flex: 1, flexDirection: "row", backgroundColor: colors["surface"] }}
    >
      {desktop && (
        <DesktopNavigation
          items={navigation}
          current={active === "Ajustes" ? null : active}
          settingsActive={active === "Ajustes"}
          onCreate={register.press}
          createLabel={register.label}
          elapsedLabel={register.elapsedLabel}
          onSettings={() => router.push("/settings")}
          expanded={expanded}
          onExpandedChange={setExpanded}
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
    {/* Where RNR dialogs and tooltips render on native. Inside the provider so a
        dialog still sees the sidebar width. On web the primitives use Radix portals. */}
    <PortalHost />
    <NewSessionSheet />
    </SidebarWidthContext.Provider>
  );
}
