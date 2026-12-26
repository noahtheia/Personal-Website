// Fetch every raw file of the Signals v2 lab (research/v2/PROTOCOL.md section 2)
// through the source modules, one file at a time with a pause between files,
// then print a summary of research/v2/manifest.json (no data), check that
// every panel builds from the cache, and record the memberships of the panels
// amendment A17 adds in research/v2/holdout.json (member ids only).
//
//   node --experimental-strip-types scripts/v2/fetch.ts           fetch the pre-A24 modules, then summarise
//   node --experimental-strip-types scripts/v2/fetch.ts --cached  summarise and check the cache only
//   node --experimental-strip-types scripts/v2/fetch.ts --only osap,bis
//                                                          fetch only the named source modules
//                                                          (french, fed, rates, worldbank, osap, bis)
//   npm run v2:fetch:fred                                  amendment A24's one fetch (A30): AQR's
//                                                          workbooks and the FRED series, with the
//                                                          FRED key loaded from .env.local
//   npm run v2:fetch:fred -- --cached                      A24's checks and shape report again, from
//                                                          the pinned bytes only (no request); records
//                                                          changed licence terms from the archived
//                                                          copies (A11)
//
// The A24 fetch names aqr and fred together and nothing else. Before any
// request it checks that research/v2/holdout.json records P12's and P13's
// lists and that the record and the code that fixes them are committed and
// unchanged from HEAD (A25 R2). After the fetch it checks that no cached file
// of the earlier sources changed and that no FRED file differs from one an
// earlier attempt recorded, builds P12 and P13 from the bytes just fetched,
// checks A26's windows and the cross-workbook agreement, and only then writes
// research/v2/a24-pins.json, once (A25 R4), and research/v2/a24-shapes.json
// (A30). Once the pins exist it never fetches A24's files again; the --cached
// report refuses unless the record and its code are as they were at the pins'
// holdout commit.
//
// Node 22's fetch reaches the network through a proxy only with
// NODE_USE_ENV_PROXY=1 set where one is needed.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { a24Shape, writeA24Pins, writeA24Shapes } from "../../lib/v2/panels/a24-shapes.ts";
import { checkA24Holdouts } from "../../lib/v2/panels/a24-holdouts.ts";
import { P12_COUNTRY } from "../../lib/v2/panels/a24-members.ts";
import { buildAqrFactorPanel } from "../../lib/v2/panels/aqrfactors.ts";
import {
  A24_PINS_FILE,
  A24_SOURCE_MODULES,
  buildPanels,
  explorePanel,
  fetchAllSources,
  HOLDOUT_FILE,
  manifestHashes,
  PRE_A24_PANEL_IDS,
  readA24Pins,
  recordA17Holdouts,
  SOURCE_MODULES,
  staleTerms,
  type A24Pins,
  type SourceModule,
} from "../../lib/v2/panels/index.ts";
import { buildOecdBondPanel, P13_WINDOW } from "../../lib/v2/panels/oecdbonds.ts";
import { isHeldOut } from "../../lib/v2/quarantine.ts";
import type { Panel, PanelId } from "../../lib/v2/types.ts";
import { ROOT, xlsxSheetNames } from "../macro-common.ts";
import { commitState, realGit, type Git } from "./explore.ts";
import { loadArchived, MANIFEST_FILE, readManifest, recordInManifest, V2_CACHE, type FetchSpec, type ManifestEntry } from "./fetch-common.ts";
import { AQR_SOURCE, AQR_SPECS, AQR_WORKBOOKS, crossWorkbookAgreement, loadAqrFactors, P12_CODES } from "./sources/aqr.ts";
import { FRED_SOURCE, FRED_V, fredSpecs } from "./sources/fred.ts";

export const A24_SHAPES_FILE = path.join(ROOT, "research", "v2", "a24-shapes.json");

/** The modules fetched when none is named: every module but A24's, which are fetched only when named (A30). */
export const DEFAULT_MODULES: readonly SourceModule[] = SOURCE_MODULES.filter((m) => !A24_SOURCE_MODULES.includes(m));

