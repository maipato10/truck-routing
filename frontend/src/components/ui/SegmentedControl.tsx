import styles from "./ui.module.css";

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
    <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className={styles.label} style={{ marginBottom: 4 }}>
        {legend}
      </legend>
      <div className={styles.segmented}>
        {options.map((opt) => (
          <label key={String(opt)}>
            <input
              type="radio"
              name={name}
              value={String(opt)}
              checked={opt === value}
              onChange={() => onChange(opt)}
            />
            <span className={styles.segment}>{format(opt)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
