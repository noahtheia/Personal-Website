// Appends each pillar index's latest reading to data/macro-index-log.json
// (lib/index-log.ts), from the committed snapshots. The daily workflow runs it
// after the fetches, so the log records what the site showed each day:
//   npm run index:log

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendReadings, emptyIndexLog, type IndexLog } from "../lib/index-log.ts";
import { buildPillar, PILLARS, type Snapshots } from "../lib/macro-pillars.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, "data", file), "utf8"));
const LOG = path.join(ROOT, "data", "macro-index-log.json");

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

const now = new Date();
const latest = Object.fromEntries(PILLARS.map((p) => [p.key, buildPillar(p.key, s, now).index.latest]));
const before: IndexLog = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : emptyIndexLog();
const { log, added } = appendReadings(before, now.toISOString().slice(0, 10), latest);

// One entry per line keeps the daily diffs readable.
const body = Object.entries(log.readings)
  .map(([key, entries]) => `    ${JSON.stringify(key)}: [\n${entries.map((e) => `      ${JSON.stringify(e)}`).join(",\n")}\n    ]`)
  .join(",\n");
writeFileSync(LOG, `{\n  "about": ${JSON.stringify(log.about)},\n  "readings": {\n${body}\n  }\n}\n`);
console.log(`Logged ${added} new index reading${added === 1 ? "" : "s"}.`);
for (const [key, r] of Object.entries(latest)) console.log(`  ${key.padEnd(10)} ${r ? `${r.date} ${r.value}` : "no reading"}`);
