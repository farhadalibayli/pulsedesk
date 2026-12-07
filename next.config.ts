import type { NextConfig } from "next";

/**
 * Next.js configuration.
 *
 * `output: "export"` makes `npm run build` produce a plain static website in
 * the `out/` folder (HTML + JS + CSS). There is no server and no database:
 * all telemetry is simulated inside the browser, so the site can be hosted on
 * any static host (GitHub Pages, Netlify, S3, Vercel static, ...).
 */
/**
 * Sub-folder the site is served from. Empty for local use and most hosts;
 * "/pulsedesk" on GitHub Pages (https://<user>.github.io/pulsedesk/). The
 * deploy workflow (.github/workflows/deploy.yml) sets it through the
 * PAGES_BASE_PATH environment variable, so local builds are unaffected.
 */
const basePath = process.env.PAGES_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  // Write every page as a folder with index.html (e.g. tables/roulette-03/index.html),
  // so static hosts can serve deep links and page reloads without extra rules.
  trailingSlash: true,
  reactStrictMode: true,
  // Tell Next.js this folder is the project root (there is an unrelated
  // package-lock.json higher up in the user folder that would confuse it).
  outputFileTracingRoot: __dirname,
  // Hide the small Next.js badge that appears in development mode.
  devIndicators: false,
};

export default nextConfig;
