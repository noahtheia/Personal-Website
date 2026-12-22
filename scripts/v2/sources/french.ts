// Ken French Data Library source for the Signals v2 lab (research/v2/PROTOCOL.md
// section 2, panels P1, P2 and P7). Downloads go through fetchToCache only; the
// raw zips stay in the git-ignored .cache/v2/french/. The panels themselves are
// assembled by lib/v2/panels/french.ts.
//
//   node --experimental-strip-types scripts/v2/sources/french.ts            fetch, build, print shapes
//   node --experimental-strip-types scripts/v2/sources/french.ts --cached   build from the cache only
//   ... --record-holdout   also add P1's membership to research/v2/holdout.json (once; never edits it)
//
// The printout is shapes only (member counts, first and last months, missing
// counts, out-of-range counts): no statistic of any return is computed here.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isHeldOut, MEMBER_HOLDOUT_PANELS } from "../../../lib/v2/quarantine.ts";
import {
  buildDaily,
  buildP1,
  buildP2,
  buildP7,
  buildP11,
  buildRf,
  checkPanel,
  memberShapes,
  withHoldout,
  type FrenchDaily,
  type FrenchTable,
  type HoldoutRecord,
  type PanelSource,
  type RiskFree,
} from "../../../lib/v2/panels/french.ts";
import type { Panel } from "../../../lib/v2/types.ts";
import { parseCsvRows, ROOT, sleep, unzip } from "../../macro-common.ts";
import { cached, fetchToCache, V2_CACHE, type FetchDeps } from "../fetch-common.ts";

export const FRENCH_SOURCE = "french";
export const FRENCH_FTP = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/";
/**
 * The Data Library's terms, as its page states them (checked 2026-12-22): "we
 * allow others to use it as academics would, to produce summary statistics,
 * charts, and figures. We do not allow redistribution of the data in any form,
 * including in software that is distributed ... this permission may be
 * rescinded in the future." Copyright Eugene F. Fama and Kenneth R. French.
 */
export const FRENCH_LICENCE = "Ken French Data Library: summary statistics, charts and figures only; no redistribution";

export const FRENCH_FILES = {
  /** International Research Returns, country portfolios: one .Dat file per country. */
  countries: "F-F_International_Countries.zip",
  industries49: "49_Industry_Portfolios_CSV.zip",
  ff5: "F-F_Research_Data_5_Factors_2x3_CSV.zip",
  /** The three-factor file: RF and Mkt-RF from 1926-07 (the five-factor file starts in 1963-07). */
  ff3: "F-F_Research_Data_Factors_CSV.zip",
  mom: "F-F_Momentum_Factor_CSV.zip",
  ff3daily: "F-F_Research_Data_Factors_daily_CSV.zip",
} as const;
export type FrenchFileKey = keyof typeof FRENCH_FILES;
const FILE_KEYS = Object.keys(FRENCH_FILES) as FrenchFileKey[];

export const frenchUrl = (key: FrenchFileKey) => `${FRENCH_FTP}${FRENCH_FILES[key]}`;
/** The source line (manifest key "french/<file>", URL, licence) of one library file, for Panel.sources. */
export const frenchSource = (key: FrenchFileKey): PanelSource => ({ name: `${FRENCH_SOURCE}/${FRENCH_FILES[key]}`, url: frenchUrl(key), licence: FRENCH_LICENCE });
const sourceOf = frenchSource;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const DATE = /^(\d{4})(\d{2})?(\d{2})?$/;
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** A line's cells: comma-separated when it holds a comma (CSV files), else whitespace-separated (.Dat files). */
function cellsOf(line: string): string[] {
  if (line.includes(",")) return (parseCsvRows(line)[0] ?? []).map((c) => c.trim());
  return line.trim().split(/\s+/);
}

