"use client";

import { useMemo, useState } from "react";
import type { TripPlan } from "@/api/types";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { formatMiles, formatTime } from "@/lib/format";
import { positionAt } from "@/lib/geo";
import { HEATMAP_LAYERS, HEATMAP_LAYER_LABELS, cellLocator, hourTimestamp } from "@/lib/heatmap";
import { RISK, levelFromIndex } from "@/lib/risk";
import { nearbyNote, truckStatus, weatherPhrase } from "@/lib/truckStatus";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import { RiskLegend } from "./RiskLegend";
import styles from "./planner.module.css";

/**
 * Forecast slider, written for drivers: "drag to a time, see where each truck is and what the
 * weather is there". It only writes `hour` to the UI store: the map applies it to the GPU layer
 * imperatively, so dragging causes no network calls and no map re-render.
 */
export function HeatmapControls({ plan }: { plan: TripPlan }) {
  const store = useUiStoreApi();
  const hour = useUi((s) => s.hour);
  const layer = useUi((s) => s.heatmapLayer);
  const visible = useUi((s) => s.heatmapVisible);
  const [open, setOpen] = useState(true);
  const hm = plan.heatmap;
  const etas = useMemo(() => plan.routes.map((r) => r.checkpoints.map((c) => new Date(c.eta_utc).getTime())), [plan]);
  const cellAt = useMemo(() => cellLocator(hm), [hm]);
  const t = hourTimestamp(hm, hour);
  /** Risk of the map square the truck is in (all weather, with the load), at this hour. */
  const areaLevel = (i: number) => {
    const p = positionAt(plan.routes[i].checkpoints, etas[i] ?? [], t);
    const cell = p ? cellAt(p[0], p[1]) : null;
    return levelFromIndex(cell === null ? null : hm.combined[cell]?.[hour]);
  };
  const when = formatTime(new Date(t), plan.origin_timezone);
  const after = hour === 0 ? "At departure" : `${hour} ${hour === 1 ? "hour" : "hours"} after leaving`;

  return (
    <section className={styles.heatPanel} aria-labelledby="heat-heading">
      <div className={styles.heatHeader}>
        <h2 id="heat-heading" className={styles.heatTitle}>
          Weather along the trip
        </h2>
        <div className={styles.heatActions}>
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              checked={visible}
              onChange={(e) => store.set({ heatmapVisible: e.target.checked })}
            />
            Show on map
          </label>
          <button
            type="button"
            className={styles.collapse}
            aria-expanded={open}
            aria-controls="heat-body"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide ▾" : "Open ▴"}
          </button>
        </div>
      </div>
      <div id="heat-body" className={styles.heatBody} hidden={!open}>
        <div className={styles.sliderRow}>
          <label htmlFor="hour" className={styles.sliderLabel}>
            <strong>{after}</strong>
            <span>{when}</span>
          </label>
          <input
            id="hour"
            type="range"
            min={0}
            max={hm.hours}
            step={1}
            value={hour}
            className={styles.slider}
            aria-valuetext={`${after}, ${when}`}
            onChange={(e) => store.set({ hour: Number(e.target.value) })}
          />
          <span className={styles.subtle}>Drag to see the next 48 hours</span>
        </div>

        <ul className={styles.truckList} aria-label="Where each truck is at this time" aria-live="polite">
          {plan.routes.map((r, i) => {
            const s = truckStatus(r, etas[i] ?? [], t);
            const nearby = s.kind === "driving" ? nearbyNote(s.checkpoint.level, areaLevel(i)) : null;
            return (
              <li key={r.id} className={styles.truckRow}>
                <span className={styles.truckId} aria-hidden="true">
                  {r.id}
                </span>
                <span className="visually-hidden">Truck {r.id}: </span>
                {s.kind === "start" && <span>At the start</span>}
                {s.kind === "arrived" && <span>Arrived</span>}
                {s.kind === "driving" && (
                  <>
                    <span className={styles.truckMile}>Mile {formatMiles(s.mile).replace(" mi", "")}</span>
                    <span
                      className={styles.legendSwatch}
                      style={{ background: RISK[s.checkpoint.level].color, color: RISK[s.checkpoint.level].onColor }}
                      aria-hidden="true"
                    >
                      {RISK[s.checkpoint.level].letter}
                    </span>
                    <span className={styles.truckWeather}>{weatherPhrase(s.checkpoint)}</span>
                    {nearby && <span className={styles.subtle}>· {nearby}</span>}
                  </>
                )}
              </li>
            );
          })}
        </ul>

        <SegmentedControl
          name="heat-layer"
          legend="Colour the map by"
          options={HEATMAP_LAYERS}
          value={layer}
          onChange={(v) => store.set({ heatmapLayer: v })}
          format={(v) => HEATMAP_LAYER_LABELS[v]}
        />
        <RiskLegend title="Map colours" />
        <p className={styles.heatHint}>
          Coloured squares show the weather risk in that area at the time above
          {layer === "combined" ? ", for your load" : ""}. Dots A, B, C show where each truck would be.
        </p>
      </div>
    </section>
  );
}
