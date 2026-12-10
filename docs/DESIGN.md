# Design

## Who it is for and what they need to see first

A dispatcher or driver deciding **which road to take and whether to leave now**. The hierarchy follows that decision:

1. **The answer:** the recommendation banner, which shows the route, its status (Clear / Caution / Unsafe) and why it
   won in plain words ("Route B has the fewest Severe miles: 0 vs 42 on Route A"). If no route is safe, the banner says
   so in the same place and suggests a departure delay.
2. **The comparison:** three route cards in the same order as the ranking. Each shows a miles-by-level bar, the
   distance, the drive time and arrival (including HOS rest), the Severe, High and Unknown miles, and for the losing
   routes the one-line reason they lost.
3. **The map:** all three routes, with the selected route emphasised. Checkpoint markers are coloured and lettered.
   Clicking a marker opens a popup with the ETA, local time, the weather values and the rule that fired.
4. **The detail:** the checkpoint table for the selected route, collapsed by default. A "Show" button pans the map to
   the checkpoint.
5. **The forecast:** the heatmap panel over the map, with a 0–48 h slider, a layer switch (Combined, Wind, Rain, Snow),
   counts of cells by level, and truck position markers showing where each route's truck is at the slider hour.

On screens narrower than 860 px the order becomes form → decision → map → comparison and details, so the answer sits
directly under the button that produced it.

## Risk palette

The scale is ordinal (Low → No Travel), so the colours step from cool to warm to very dark. Hue and lightness both
increase with severity, and "Unknown" is a neutral grey that is deliberately outside the scale.

| Level | Colour | Letter | Text on colour |
|---|---|---|---|
| Low | `#2f7fc1` | L | white |
| Moderate | `#f2c73a` | M | near-black |
| High | `#e5601b` | H | near-black |
| Severe | `#b71c1c` | S | white |
| No Travel | `#4a148c` | X | white |
| Unknown | `#8a8f98` | ? | white |

**Validation** used the dataviz skill's `validate_palette.js`, light mode, against a `#ffffff` surface:

| Check | Result |
|---|---|
| CVD separation (adjacent levels) | **PASS.** Worst pair is Severe↔High, ΔE 15.1 (deutan); tritan 12.9. |
| Normal-vision floor | **PASS.** Worst pair ΔE 15.6. |
| Chroma floor | **PASS.** All ≥ 0.1. |
| Lightness band | "FAIL" for yellow (L 0.84) and purple (L 0.36). |
| Contrast vs surface | **WARN.** Moderate yellow is 1.61:1. |

The lightness band check is meant for *categorical* palettes, where every hue should carry equal weight. This is an
*ordinal* scale, and the spread in lightness is what lets "worse" read as "darker" in greyscale and print. It is a
deliberate exception.

The yellow contrast WARN is mitigated in several ways:
- every checkpoint marker has a dark outline and a letter;
- every badge and bar segment has a text label or a visually hidden one;
- heat cells are only a wash (50% opacity) under the routes, and their exact values are in the legend counts;
- the checkpoint table always spells the level out.

**Colour is never the only cue.** The letters L, M, H, S, X and ? appear on markers and badges. Status badges carry an
icon (✓ ! ✕ ?). Route identity uses A, B and C labels on the map and cards, not colour. All of this lives in one module,
`frontend/src/lib/risk.ts`, which the map layers, legend, badges, bars, tables and heatmap all read.

## Map styling

- The basemap is OpenFreeMap **Positron**, which needs no key and is low-chroma, so the risk colours and the routes
  dominate.
- **Routes:** a white casing plus a line: navy for the recommended route, slate for the others. The selected route is 6 px and fully opaque. The others are 3.5 px at
  75% opacity, and clicking one selects it. Each route has an A, B or C label placed along the line.
- **Checkpoints:** circles in the level colour. On the selected route they are 8 px, with a 1.5 px dark stroke and a
  letter. On the other routes they are 4 px dots without letters, so 3 × 300 markers don't turn into noise.
- **Heat cells:** a fill coloured from the `feature-state` `lvl`, with no outline. Low cells are nearly transparent
  (7%), so only the weather that matters shows. Risk cells are drawn at 50% and Unknown cells in grey at 18%.
- **Truck markers** show the selected hour's position on each route, from its ETA profile.

## Interaction and accessibility

- The place inputs are ARIA comboboxes with arrow, Enter and Escape keys and `aria-activedescendant`. Route selection
  is a native radio group, and the slider is a native `<input type=range>` whose `aria-valuetext` reads, for example,
  "6 hours after departure, Tue 14:00".
- A skip link goes to the main content, and focus outlines are visible (3 px). `prefers-reduced-motion` disables
  CSS transitions and the map's pan animation.
- Every state is designed rather than left blank:
  - empty (an explanation of what will appear);
  - loading (a spinner and "Planning routes and checking the forecast…");
  - errors per code (same place, departure in the past or too far ahead, no route, routing down, geocoder down);
  - partial weather (a warning with a count);
  - all-unsafe (an alternate banner with a delay suggestion);
  - fewer than 3 distinct routes (the reason is shown).
- Lighthouse accessibility scores 100 on both pages (PERFORMANCE §4).

## Methodology page

`/methodology` renders the band tables, the load rules and the ranking criteria **from `/api/rules`**, so the text can
never drift from the code. It also explains the main ambiguity decisions in plain language: how boundaries and combination
work, gusts, Unknown data and ranking tolerances.
