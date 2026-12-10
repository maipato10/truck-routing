import { RISK, RISK_LEVELS } from "@/lib/risk";
import * as ui from "./styles";

/** Shared legend for checkpoints and the forecast map. */
export function RiskLegend({ title = "Risk" }: { title?: string }) {
  const levels = [...RISK_LEVELS, "unknown"] as const;
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-xs" aria-label={`${title} legend`} role="group">
      {levels.map((lvl) => (
        <span key={lvl} className="inline-flex items-center gap-1">
          <span
            className={ui.swatch}
            style={{ background: RISK[lvl].color, color: RISK[lvl].onColor }}
            aria-hidden="true"
          >
            {RISK[lvl].letter}
          </span>
          {RISK[lvl].label}
        </span>
      ))}
    </div>
  );
}
