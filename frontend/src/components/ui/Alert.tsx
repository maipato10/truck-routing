import type { ReactNode } from "react";
import type { RiskLevel } from "@/api/types";
import { RISK } from "@/lib/risk";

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
      className="flex gap-2.5 rounded-card border border-line bg-surface-1 px-3.5 py-3"
      style={{ borderLeft: `6px solid ${r.color}` }}
      role={live ? "status" : undefined}
      aria-live={live ? "polite" : undefined}
    >
      <span
        className="grid size-6 flex-none place-items-center rounded-full text-[13px] font-extrabold"
        style={{ background: r.color, color: r.onColor }}
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="font-bold">{title}</div>
        {children}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span
      className="block size-4.5 animate-spin rounded-full border-3 border-line border-t-accent"
      role="progressbar"
      aria-label={label}
    />
  );
}
