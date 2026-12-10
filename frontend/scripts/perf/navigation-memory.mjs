// Heap / DOM / listener counts across repeated navigation (docs/PERFORMANCE.md §5).
//   node scripts/perf/navigation-memory.mjs "<planned trip URL>" [rounds=40]
// Uses locators only: page.waitForSelector() returns ElementHandles that pin detached DOM trees.
import { chromium } from "playwright";

const url = process.argv[2];
const rounds = Number(process.argv[3] ?? 40);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(e.message));
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
const cards = page.locator("[data-testid^=route-card-]").first();

async function sample(round) {
  await cdp.send("HeapProfiler.collectGarbage");
  await page.waitForTimeout(300);
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  return {
    round,
    heapMb: +(usedSize / 1048576).toFixed(1),
    domNodes: m.Nodes,
    listeners: m.JSEventListeners,
    mapCanvases: await page.locator("canvas.maplibregl-canvas").count(),
  };
}

await page.goto(url);
await cards.waitFor({ timeout: 120_000 });
const samples = [];
for (let i = 0; i <= rounds; i++) {
  if (i % 10 === 0) samples.push(await sample(i));
  if (i === rounds) break;
  await page.getByRole("link", { name: "How risk is scored" }).click();
  await page.getByRole("heading", { name: "How risk is scored" }).waitFor();
  await page.goBack();
  await cards.waitFor();
  await page.waitForTimeout(600);
}
console.table(samples);
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
