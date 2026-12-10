// Heatmap slider frame timing (docs/PERFORMANCE.md §3).
//   node scripts/perf/slider.mjs "<planned trip URL>" [--headed]
import { chromium } from "playwright";

const url = process.argv[2];
const headed = process.argv.includes("--headed");
const browser = await chromium.launch({
  headless: !headed,
  args: headed ? [] : ["--enable-gpu", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let apiCalls = 0;
let recording = false;
page.on("request", (r) => {
  if (recording && r.url().includes("/api/")) apiCalls++;
});
await page.goto(url);
await page.locator("[data-testid^=route-card-]").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(3000);
recording = true;
const result = await page.evaluate(async () => {
  const slider = document.getElementById("hour");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const steps = [];
  for (let k = 0; k < 4; k++) {
    for (let h = 0; h <= 48; h++) steps.push(h);
    for (let h = 48; h >= 0; h--) steps.push(h);
  }
  const frames = [];
  let last = performance.now();
  for (const h of steps) {
    await new Promise((r) => requestAnimationFrame(r));
    const t = performance.now();
    frames.push(t - last);
    last = t;
    setValue.call(slider, String(h));
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * p)];
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const updates = (window.__heatPerf ?? []).slice(-steps.length);
  return {
    frames: frames.length,
    meanFrameMs: mean(frames),
    p95FrameMs: pct(frames, 0.95),
    maxFrameMs: Math.max(...frames),
    framesOver20ms: frames.filter((f) => f > 20).length,
    updateMeanMs: mean(updates),
    updateP95Ms: pct(updates, 0.95),
    updateMaxMs: Math.max(...updates),
  };
});
console.log({ ...result, apiCallsDuringSlider: apiCalls });
await browser.close();
