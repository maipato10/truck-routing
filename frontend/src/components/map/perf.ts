/**
 * Ring buffer of heatmap update durations (ms), read by the Playwright perf test and by hand via
 * `window.__heatPerf` in the console. No-op cost: one array write per update.
 */
const MAX = 500;
const samples: number[] = [];

export function recordHeatUpdate(ms: number): void {
  samples.push(ms);
  if (samples.length > MAX) samples.shift();
  if (typeof window !== "undefined") (window as unknown as { __heatPerf?: number[] }).__heatPerf = samples;
}
