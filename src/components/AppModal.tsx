import { useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Text } from "@/components/ui/text";

type AppModalVariant = "cancel" | "destructive" | "neutral";

type AppModalAction = {
  label: string;
  variant: AppModalVariant;
  onPress?: () => void;
};

type AppModalRequest = {
  title: string;
  message: string;
  actions: AppModalAction[];
} | null;

let currentRequest: AppModalRequest = null;
const listeners = new Set<() => void>();

function setRequest(request: AppModalRequest): void {
  currentRequest = request;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): AppModalRequest {
  return currentRequest;
}

/** Alert.alert is a no-op on react-native-web and window.confirm can't be styled — this
 * renders our own centered AlertDialog (React Native Reusables), which works on both. */
export function confirmAction(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void
): void {
  setRequest({
    title,
    message,
    actions: [
      { label: "Cancelar", variant: "cancel" },
      { label: confirmLabel, variant: "destructive", onPress: onConfirm },
    ],
  });
}

export function notify(title: string, message: string): void {
  setRequest({
    title,
    message,
    actions: [{ label: "OK", variant: "neutral" }],
  });
}

function handleAction(action: AppModalAction): void {
  setRequest(null);
  if (action.onPress) setTimeout(action.onPress, 0);
}

export function AppModalHost() {
  const request = useSyncExternalStore(subscribe, getSnapshot);

  if (!request) return null;

  // Android hardware back button, Escape and an outside tap all dismiss — treat it as pressing
  // the first action (Cancelar for confirmAction, the single OK for notify), so the dialog never
  // has no way out. After an action press the request is already cleared, so this is skipped.
  const handleOpenChange = (open: boolean) => {
    if (!open && getSnapshot() === request) handleAction(request.actions[0]);
  };

  return (
    <AlertDialog open onOpenChange={handleOpenChange}>
      <AlertDialogContent className="max-w-[340px] rounded-3xl bg-card p-6 sm:max-w-[340px]">
        <AlertDialogHeader className="items-stretch">
          <AlertDialogTitle className="font-display text-left text-xl tracking-tight">
            {request.title}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-left text-sm leading-5 text-muted-foreground">
            {request.message}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-row justify-end gap-3">
          {request.actions.map((action) => {
            const onPress = () => handleAction(action);
            if (action.variant === "cancel") {
              return (
                <AlertDialogCancel key={action.label} onPress={onPress} className="rounded-xl">
                  <Text>{action.label}</Text>
                </AlertDialogCancel>
              );
            }
            if (action.variant === "destructive") {
              return (
                <AlertDialogAction
                  key={action.label}
                  variant="destructive"
                  onPress={onPress}
                  className="rounded-xl"
                >
                  <Text>{action.label}</Text>
                </AlertDialogAction>
              );
            }
            return (
              <AlertDialogAction
                key={action.label}
                onPress={onPress}
                className="rounded-xl bg-foreground web:hover:bg-foreground/90 active:bg-foreground/90"
              >
                <Text className="text-card">{action.label}</Text>
              </AlertDialogAction>
            );
          })}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
