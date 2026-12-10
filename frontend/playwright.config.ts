import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against the real Django backend in fixture-provider mode (deterministic synthetic
 * routes and a storm), so it needs no network access or API keys.
 * Set E2E_PROD=1 to test the production build (CI does).
 */
const prod = process.env.E2E_PROD === "1";
const API = "http://127.0.0.1:8001";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:3001", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 } } }],
  webServer: [
    {
      command: "uv run python manage.py runserver 127.0.0.1:8001 --noreload",
      cwd: "../backend",
      url: `${API}/api/health`,
      env: { PROVIDER_MODE: "fixture", DJANGO_DEBUG: "1" },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: prod ? "npm run build && npx next start -p 3001" : "npx next dev -p 3001",
      url: "http://localhost:3001",
      // The fixture places are only known to the API, so place search goes through it (ADR-024).
      env: { BACKEND_URL: API, NEXT_PUBLIC_PLACE_SEARCH: "api" },
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
  ],
});
