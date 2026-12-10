import { labelClass } from "./Field";

/** Native radio group styled as segments: arrow-key navigation comes for free. */
export function SegmentedControl<T extends string | number>({
  name,
  legend,
  options,
  value,
  onChange,
  format = String,
}: {
  name: string;
  legend: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format?: (v: T) => string;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className={`${labelClass} mb-1`}>{legend}</legend>
      <div className="inline-flex overflow-hidden rounded-lg border border-line bg-surface-1">
        {options.map((opt) => (
          <label key={String(opt)} className="relative">
            <input
              type="radio"
              name={name}
              value={String(opt)}
              checked={opt === value}
              onChange={() => onChange(opt)}
              className="peer absolute inset-0 cursor-pointer opacity-0"
            />
            <span className="inline-block min-w-11 cursor-pointer px-2.5 py-2 text-center text-sm font-semibold peer-checked:bg-accent peer-checked:text-accent-ink peer-focus-visible:outline-3 peer-focus-visible:-outline-offset-3 peer-focus-visible:outline-accent">
              {format(opt)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
