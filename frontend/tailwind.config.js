/**
 * Tailwind theme for the AgentShield dashboard.
 *
 * The wireframes use a deliberately quiet zinc palette: grey page (#F4F4F5),
 * white cards with zinc-300 borders, zinc-900 text, and a single blue accent
 * (blue-600) for primary actions. Decisions are shown with shape (solid,
 * outlined, dashed) rather than colour, so they stay readable for colour-blind
 * users and in print. We only extend the default theme here.
 *
 * Theming (light / dark)
 * ----------------------
 * Every colour the app uses for surfaces, text, borders and accents is a CSS
 * variable instead of a fixed hex value:
 *
 *   bg-zinc-100  ->  background-color: rgb(var(--color-zinc-100) / 1)
 *
 * - The LIGHT values are generated below from Tailwind's own default palette
 *   (`tailwindcss/colors`), so light mode is pixel-identical to the plain
 *   Tailwind classes. They are emitted on `:root` by the small plugin at the
 *   bottom of this file.
 * - The DARK values live in `src/index.css` under `:root.dark` and are
 *   hand-tuned for contrast (see the comments there).
 * - `darkMode: 'class'`: the `dark` class on <html> switches the variables.
 *   It is set before first paint by `public/theme-init.js` and then kept in
 *   sync by `src/hooks/useTheme.ts` (toggle: `src/components/ThemeToggle.tsx`).
 *   The `dark:` variant stays available for the rare case a component needs
 *   a different class, not just a different colour.
 *
 * Because the class names do not change, any component written with these
 * palettes (zinc, white, blue, red, emerald, amber) gets dark mode for free.
 * Other palettes (gray, green, ...) are NOT themed: do not use them.
 * `black` and `transparent`/`current` are left as they are on purpose
 * (black is only used for overlays that must stay dark in both themes).
 *
 * @type {import('tailwindcss').Config}
 */
import defaultTheme from 'tailwindcss/defaultTheme';
import defaultColors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

/** The palettes that follow the theme. Each one gets all of its shades (50..950). */
const THEMED_PALETTES = ['zinc', 'blue', 'red', 'emerald', 'amber'];

/** "#3f3f46" -> "63 63 70": the space-separated form `rgb(... / alpha)` needs. */
function hexToRgbChannels(hex) {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value;
  const n = parseInt(full, 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/**
 * The colour value Tailwind uses in generated classes. `<alpha-value>` keeps
 * opacity modifiers working (`bg-zinc-900/40`, `disabled:opacity-50` is
 * separate and unaffected).
 */
function themed(variable) {
  return `rgb(var(${variable}) / <alpha-value>)`;
}

/** { zinc: { 50: 'rgb(var(--color-zinc-50) / <alpha-value>)', ... }, ... } */
const themedColors = Object.fromEntries(
  THEMED_PALETTES.map((name) => [
    name,
    Object.fromEntries(Object.keys(defaultColors[name]).map((shade) => [shade, themed(`--color-${name}-${shade}`)])),
  ]),
);

/** Light-theme variables, straight from Tailwind's default palette. */
const lightVariables = {
  '--color-white': hexToRgbChannels(defaultColors.white),
  ...Object.fromEntries(
    THEMED_PALETTES.flatMap((name) =>
      Object.entries(defaultColors[name]).map(([shade, hex]) => [`--color-${name}-${shade}`, hexToRgbChannels(hex)]),
    ),
  ),
};

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // The `dark` class on <html> (not the media query) decides the theme, so the
  // user can override the system setting with the toggle in the sidebar.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // `white` means "card surface": white in light mode, a dark card
        // colour in dark mode. Text on solid dark fills (`bg-zinc-900
        // text-white`) therefore stays readable because both flip together.
        white: themed('--color-white'),
        ...themedColors,
      },
      ringColor: {
        // Tailwind needs a parseable colour for the default `ring` colour (it
        // falls back to blue-300 otherwise). Every ring in the app names its
        // colour (`ring-blue-600`), so pinning the stock default changes nothing.
        DEFAULT: defaultColors.blue[500],
      },
      fontFamily: {
        sans: ['Inter', ...defaultTheme.fontFamily.sans],
        mono: ['ui-monospace', ...defaultTheme.fontFamily.mono],
      },
      minHeight: {
        // WCAG 2.5.5 target size; every button in the wireframes is 44px tall.
        touch: '44px',
      },
      keyframes: {
        // Live demo: each tool call fades and slides in as it is revealed.
        'step-in': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        // Use with `motion-safe:` so reduced-motion users get no animation.
        'step-in': 'step-in 300ms ease-out',
      },
    },
  },
  plugins: [
    // Emits the light-theme variables on :root (in Tailwind's base layer, so
    // the `:root.dark` block in src/index.css wins in dark mode).
    plugin(({ addBase }) => {
      addBase({ ':root': lightVariables });
    }),
  ],
};