/** A24's cache directories (one per source), which the A24 fetch writes. */
export const A24_CACHE_DIRS: readonly string[] = [AQR_SOURCE, FRED_SOURCE];

/** Every cache directory under cacheDir except A24's: the earlier sources' files, by source (review FET-4: a module such as rates writes several). */
export function earlierCacheDirs(cacheDir = V2_CACHE): string[] {
  if (!existsSync(cacheDir)) return [];
  return readdirSync(cacheDir)
    .filter((d) => !A24_CACHE_DIRS.includes(d) && statSync(path.join(cacheDir, d)).isDirectory())
    .sort();
}

/**
 * SHA-256 of every file directly under each named cache directory, and the
 * names and sizes of the archived copies under its archive/ (whose names are
 * their SHA-256).
 */
export function cacheSnapshot(dirs: readonly string[], cacheDir = V2_CACHE): Map<string, string> {
  const out = new Map<string, string>();
  for (const src of dirs) {
    const dir = path.join(cacheDir, src);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      const st = statSync(file);
      if (st.isFile()) out.set(`${src}/${name}`, createHash("sha256").update(readFileSync(file)).digest("hex"));
      else if (st.isDirectory() && name === "archive") {
        for (const a of readdirSync(file).sort()) out.set(`${src}/archive/${a}`, `bytes ${statSync(path.join(file, a)).size}`);
      }
    }
  }
  return out;
}

/** The files whose cached bytes differ between two snapshots (added, removed or changed). */
export function snapshotChanges(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  return keys.filter((k) => before.get(k) !== after.get(k));
}

/** Every SHA-256 the manifest records for each A24 file before a fetch (review FET-1: every earlier, interrupted attempt's bytes, not only the latest). */
export function a24PriorShas(entries: readonly ManifestEntry[]): Map<string, Set<string>> {
  const want = new Set([...Object.values(AQR_WORKBOOKS).map((w) => `${AQR_SOURCE}/${w.file}`), ...fredSpecs().map((s) => `${FRED_SOURCE}/${s.name}`)]);
  const out = new Map<string, Set<string>>();
  for (const e of entries) {
    const key = `${e.source}/${e.name}`;
    if (!want.has(key)) continue;
    if (!out.has(key)) out.set(key, new Set());
    out.get(key)!.add(e.sha256);
  }
  return out;
}

/**
 * FEA-02: a FRED file recorded by an earlier attempt must have had the same
 * bytes every time (the same vintage V gives the same canonical bytes): if any
 * recorded SHA-256 differs from the bytes just fetched, it throws, and keeps
 * throwing on every later attempt, because the manifest keeps the differing
 * entry. AQR files with any recorded SHA-256 other than the current one are
 * returned, to be reported; the completed run's bytes are pinned.
 */
export function checkA24Rerun(prior: ReadonlyMap<string, ReadonlySet<string>>, pins: { aqr: Record<string, string>; fred: Record<string, string> }): string[] {
  const differs = (key: string, sha: string) => [...(prior.get(key) ?? [])].some((s) => s !== sha);
  const fredChanged = Object.entries(pins.fred).filter(([n, sha]) => differs(`${FRED_SOURCE}/${n}`, sha)).map(([n]) => n);
  if (fredChanged.length) throw new Error(`A30: FRED files recorded by an earlier attempt changed: ${fredChanged.join(", ")}; stop and amend`);
  return Object.entries(pins.aqr)
    .filter(([n, sha]) => differs(`${AQR_SOURCE}/${n}`, sha))
    .map(([n]) => `${AQR_SOURCE}/${n}`)
    .sort();
}

/** The A24 pins from the cached copies the fetch just wrote: the four AQR workbooks and the 74 FRED files. */
export function a24PinsFromCache(cacheDir = V2_CACHE): { fredVintage: string; aqr: Record<string, string>; fred: Record<string, string> } {
  const sha = (source: string, name: string) => {
    const file = path.join(cacheDir, source, name);
    if (!existsSync(file)) throw new Error(`a24 pins: ${source}/${name} is not cached`);
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  };
  const aqr = Object.fromEntries(Object.values(AQR_WORKBOOKS).map((w) => [w.file, sha(AQR_SOURCE, w.file)]));
  const fred = Object.fromEntries(fredSpecs().map((s) => [s.name, sha(FRED_SOURCE, s.name)]));
  return { fredVintage: FRED_V, aqr, fred };
}

