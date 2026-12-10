import type { NextConfig } from "next";

/**
 * The browser only talks to this origin. `/api/*` is proxied to Django (BACKEND_URL), which keeps
 * the backend address server-side, avoids CORS preflights and works unchanged on Vercel.
 */
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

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
