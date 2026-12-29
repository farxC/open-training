import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

export interface ActionSheetItem {
  key: string;
  label: string;
  /** MaterialCommunityIcons glyph. */
  icon?: IconName;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

interface Props {
  open: boolean;
  title: string;
  items: ActionSheetItem[];
  onClose: () => void;
}

/**
 * The "⋯" menu: a short list of actions in a bottom sheet (mobile) or a small
 * centered panel (desktop). It is a `Dialog`, not a dropdown, so it needs no
 * extra primitive and works the same on every platform.
 *
 * An action runs after the sheet has closed. That order matters on web: a
 * follow-up `Modal` or dialog opened while this one is still mounted would sit
 * under its focus trap and could not be clicked.
 */
export function ActionSheet({ open, title, items, onClose }: Props) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetDialogContent
        desktopMaxWidth={360}
        layoutOptions={{ sheetMaxHeight: "70%" }}
        aria-describedby={undefined}
      >
        <View className="px-5 pb-1 pt-5">
          <DialogTitle className="font-display text-lg leading-6">{title}</DialogTitle>
        </View>
        <View className="px-2 pb-4 pt-1">
          {items.map((item) => (
            <Button
              key={item.key}
              variant="ghost"
              size="none"
              disabled={item.disabled}
              className="h-12 justify-start gap-3 rounded-xl px-3"
              onPress={() => {
                onClose();
                setTimeout(item.onPress, 0);
              }}
            >
              {item.icon ? (
                <Icon
                  name={item.icon}
                  size={20}
                  className={cn(item.destructive ? "text-destructive" : "text-muted-foreground")}
                />
              ) : null}
              <Text className={cn("text-base", item.destructive && "text-destructive")}>{item.label}</Text>
            </Button>
          ))}
        </View>
      </SheetDialogContent>
    </Dialog>
  );
}
