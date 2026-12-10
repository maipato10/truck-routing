"use client";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TripPlan } from "@/api/types";
import { formatRate, formatTime } from "@/lib/format";
import { positionAt } from "@/lib/geo";
import { HEATMAP_LAYER_LABELS, heatmapCells, hourTimestamp, levelsAt } from "@/lib/heatmap";
import { RISK, levelFromIndex } from "@/lib/risk";
import { useUiStoreApi, type UiState } from "@/state/uiStore";
import { LAYERS, SRC, checkpointsGeoJSON, planBounds, routesGeoJSON } from "./layers";
import { cellPopup, checkpointPopup } from "./popup";
import { recordHeatUpdate } from "./perf";
import styles from "./map.module.css";

maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs"); // see scripts/copy-maplibre-worker.mjs

const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL ?? "https://tiles.openfreemap.org/styles/positron";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/**
 * The map is created ONCE per mount. Plan changes swap source data; UI-store changes (slider hour,
 * layer, selection) are applied imperatively through store.subscribe, so the React tree does not
 * re-render while the slider moves. Everything is torn down on unmount: listeners, popups, the
 * pending animation frame, the store subscription, and the map (which frees WebGL, workers,
 * sources and layers).
 */
export default function TripMap({ plan }: { plan: TripPlan | null }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [styleError, setStyleError] = useState(false);
  const store = useUiStoreApi();

  // 1. Create / destroy the map.
  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE_URL,
      center: [-96, 39],
      zoom: 3.4,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    const onLoad = () => {
      map.addSource(SRC.heat, { type: "geojson", data: EMPTY });
      map.addSource(SRC.routes, { type: "geojson", data: EMPTY, promoteId: "rid" });
      map.addSource(SRC.checkpoints, { type: "geojson", data: EMPTY });
      map.addSource(SRC.trucks, { type: "geojson", data: EMPTY });
      for (const layer of LAYERS) map.addLayer(layer);
      setReady(true);
    };
    const onError = () => {
      if (!map.isStyleLoaded()) setStyleError(true);
    };
    map.on("load", onLoad);
    map.on("error", onError);
    return () => {
      map.off("load", onLoad);
      map.off("error", onError);
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // Precomputed per plan: ETA arrays for truck positions and the cell polygons.
  const etas = useMemo(
    () => plan?.routes.map((r) => r.checkpoints.map((c) => new Date(c.eta_utc).getTime())) ?? [],
    [plan],
  );

  // 2. Plan → sources, camera, and the imperative store subscription.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const sources = {
      heat: map.getSource<GeoJSONSource>(SRC.heat),
      routes: map.getSource<GeoJSONSource>(SRC.routes),
      checkpoints: map.getSource<GeoJSONSource>(SRC.checkpoints),
      trucks: map.getSource<GeoJSONSource>(SRC.trucks),
    };
    if (!plan) {
      Object.values(sources).forEach((s) => s?.setData(EMPTY));
      return;
    }
    const hm = plan.heatmap;
    map.removeFeatureState({ source: SRC.heat });
    map.removeFeatureState({ source: SRC.routes });
    sources.heat?.setData(heatmapCells(hm));
    sources.routes?.setData(routesGeoJSON(plan));
    // Leave room for the heatmap panel (bottom-left overlay on desktop, bottom on phones).
    const narrow = map.getContainer().clientWidth < 700;
    map.fitBounds(planBounds(plan), {
      padding: narrow ? { top: 30, bottom: 30, left: 30, right: 30 } : { top: 50, bottom: 300, left: 60, right: 60 },
      duration: 0,
      maxZoom: 9,
    });

    const current = new Int8Array(hm.cells.length).fill(-2); // what the GPU has; −2 = never set
    let next: Int8Array = new Int8Array(hm.cells.length);
    let frame = 0;
    let last: UiState | null = null;
    const popup = new maplibregl.Popup({ closeButton: true, maxWidth: "280px" });

    const applyHeat = (s: UiState) => {
      const t0 = performance.now();
      if (!s.heatmapVisible) {
        map.setLayoutProperty("heat-fill", "visibility", "none");
      } else {
        map.setLayoutProperty("heat-fill", "visibility", "visible");
        next = levelsAt(hm, s.heatmapLayer, s.hour, next);
        // Only touch cells whose level changed: typically a fraction of the corridor per hour.
        for (let i = 0; i < next.length; i++) {
          if (next[i] !== current[i]) {
            map.setFeatureState({ source: SRC.heat, id: i }, { lvl: next[i] });
            current[i] = next[i];
          }
        }
      }
      const t = hourTimestamp(hm, s.hour);
      sources.trucks?.setData({
        type: "FeatureCollection",
        features: plan.routes.flatMap((r, ri) => {
          const p = positionAt(r.checkpoints, etas[ri], t);
          return p
            ? [
                {
                  type: "Feature" as const,
                  properties: { rid: r.id },
                  geometry: { type: "Point" as const, coordinates: p },
                },
              ]
            : [];
        }),
      });
      recordHeatUpdate(performance.now() - t0);
    };

    const applySelection = (s: UiState) => {
      for (const r of plan.routes) {
        map.setFeatureState({ source: SRC.routes, id: r.id }, { selected: r.id === s.selectedRouteId });
      }
      sources.checkpoints?.setData(checkpointsGeoJSON(plan, s.selectedRouteId));
    };

    const applyFocus = (s: UiState) => {
      const f = s.focusedCheckpoint;
      if (!f) return;
      const route = plan.routes.find((r) => r.id === f.routeId);
      const c = route?.checkpoints[f.index];
      if (!route || !c) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      map.easeTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 8), duration: reduceMotion ? 0 : 400 });
      popup.setLngLat([c.lon, c.lat]).setDOMContent(checkpointPopup(route, c)).addTo(map);
    };

    // Coalesce store updates into at most one map update per animation frame.
    const onStore = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const s = store.get();
        if (
          !last ||
          s.hour !== last.hour ||
          s.heatmapLayer !== last.heatmapLayer ||
          s.heatmapVisible !== last.heatmapVisible
        )
          applyHeat(s);
        if (!last || s.selectedRouteId !== last.selectedRouteId) applySelection(s);
        if (s.focusedCheckpoint && s.focusedCheckpoint !== last?.focusedCheckpoint) applyFocus(s);
        last = s;
      });
    };

    const onCheckpointClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const route = plan.routes.find((r) => r.id === f.properties.rid);
      const c = route?.checkpoints[Number(f.properties.idx)];
      if (!route || !c) return;
      store.set({ selectedRouteId: route.id });
      popup.setLngLat([c.lon, c.lat]).setDOMContent(checkpointPopup(route, c)).addTo(map);
    };
    const onCellClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (map.queryRenderedFeatures(e.point, { layers: ["checkpoints-circle"] }).length) return;
      const id = e.features?.[0]?.id;
      if (typeof id !== "number") return;
      const s = store.get();
      const lvl = levelFromIndex(hm[s.heatmapLayer][id]?.[s.hour]);
      const values = `Wind ${formatRate(hm.wind_mph[id]?.[s.hour], "mph", 0)} · Rain ${formatRate(hm.rain_in_hr[id]?.[s.hour], "in/h")} · Snow ${formatRate(hm.snow_in_hr[id]?.[s.hour], "in/h")}`;
      popup
        .setLngLat(e.lngLat)
        .setDOMContent(
          cellPopup(
            RISK[lvl].label,
            HEATMAP_LAYER_LABELS[s.heatmapLayer],
            values,
            formatTime(new Date(hourTimestamp(hm, s.hour)), plan.origin_timezone),
          ),
        )
        .addTo(map);
    };
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const unpointer = () => (map.getCanvas().style.cursor = "");

    map.on("click", "checkpoints-circle", onCheckpointClick);
    map.on("click", "heat-fill", onCellClick);
    map.on("mouseenter", "checkpoints-circle", pointer);
    map.on("mouseleave", "checkpoints-circle", unpointer);
    const unsubscribe = store.subscribe(onStore);
    onStore();

    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
      popup.remove();
      map.off("click", "checkpoints-circle", onCheckpointClick);
      map.off("click", "heat-fill", onCellClick);
      map.off("mouseenter", "checkpoints-circle", pointer);
      map.off("mouseleave", "checkpoints-circle", unpointer);
    };
  }, [plan, ready, store, etas]);

  return (
    <div className={styles.wrap}>
      <div
        ref={container}
        className={styles.map}
        role="region"
        aria-label="Map of routes, risk checkpoints and corridor weather. The checkpoint table lists the same data."
      />
      {styleError && <p className={styles.mapError}>Basemap unavailable. Routes and risk layers still render.</p>}
    </div>
  );
}
