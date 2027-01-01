import type { ComponentProps } from "react";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  icon?: ComponentProps<typeof MaterialCommunityIcons>["name"];
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost";
  disabled?: boolean;
};

export function ActionButton({
  label,
  icon,
  onPress,
  variant = "primary",
  disabled,
}: Props) {
  const { colors } = useTheme();
  const foreground = variant === "primary" ? colors["brand-ink"] : colors["brand-500"];
  return (
    <Button
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      variant={variant === "primary" ? "default" : "ghost"}
      size="none"
      className={cn(
        "min-h-[46px] gap-2 rounded-lg px-4 py-3",
        variant === "secondary" && "bg-accent web:hover:bg-accent/80",
      )}
    >
      {icon && (
        <MaterialCommunityIcons name={icon} size={18} color={foreground} />
      )}
      <Text
        className={cn(
          "text-[13px] font-semibold",
          variant !== "primary" &&
            "text-primary group-active:text-primary web:group-hover:text-primary",
        )}
      >
        {label}
      </Text>
    </Button>
  );
}

export function IconButton({
  label,
  icon,
  onPress,
}: Pick<Props, "icon" | "onPress"> & { label: string }) {
  const { colors } = useTheme();
  return (
    <Button
      accessibilityLabel={label}
      onPress={onPress}
      variant="ghost"
      size="none"
      className="h-11 w-11 rounded-full"
    >
      <MaterialCommunityIcons
        name={icon}
        size={22}
        color={colors["ink-soft"]}
      />
    </Button>
  );
}

export function FilterChip({
  label,
  active,
  onPress,
  radio,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  /** One choice inside a radiogroup: announced as "checked" rather than "selected". */
  radio?: boolean;
}) {
  return (
    <Button
      accessibilityLabel={label}
      // Button sets role="button", and `role` wins over `accessibilityRole` on web and Android.
      {...(radio ? { role: "radio" as const, accessibilityRole: "radio" as const } : {})}
      accessibilityState={radio ? { checked: active } : { selected: active }}
      onPress={onPress}
      variant="plain"
      size="none"
      className={cn(
        "min-h-9 rounded-full border border-border px-[15px] py-2",
        active && "border-foreground bg-foreground",
      )}
    >
      <Text
        className={cn(
          "text-xs font-semibold text-muted-foreground",
          active && "text-card",
        )}
      >
        {label}
      </Text>
    </Button>
  );
}