/** The files that fix P12's and P13's recorded lists (A25 R2): the record, the rule and the declared ids. */
export const A24_HOLDOUT_PATHS: readonly string[] = ["research/v2/holdout.json", "lib/v2/quarantine.ts", "lib/v2/panels/a24-members.ts", "lib/v2/panels/a24-holdouts.ts"];

/**
 * Review QRT-2: the A24 fetch runs only when P12's and P13's lists, and the
 * code that fixes them, are committed and unchanged from HEAD; returns HEAD,
 * which the pins record as holdoutCommit. Throws otherwise, before any request.
 */
export function a24HoldoutCommit(git: Git = realGit): string {
  const cs = commitState(A24_HOLDOUT_PATHS, [], git);
  const problems = [...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules.map((l) => `differs from HEAD: ${l}`), ...(cs.head ? [] : ["no git HEAD"])];
  if (problems.length || !cs.head) throw new Error(`A25 R2: P12's and P13's recorded lists must be committed before the A24 fetch:\n  ${problems.join("\n  ")}`);
  if (!/^[0-9a-f]{40}$/.test(cs.head)) throw new Error(`A25 R2: HEAD is not a commit: ${cs.head}`);
  return cs.head;
}

export type A24Report = { p12: Panel; p13: Panel; agreement: string[]; centurySheets: string[]; lines: string[] };

/**
 * P12 and P13 built from the given pinned bytes, with A26's window check, the
 * cross-workbook agreement over the exploration countries and the Century
 * workbook's sheet names (xl/workbook.xml only). Throws on any failure; makes
 * no request. Run on the just-fetched bytes before the pins are written (review
 * FET-2), and again from the committed pins by --cached --only aqr,fred.
 */
export function a24Report(pins: { aqr: Record<string, string>; fred: Record<string, string> }, cacheDir = V2_CACHE): A24Report {
  const p12 = buildAqrFactorPanel(pins.aqr, { cacheDir });
  const p13 = buildOecdBondPanel(pins.fred, { cacheDir });
  const e12 = explorePanel(p12);
  const e13 = explorePanel(p13);
  if (e13.explorationFrom !== P13_WINDOW.expected) throw new Error(`A26: P13's exploration window starts ${e13.explorationFrom}, not ${P13_WINDOW.expected}; stop and amend before any trial`);
  const exploreCodes = P12_CODES.filter((c) => !isHeldOut("P1", P12_COUNTRY[c]));
  const agreement = crossWorkbookAgreement(loadAqrFactors(pins.aqr, { cacheDir }).books, exploreCodes);
  const centuryName = AQR_WORKBOOKS.century.file;
  const centurySheets = xlsxSheetNames(loadArchived(AQR_SOURCE, centuryName, pins.aqr[centuryName], cacheDir));
  if (!centurySheets.length) throw new Error("aqr: the Century workbook has no sheets");
  const lines = [
    `P12 builds from the pinned bytes: ${p12.members.length} members before the quarantine, calendar ${p12.months[0]}..${p12.months[p12.months.length - 1]}; window from ${e12.explorationFrom} (A26)`,
    `P13 builds from the pinned bytes: ${p13.members.length} members before the quarantine, calendar ${p13.months[0]}..${p13.months[p13.months.length - 1]}; window from ${e13.explorationFrom} (A26)`,
    ...agreement.map((l) => `agreement ${l}`),
    `Century workbook: ${centurySheets.length} sheet names read, no worksheet decompressed`,
  ];
  return { p12, p13, agreement, centurySheets, lines };
}

/** The files and directories the A24 path reads and writes; tests point them at temporary copies. */
export type A24Paths = { cacheDir?: string; manifestFile?: string; pinsFile?: string; shapesFile?: string; holdoutFile?: string };

