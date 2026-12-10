"use client";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TripPlan } from "@/api/types";
import { formatDuration, formatRate, formatTime } from "@/lib/format";
import { decodeRoute, labelAnchors, positionAt } from "@/lib/geo";
import { HEATMAP_LAYER_LABELS, heatmapCells, hourTimestamp, levelsAt } from "@/lib/heatmap";
import { RISK, levelFromIndex } from "@/lib/risk";
import { useUiStoreApi, type UiState } from "@/state/uiStore";
import { LAYERS, SRC, checkpointsGeoJSON, planBounds, routesGeoJSON } from "./layers";
import { cellPopup, checkpointPopup } from "./popup";
import { recordHeatUpdate } from "./perf";
import { addTruckImages } from "./truckIcon";

maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs"); // see scripts/copy-maplibre-worker.mjs

const STYLE_URL = process.env.NEXT_PUBLIC_MAP_STYLE_URL ?? "https://tiles.openfreemap.org/styles/positron";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const TAG_OFFSET_Y_INITIAL = -6;

// Route name tags pinned to the lines (plain DOM, so classes are strings). aria-pressed marks the
// selected route: filled navy, the same colour as its line.
const ROUTE_TAG_CLASS =
  "group inline-flex cursor-pointer items-center gap-1.5 rounded-full border-2 border-tag bg-surface-1 py-0.75 pr-[9px] pl-0.75 text-[13px] leading-[1.2] font-semibold whitespace-nowrap text-ink shadow-card aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white";
