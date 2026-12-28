import { ToggleGroup, ToggleGroupIcon, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";
import type { ThemePreference } from "@/theme";
import { cn } from "@/lib/utils";

const OPTIONS: {
  key: ThemePreference;
  label: string;
  icon: "white-balance-sunny" | "weather-night" | "cellphone-cog";
}[] = [
  { key: "light", label: "Claro", icon: "white-balance-sunny" },
  { key: "dark", label: "Escuro", icon: "weather-night" },
  { key: "system", label: "Sistema", icon: "cellphone-cog" },
];

/**
 * Claro / Escuro / Sistema as a single-choice ToggleGroup. On web the primitive renders
 * Radix items with `role="radio"` and `aria-checked`, so a screen reader announces the
 * checked option; on native it reports the selected state. Full width on a phone, where the
 * three segments share the card; content-sized and left-aligned from the `sm` breakpoint up.
 *
 * The chosen option does not rely on color alone: a 2px primary border, a check mark and a
 * semibold primary label. The others are muted text with no border of their own.
 */
export function ThemePicker() {
  const { preference, setPreference } = useTheme();

  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={preference}
      // A single group lets the active item be toggled off; a theme always has one choice.
      onValueChange={(value) => {
        if (value) setPreference(value as ThemePreference);
      }}
      accessibilityLabel="Tema"
      className="w-full self-stretch sm:w-fit sm:self-start"
    >
      {OPTIONS.map((option, index) => {
        const selected = option.key === preference;
        return (
          <ToggleGroupItem
            key={option.key}
            value={option.key}
            accessibilityLabel={option.label}
            // The primitive hardcodes role="radio"; a single-choice group is a radio group.
            role="radio"
            isFirst={index === 0}
            isLast={index === OPTIONS.length - 1}
            className={cn("min-h-11 flex-1 gap-2 px-4 sm:flex-none", selected && "border-2 border-primary")}
          >
            <ToggleGroupIcon
              name={selected ? "check" : option.icon}
              size={selected ? 14 : 15}
              className={selected ? "text-primary" : "text-ink-mute"}
            />
            <Text className={cn("text-[13px]", selected ? "font-semibold text-primary" : "text-ink-mute")}>
              {option.label}
            </Text>
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
