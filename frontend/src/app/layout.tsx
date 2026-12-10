import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Weather-Aware Truck Routing",
  description:
    "Pick the safest truck route: three options, ETA-matched weather risk, load rules and a 0–48 h corridor forecast.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b3d91" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a
          href="#main"
          className="sr-only z-100 bg-white p-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <header className="flex h-13 items-center justify-between bg-navy px-4 text-white max-[480px]:text-[13px] [&_a]:font-semibold [&_a]:text-white">
          <Link href="/" className="text-[17px] font-extrabold! no-underline max-[480px]:text-[15px]">
            <span aria-hidden="true">🚚</span> Weather-Aware Truck Routing
          </Link>
          <nav aria-label="Main">
            <Link href="/methodology">How risk is scored</Link>
          </nav>
        </header>
        <Providers>
          <main id="main">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