/** Header names: a CSV header's first cell labels the date column and is dropped; a .Dat header has no date label. */
function headerColumns(line: string): string[] {
  const cells = line.includes(",") ? cellsOf(line).slice(1) : cellsOf(line);
  while (cells.length && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

function periodOf(m: RegExpExecArray, lineNo: number): string {
  const [, y, mo, d] = m;
  if (mo !== undefined && (Number(mo) < 1 || Number(mo) > 12)) throw new Error(`line ${lineNo}: bad month in ${m[0]}`);
  if (d !== undefined && (Number(d) < 1 || Number(d) > 31)) throw new Error(`line ${lineNo}: bad day in ${m[0]}`);
  return d !== undefined ? `${y}-${mo}-${d}` : mo !== undefined ? `${y}-${mo}` : y;
}

type Building = { title: string; columns: string[]; freq: FrenchTable["freq"]; periods: string[]; cols: number[][] };

/**
 * Every dated table in a French CSV or .Dat text. A file holds several tables
 * (monthly then annual; value- then equal-weighted; dollar then local
 * returns), each one or more title lines, a header line and dated rows
 * (YYYY annual, YYYYMM monthly, YYYYMMDD daily). Description lines, blank
 * lines and the trailing copyright line are not data. Values are kept as
 * printed; empty cells and the missing codes −99.99 and −999 become NaN.
 * Throws on a layout it does not understand rather than guessing: data before
 * any header, a row whose cell count does not fit the header, a frequency
 * change without a new header, or periods that do not increase.
 */
export function parseFrenchText(text: string): FrenchTable[] {
  const tables: FrenchTable[] = [];
  let notes: string[] = [];
  let cur: Building | null = null;
  const close = () => {
    if (cur) tables.push({ title: cur.title, columns: cur.columns, freq: cur.freq, periods: cur.periods, values: cur.cols.map((c) => Float64Array.from(c)) });
    cur = null;
    notes = [];
  };
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    if (!raw.trim()) return; // blank lines neither open nor close a table
    const cells = cellsOf(raw);
    const date = DATE.exec(cells[0] ?? "");
    const rest = cells.slice(1);
    const isData = !!date && rest.some((c) => c !== "") && rest.every((c) => c === "" || NUMBER.test(c));
    if (!isData || !date) {
      if (cur) close();
      notes.push(raw);
      return;
    }
    const freq: FrenchTable["freq"] = date[3] !== undefined ? "daily" : date[2] !== undefined ? "monthly" : "annual";
    if (!cur) {
      const header = notes.pop();
      if (header === undefined) throw new Error(`line ${lineNo}: data before any header`);
      const columns = headerColumns(header);
      if (!columns.length) throw new Error(`line ${lineNo}: empty header above the data`);
      const title = notes
        .map((t) => t.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" ");
      cur = { title, columns, freq, periods: [], cols: columns.map(() => []) };
    } else if (cur.freq !== freq) {
      throw new Error(`line ${lineNo}: a ${freq} row inside a ${cur.freq} table without a new header`);
    }
    const values = [...rest];
    while (values.length > cur.columns.length && values[values.length - 1] === "") values.pop();
    if (values.length !== cur.columns.length) throw new Error(`line ${lineNo}: ${values.length} values for ${cur.columns.length} columns`);
    const period = periodOf(date, lineNo);
    const prev = cur.periods[cur.periods.length - 1];
    if (prev !== undefined && period <= prev) throw new Error(`line ${lineNo}: period ${period} does not follow ${prev}`);
    cur.periods.push(period);
    values.forEach((c, j) => {
      const v = c === "" ? NaN : Number(c);
      cur!.cols[j].push(v <= -99.99 ? NaN : v);
    });
  });
  close();
  return tables;
}

/** The CRSP vintage a French file names in its first lines ("created using the 202610 CRSP database"), as "YYYY-MM". */
export function frenchVintage(text: string): string | null {
  const m = /using the (\d{4})(\d{2}) CRSP database/i.exec(text.slice(0, 600));
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Text files of a French zip by name (directories skipped), decoded as Latin-1. */
export function frenchZipTexts(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, data] of unzip(buf)) {
    if (name.endsWith("/")) continue;
    if (!/\.(csv|dat|txt)$/i.test(name)) continue;
    out.set(name, data.toString("latin1"));
  }
  if (!out.size) throw new Error("French zip holds no .csv, .dat or .txt file");
  return out;
}

/** The only text file of a single-file French zip. */
function singleText(buf: Buffer, what: string): string {
  const texts = frenchZipTexts(buf);
  if (texts.size !== 1) throw new Error(`${what}: expected one file, found [${[...texts.keys()].join(", ")}]`);
  return [...texts.values()][0];
}

