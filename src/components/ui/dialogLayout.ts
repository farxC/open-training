import { useWindowDimensions, type ViewStyle } from "react-native";

/** Same breakpoint AppShell uses to swap the bottom tabs for the sidebar. */
export const DESKTOP_MIN_WIDTH = 960;

/** Width of the collapsed sidebar rail (DesktopNavigation), kept uncovered. */
export const SIDEBAR_RAIL_WIDTH = 94;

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
 * Desktop: a centered dialog (max 640px) beside the sidebar. Mobile: a bottom
 * sheet. `sheetMinHeight`/`sheetMaxHeight` only apply to the sheet; on desktop
 * the panel takes a fixed share of the window height so it does not jump
 * around as a list filters.
 */
export function dialogLayout(
  width: number,
  height: number,
  options: { sheetMinHeight?: ViewStyle["minHeight"]; sheetMaxHeight?: ViewStyle["maxHeight"]; desktopHeight?: number } = {},
): DialogLayout {
  const desktop = width >= DESKTOP_MIN_WIDTH;
  if (desktop) {
    return {
      desktop,
      leftInset: SIDEBAR_RAIL_WIDTH,
      overlay: { flex: 1, justifyContent: "center", paddingLeft: SIDEBAR_RAIL_WIDTH, paddingHorizontal: 24 },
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
      maxHeight: options.sheetMaxHeight ?? "88%",
      ...(options.sheetMinHeight ? { minHeight: options.sheetMinHeight } : {}),
    },
  };
}

export function useDialogLayout(
  options: Parameters<typeof dialogLayout>[2] = {},
): DialogLayout {
  const { width, height } = useWindowDimensions();
  return dialogLayout(width, height, options);
}
