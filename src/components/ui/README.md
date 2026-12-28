# UI components

Components here are copied from React Native Reusables (shadcn for React
Native) and adapted: `button`, `card`, `badge`, `dialog`, `alert-dialog`,
`checkbox`, `tabs`, `toggle`, `toggle-group`, `separator`, `tooltip`, `text`.
They sit on `@rn-primitives/*` with NativeWind 4 / Tailwind 3. Expo 52 and
React 18 are preserved.

## Compatibility notes (React 18 / Expo 52)

- `@rn-primitives/*` is pinned to `~1.2.0`. The 1.5.x line is written for
  React 19 (`ref` as a prop) and loses the Radix anchor ref on React 18 web.
- Anything Radix wraps with `asChild` (Button as a tooltip trigger, dialog
  overlays) must use `React.forwardRef`.
- `metro.config.js` enables package `exports` only for `@radix-ui/utils/*`;
  `babel.config.js` adds `@babel/plugin-transform-class-static-block`.
- Use `tailwind-merge` 2.x (Tailwind 3). Some copied classes are Tailwind 4
  only and are simply ignored.
- On web a Tailwind class beats the same property passed through `style`.
  Button therefore keeps gap and radius in its size variants; use
  `size="none"` and set them at the call site.
- Local additions to `Button`: variant `plain` (opacity feedback, no fill) and
  size `none` (no padding or radius). `secondary` maps to the `muted` token.
- Icons come from `@expo/vector-icons` through `icon.tsx` (no lucide).
- There is no Drawer in RNR; bottom-sheet layouts stay on `dialogLayout`.

## Tokens

shadcn names (`background`, `foreground`, `card`, `popover`, `primary`,
`muted`, `destructive`, `border`, `input`, `ring`, `chart-1..5`) are aliases of
the tokens in `src/theme/palette.js` (see `tailwind.config.js`). `secondary`
keeps its existing meaning. No color literals outside `src/theme`.

## App pieces

`AppShell` provides the animated desktop navigation and the `PortalHost`.
Mobile uses the existing Expo Router tabs. `ActionButton`, `IconButton` and
`FilterChip` are the shared controls. `ThemePicker` is a `ToggleGroup`;
`AppModal` renders confirmations with `AlertDialog`.

Colors come from `src/theme/palette.js` (light and dark), read through
`useTheme()` in components and through token classes in Tailwind. Carmine is
for actions/selection; slate blue for charts; gold for records; green for
progress. Fonts are bundled locally through expo-font.

The former `/ui-prototype` bookmark redirects to the implemented application.

Documentation: https://reactnativereusables.com