/** The country files of the international zip: name as printed (the file name without extension) and its tables. */
export function countryTables(buf: Buffer): { name: string; tables: FrenchTable[] }[] {
  return [...frenchZipTexts(buf)].map(([file, text]) => {
    const name = path.posix.basename(file).replace(/\.[^.]+$/, "");
    try {
      return { name, tables: parseFrenchText(text) };
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

export type FrenchPanels = {
  P1: Panel;
  P2: Panel;
  P7: Panel;
  /** Country value factors (amendment A17), from the same country file as P1. */
  P11: Panel;
  /** US one-month T-bill, decimal per month, from the three-factor file (checked against the five-factor file). */
  rf: RiskFree;
  /** Daily three factors (mkt = Mkt-RF), decimals, for volatility scaling. */
  daily: FrenchDaily;
  /** CRSP vintage ("YYYY-MM") of each US file; the international file names none. */
  vintages: Partial<Record<FrenchFileKey, string | null>>;
};

function parseNamed(buf: Buffer, key: FrenchFileKey): { tables: FrenchTable[]; vintage: string | null } {
  const text = singleText(buf, FRENCH_FILES[key]);
  try {
    return { tables: parseFrenchText(text), vintage: frenchVintage(text) };
  } catch (error) {
    throw new Error(`${FRENCH_FILES[key]}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export type FrenchOptions = {
  /** Which file P7's mkt comes from (default "ff3", unspliced from 1926-07). */
  mktFrom?: "ff3" | "ff5";
};

/** Build every French panel from the raw zips (no I/O). */
export function assembleFrench(bufs: Record<FrenchFileKey, Buffer>, opts: FrenchOptions = {}): FrenchPanels {
  const ff3 = parseNamed(bufs.ff3, "ff3");
  const ff5 = parseNamed(bufs.ff5, "ff5");
  const mom = parseNamed(bufs.mom, "mom");
  const ind = parseNamed(bufs.industries49, "industries49");
  const day = parseNamed(bufs.ff3daily, "ff3daily");
  const rf = buildRf(ff3.tables, ff5.tables);
  const P1 = buildP1(countryTables(bufs.countries), rf, [sourceOf("countries"), sourceOf("ff3"), sourceOf("ff5")]);
  const P2 = buildP2(ind.tables, rf, [sourceOf("industries49"), sourceOf("ff3"), sourceOf("ff5")]);
  const P7 = buildP7(ff3.tables, ff5.tables, mom.tables, [sourceOf("ff5"), sourceOf("ff3"), sourceOf("mom")], opts.mktFrom ?? "ff3");
  const P11 = buildP11(countryTables(bufs.countries), [sourceOf("countries")]);
  for (const p of [P1, P2, P7, P11]) checkPanel(p);
  return {
    P1,
    P2,
    P7,
    P11,
    rf,
    daily: buildDaily(day.tables),
    vintages: { ff3: ff3.vintage, ff5: ff5.vintage, mom: mom.vintage, industries49: ind.vintage, ff3daily: day.vintage },
  };
}

/** Fetch every French file into .cache/v2/french/ (recorded in research/v2/manifest.json), one at a time with a pause between files. */
export async function fetchFrench(deps: FetchDeps = {}, pauseMs = 2500): Promise<Record<FrenchFileKey, Buffer>> {
  const out = {} as Record<FrenchFileKey, Buffer>;
  for (const [i, key] of FILE_KEYS.entries()) {
    if (i > 0 && pauseMs > 0) await sleep(pauseMs);
    const r = await fetchToCache({ source: FRENCH_SOURCE, name: FRENCH_FILES[key], url: frenchUrl(key), licence: FRENCH_LICENCE }, deps);
    out[key] = r.buf;
  }
  return out;
}

/** The cached French files; throws, naming the missing ones, if any was never fetched. Never fetches. */
export function cachedFrench(cacheDir = V2_CACHE): Record<FrenchFileKey, Buffer> {
  const out = {} as Record<FrenchFileKey, Buffer>;
  const missing: string[] = [];
  for (const key of FILE_KEYS) {
    const buf = cached(FRENCH_SOURCE, FRENCH_FILES[key], cacheDir);
    if (buf) out[key] = buf;
    else missing.push(FRENCH_FILES[key]);
  }
  if (missing.length) throw new Error(`French files not cached: ${missing.join(", ")} (run scripts/v2/sources/french.ts to fetch them)`);
  return out;
}

/** Fetch the French files and build P1, P2, P7, RF and the daily factors. */
export async function buildFrenchPanels(deps: FetchDeps = {}, opts: FrenchOptions = {}): Promise<FrenchPanels> {
  return assembleFrench(await fetchFrench(deps), opts);
}

/** P1, P2, P7, RF and the daily factors from the cache only (no network); throws if a file was never fetched. */
export function loadFrenchPanels(cacheDir = V2_CACHE, opts: FrenchOptions = {}): FrenchPanels {
  return assembleFrench(cachedFrench(cacheDir), opts);
}

// ---------------------------------------------------------------------------
// Holdout record (protocol section 3: P1 is recorded once its ids are read)
// ---------------------------------------------------------------------------

export const HOLDOUT_FILE = path.join(ROOT, "research", "v2", "holdout.json");

/** Add P1's membership to research/v2/holdout.json by the quarantine rule; a no-op when it is already recorded and agrees. */
export function recordP1Holdout(p1: Panel, file = HOLDOUT_FILE): { added: boolean; heldOut: string[]; explore: string[] } {
  const before = JSON.parse(readFileSync(file, "utf8")) as HoldoutRecord;
  const { record, added } = withHoldout(
    before,
    "P1",
    p1.members.map((m) => m.id),
    isHeldOut,
  );
  if (added) {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 1)}\n`);
    renameSync(tmp, file);
  }
  return { added, ...record.panels.P1 };
}

// ---------------------------------------------------------------------------
// CLI: shapes only
// ---------------------------------------------------------------------------

/** Counts of finite excess returns outside a plausible monthly range (−60%, +150%). A shape check, not a statistic. */
function outOfRange(members: Panel["members"]): number {
  let n = 0;
  for (const m of members) for (const v of m.excess) if (Number.isFinite(v) && (v < -0.6 || v > 1.5)) n++;
  return n;
}

/** Shapes of the members exploration may read; a member-holdout panel's held-out members are named only, never inspected. */
function printShapes(p: Panel): void {
  const held = MEMBER_HOLDOUT_PANELS.includes(p.id) ? p.members.filter((m) => isHeldOut(p.id, m.id)).map((m) => m.id) : [];
  const shown = { ...p, members: p.members.filter((m) => !held.includes(m.id)) };
  console.log(
    `${p.id} ${p.label}: ${p.members.length} members (${held.length} held out, shapes not shown), ${p.months[0]} .. ${p.months[p.months.length - 1]} (${p.months.length} months), out-of-range values among the others ${outOfRange(shown.members)}`,
  );
  for (const s of memberShapes(shown)) console.log(`  ${s.id.padEnd(10)} ${s.first} .. ${s.last}  obs ${s.obs}  NaN inside span ${s.nanInside}`);
}

async function main(argv: string[]): Promise<void> {
  const fromCache = argv.includes("--cached");
  const fp = fromCache ? loadFrenchPanels() : await buildFrenchPanels();
  console.log(`vintages: ${JSON.stringify(fp.vintages)}`);
  console.log(`rf: ${fp.rf.months[0]} .. ${fp.rf.months[fp.rf.months.length - 1]} (${fp.rf.months.length} months, NaN ${fp.rf.rf.length - fp.rf.rf.filter(Number.isFinite).length})`);
  const d = fp.daily;
  const dNaN = [d.mkt, d.smb, d.hml, d.rf].map((a) => a.length - a.filter(Number.isFinite).length);
  console.log(`daily: ${d.dates[0]} .. ${d.dates[d.dates.length - 1]} (${d.dates.length} days, NaN mkt/smb/hml/rf ${dNaN.join("/")})`);
  for (const p of [fp.P1, fp.P2, fp.P7]) printShapes(p);
  const ids = fp.P1.members.map((m) => m.id);
  console.log(`P1 member holdout: held out [${ids.filter((id) => isHeldOut("P1", id)).join(", ")}]; explore [${ids.filter((id) => !isHeldOut("P1", id)).join(", ")}]`);
  if (argv.includes("--record-holdout")) {
    const r = recordP1Holdout(fp.P1);
    console.log(r.added ? `research/v2/holdout.json: P1 recorded (${r.heldOut.length} held out, ${r.explore.length} explore)` : "research/v2/holdout.json: P1 already recorded and agrees");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
