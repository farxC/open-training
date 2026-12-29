import type { ComponentProps } from "react";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { cssInterop } from "nativewind";
import { cn } from "@/lib/utils";
import { TextClassContext } from "@/components/ui/text";
import { useContext } from "react";

export type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

type IconProps = ComponentProps<typeof MaterialCommunityIcons> & { className?: string };

function IconImpl(props: ComponentProps<typeof MaterialCommunityIcons>) {
  return <MaterialCommunityIcons {...props} />;
}

// className → style, so `text-primary` colors the glyph. Same job as the Lucide
// wrapper in the React Native Reusables registry, which is not used here:
// the app already ships @expo/vector-icons and has no network or extra icon set.
cssInterop(IconImpl, {
  className: { target: "style", nativeStyleToProp: { color: true } },
});

/** A MaterialCommunityIcons glyph that takes NativeWind color classes. */
export function Icon({ className, size = 16, ...props }: IconProps) {
  const textClass = useContext(TextClassContext);
  return (
    <IconImpl
      className={cn("text-foreground", textClass, className)}
      size={size}
      {...props}
    />
  );
}
