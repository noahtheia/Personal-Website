import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { InflationSnapshot } from "../lib/inflation-stats.ts";
import { loadPolicyRates } from "./labor-data.ts";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "inflation.json");

async function main() {
  const prev = JSON.parse(readFileSync(OUT, "utf8")) as InflationSnapshot;
  const policyRates = await loadPolicyRates(prev);
  if (!policyRates) throw new Error("policy rates fetch failed");
  writeFileSync(OUT, `${JSON.stringify({ ...prev, policyRates }, null, 2)}\n`);
  console.log(`Updated policyRates for ${policyRates.markets.length} markets`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});