type A24RunOptions = A24Paths & { git?: Git; log?: (line: string) => void };

function writeShapeReport(report: A24Report, pins: A24Pins, shapesFile: string): void {
  writeA24Shapes(shapesFile, [a24Shape(explorePanel(report.p12)), a24Shape(explorePanel(report.p13))], {
    agreement: report.agreement,
    centurySheets: report.centurySheets,
    changedSinceEarlierAttempt: pins.changedSinceEarlierAttempt,
  });
}

/** A25 R2: P12's and P13's lists are recorded, and committed, before any byte of their data is fetched; returns HEAD. */
function a24Preconditions(o: A24RunOptions): string {
  const log = o.log ?? (() => {});
  for (const line of checkA24Holdouts(o.holdoutFile ?? HOLDOUT_FILE)) log(`  holdout ${line}`);
  const head = a24HoldoutCommit(o.git);
  log(`  holdout record and rule committed at ${head} (A25 R2)`);
  return head;
}

/**
 * Amendment A24's one fetch (A30), in this order: the holdout record checked
 * and committed (A25 R2); refused if the pins exist; the earlier sources'
 * cache snapshotted; fetchAll (FRED, then AQR); no earlier source's cached
 * file changed; FRED files reproduce every version an earlier attempt recorded
 * (FEA-02); P12 and P13 built and checked from the bytes just fetched
 * (a24Report); only then the pins written, once, and the shape report. No
 * request is made before fetchAll, and nothing is pinned if any check fails.
 */
export async function runA24Fetch(o: A24RunOptions & { fetchAll: () => Promise<void> }): Promise<{ report: A24Report; pins: A24Pins }> {
  const log = o.log ?? (() => {});
  const cacheDir = o.cacheDir ?? V2_CACHE;
  const pinsFile = o.pinsFile ?? A24_PINS_FILE;
  const head = a24Preconditions(o);
  // A30: one fetch. Once the pins are written, the report is rebuilt from the pinned bytes (--cached), and no A24 file is fetched again here.
  if (existsSync(pinsFile)) throw new Error(`A30: the A24 fetch has run (${path.relative(ROOT, pinsFile)} exists) and is not run again; rebuild its report from the pinned bytes with npm run v2:fetch:fred -- --cached`);
  const dirs = earlierCacheDirs(cacheDir);
  const earlier = cacheSnapshot(dirs, cacheDir);
  const prior = a24PriorShas(readManifest(o.manifestFile ?? MANIFEST_FILE).entries);
  await o.fetchAll();
  // Directories that appeared during the fetch count too (an earlier source's directory A24 must not create).
  const after = [...new Set([...dirs, ...earlierCacheDirs(cacheDir)])].sort();
  const changed = snapshotChanges(earlier, cacheSnapshot(after, cacheDir));
  if (changed.length) throw new Error(`A30: the A24 fetch changed cached files of earlier sources: ${changed.join(", ")}`);
  log(`the ${earlier.size} cached files and archived copies under ${dirs.join(", ") || "(none)"} are unchanged (A30)`);
  const pinsNow = a24PinsFromCache(cacheDir);
  const changedSinceEarlierAttempt = checkA24Rerun(prior, pinsNow);
  if (changedSinceEarlierAttempt.length) log(`  AQR files changed since an earlier attempt (the completed run's bytes are pinned): ${changedSinceEarlierAttempt.join(", ")}`);
  // Review FET-2: every check that needs only these bytes runs before they are pinned.
  const report = a24Report(pinsNow, cacheDir);
  writeA24Pins(pinsFile, { ...pinsNow, holdoutCommit: head, changedSinceEarlierAttempt });
  log(`${path.relative(process.cwd(), pinsFile)}: written (A25 R4)`);
  const pins = readA24Pins(pinsFile)!;
  for (const line of report.lines) log(`  ${line}`);
  writeShapeReport(report, pins, o.shapesFile ?? A24_SHAPES_FILE);
  log(`  shape report ${path.relative(process.cwd(), o.shapesFile ?? A24_SHAPES_FILE)} (A30)`);
  return { report, pins };
}

