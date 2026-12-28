import { createContext, useContext } from "react";
import { useWindowDimensions, type ViewStyle } from "react-native";

/** Same breakpoint AppShell uses to swap the bottom tabs for the sidebar. */
export const DESKTOP_MIN_WIDTH = 960;

/** Width of the collapsed sidebar rail (DesktopNavigation), kept uncovered. */
export const SIDEBAR_RAIL_WIDTH = 94;

/** Width of the sidebar once the user expands it. */
export const SIDEBAR_EXPANDED_WIDTH = 228;

/** Current sidebar width, published by AppShell so a dialog (which renders in a
 *  portal above everything) knows how much room on the left to leave free. */
export const SidebarWidthContext = createContext<number>(SIDEBAR_RAIL_WIDTH);

export const DIALOG_MAX_WIDTH = 640;

export type DialogLayout = {
  desktop: boolean;
  /** Space on the left the dialog and its scrim leave free for the sidebar. */
  leftInset: number;
  /** Position of the dialog inside the full-screen overlay. */
  overlay: ViewStyle;
  /** Size and corners of the dialog panel. */
  panel: ViewStyle;
};

/**
 * A "70%" max height of the sheet is a share of the window. As a percentage it
 * would be a share of the portal wrapper, which shrinks to its content on web,
 * and the panel would end short of the bottom edge.
 */
function windowShare(value: ViewStyle["maxHeight"], height: number): ViewStyle["maxHeight"] {
  if (typeof value !== "string" || !value.endsWith("%")) return value;
  return Math.round((height * parseFloat(value)) / 100);
}

/**
 * Desktop: a centered dialog (max 640px) beside the sidebar. Mobile: a bottom
 * sheet. `sheetMinHeight`/`sheetMaxHeight` only apply to the sheet; on desktop
 * the panel takes a fixed share of the window height so it does not jump
 * around as a list filters.
 */
export function dialogLayout(
  width: number,
  height: number,
  options: {
    sheetMinHeight?: ViewStyle["minHeight"];
    sheetMaxHeight?: ViewStyle["maxHeight"];
    desktopHeight?: number;
    /** Width the sidebar currently takes; defaults to the collapsed rail. */
    sidebarWidth?: number;
  } = {},
): DialogLayout {
  const desktop = width >= DESKTOP_MIN_WIDTH;
  if (desktop) {
    const sidebarWidth = options.sidebarWidth ?? SIDEBAR_RAIL_WIDTH;
    return {
      desktop,
      leftInset: sidebarWidth,
      overlay: { flex: 1, justifyContent: "center", paddingLeft: sidebarWidth, paddingHorizontal: 24 },
      panel: {
        alignSelf: "center",
        width: "100%",
        maxWidth: DIALOG_MAX_WIDTH,
        ...(options.desktopHeight
          ? { height: Math.min(options.desktopHeight, Math.round(height * 0.8)) }
          : { maxHeight: Math.round(height * 0.8) }),
        borderRadius: 24,
        overflow: "hidden",
      },
    };
  }
  return {
    desktop,
    leftInset: 0,
    overlay: { flex: 1, justifyContent: "flex-end" },
    panel: {
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      maxHeight: windowShare(options.sheetMaxHeight ?? "88%", height),
      ...(options.sheetMinHeight ? { minHeight: options.sheetMinHeight } : {}),
    },
  };
}

export function useDialogLayout(
  options: Parameters<typeof dialogLayout>[2] = {},
): DialogLayout {
  const { width, height } = useWindowDimensions();
  const sidebarWidth = useContext(SidebarWidthContext);
  return dialogLayout(width, height, { sidebarWidth, ...options });
}
