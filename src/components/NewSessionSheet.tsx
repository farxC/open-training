import { useCallback, useRef } from "react";
import { Platform, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NewSessionContent } from "@/components/NewSessionContent";
import { Dialog } from "@/components/ui/dialog";
import { useDialogLayout } from "@/components/ui/dialogLayout";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { useNewSessionSheet } from "@/context/NewSessionSheetContext";

/**
 * "Registrar treino" as a dialog on desktop and a bottom sheet on mobile,
 * opened by the "+" of the tab bar and the sidebar. Mounted once in AppShell.
 */
export function NewSessionSheet() {
  const { isOpen, close } = useNewSessionSheet();
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
      <SheetContent />
    </Dialog>
  );
}

function SheetContent() {
  const { close } = useNewSessionSheet();
  const layout = useDialogLayout();
  const insets = useSafeAreaInsets();
  const primaryRef = useRef<View>(null);

  // "Começar" is the first thing a keyboard or screen reader lands on, when the
  // day has a suggestion; otherwise the dialog picks its first control.
  const handleOpenAutoFocus = useCallback((event: Event) => {
    if (!primaryRef.current) return;
    event.preventDefault();
    primaryRef.current.focus();
  }, []);

  return (
    <SheetDialogContent
      desktopMaxWidth={560}
      aria-describedby={undefined}
      {...(Platform.OS === "web" ? { onOpenAutoFocus: handleOpenAutoFocus } : {})}
    >
      <ScrollView
        style={{ flexGrow: 0 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 24, paddingBottom: 24 + (layout.desktop ? 0 : insets.bottom) }}
      >
        <NewSessionContent
          variant="sheet"
          primaryRef={primaryRef}
          onClose={close}
          onStarted={() => {
            close();
            router.push("/session/new");
          }}
          onOtherDay={(split, date) => {
            close();
            router.push({
              pathname: "/session/new",
              params: { splitId: String(split.id), date, changeUnit: "1" },
            });
          }}
        />
      </ScrollView>
    </SheetDialogContent>
  );
}
