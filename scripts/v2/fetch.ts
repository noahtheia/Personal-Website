// Fetch every raw file of the Signals v2 lab (research/v2/PROTOCOL.md section 2)
// through the source modules, one file at a time with a pause between files,
// then print a summary of research/v2/manifest.json (no data) and check that
// every panel builds from the cache.
//
//   node --experimental-strip-types scripts/v2/fetch.ts           fetch, then summarise
//   node --experimental-strip-types scripts/v2/fetch.ts --cached  summarise and check the cache only
//
// Node 22's fetch reaches the network through a proxy only with
// NODE_USE_ENV_PROXY=1 set where one is needed.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPanels, fetchAllSources, manifestHashes, PANEL_IDS, staleTerms } from "../../lib/v2/panels/index.ts";
import { MANIFEST_FILE, readManifest, type ManifestEntry } from "./fetch-common.ts";

function summarise(entries: ManifestEntry[], before: number): string[] {
  const latest = new Map<string, { entry: ManifestEntry; versions: number }>();
  for (const e of entries) {
    const key = `${e.source}/${e.name}`;
    const have = latest.get(key);
    latest.set(key, { entry: e, versions: (have?.versions ?? 0) + 1 });
  }
  const out: string[] = [];
  const bySource = new Map<string, number>();
  for (const key of [...latest.keys()].sort()) {
    const { entry: e, versions } = latest.get(key)!;
    bySource.set(e.source, (bySource.get(e.source) ?? 0) + 1);
    out.push(`  ${key.padEnd(52)} ${String(e.bytes).padStart(9)} B  sha256 ${e.sha256.slice(0, 12)}  retrieved ${e.retrievedAt.slice(0, 19)}Z  last seen ${e.lastSeenAt.slice(0, 19)}Z  versions ${versions}`);
  }
  out.unshift(`manifest ${path.relative(process.cwd(), MANIFEST_FILE)}: ${entries.length} entries (${entries.length - before} new this run), ${latest.size} files from ${bySource.size} sources (${[...bySource].map(([s, n]) => `${s} ${n}`).join(", ")})`);
  return out;
}

async function main(argv: string[]): Promise<void> {
  const before = readManifest().entries.length;
  if (!argv.includes("--cached")) {
    const t0 = Date.now();
    await fetchAllSources({ log: (l) => console.log(`fetching ${l}`) });
    console.log(`fetched in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  const m = readManifest();
  for (const line of summarise(m.entries, before)) console.log(line);

  // Parse check: every panel builds from the cache (member counts only; the quarantine is applied by the lab's loader, not here).
  const panels = await buildPanels({ fetch: false });
  for (const id of PANEL_IDS) {
    const p = panels[id];
    console.log(`  ${id} builds: ${p.members.length} members before the quarantine, calendar ${p.months[0]}..${p.months[p.months.length - 1]}, ${p.sources.length} source${p.sources.length === 1 ? "" : "s"}`);
  }
  const used = manifestHashes(PANEL_IDS.map((id) => panels[id]));
  console.log(`every cached file the panels read (${used.length}) is a version recorded in the manifest`);
  const stale = staleTerms(PANEL_IDS.map((id) => panels[id]), used);
  if (stale.length) throw new Error(`recorded licence terms differ from the code's (amendment A11):\n  ${stale.join("\n  ")}`);
  console.log("every one records the licence terms the code states (amendment A11)");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
