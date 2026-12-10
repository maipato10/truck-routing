"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchRules } from "@/api/client";
import type { Rules } from "@/api/types";
import { Spinner } from "@/components/ui/Alert";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { RISK_LEVELS } from "@/lib/risk";
import { BackToTrip } from "@/components/ui/BackToTrip";

/** Renders the rule tables from the API (/api/rules): the backend is the single source of truth. */
export function Methodology() {
  const rules = useQuery({ queryKey: ["rules"], queryFn: ({ signal }) => fetchRules(signal), staleTime: Infinity });
  return (
    <article className="mx-auto max-w-205 px-4 pt-6 pb-12 [&_h1]:my-5 [&_h1]:text-3xl [&_h1]:font-bold [&_h2]:mt-6 [&_h2]:mb-3 [&_h2]:text-[22px] [&_h2]:font-bold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-10 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-10">
      <BackToTrip />
      <h1>How risk is scored</h1>
      <p>
        Every checkpoint is classified from the forecast at the truck&apos;s ETA. The worst of wind, rain and snow sets
        its level; load rules can only raise it. Missing forecasts are <strong>Unknown</strong>, never Low.
      </p>
      {rules.isPending && <Spinner label="Loading rules" />}
      {rules.isError && <p role="alert">Rules could not be loaded from the server.</p>}
      {rules.data && <RulesTables rules={rules.data} />}
      <h2>Boundary decisions</h2>
      <ul>
        <li>Bands are half-open: 34.5 mph is Moderate, 35.0 mph is High. Values are never rounded.</li>
        <li>A value listed in two bands (rain 0.25 or 0.50 in/h, snow 1.0 or 2.0 in/h) takes the higher band.</li>
        <li>No Travel for rain and snow is a strict &quot;&gt;&quot;: exactly 1.00 in/h rain is Severe.</li>
        <li>Load thresholds are strict: exactly 30,000 lb does not trigger the 45–54 mph rule.</li>
      </ul>
      <h2>Choosing a route</h2>
      <p>
        Miles per level are summed by assigning every road mile to its nearest checkpoint. Average risk is mile-weighted
        on a 0–4 scale. Unknown miles count as High for ranking. Routes within a tolerance on a criterion are treated as
        tied and compared on the next one.
      </p>
      <p>
        <BackToTrip />
      </p>
    </article>
  );
}

function bound(value: number, inclusive: boolean, unit: string): string {
  return `${inclusive ? "≥" : ">"} ${value} ${unit}`;
}

function RulesTables({ rules }: { rules: Rules }) {
  return (
    <>
      <h2>Thresholds</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse bg-surface-1 [&_:is(th,td)]:border [&_:is(th,td)]:border-line [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1.5 [&_:is(th,td)]:text-left [&_:is(th,td)]:text-sm">
          <caption className="sr-only">Lower bound of each risk level by condition</caption>
          <thead>
            <tr>
              <th scope="col">Condition</th>
              {RISK_LEVELS.map((l) => (
                <th scope="col" key={l}>
                  <RiskBadge level={l} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rules.tables.map((t) => (
              <tr key={t.condition}>
                <th scope="row">
                  {t.condition === "wind" ? "Wind (effective)" : t.condition === "rain" ? "Rain" : "Snow"}
                </th>
                <td>
                  below {t.boundaries[0].value} {t.unit}
                </td>
                {t.boundaries.map((b) => (
                  <td key={b.value}>{bound(b.value, b.inclusive, t.unit)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Effective wind = max(sustained, gust ÷ {rules.gust_factor}). This is the NWS ratio between gust and
        sustained-wind criteria.
      </p>
      <h2>Load rules</h2>
      <ul>
        {rules.load_rules.map((r) => (
          <li key={r.description}>{r.description}</li>
        ))}
      </ul>
      <h2>Recommendation order</h2>
      <ol>
        {rules.criteria.map((c) => (
          <li key={c.key}>
            Fewest/lowest {c.label}
            {c.tolerance > 0 && ` (ties within ${c.tolerance}${c.key === "average_risk" ? "" : " mi"})`}
          </li>
        ))}
      </ol>
    </>
  );
}
