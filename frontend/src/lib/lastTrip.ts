/**
 * Remembers the planner's last trip (its URL query) for this browser tab, so pages like
 * "How risk is scored" can offer "Back to your trip" even when opened from a bookmark or a
 * new tab, where the browser's Back button would not lead there.
 */
const KEY = "truck-routing:last-trip";

export function rememberTrip(search: string): void {
  try {
    if (search) sessionStorage.setItem(KEY, search);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage can be unavailable (private mode, disabled): the link then goes to an empty planner.
  }
}

export function lastTripHref(): string {
  try {
    const search = sessionStorage.getItem(KEY);
    return search ? `/?${search}` : "/";
  } catch {
    return "/";
  }
}
