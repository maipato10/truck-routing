import type { KnownRiskLevel, RiskLevel, RouteStatus } from "@/api/types";

/**
 * The ONE definition of risk levels for the UI: order, labels, short letters, colours.
 * Used by map layers, heatmap, legend, badges, bars and tables.
 *
 * Palette (validated for deuteranopia/protanopia/tritanopia separation, see docs/DESIGN.md):
 * blue → yellow → orange → red → deep purple. Colour is never the only cue: every badge and
 * checkpoint marker also carries the letter and every list carries the label.
 */
export interface RiskStyle {
  label: string;
  letter: string;
  color: string;
  /** Text colour that reaches 4.5:1 on `color`. */
  onColor: string;
  rank: number;
}

export const RISK_LEVELS: readonly KnownRiskLevel[] = ["low", "moderate", "high", "severe", "no_travel"];

export const RISK: Record<RiskLevel, RiskStyle> = {
  low: { label: "Low", letter: "L", color: "#2f7fc1", onColor: "#ffffff", rank: 0 },
  moderate: { label: "Moderate", letter: "M", color: "#f2c73a", onColor: "#1a1a1a", rank: 1 },
  high: { label: "High", letter: "H", color: "#e5601b", onColor: "#1a1a1a", rank: 2 },
  severe: { label: "Severe", letter: "S", color: "#b71c1c", onColor: "#ffffff", rank: 3 },
  no_travel: { label: "No Travel", letter: "X", color: "#4a148c", onColor: "#ffffff", rank: 4 },
  unknown: { label: "Unknown", letter: "?", color: "#8a8f98", onColor: "#ffffff", rank: -1 },
};

/** Heatmap / API numeric level (0–4, null = unknown) → level name. */
export function levelFromIndex(i: number | null | undefined): RiskLevel {
  return i === null || i === undefined ? "unknown" : (RISK_LEVELS[i] ?? "unknown");
}

export const STATUS: Record<RouteStatus | "unavailable", { label: string; tone: RiskLevel; icon: string }> = {
  clear: { label: "Clear", tone: "low", icon: "✓" },
  caution: { label: "Caution", tone: "high", icon: "!" },
  unsafe: { label: "Unsafe", tone: "severe", icon: "✕" },
  unavailable: { label: "No weather data", tone: "unknown", icon: "?" },
};
