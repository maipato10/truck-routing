"use client";

import { useId, useState, type KeyboardEvent } from "react";
import type { Place } from "@/api/types";
import { describedBy, inputClass } from "@/components/ui/Field";
import { useGeocode } from "@/hooks/useGeocode";
import styles from "./planner.module.css";

/**
 * Accessible place combobox (WAI-ARIA 1.2 pattern): type ≥ 2 chars, arrow through suggestions,
 * Enter picks the highlighted one (or the first). Editing the text clears the chosen place, so the
 * form can never submit coordinates that do not match the visible label.
 */
export function PlaceInput({
  id,
  value,
  onChange,
  error,
  placeholder,
}: {
  id: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  error?: string;
  placeholder: string;
}) {
  const [text, setText] = useState(value?.label ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const query = useGeocode(value ? "" : text);
  const options = query.data ?? [];
  const showList = open && !value && text.trim().length >= 2;

  const choose = (p: Place) => {
    onChange(p);
    setText(p.label);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && showList && options.length > 0) {
      e.preventDefault();
      choose(options[Math.min(active, options.length - 1)]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className={styles.combo}>
      <input
        id={id}
        className={inputClass}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy(id, error)}
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
          if (value) onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
      />
      {showList && (
        <ul id={listId} role="listbox" className={styles.comboList} aria-label="Suggestions">
          {query.isFetching && options.length === 0 && <li className={styles.comboStatus}>Searching…</li>}
          {query.isError && <li className={styles.comboStatus}>Place search unavailable. Try again.</li>}
          {!query.isFetching && query.isSuccess && options.length === 0 && (
            <li className={styles.comboStatus}>No matching places</li>
          )}
          {options.map((p, i) => (
            <li
              key={`${p.label}-${p.lat}-${p.lon}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={styles.comboOption}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {p.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
