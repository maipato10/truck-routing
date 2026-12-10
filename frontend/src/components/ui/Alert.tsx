import type { ReactNode } from "react";
import type { RiskLevel } from "@/api/types";
import { RISK } from "@/lib/risk";
import styles from "./ui.module.css";

export function Alert({
  tone,
  icon,
  title,
  children,
  live = false,
}: {
  tone: RiskLevel;
  icon: string;
  title: ReactNode;
  children?: ReactNode;
  live?: boolean;
}) {
  const r = RISK[tone];
  return (
    <div
      className={styles.alert}
      style={{ borderLeft: `6px solid ${r.color}` }}
      role={live ? "status" : undefined}
      aria-live={live ? "polite" : undefined}
    >
      <span className={styles.alertIcon} style={{ background: r.color, color: r.onColor }} aria-hidden="true">
        {icon}
      </span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>{title}</div>
        {children}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return <span className={styles.spinner} role="progressbar" aria-label={label} />;
}
