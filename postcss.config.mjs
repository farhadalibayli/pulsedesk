// PostCSS runs over our CSS during the build. Tailwind v4 ships as a single plugin.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
