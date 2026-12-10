import type { NextConfig } from "next";

/**
 * The browser only talks to this origin. `/api/*` is proxied to Django (BACKEND_URL), which keeps
 * the backend address server-side, avoids CORS preflights and works unchanged on Vercel.
 */
// On Vercel the API lives elsewhere: building without BACKEND_URL would deploy a site whose every
// search fails (it would proxy to 127.0.0.1). Fail the build with a clear message instead.
if (process.env.VERCEL && !process.env.BACKEND_URL) {
  throw new Error(
    "BACKEND_URL is not set. In Vercel → Project → Settings → Environment Variables, set BACKEND_URL to the " +
      "Django API's public URL (e.g. https://truck-routing-api.onrender.com) for Production and Preview, then redeploy.",
  );
}
// A trailing slash would produce "//api/..." on the backend.
const backend = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The floating "N" dev badge sat over the panel and looked like part of the app.
  devIndicators: false,
  // Tailwind CSS 4 through its Turbopack loader (the setup this Next.js version documents).
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"] },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default nextConfig;
