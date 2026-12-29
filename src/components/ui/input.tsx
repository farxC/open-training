import { cn } from '@/lib/utils';
import { useTheme } from '@/theme';
import * as React from 'react';
import { Platform, TextInput } from 'react-native';

type InputProps = React.ComponentProps<typeof TextInput>;

/**
 * React Native Reusables `Input`: a 44px field (the touch target the logging
 * screens need) in the palette. `placeholderTextColor` comes from the theme
 * because the `placeholder:` variant does nothing on native.
 */
const Input = React.forwardRef<TextInput, InputProps>(function Input(
  { className, placeholderTextColor, ...props },
  ref
) {
  const { colors } = useTheme();
  return (
    <TextInput
      ref={ref}
      className={cn(
        'border-input bg-background text-foreground flex h-11 min-w-0 flex-row items-center rounded-md border px-3 py-1 font-sans text-base leading-5',
        props.editable === false && 'opacity-50',
        Platform.select({
          web: 'focus-visible:border-ring focus-visible:ring-ring/50 outline-none transition-[color,box-shadow] focus-visible:ring-[3px] disabled:cursor-not-allowed',
        }),
        className
      )}
      placeholderTextColor={placeholderTextColor ?? colors['ink-mute']}
      {...props}
    />
  );
});

export { Input };
export type { InputProps };
