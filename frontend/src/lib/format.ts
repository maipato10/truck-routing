/** Formatting helpers. Times are always rendered in an explicit IANA zone, never the browser's. */

export function formatMiles(mi: number): string {
  return mi >= 100 ? `${Math.round(mi).toLocaleString("en-US")} mi` : `${mi.toFixed(mi < 10 ? 1 : 0)} mi`;
}

export function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  return `${m}m`;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string, withDay: boolean): Intl.DateTimeFormat {
  const key = `${timeZone}|${withDay}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: withDay ? "short" : undefined,
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    formatters.set(key, f);
  }
  return f;
}

/** e.g. "Thu 3:00 PM CST" in the given zone. Cached formatters: the slider calls this per frame. */
export function formatTime(iso: string | Date, timeZone: string, withDay = true): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  try {
    return formatter(timeZone, withDay).format(date);
  } catch {
    return formatter("UTC", withDay).format(date);
  }
}

export function formatRate(value: number | null | undefined, unit: string, digits = 2): string {
  return value === null || value === undefined ? "n/a" : `${value.toFixed(digits)} ${unit}`;
}

export function formatAverageRisk(v: number | null | undefined): string {
  return v === null || v === undefined ? "n/a" : v.toFixed(2);
}
