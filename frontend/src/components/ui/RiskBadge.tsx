import type { RiskLevel } from "@/api/types";
import { RISK } from "@/lib/risk";

/** Colour + letter + label: never colour alone. */
export function RiskBadge({ level, prefix }: { level: RiskLevel; prefix?: string }) {
  const r = RISK[level];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-black/25 py-px pr-2 pl-0.5 text-xs font-bold whitespace-nowrap"
      style={{ background: r.color, color: r.onColor }}
    >
      <span
        className="inline-grid size-4.5 place-items-center rounded-full bg-white/85 text-[11px] text-[#111]"
        aria-hidden="true"
      >
        {r.letter}
      </span>
      {prefix ? `${prefix} ` : ""}
      {r.label}
    </span>
  );
}
