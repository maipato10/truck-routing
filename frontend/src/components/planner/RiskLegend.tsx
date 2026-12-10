import { RISK, RISK_LEVELS } from "@/lib/risk";
import styles from "./planner.module.css";

/** Shared legend for checkpoints and heatmap. Optional counts (cells per level at the current hour). */
export function RiskLegend({ counts, title = "Risk" }: { counts?: readonly number[]; title?: string }) {
  const levels = [...RISK_LEVELS, "unknown"] as const;
  return (
    <div className={styles.legend} aria-label={`${title} legend`} role="group">
      {levels.map((lvl, i) => (
        <span key={lvl} className={styles.legendItem}>
          <span
            className={styles.legendSwatch}
            style={{ background: RISK[lvl].color, color: RISK[lvl].onColor }}
            aria-hidden="true"
          >
            {RISK[lvl].letter}
          </span>
          {RISK[lvl].label}
          {counts && <span className={styles.subtle}> {counts[i] ?? 0}</span>}
        </span>
      ))}
    </div>
  );
}
