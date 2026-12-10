/**
 * One truck silhouette (SVG path data, 24×16 box, facing right) shared by the panel's truck badges
 * and the map's truck icons, so the two always look the same.
 */
export const TRUCK_VIEWBOX = { width: 24, height: 16 } as const;
/** Trailer, cab and two wheels. */
export const TRUCK_BODY =
  "M1 2h13v9H1z M15 5h4.2l3.3 3.4V11H15z M3.2 13a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z M16.2 13a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z";
/** Cab window, drawn in the badge colour on top of the body. */
export const TRUCK_WINDOW = "M16.3 6.3h2.4l2 2.1h-4.4z";
export const TRUCK_BADGE_COLOR = "#0b1d3a";
