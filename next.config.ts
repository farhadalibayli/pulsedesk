import type { NextConfig } from "next";

/**
 * Next.js configuration.
 *
 * `output: "export"` makes `npm run build` produce a plain static website in
 * the `out/` folder (HTML + JS + CSS). There is no server and no database:
 * all telemetry is simulated inside the browser, so the site can be hosted on
 * any static host (GitHub Pages, Netlify, S3, Vercel static, ...).
 */
const nextConfig: NextConfig = {
  output: "export",
  reactStrictMode: true,
  // Tell Next.js this folder is the project root (there is an unrelated
  // package-lock.json higher up in the user folder that would confuse it).
  outputFileTracingRoot: __dirname,
  // Hide the small Next.js badge that appears in development mode.
  devIndicators: false,
};

export default nextConfig;
