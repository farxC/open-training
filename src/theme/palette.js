/**
 * The only file in the repo allowed to hold a color literal.
 *
 * Plain CommonJS on purpose: tailwind.config.js is loaded by Tailwind's Node
 * config loader and cannot require() a .ts file. The app imports the same file
 * (expo/tsconfig.base sets allowJs), and palette.d.ts next door supplies the
 * types, so there is exactly one place a color is written down.
 *
 * The light column is the editorial palette (carmine actions, slate charts,
 * gold records, green progress) — see palette.test.ts, which freezes it. Dark is the "Caderno"
 * direction from docs/design/2026-09-21-ui-directions.html: the same warm paper,
 * at night. Not blue-grey.
 */

const light = {
  // ─── Surfaces ───────────────────────────────────────────────────────────────
  surface: "#f6f2eb",
  "surface-card": "#fffdf8",
  "surface-elevated": "#ede6dc",
  /** The open/expanded panel inside a card — ExerciseSpecSheet's body,
   *  MuscleExerciseList's expanded rows. Absorbs the #f7f5f1 / #fdfcfa /
   *  #faf9f5 / #fffdf6 drift around the same intent. */
  "surface-raised": "#fbfaf7",
  /** Warm recess a step BELOW the page: the hover fill on a ghost chip.
   *  Absorbs #f0ede6 / #efece5, which were the same color typed twice. */
  "surface-tint": "#f0ede6",
  "surface-border": "#e3dcd1",
  /** The heavier rule used on inputs and pickers. Absorbed the #c9c3b6 /
   *  #c9c4b6 / #c9c3b7 / #c4bfb1 family, which differed by a single digit. */
  "surface-border-strong": "#c9c3b6",

  // ─── Text ───────────────────────────────────────────────────────────────────
  ink: "#302b2b",
  "ink-soft": "#706963",
  "ink-mute": "#706963",
  "ink-faint": "#91877e",

  // ─── Brand: the fill scale (buttons, active chips, filled badges) ───────────
  // Carmine: actions and selection. 500 is the fill, 600 its pressed/hover
  // state, 100 the pale wash behind a selected row. In dark the fill lightens
  // rather than inverting, so it stays recognisably the same red.
  "brand-100": "#f4e8e7",
  "brand-200": "#e3dcd1",
  "brand-300": "#91877e",
  "brand-400": "#706963",
  "brand-500": "#aa4a56",
  "brand-600": "#943e49",
  "brand-900": "#000000",
  /** Foreground ON a brand fill. Spelled 23× as `text-white` and ~40× as
   *  "#ffffff" today — the half of those #ffffff that are NOT card backgrounds. */
  "brand-ink": "#ffffff",

  // ─── Semantic accents ───────────────────────────────────────────────────────
  // Each is a triple: the saturated color, a tinted background, and a darkened
  // text color legible on that tint.
  "accent-green": "#3e6b54",
  "accent-green-soft": "#e6eee7",
  "accent-green-ink": "#227a54",
  "accent-amber": "#876319",
  "accent-amber-soft": "#f4ebd2",
  "accent-amber-ink": "#8a5a12",
  /** Destructive. Absorbs the stray #dc2626 (Tailwind red-600) that six files
   *  used instead, and the one-off #d94f4f on the live-session dot. */
  "accent-red": "#b33e36",
  "accent-red-soft": "#f8e7e4",
  "accent-red-ink": "#a8382d",

  // ─── Podium metals (records / trophy case) ──────────────────────────────────
  // Brass, pewter and copper rather than the saturated primaries a game would
  // use — they have to sit inside the warm paper palette.
  gold: "#d9a441",
  "gold-soft": "#f6e8c8",
  "gold-ink": "#8a5a12",
  pewter: "#b6b1a4",
  "pewter-soft": "#eae8e2",
  "pewter-ink": "#6f6b5f",
  copper: "#c08a5e",
  "copper-soft": "#f3e2d5",
  "copper-ink": "#8a5333",

  /** Glyphs and labels that sit on a photo rather than on a themed surface —
   *  the camera badge on an avatar, the edit pencil on a cover. They ride on
   *  media-scrim, so they stay light in both schemes: the thing underneath is
   *  the user's photo, not the app's paper. */
  "on-media": "#ffffff",

  /** The "FRIO" record stamp — a stale personal best. The only cool hue in an
   *  otherwise warm palette, which is the point: it reads as absence of heat. */
  "cold-soft": "#e9edf0",
  "cold-ink": "#6f7b85",

  // ─── Editorial secondaries ──────────────────────────────────────────────────
  /** Slate blue: charts and data marks. Carmine is reserved for actions. */
  secondary: "#486576",
  "secondary-soft": "#dfe8ed",
  "secondary-light": "#8da4b1",
  /** Cool neutral chip fill and its rule, outside the warm paper scale. */
  neutral: "#f2f2f2",
  "neutral-line": "#d4d4d4",

  // ─── Modality dots ──────────────────────────────────────────────────────────
  // Blue, cyan and tan exist nowhere else in the palette, so they are their own
  // tokens rather than reuses. Musculação deliberately matches the ink/fill
  // color — it is the default modality and reads as "unmarked".
  "dot-musculacao": "#302b2b",
  "dot-corrida": "#2f9e6e",
  "dot-ciclismo": "#2b6cb0",
  "dot-natacao": "#0e8ba8",
  "dot-caminhada": "#a1682c",

  /** What a shadow is cast in. Opaque because RN multiplies shadowColor by
   *  shadowOpacity — an rgba here would apply alpha twice. Unlike everything
   *  else in the palette this does not invert: a shadow is still a shadow at
   *  night, just deeper. */
  shadow: "#302b2b",
};

