import type { Map as MLMap } from "maplibre-gl";
import { TRUCK_BADGE_COLOR, TRUCK_BODY, TRUCK_VIEWBOX, TRUCK_WINDOW } from "@/lib/truckShape";

const RATIO = 2; // drawn at 2× so it stays sharp on retina screens
const W = 50;
const H = 26;

export const truckImageId = (routeId: string) => `truck-${routeId}`;

/** Draws the truck badge (white-ringed navy pill, truck, route letter) as a map image. */
function drawTruckBadge(letter: string): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = W * RATIO;
  canvas.height = H * RATIO;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(RATIO, RATIO);

  // Pill with a white ring, so it stands out on routes and coloured squares alike.
  ctx.beginPath();
  ctx.roundRect(1.5, 1.5, W - 3, H - 3, (H - 3) / 2);
  ctx.fillStyle = TRUCK_BADGE_COLOR;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();

  // Truck, scaled from its 24×16 box to 20 px wide.
  const scale = 20 / TRUCK_VIEWBOX.width;
  ctx.save();
  ctx.translate(7, (H - TRUCK_VIEWBOX.height * scale) / 2);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fill(new Path2D(TRUCK_BODY));
  ctx.fillStyle = TRUCK_BADGE_COLOR;
  ctx.fill(new Path2D(TRUCK_WINDOW));
  ctx.restore();

  ctx.fillStyle = "#ffffff";
  ctx.font = "800 13px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(letter, 37.5, H / 2 + 0.5);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Registers one truck image per route letter (once per map). */
export function addTruckImages(map: MLMap, routeIds: readonly string[]): void {
  for (const id of routeIds) {
    if (map.hasImage(truckImageId(id))) continue;
    const img = drawTruckBadge(id);
    if (img) map.addImage(truckImageId(id), img, { pixelRatio: RATIO });
  }
}
