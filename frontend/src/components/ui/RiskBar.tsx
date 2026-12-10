import type { MilesByLevel } from "@/api/types";
import { formatMiles } from "@/lib/format";
import { RISK, RISK_LEVELS } from "@/lib/risk";

const ORDER = [...RISK_LEVELS, "unknown"] as const;

/** Stacked bar of miles per risk level, with a text equivalent for screen readers. */
export function RiskBar({ miles }: { miles: MilesByLevel }) {
  const total = ORDER.reduce((s, k) => s + miles[k], 0) || 1;
  const description = ORDER.filter((k) => miles[k] > 0)
    .map((k) => `${RISK[k].label} ${formatMiles(miles[k])}`)
    .join(", ");
  return (
    <div
      className="flex h-3 gap-0.5 overflow-hidden rounded bg-surface-2"
      role="img"
      aria-label={`Miles by risk: ${description}`}
    >
      {ORDER.filter((k) => miles[k] > 0).map((k) => (
        <span
          key={k}
          className="block h-full"
          title={`${RISK[k].label}: ${formatMiles(miles[k])}`}
          style={{ width: `${(miles[k] / total) * 100}%`, background: RISK[k].color, minWidth: 3 }}
        />
      ))}
    </div>
  );
}
