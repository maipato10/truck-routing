import { expect, test, type Page } from "@playwright/test";

async function choosePlace(page: Page, label: "Start" | "Destination", query: string, option: RegExp) {
  const input = page.getByRole("combobox", { name: label });
  await input.fill(query);
  await page.getByRole("option", { name: option }).click();
}

test("search → 3 routes → recommendation → slider → navigate away and back", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));

  await page.goto("/");
  // Wait for hydration: the combobox only gets suggestions once React handles input.
  await expect(async () => {
    await page.getByRole("combobox", { name: "Start" }).fill("Chic");
    await expect(page.getByRole("option", { name: /Chicago/ })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("combobox", { name: "Start" }).fill("");
  await expect(page.getByRole("heading", { name: "Plan a weather-safe trip" })).toBeVisible();

  // --- form validation: nothing chosen yet
  await page.getByRole("button", { name: "Find safest route" }).click();
  await expect(page.getByText("Choose a start from the suggestions.")).toBeVisible();

  // --- search
  await choosePlace(page, "Start", "Chic", /Chicago/);
  await choosePlace(page, "Destination", "Denv", /Denver/);
  // The load is checked while typing, before any submit.
  await page.getByLabel("Load weight (lb)").fill("40000000");
  await expect(page.getByText("40,000,000 lb is too heavy", { exact: false })).toBeVisible();
  await page.getByLabel("Load weight (lb)").fill("45000");
  await expect(page.getByText("too heavy", { exact: false })).toHaveCount(0);
  await page.getByRole("radio", { name: "10 mi" }).check();
  await page.getByRole("button", { name: "Find safest route" }).click();

  // URL carries the trip (shareable)
  await expect(page).toHaveURL(/from=Chicago.*to=Denver.*load=45000.*iv=10/);

  // --- 3 routes + recommendation with a reason
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3, { timeout: 60_000 });
  const banner = page.getByRole("status").filter({ hasText: /Route [ABC]/ });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(/fewest|fastest/);
  await expect(page.getByText("Recommended", { exact: true })).toBeVisible();

  // --- one-click options re-plan straight away, without pressing the button
  await page.getByRole("checkbox", { name: /required driver rest stops/ }).check();
  await expect(page).toHaveURL(/hos=1/);
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3, { timeout: 60_000 });
  await page.getByRole("checkbox", { name: /required driver rest stops/ }).uncheck();
  await expect(page).toHaveURL(/hos=0/);
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3, { timeout: 60_000 });

  // --- slider: 49 positions, no network traffic, frame budget
  const apiCalls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) apiCalls.push(r.url());
  });
  const slider = page.getByRole("slider");
  await slider.focus();
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __raf: boolean };
    w.__frames = [];
    w.__raf = true;
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (w.__raf) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (let h = 0; h < 48; h++) await page.keyboard.press("ArrowRight");
  for (let h = 0; h < 48; h++) await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveValue("0");
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __raf: boolean; __heatPerf?: number[] };
    w.__raf = false;
    return { frames: w.__frames, updates: w.__heatPerf ?? [] };
  });
  expect(apiCalls).toEqual([]);
  const sorted = [...frames.frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const maxUpdate = Math.max(...frames.updates);
  console.log(
    `slider: ${frames.frames.length} frames, p95 frame ${p95.toFixed(1)} ms; ` +
      `${frames.updates.length} heat updates, max ${maxUpdate.toFixed(2)} ms`,
  );
  expect(maxUpdate).toBeLessThan(16);

  // --- selecting another route updates the checkpoint table
  await page.getByTestId("route-card-C").click();
  await expect(page.getByText(/Route C weather, checked every \d+ mi/)).toBeVisible();

  // --- navigate away and back repeatedly: plan from cache, no errors
  const tripUrl = page.url();
  for (let i = 0; i < 10; i++) {
    await page.getByRole("link", { name: "How risk is scored" }).click();
    await expect(page.getByRole("heading", { name: "How risk is scored" })).toBeVisible();
    // Alternate between the browser's Back and the page's own "Back to your trip" button.
    if (i % 2 === 0) await page.goBack();
    else await page.getByRole("link", { name: "← Back to your trip" }).first().click();
    await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3);
  }
  expect(page.url()).toBe(tripUrl);
  // transient state was reset for the re-mounted page
  await expect(page.getByRole("slider")).toHaveValue("0");
  const canvases = await page.locator("canvas.maplibregl-canvas").count();
  expect(canvases).toBe(1); // old maps were removed, not leaked

  // --- Clear trip empties the form and the map; Back restores the trip
  await page.getByRole("button", { name: "Clear trip" }).click();
  await expect(page.getByRole("heading", { name: "Plan a weather-safe trip" })).toBeVisible();
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Start" })).toHaveValue("");
  await page.goBack();
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3);
  expect(consoleErrors).toEqual([]);
});

test("changing inputs mid-request aborts the old request and never shows its result", async ({ page }) => {
  const aborted: string[] = [];
  page.on("requestfailed", (r) => {
    if (r.url().includes("/api/trips/plan")) aborted.push(r.url());
  });
  // Delay plan responses so the first is still in flight when we change the trip.
  await page.route("**/api/trips/plan", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => undefined);
  });
  const dep = new Date(Date.now() + 2 * 3600_000);
  const pad = (n: number) => n.toString().padStart(2, "0");
  const depStr = `${dep.getFullYear()}-${pad(dep.getMonth() + 1)}-${pad(dep.getDate())}T${pad(dep.getHours())}:00`;
  const base = `/?from=Chicago%2C+IL&fromLat=41.8781&fromLon=-87.6298&dep=${depStr}&iv=25&hos=1`;
  await page.goto(`${base}&to=Denver%2C+CO&toLat=39.7392&toLon=-104.9903&load=20000`);
  await expect(page.getByText(/Planning routes/)).toBeVisible();
  // Client-side navigation (Back/Forward or a new submit) to a different trip while in flight:
  await page.evaluate((url) => {
    window.history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, `${base}&to=Indianapolis%2C+IN&toLat=39.7684&toLon=-86.1581&load=20000`);
  await expect(page.locator("[data-testid^=route-card-]")).toHaveCount(3, { timeout: 60_000 });
  await expect(page.getByRole("combobox", { name: "Destination" })).toHaveValue("Indianapolis, IN");
  // Distances are Chicago→Indianapolis scale (~180-260 mi), never Chicago→Denver (~900+ mi)
  const firstDistance = await page.locator("[data-testid^=route-card-] dd").first().innerText();
  expect(Number(firstDistance.replace(/[^\d]/g, ""))).toBeLessThan(400);
  expect(aborted.some((u) => u.includes("/api/trips/plan"))).toBe(true);
});
