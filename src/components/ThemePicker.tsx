import { ToggleGroup, ToggleGroupIcon, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";
import type { ThemePreference } from "@/theme";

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
 * checked option; on native it reports the selected state. Content-sized and left-aligned:
 * three short words do not need the full width to be tappable.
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
      className="self-start"
    >
      {OPTIONS.map((option, index) => (
        <ToggleGroupItem
          key={option.key}
          value={option.key}
          accessibilityLabel={option.label}
          // The primitive hardcodes role="button"; a single-choice group is a radio group.
          role="radio"
          isFirst={index === 0}
          isLast={index === OPTIONS.length - 1}
          className="min-h-11 gap-2 px-4"
        >
          <ToggleGroupIcon name={option.icon} size={15} />
          <Text className="text-[13px]">{option.label}</Text>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
