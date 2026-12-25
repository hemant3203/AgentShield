// PostCSS pipeline used by Vite: Tailwind generates the utilities, then
// Autoprefixer adds vendor prefixes for the browsers in the default list.
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
