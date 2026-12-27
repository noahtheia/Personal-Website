// Amendment A24 (A25 R2): records P12's and P13's holdout lists and rule.a24 in
// research/v2/holdout.json, from the declared member ids alone, before any byte
// of their data is fetched. Run once, in the amendment's code commit. A run
// after that changes nothing and refuses if the record disagrees.
//
// Run: node --experimental-strip-types scripts/v2/record-a24-holdouts.ts

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withA24Holdouts } from "../../lib/v2/panels/a24-holdouts.ts";
import type { HoldoutRecord } from "../../lib/v2/panels/french.ts";
import { HOLDOUT_FILE } from "../../lib/v2/panels/index.ts";

export function recordA24Holdouts(file = HOLDOUT_FILE): string[] {
  const before = JSON.parse(readFileSync(file, "utf8")) as HoldoutRecord;
  const { record, added } = withA24Holdouts(before);
  if (added.length) {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 1)}\n`);
    renameSync(tmp, file);
  }
  return (["P12", "P13"] as const).map((p) => `${p}: ${record.panels[p].explore.length} explore, ${record.panels[p].heldOut.length} held out (${added.includes(p) ? "recorded now" : "already recorded, agrees"})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    for (const line of recordA24Holdouts()) console.log(line);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
