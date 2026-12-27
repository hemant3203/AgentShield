/**
 * Tailwind theme for the AgentShield dashboard.
 *
 * The wireframes use a deliberately quiet zinc palette: grey page (#F4F4F5),
 * white cards with zinc-300 borders, zinc-900 text, and a single blue accent
 * (blue-600) for primary actions. Decisions are shown with shape (solid,
 * outlined, dashed) rather than colour, so they stay readable for colour-blind
 * users and in print. We only extend the default theme here.
 *
 * @type {import('tailwindcss').Config}
 */
import defaultTheme from 'tailwindcss/defaultTheme';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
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
  plugins: [],
};
