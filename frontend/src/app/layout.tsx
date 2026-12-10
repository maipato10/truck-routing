import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import "./globals.css";
import styles from "./layout.module.css";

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
        <a href="#main" className={styles.skip}>
          Skip to content
        </a>
        <header className={styles.header}>
          <Link href="/" className={styles.brand}>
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