const dark = {
  // ─── Surfaces ───────────────────────────────────────────────────────────────
  // Warm near-black, not neutral grey: the paper is the same stock, unlit.
  surface: "#15140f",
  "surface-card": "#1c1b15",
  "surface-elevated": "#1d1c16",
  "surface-raised": "#24231c",
  // Hover has to LIFT off the page here, where in light it sinks into it.
  "surface-tint": "#272620",
  /** Lifted from the mock's #332f26, which scored 1.29:1 against the card —
   *  hairlines were effectively invisible. #3d392d clears 1.5:1. */
  "surface-border": "#3d392d",
  "surface-border-strong": "#4a4537",

  // ─── Text ───────────────────────────────────────────────────────────────────
  ink: "#f0ece1",
  "ink-soft": "#b6b0a1",
  /** Lifted from the mock's #807b6d (4.09:1) to clear WCAG AA on 10px labels. */
  "ink-mute": "#8d8779",
  "ink-faint": "#5a564b",

  // ─── Brand ──────────────────────────────────────────────────────────────────
  // 100-200 are tints that stay recessive, so they go darker. 300-400 are
  // mid-greys used as foregrounds, so they go lighter. 500+ are fills and fully
  // invert.
  "brand-100": "#3a2226",
  "brand-200": "#3a3730",
  "brand-300": "#6d675c",
  "brand-400": "#948d80",
  "brand-500": "#d27884",
  "brand-600": "#e08f99",
  "brand-900": "#ffffff",
  "brand-ink": "#15140f",

  // ─── Semantic accents ───────────────────────────────────────────────────────
  // Saturated hues lighten; the "-soft" tints become deep washes of the same
  // hue; the "-ink" text colors flip to the light end so they stay legible on
  // those washes.
  "accent-green": "#5bc191",
  "accent-green-soft": "#1b3227",
  "accent-green-ink": "#8fd9b4",
  "accent-amber": "#d9a24a",
  "accent-amber-soft": "#332818",
  "accent-amber-ink": "#e8c184",
  "accent-red": "#e0705f",
  "accent-red-soft": "#331b18",
  "accent-red-ink": "#f0a094",

  // ─── Podium metals ──────────────────────────────────────────────────────────
  gold: "#e0b45f",
  "gold-soft": "#332a18",
  "gold-ink": "#f0d9a0",
  pewter: "#9a958a",
  "pewter-soft": "#26251f",
  "pewter-ink": "#cdc8bb",
  copper: "#cf9a6e",
  "copper-soft": "#2e231b",
  "copper-ink": "#e0ae86",

  "cold-soft": "#1e242a",
  "cold-ink": "#9db0bd",

  "on-media": "#ffffff",

  secondary: "#8fb0c2",
  "secondary-soft": "#1d272d",
  "secondary-light": "#5d7b8c",
  neutral: "#24231c",
  "neutral-line": "#4a4537",

  // ─── Modality dots ──────────────────────────────────────────────────────────
  // The light values are unusable here: musculação's #26241f scores 1.11:1
  // against the dark card, i.e. invisible.
  "dot-musculacao": "#f0ece1",
  "dot-corrida": "#5bc191",
  "dot-ciclismo": "#6aa6e8",
  "dot-natacao": "#3fc0dd",
  "dot-caminhada": "#d49a5a",

  shadow: "#000000",
};

/**
 * Alpha-bearing values. Deliberately NOT Tailwind tokens: they are consumed as
 * JS values by scrim backgrounds and hairline borders, and the
 * `rgb(var(--x) / <alpha-value>)` plumbing the class tokens use only carries
 * opaque channels.
 */
const overlays = {
  light: {
    scrim: "rgba(38, 36, 31, 0.5)",
    /** Badge backing over a photo. Same in both schemes — it darkens the image,
     *  not the page. Consolidates the 0.72/0.78 pair that meant one thing. */
    "media-scrim": "rgba(38, 36, 31, 0.76)",
  },
  dark: {
    scrim: "rgba(0, 0, 0, 0.65)",
    "media-scrim": "rgba(38, 36, 31, 0.76)",
  },
};

/**
 * The tokens that become CSS custom properties and therefore Tailwind classes.
 * Every entry must be an opaque `#rrggbb` — the var plugin splits it into RGB
 * channels. `overlays` are excluded by construction.
 */
const CLASS_TOKENS = Object.keys(light);

module.exports = { light, dark, overlays, CLASS_TOKENS };