/** Every A24 file's fetch spec, by "source/name" (its URL and the code's licence string). */
export function a24Specs(): Map<string, FetchSpec> {
  return new Map([...Object.values(AQR_SPECS), ...fredSpecs()].map((s) => [`${s.source}/${s.name}`, s] as [string, FetchSpec]));
}

/**
 * A24's checks and shape report again, from the pinned bytes alone, with no
 * request (review FET-2). It refuses unless P12's and P13's record, rule and
 * declared ids are what they were at the pins' holdoutCommit. A pinned file
 * whose latest manifest entry records other licence terms or another URL than
 * the code's gets a new entry, "same bytes, new terms", made from its archived
 * copy (amendment A11; the A24 files are never fetched again, A30).
 */
export function runA24Report(o: A24RunOptions = {}): { report: A24Report; pins: A24Pins; recorded: string[] } {
  const log = o.log ?? (() => {});
  const cacheDir = o.cacheDir ?? V2_CACHE;
  const pinsFile = o.pinsFile ?? A24_PINS_FILE;
  const manifestFile = o.manifestFile ?? MANIFEST_FILE;
  a24Preconditions(o);
  const pins = readA24Pins(pinsFile);
  if (!pins) throw new Error(`the A24 report reads the pinned bytes, and ${path.relative(ROOT, pinsFile)} does not exist; the A24 fetch (npm run v2:fetch:fred) writes it`);
  const moved = (o.git ?? realGit)(["diff", "--name-only", pins.holdoutCommit, "HEAD", "--", ...A24_HOLDOUT_PATHS])
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (moved.length) throw new Error(`A25 R2: P12's and P13's record or rule changed since the pins' holdout commit ${pins.holdoutCommit}: ${moved.join(", ")}`);
  const recorded = recordA24Terms(pins, { cacheDir, manifestFile });
  for (const r of recorded) log(`  ${r}: the code's licence terms recorded from the pinned bytes (amendment A11; no request)`);
  const report = a24Report(pins, cacheDir);
  log(`A24 report from ${path.relative(process.cwd(), pinsFile)} (pinned ${pins.pinnedAt}, holdout commit ${pins.holdoutCommit}); no request made`);
  for (const line of report.lines) log(`  ${line}`);
  writeShapeReport(report, pins, o.shapesFile ?? A24_SHAPES_FILE);
  log(`  shape report ${path.relative(process.cwd(), o.shapesFile ?? A24_SHAPES_FILE)} (A30)`);
  return { report, pins, recorded };
}

/** For each pinned A24 file whose latest manifest entry differs from the code's terms or URL, a "same bytes, new terms" entry from the archived copy (no request). Returns the files recorded. */
export function recordA24Terms(pins: Pick<A24Pins, "aqr" | "fred">, o: { cacheDir: string; manifestFile: string }): string[] {
  const specs = a24Specs();
  const latest = new Map<string, ManifestEntry>();
  for (const e of readManifest(o.manifestFile).entries) latest.set(`${e.source}/${e.name}`, e);
  const out: string[] = [];
  for (const [source, files] of [[AQR_SOURCE, pins.aqr], [FRED_SOURCE, pins.fred]] as const) {
    for (const [name, sha] of Object.entries(files)) {
      const key = `${source}/${name}`;
      const spec = specs.get(key);
      const e = latest.get(key);
      if (!spec) throw new Error(`a24 terms: ${key} is pinned but not declared`);
      if (!e) throw new Error(`a24 terms: ${key} is pinned but not in the manifest`);
      if (e.sha256 !== sha) throw new Error(`a24 terms: the manifest's latest ${key} is not the pinned version`);
      if (e.licence === spec.licence && e.url === spec.url) continue;
      // The archived bytes in place of a request: a new entry with the code's terms, and the latest copy rewritten with the same bytes.
      const r = recordInManifest(spec, loadArchived(source, name, sha, o.cacheDir), o);
      if (r.newBytes || !r.changed) throw new Error(`a24 terms: ${key} was not recorded as the same bytes with new terms`);
      out.push(key);
    }
  }
  return out;
}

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