const ROUTE_TAG_LETTER_CLASS =
  "inline-grid size-5.5 place-items-center rounded-full bg-tag text-[13px] text-white group-aria-pressed:bg-white group-aria-pressed:text-navy";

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

  // Precomputed per plan: ETA arrays for truck positions, decoded route lines, label positions.
  const etas = useMemo(
    () => plan?.routes.map((r) => r.checkpoints.map((c) => new Date(c.eta_utc).getTime())) ?? [],
    [plan],
  );
  const coords = useMemo(() => plan?.routes.map((r) => decodeRoute(r.geometry)) ?? [], [plan]);
  const anchors = useMemo(() => labelAnchors(coords), [coords]);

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
    sources.heat?.setData(heatmapCells(hm));
    sources.routes?.setData(routesGeoJSON(plan, coords, store.get().selectedRouteId));
    addTruckImages(
      map,
      plan.routes.map((r) => r.id),
    );

    // HTML tags: route names pinned where each route runs apart from the others, plus Start/End.
    const recommendedId = plan.recommendation.route_id;
    const routeTags = plan.routes.map((r, i) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = ROUTE_TAG_CLASS;
      el.setAttribute("aria-label", `Select Route ${r.id}`);
      const letter = document.createElement("strong");
      letter.className = ROUTE_TAG_LETTER_CLASS;
      letter.textContent = r.id;
      const text = document.createElement("span");
      text.textContent = `${r.id === recommendedId ? "Recommended · " : ""}${formatDuration(r.duration_s)}`;
      el.append(letter, text);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        store.set({ selectedRouteId: r.id });
      });
      return {
        id: r.id,
        el,
        marker: new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, TAG_OFFSET_Y_INITIAL] })
          .setLngLat(anchors[i] ?? [r.checkpoints[0].lon, r.checkpoints[0].lat])
          .addTo(map),
      };
    });
    // Tags of routes that run close together can land on top of each other: stack overlapping ones
    // upwards, one tag height apart. Re-run after each zoom, since overlap depends on the scale.
    const TAG_OFFSET_Y = TAG_OFFSET_Y_INITIAL;
    const spreadTags = () => {
      for (const tag of routeTags) tag.marker.setOffset([0, TAG_OFFSET_Y]);
      const placed: DOMRect[] = [];
      for (const tag of routeTags) {
        let rect = tag.el.getBoundingClientRect();
        let shift = 0;
        const hits = (r: DOMRect) =>
          placed.some((p) => r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top);
        while (hits(rect) && shift < 200) {
          shift += rect.height + 4;
          rect = new DOMRect(rect.x, rect.y - rect.height - 4, rect.width, rect.height);
        }
        if (shift) tag.marker.setOffset([0, TAG_OFFSET_Y - shift]);
        placed.push(rect);
      }
    };
    const spreadFrame = requestAnimationFrame(spreadTags);
    map.on("zoomend", spreadTags);

    const endpointTag = (text: string, lon: number, lat: number) => {
      const el = document.createElement("div");
      el.className =
        "pointer-events-none rounded-md bg-ink px-2 py-0.5 text-xs leading-[1.3] font-bold text-white shadow-card";
      el.textContent = text;
      return new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -4] }).setLngLat([lon, lat]).addTo(map);
    };
    const endpoints = [
      endpointTag("Start", plan.origin.lon, plan.origin.lat),
      endpointTag("End", plan.destination.lon, plan.destination.lat),
    ];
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
        // At hour 0 every truck is at the Start pin: markers there would only stack on each other.
        features: (s.hour === 0 ? [] : plan.routes).flatMap((r, ri) => {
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
      sources.routes?.setData(routesGeoJSON(plan, coords, s.selectedRouteId));
      sources.checkpoints?.setData(checkpointsGeoJSON(plan, s.selectedRouteId));
      for (const tag of routeTags) {
        const selected = tag.id === s.selectedRouteId;
        tag.el.setAttribute("aria-pressed", String(selected));
        // Keep the selected tag above the others where they come close.
        tag.marker.getElement().style.zIndex = selected ? "2" : "1";
      }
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
    const onRouteClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (map.queryRenderedFeatures(e.point, { layers: ["checkpoints-circle"] }).length) return;
      const rid = e.features?.[0]?.properties.rid;
      if (typeof rid === "string") store.set({ selectedRouteId: rid });
    };
    const pointer = () => (map.getCanvas().style.cursor = "pointer");
    const unpointer = () => (map.getCanvas().style.cursor = "");

    map.on("click", "checkpoints-circle", onCheckpointClick);
    map.on("click", "heat-fill", onCellClick);
    map.on("click", "routes-line", onRouteClick);
    map.on("mouseenter", "checkpoints-circle", pointer);
    map.on("mouseleave", "checkpoints-circle", unpointer);
    map.on("mouseenter", "routes-line", pointer);
    map.on("mouseleave", "routes-line", unpointer);
    const unsubscribe = store.subscribe(onStore);
    onStore();

    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
      popup.remove();
      cancelAnimationFrame(spreadFrame);
      map.off("zoomend", spreadTags);
      for (const tag of routeTags) tag.marker.remove();
      for (const m of endpoints) m.remove();
      map.off("click", "checkpoints-circle", onCheckpointClick);
      map.off("click", "heat-fill", onCellClick);
      map.off("click", "routes-line", onRouteClick);
      map.off("mouseenter", "checkpoints-circle", pointer);
      map.off("mouseleave", "checkpoints-circle", unpointer);
      map.off("mouseenter", "routes-line", pointer);
      map.off("mouseleave", "routes-line", unpointer);
    };
  }, [plan, ready, store, etas, coords, anchors]);

  return (
    <div className="relative size-full">
      <div
        ref={container}
        // "!": MapLibre's own (unlayered) CSS sets position: relative on this element, and unlayered CSS
        // beats Tailwind's layered utilities. Without it the map collapses to zero height.
        className="absolute! inset-0"
        role="region"
        aria-label="Map of routes, risk checkpoints and corridor weather. The checkpoint table lists the same data."
      />
      {styleError && (
        <p className="absolute top-2 left-2 m-0 rounded-md bg-surface-1 px-2.5 py-1.5 text-[13px] shadow-card">
          Basemap unavailable. Routes and risk layers still render.
        </p>
      )}
    </div>
  );
}
