// Prints how closely the growth, consumer and housing indexes track outcomes
// measured outside them (lib/index-scorecard.ts), from the committed snapshots.
// Run it before and after changing a pillar's components or weights:
//   npm run index:scorecard

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildScorecard, EXCLUDED_QUARTERS } from "../lib/index-scorecard.ts";
import type { Snapshots } from "../lib/macro-pillars.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, "data", file), "utf8"));

const s: Snapshots = {
  us: read("macro-us.json"),
  global: read("macro-global.json"),
  inflation: read("inflation.json"),
  activity: read("macro-activity.json"),
  markets: read("macro-markets.json"),
  signals: read("macro-signals.json"),
  nowcast: read("macro-nowcast.json"),
  assets: read("macro-assets.json"),
};

const rows = buildScorecard(s);
const periods = rows[0]?.periods.map((p) => p.from) ?? [];
console.log(`Index fit (r², quarters compared), leaving out ${EXCLUDED_QUARTERS.from} to ${EXCLUDED_QUARTERS.to}\n`);
console.log(["pillar".padEnd(10), "target".padEnd(42), ...periods.map((p) => `from ${p.slice(0, 4)}`.padStart(14))].join(" "));
for (const row of rows) {
  const cells = row.periods.map(({ fit }) => (fit ? `${fit.r < 0 ? "−" : ""}${fit.r2.toFixed(2)} (${fit.n})` : "–").padStart(14));
  console.log([row.pillar.padEnd(10), row.label.padEnd(42), ...cells].join(" "));
}
console.log("\nA leading − marks a negative correlation: the index moves against the target.");
