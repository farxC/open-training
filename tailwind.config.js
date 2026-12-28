const plugin = require("tailwindcss/plugin");
const { light, dark, CLASS_TOKENS } = require("./src/theme/palette");

/**
 * "#f4f2ee" → "244 242 238".
 *
 * Space-separated channels rather than the hex itself, because that is the form
 * the native runtime can actually take apart: react-native-css-interop's
 * getColorArgs (runtime/native/resolve-value.js) splits each argument on
 * /[,\s\/]/, so `rgb(var(--color-surface) / 1)` becomes four args and resolves
 * to rgba(244, 242, 238, 1). A hex inside var() never reaches that path.
 */
function toChannels(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
}

function varsFor(palette) {
  return Object.fromEntries(
    CLASS_TOKENS.map((token) => [`--color-${token}`, toChannels(palette[token])])
  );
}

/** `surface-card` → the class color `rgb(var(--color-surface-card) / <alpha-value>)`. */
function ref(token) {
  return `rgb(var(--color-${token}) / <alpha-value>)`;
}

module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  // Must be "class", not "media": react-native-css-interop's web colorScheme.set()
  // throws outright under "media", so the user could never pick a theme in the
  // browser. NOTE: this flag is baked into the compiled CSS, so changing it
  // requires `npx expo start -c` — a stale Metro cache reports the old value.
  darkMode: "class",
  theme: {
    extend: {
      // Every color points at a CSS variable instead of a literal, so a single
      // class (`bg-surface`) resolves per scheme and the ~425 existing class
      // usages became theme-aware without a single call-site edit.
      colors: {
        surface: {
          DEFAULT: ref("surface"),
          card: ref("surface-card"),
          elevated: ref("surface-elevated"),
          raised: ref("surface-raised"),
          tint: ref("surface-tint"),
          border: ref("surface-border"),
          "border-strong": ref("surface-border-strong"),
        },
        ink: {
          DEFAULT: ref("ink"),
          soft: ref("ink-soft"),
          mute: ref("ink-mute"),
          faint: ref("ink-faint"),
        },
        brand: {
          100: ref("brand-100"),
          200: ref("brand-200"),
          300: ref("brand-300"),
          400: ref("brand-400"),
          500: ref("brand-500"),
          600: ref("brand-600"),
          900: ref("brand-900"),
          ink: ref("brand-ink"),
        },
        accent: {
          // shadcn `accent` (selected row / hover wash), see the aliases below.
          DEFAULT: ref("brand-100"),
          foreground: ref("ink"),
          green: ref("accent-green"),
          "green-soft": ref("accent-green-soft"),
          "green-ink": ref("accent-green-ink"),
          amber: ref("accent-amber"),
          "amber-soft": ref("accent-amber-soft"),
          "amber-ink": ref("accent-amber-ink"),
          red: ref("accent-red"),
          "red-soft": ref("accent-red-soft"),
          "red-ink": ref("accent-red-ink"),
        },
        gold: { DEFAULT: ref("gold"), soft: ref("gold-soft"), ink: ref("gold-ink") },
        pewter: { DEFAULT: ref("pewter"), soft: ref("pewter-soft"), ink: ref("pewter-ink") },
        copper: { DEFAULT: ref("copper"), soft: ref("copper-soft"), ink: ref("copper-ink") },
        cold: { soft: ref("cold-soft"), ink: ref("cold-ink") },
        secondary: {
          DEFAULT: ref("secondary"),
          soft: ref("secondary-soft"),
          light: ref("secondary-light"),
        },
        neutral: { DEFAULT: ref("neutral"), line: ref("neutral-line") },
        "on-media": ref("on-media"),
        dot: {
          musculacao: ref("dot-musculacao"),
          corrida: ref("dot-corrida"),
          ciclismo: ref("dot-ciclismo"),
          natacao: ref("dot-natacao"),
          caminhada: ref("dot-caminhada"),
        },
        shadow: ref("shadow"),
        // shadcn / React Native Reusables token names. These are ALIASES of the
        // tokens above: no new CSS variable and no new color, so the palette
        // test and noRawHex still own every value. `secondary` is deliberately
        // not redefined (it is the slate of the charts); the neutral shadcn
        // button uses `muted` instead. `accent` only gains DEFAULT/foreground,
        // next to the existing accent-green / accent-red families.
        background: ref("surface"),
        foreground: ref("ink"),
        card: { DEFAULT: ref("surface-card"), foreground: ref("ink") },
        popover: { DEFAULT: ref("surface-raised"), foreground: ref("ink") },
        primary: { DEFAULT: ref("brand-500"), foreground: ref("brand-ink") },
        muted: { DEFAULT: ref("surface-tint"), foreground: ref("ink-soft") },
        destructive: { DEFAULT: ref("accent-red"), foreground: ref("brand-ink") },
        border: ref("surface-border"),
        input: ref("surface-border-strong"),
        ring: ref("brand-500"),
        "chart-1": ref("secondary"),
        "chart-2": ref("secondary-light"),
        "chart-3": ref("accent-green"),
        "chart-4": ref("gold"),
        "chart-5": ref("copper"),
      },
      fontFamily: {
        sans: ["Hanken Grotesk", "system-ui", "-apple-system", "sans-serif"],
        display: ["Fraunces", "Georgia", "serif"],
        data: ["JetBrains Mono", "Menlo", "Courier New", "monospace"],
      },
    },
  },
  plugins: [
    // Web enter/exit animations (`animate-in fade-in-0 zoom-in-95`) that the
    // React Native Reusables dialog and tooltip use. Native animates with
    // reanimated instead, so these classes are gated behind Platform.select.
    require("tailwindcss-animate"),
    // `.dark:root` — the exact pair css-to-rn/normalize-selectors.js matches to
    // tag these as the dark variable set. `.dark :root` or `:root.dark` do not
    // register, and the vars silently stay light on native.
    plugin(({ addBase }) => {
      addBase({ ":root": varsFor(light), ".dark:root": varsFor(dark) });
    }),
  ],
};
