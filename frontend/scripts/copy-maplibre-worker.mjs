// MapLibre 6 creates its web worker from a URL next to its own module, which bundlers rewrite.
// Serving the (self-contained) worker from /public and pointing setWorkerUrl at it is the
// documented escape hatch. Runs before dev/build so the file always matches the installed version.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve("maplibre-gl/dist/maplibre-gl.mjs"));
mkdirSync("public", { recursive: true });
copyFileSync(join(dist, "maplibre-gl-worker.mjs"), join("public", "maplibre-gl-worker.mjs"));