/**
 * The arguments: --cached, or --only <list> / --only=<list> (source modules,
 * comma-separated); anything else is refused. A24's modules (aqr, fred) are
 * named together and alone (A30); with --cached they ask for A24's report from
 * the pinned bytes, with no request (review FET-2). Otherwise --only and
 * --cached exclude each other.
 */
export function parseFetchArgs(argv: readonly string[]): { cached: boolean; only?: SourceModule[] } {
  let cached = false;
  let only: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--cached") cached = true;
    else if (a === "--only" || a.startsWith("--only=")) {
      if (only) throw new Error("--only given twice");
      const list = a === "--only" ? argv[++i] : a.slice("--only=".length);
      only = (list ?? "").split(",").filter(Boolean);
      if (!only.length || only.some((m) => !SOURCE_MODULES.includes(m as SourceModule))) throw new Error(`--only takes a comma-separated list of ${SOURCE_MODULES.join(", ")}`);
    } else throw new Error(`unknown argument ${a} (--cached, or --only <${SOURCE_MODULES.join(",")}>)`);
  }
  const a24 = only?.some((m) => A24_SOURCE_MODULES.includes(m as SourceModule)) ?? false;
  if (a24) {
    const set = [...new Set(only)].sort();
    if (set.join() !== [...A24_SOURCE_MODULES].sort().join() || set.length !== only!.length) throw new Error(`amendment A24's sources are fetched together and alone: --only ${A24_SOURCE_MODULES.join(",")} (A30)`);
  } else if (only && cached) throw new Error("--only and --cached exclude each other, except for A24's report from the pinned bytes (--cached --only aqr,fred)");
  return { cached, only: only as SourceModule[] | undefined };
}

async function main(argv: string[]): Promise<void> {
  const before = readManifest().entries.length;
  const { cached, only } = parseFetchArgs(argv);
  const a24 = only?.some((m) => A24_SOURCE_MODULES.includes(m)) ?? false;
  const built: Partial<Record<PanelId, Panel>> = {};
  if (a24) {
    const r = cached
      ? runA24Report({ log: (l) => console.log(l) })
      : await runA24Fetch({
          log: (l) => console.log(l),
          fetchAll: async () => {
            const t0 = Date.now();
            await fetchAllSources({ log: (l) => console.log(`fetching ${l}`), only });
            console.log(`fetched in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
          },
        });
    built.P12 = r.report.p12;
    built.P13 = r.report.p13;
  } else if (!cached) {
    const t0 = Date.now();
    await fetchAllSources({ log: (l) => console.log(`fetching ${l}`), only: only ?? DEFAULT_MODULES });
    console.log(`fetched in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  const m = readManifest();
  for (const line of summarise(m.entries, before)) console.log(line);

  // Parse check: every pre-A24 panel builds from the cache (member counts only; the quarantine is applied by the lab's loader, not here). P12 and P13 are built only on the A24 path, from the pinned bytes (review FET-3).
  Object.assign(built, await buildPanels({ fetch: false, panels: PRE_A24_PANEL_IDS }));
  const ids = (Object.keys(built) as PanelId[]).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  for (const id of ids) {
    const p = built[id]!;
    console.log(`  ${id} builds: ${p.members.length} members before the quarantine, calendar ${p.months[0]}..${p.months[p.months.length - 1]}, ${p.sources.length} source${p.sources.length === 1 ? "" : "s"}`);
  }
  // Amendment A17: the new panels' memberships go into research/v2/holdout.json by the rule (member ids only).
  for (const line of recordA17Holdouts(built)) console.log(`  holdout ${line}`);
  const panels = ids.map((id) => built[id]!);
  const used = manifestHashes(panels);
  console.log(`every cached file the panels read (${used.length}) is a version recorded in the manifest`);
  const stale = staleTerms(panels, used);
  if (stale.length) throw new Error(`recorded licence terms differ from the code's (amendment A11):\n  ${stale.join("\n  ")}`);
  console.log("every one records the licence terms the code states (amendment A11)");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
