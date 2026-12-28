import { dialogLayout, SIDEBAR_EXPANDED_WIDTH, SIDEBAR_RAIL_WIDTH } from "./dialogLayout";

describe("dialogLayout", () => {
  it("centers a 640px dialog beside the sidebar on desktop", () => {
    const layout = dialogLayout(1920, 1080, { desktopHeight: 720 });
    expect(layout.desktop).toBe(true);
    expect(layout.leftInset).toBe(SIDEBAR_RAIL_WIDTH);
    expect(layout.overlay.justifyContent).toBe("center");
    expect(layout.panel.maxWidth).toBe(640);
    expect(layout.panel.height).toBe(720);
  });

  it("leaves the whole expanded sidebar uncovered", () => {
    const layout = dialogLayout(1920, 1080, { sidebarWidth: SIDEBAR_EXPANDED_WIDTH });
    expect(layout.leftInset).toBe(228);
    expect(layout.overlay.paddingLeft).toBe(228);
  });

  it("ignores the sidebar width on mobile", () => {
    expect(dialogLayout(390, 844, { sidebarWidth: SIDEBAR_EXPANDED_WIDTH }).leftInset).toBe(0);
  });

  it("caps the desktop height at 80% of a short window", () => {
    expect(dialogLayout(1200, 600, { desktopHeight: 720 }).panel.height).toBe(480);
  });

  it("is a bottom sheet under 960px", () => {
    const layout = dialogLayout(390, 844, { sheetMinHeight: "62%" });
    expect(layout.desktop).toBe(false);
    expect(layout.leftInset).toBe(0);
    expect(layout.overlay.justifyContent).toBe("flex-end");
    expect(layout.panel.minHeight).toBe("62%");
    expect(layout.panel.maxHeight).toBe("88%");
  });

  it("switches at exactly 960px, like the sidebar", () => {
    expect(dialogLayout(959, 800).desktop).toBe(false);
    expect(dialogLayout(960, 800).desktop).toBe(true);
  });
});
