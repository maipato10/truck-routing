"use client";

import { useMemo } from "react";
import type { TripPlan } from "@/api/types";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { formatTime } from "@/lib/format";
import {
  HEATMAP_LAYERS,
  HEATMAP_LAYER_LABELS,
  hourTimestamp,
  levelCounts,
  levelsAt,
  type HeatmapLayer,
} from "@/lib/heatmap";
import { useUi, useUiStoreApi } from "@/state/uiStore";
import { RiskLegend } from "./RiskLegend";
import styles from "./planner.module.css";

const SHORT: Record<HeatmapLayer, string> = { combined: "Combined", wind: "Wind", rain: "Rain", snow: "Snow" };

/**
 * 0–48 h slider. It only writes `hour` to the UI store: the map applies it to the GPU layer
 * imperatively, so dragging causes no network calls and no map re-render.
 */
export function HeatmapControls({ plan }: { plan: TripPlan }) {
  const store = useUiStoreApi();
  const hour = useUi((s) => s.hour);
  const layer = useUi((s) => s.heatmapLayer);
  const visible = useUi((s) => s.heatmapVisible);
  const hm = plan.heatmap;
  const counts = useMemo(() => levelCounts(levelsAt(hm, layer, hour)), [hm, layer, hour]);
  const label = formatTime(new Date(hourTimestamp(hm, hour)), plan.origin_timezone);

  return (
    <section className={styles.heatPanel} aria-labelledby="heat-heading">
      <div className={styles.heatHeader}>
        <h2 id="heat-heading" className={styles.heatTitle}>
          Corridor forecast
        </h2>
        <label className={styles.checkbox}>
          <input type="checkbox" checked={visible} onChange={(e) => store.set({ heatmapVisible: e.target.checked })} />
          Heatmap
        </label>
      </div>
      <div className={styles.sliderRow}>
        <label htmlFor="hour" className={styles.sliderLabel}>
          <span className={styles.hourBig}>+{hour} h</span>
          <span>{label}</span>
        </label>
        <input
          id="hour"
          type="range"
          min={0}
          max={hm.hours}
          step={1}
          value={hour}
          className={styles.slider}
          aria-valuetext={`${hour} hours after departure, ${label}`}
          onChange={(e) => store.set({ hour: Number(e.target.value) })}
        />
      </div>
      <SegmentedControl
        name="heat-layer"
        legend="Layer"
        options={HEATMAP_LAYERS}
        value={layer}
        onChange={(v) => store.set({ heatmapLayer: v })}
        format={(v) => SHORT[v]}
      />
      <RiskLegend counts={counts} title="Heatmap" />
      <p className={styles.heatHint}>
        {HEATMAP_LAYER_LABELS[layer]}, {hm.cell_deg}° cells, {hour} h after departure. Counts are cells per level. Dark
        markers = each route&apos;s truck at that time.
        {layer === "combined" ? " Load rules applied." : " Without load rules."}
      </p>
    </section>
  );
}
