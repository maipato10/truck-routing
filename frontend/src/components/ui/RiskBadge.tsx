import type { RiskLevel } from "@/api/types";
import { RISK } from "@/lib/risk";
import styles from "./ui.module.css";

/** Colour + letter + label: never colour alone. */
export function RiskBadge({ level, prefix }: { level: RiskLevel; prefix?: string }) {
  const r = RISK[level];
  return (
    <span className={styles.badge} style={{ background: r.color, color: r.onColor }}>
      <span className={styles.badgeLetter} aria-hidden="true">
        {r.letter}
      </span>
      {prefix ? `${prefix} ` : ""}
      {r.label}
    </span>
  );
}
