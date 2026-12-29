import * as React from 'react';
import { DialogContent } from '@/components/ui/dialog';
import { useDialogLayout, type DialogLayout } from '@/components/ui/dialogLayout';
import { cn } from '@/lib/utils';

type SheetDialogContentProps = Omit<
  React.ComponentProps<typeof DialogContent>,
  'hideClose' | 'overlayClassName' | 'style'
> & {
  /** Sizing, see `dialogLayout`. Only the sheet options matter on mobile. */
  layoutOptions?: Parameters<typeof useDialogLayout>[0];
  /** Desktop panel width; defaults to the full 640 of `dialogLayout`. */
  desktopMaxWidth?: number;
};

/**
 * The app's dialog shape, on top of the React Native Reusables `Dialog`:
 * a centered panel beside the sidebar on desktop, a bottom sheet on mobile.
 * It draws no close button; each dialog owns its header. The panel padding is
 * zero, so content lays out edge to edge.
 *
 * The overlay alignment and the corner radii are classes, not `style`: on web a
 * utility class beats the same property passed through `style`.
 */
function SheetDialogContent({
  className,
  layoutOptions,
  desktopMaxWidth,
  ...props
}: SheetDialogContentProps) {
  const layout: DialogLayout = useDialogLayout(layoutOptions);
  // The portal wrapper around the panel shrinks to its content, so a "100%"
  // width would collapse; a narrower panel gets its width fixed instead.
  const panelStyle =
    desktopMaxWidth && layout.desktop ? { ...layout.panel, width: desktopMaxWidth, maxWidth: desktopMaxWidth } : layout.panel;
  return (
    <DialogContent
      hideClose
      overlayClassName={layout.desktop ? 'items-center justify-center p-6' : 'items-stretch justify-end p-0'}
      className={cn(
        'mx-0 max-w-none gap-0 overflow-hidden p-0 sm:max-w-none',
        layout.desktop ? 'rounded-3xl' : 'rounded-b-none rounded-t-[28px] border-x-0 border-b-0',
        className
      )}
      style={panelStyle}
      {...props}
    />
  );
}

export { SheetDialogContent };
