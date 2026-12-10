import { RISK, RISK_LEVELS } from "@/lib/risk";
import styles from "./planner.module.css";

/** Shared legend for checkpoints and the forecast map. */
export function RiskLegend({ title = "Risk" }: { title?: string }) {
  const levels = [...RISK_LEVELS, "unknown"] as const;
  return (
    <div className={styles.legend} aria-label={`${title} legend`} role="group">
      {levels.map((lvl) => (
        <span key={lvl} className={styles.legendItem}>
          <span
            className={styles.legendSwatch}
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
