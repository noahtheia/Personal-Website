import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withSince } from "../lib/data-status.ts";
import type { InflationSnapshot } from "../lib/inflation-stats.ts";
import { loadUnemployment } from "./labor-data.ts";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "inflation.json");

async function main() {
  const prev = JSON.parse(readFileSync(OUT, "utf8")) as InflationSnapshot;
  const { block: unemployment, failures } = await loadUnemployment(prev);
  if (!unemployment) throw new Error("unemployment fetch failed");
  // Replace only the unemployment failures; the other sources were not fetched this run.
  const others = (prev.failures ?? []).filter((f) => !f.id.startsWith("unemployment"));
  const recorded = [...others, ...withSince(failures, prev.failures, new Date().toISOString())];
  const next: InflationSnapshot = { ...prev, unemployment, failures: recorded };
  if (!recorded.length) delete next.failures;
  writeFileSync(OUT, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Updated unemployment for ${unemployment.markets.length} markets`);
  for (const f of failures) console.log(`  failed: ${f.id}: ${f.message}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
