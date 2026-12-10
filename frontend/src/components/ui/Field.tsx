import type { ReactNode } from "react";

export const labelClass = "text-[13px] font-semibold text-muted";

/** Label + control + hint/error, wired with ids so screen readers announce errors. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {error ? (
        <span id={`${id}-error`} className="text-[13px] font-semibold text-danger" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function describedBy(id: string, error?: string, hint?: string): string | undefined {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

export const inputClass =
  "min-h-10 w-full rounded-lg border border-line bg-surface-1 px-2.5 py-2 text-ink aria-invalid:border-danger";
