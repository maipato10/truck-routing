import type { Checkpoint, Route } from "@/api/types";
import { formatRate, formatTime } from "@/lib/format";
import { RISK } from "@/lib/risk";

/**
 * Popup content built with DOM APIs (textContent only): place labels and reasons come from
 * third-party data, so nothing is ever injected as HTML.
 */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, style?: Partial<CSSStyleDeclaration>) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (style) Object.assign(node.style, style);
  return node;
}

export function checkpointPopup(route: Route, c: Checkpoint): HTMLElement {
  const r = RISK[c.level];
  const root = el("div", undefined, { font: "13px/1.4 system-ui, sans-serif", maxWidth: "260px" });
  const head = el("div", undefined, { display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px" });
  head.append(
    el("span", `${r.letter} ${r.label}`, {
      background: r.color,
      color: r.onColor,
      borderRadius: "999px",
      padding: "1px 8px",
      fontWeight: "700",
    }),
    el("strong", `Route ${route.id} · mile ${c.distance_mi.toFixed(0)}`),
  );
  root.append(head);
  root.append(el("div", `Truck gets here: ${formatTime(c.eta_local, c.timezone)}`));
  const cond = c.conditions;
  root.append(
    el(
      "div",
      cond
        ? `Wind ${cond.wind_mph?.toFixed(0) ?? "n/a"} mph, gusts ${cond.gust_mph?.toFixed(0) ?? "n/a"} · Rain ${formatRate(cond.rain_in_hr, "in/h")} · Snow ${formatRate(cond.snow_in_hr, "in/h")}`
        : "No forecast data",
      { color: "#374151" },
    ),
  );
  const reasons = c.reasons.length ? c.reasons : ["No weather problems"];
  const list = el("ul", undefined, { margin: "4px 0 0", paddingLeft: "16px", listStyle: "disc" });
  for (const reason of reasons) list.append(el("li", reason));
  root.append(list);
  root.append(
    el("div", `Covers ${c.stretch_mi.toFixed(0)} miles of road around this point`, {
      color: "#6b7280",
      marginTop: "4px",
    }),
  );
  return root;
}

export function cellPopup(levelLabel: string, layerLabel: string, values: string, time: string): HTMLElement {
  const root = el("div", undefined, { font: "13px/1.4 system-ui, sans-serif" });
  root.append(el("strong", `${layerLabel}: ${levelLabel}`), el("div", time), el("div", values, { color: "#374151" }));
  return root;
}
