"use client";

import { memo, useState, type FormEvent } from "react";
import type { TripRequest } from "@/api/types";
import { Button } from "@/components/ui/Button";
import { Field, describedBy, inputClass } from "@/components/ui/Field";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  INTERVALS,
  emptyForm,
  loadError,
  formFromRequest,
  validateForm,
  type FormErrors,
  type TripFormValues,
} from "@/lib/tripParams";
import { PlaceInput } from "./PlaceInput";
import * as ui from "./styles";

/**
 * Form state is local: typing never touches the URL, the query or the map. Only a valid submit
 * does, through `onSubmit` (which pushes the URL). The parent remounts the form (key) when the
 * URL trip changes, so Back/Forward refill it.
 */
export const TripForm = memo(function TripForm({
  initial,
  onSubmit,
  onClear,
  busy,
}: {
  initial: TripRequest | null;
  onSubmit: (req: TripRequest) => void;
  /** Empties the form and removes the trip from the map. */
  onClear: () => void;
  busy: boolean;
}) {
  const [values, setValues] = useState<TripFormValues>(() => (initial ? formFromRequest(initial) : emptyForm()));
  const [errors, setErrors] = useState<FormErrors>({});
  // Bumped on swap so both place inputs remount with the swapped labels.
  const [swapGeneration, setSwapGeneration] = useState(0);
  const set = <K extends keyof TripFormValues>(k: K, v: TripFormValues[K]) => {
    setValues((prev) => ({ ...prev, [k]: v }));
    setErrors((prev) => ({ ...prev, [k]: undefined }));
  };

  /**
   * One-click choices (rest breaks, check interval) re-plan straight away when a trip is already on
   * screen, so the change shows without pressing the button. Text fields still wait for the button,
   * so typing never fires a search per keystroke. An invalid draft (e.g. a half-typed city) is left
   * alone: the button will show its errors.
   */
  const setAndReplan = <K extends "hoursOfService" | "intervalMi">(k: K, v: TripFormValues[K]) => {
    set(k, v);
    if (!initial) return;
    const { request } = validateForm({ ...values, [k]: v });
    if (request) onSubmit(request);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const { errors: errs, request } = validateForm(values);
    setErrors(errs);
    if (request) onSubmit(request);
  };

  const swap = () => {
    setValues((v) => ({ ...v, origin: v.destination, destination: v.origin }));
    setSwapGeneration((g) => g + 1);
  };

  return (
    <form className="flex flex-col gap-2.5" onSubmit={submit} noValidate aria-label="Plan a trip">
      <div className="relative grid grid-cols-1 gap-1.5">
        <Field id="origin" label="Start" error={errors.origin}>
          <PlaceInput
            key={`o-${swapGeneration}`}
            id="origin"
            value={values.origin}
            onChange={(p) => set("origin", p)}
            error={errors.origin}
            placeholder="City or address"
          />
        </Field>
        <Button
          variant="ghost"
          onClick={swap}
          aria-label="Swap start and destination"
          className="absolute top-1/2 right-0 min-h-7 -translate-y-1/2 text-lg"
        >
          ⇅
        </Button>
        <Field id="destination" label="Destination" error={errors.destination}>
          <PlaceInput
            key={`d-${swapGeneration}`}
            id="destination"
            value={values.destination}
            onChange={(p) => set("destination", p)}
            error={errors.destination}
            placeholder="City or address"
          />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-2.5 min-[400px]:grid-cols-[1.3fr_1fr]">
        <Field
          id="departure"
          label="Departure"
          hint="Clock time at the start, in its time zone"
          error={errors.departureLocal}
        >
          <input
            id="departure"
            type="datetime-local"
            className={inputClass}
            value={values.departureLocal}
            step={900}
            onChange={(e) => set("departureLocal", e.target.value)}
            aria-invalid={Boolean(errors.departureLocal)}
            aria-describedby={describedBy(
              "departure",
              errors.departureLocal,
              "Clock time at the start, in its time zone",
            )}
            required
          />
        </Field>
        <Field
          id="load"
          label="Load weight (lb)"
          hint="The cargo only, not the truck (up to 80,000)"
          error={errors.loadLb}
        >
          <input
            id="load"
            inputMode="numeric"
            className={inputClass}
            value={values.loadLb}
            onChange={(e) => {
              set("loadLb", e.target.value);
              setErrors((prev) => ({ ...prev, loadLb: loadError(e.target.value) }));
            }}
            aria-invalid={Boolean(errors.loadLb)}
            aria-describedby={describedBy("load", errors.loadLb, "The cargo only, not the truck (up to 80,000)")}
            required
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <SegmentedControl
          name="interval"
          legend="Check the weather every"
          options={INTERVALS}
          value={values.intervalMi}
          onChange={(v) => setAndReplan("intervalMi", v)}
          format={(v) => `${v} mi`}
        />
        <label className={ui.checkbox}>
          <input
            type="checkbox"
            checked={values.hoursOfService}
            onChange={(e) => setAndReplan("hoursOfService", e.target.checked)}
          />
          <span>
            Include required driver rest stops in arrival times
            <span className={ui.subtle}>
              {" "}
              (for one driver: a 30-minute break after 8 hours of driving, and a 10-hour rest after 11 hours of driving)
            </span>
          </span>
        </label>
      </div>
      <Button type="submit" variant="primary" disabled={busy} className="min-h-11 w-full">
        {busy ? "Planning…" : "Find safest route"}
      </Button>
      {(initial || values.origin || values.destination) && (
        <Button
          type="button"
          variant="ghost"
          className="-mt-1 w-full"
          onClick={() => {
            // Already on an empty URL (only drafts typed): reset locally; otherwise the URL change remounts us.
            if (!initial) {
              setValues(emptyForm());
              setErrors({});
              setSwapGeneration((g) => g + 1);
            }
            onClear();
          }}
        >
          Clear trip
        </Button>
      )}
    </form>
  );
});
