// Open Source Asset Pricing (Chen and Zimmermann) for the Signals v2 lab: the
// anomaly long-short returns behind panel P9 (research/v2/PROTOCOL.md
// amendment A17). The panel itself is assembled by lib/v2/panels/anomalies.ts.
//
// Source: OSAP data release 2026.10 on Hugging Face (dataset
// OpenSourceAP/CrossSection, branch Data-Release-2026.10, pinned in the URL).
//
//   Portfolios/Full Sets OP/PredictorLSretWide.parquet
//     One row per month: `date` (parquet DATE, the last trading day of the
//     month), then one DOUBLE column per predictor, named by its acronym in
//     SignalDoc.csv (212 in this release). A value is the predictor's
//     long-short portfolio return for the month, built as the original paper
//     built it ("OP": the paper's portfolio sort, by quantile or by a discrete
//     signal's categories, its stock weighting and its portfolio period, as
//     SignalDoc.csv records them in LS Quantile, Stock Weight and Portfolio
//     Period; the portfolio period is how often the signal is updated, while
//     equal or value weights are reset every month, Release Notes 2026.10,
//     Directory) and signed so that the long leg is the one the paper found to
//     earn more (dataset README, Data Format). The file is the "LS" rows of
//     PredictorPortsFull pivoted wide (OSAP code v2.1.0,
//     Portfolios/Code/20_PredictorPorts.R; the release's parquet is that CSV
//     read without rescaling, Shipping/Code/1_build.py), so it has that file's
//     units: "ret is the monthly return in percent during the month indicated
//     by date" (Release Notes 2026.10, Directory). The return dated `date`
//     "runs from the closing price on the last trading day of the preceding
//     month to the closing price on the last trading day of that month"
//     (README): month-end to month-end, not a monthly average. Missing values
//     are null. Data run through 2025-12; some predictors end earlier, where
//     their signals' data end (release notes: the OptionMetrics-based signals
//     in 2022-12, the governance-index ones in 2007, PatentsRD's patent data
//     in 2006, ProbInformedTrading's in 2012).
//     The column chunks are ZSTD-compressed. hyparquet has no ZSTD codec, so
//     node:zlib's zstdDecompressSync (Node 22.15 and later) is passed in.
//
//   SignalDoc.csv
//     One row per signal. Only three columns are read: Acronym and
//     LongDescription, for member labels, and Year, the publication year of
//     each predictor's original paper (amendments A17 and A33 (g): A17's
//     publication-year variant blanks a member's months before January of that
//     year; Year is the only column read for it). Its other columns include
//     statistics hand-collected from the original papers (mean returns,
//     t-statistics); nothing here reads them. PredictorSummary.xlsx (summary
//     statistics of the portfolios) is never fetched.
//
// Licence: CC BY 4.0. The dataset card (huggingface.co/datasets/
// OpenSourceAP/CrossSection, checked 2026-12-22; the release branch has no
// card of its own) declares license cc-by-4.0 and says: "The data are licensed
// under CC BY 4.0. Please cite the paper below." The paper: Chen, Andrew Y.
// and Tom Zimmermann (2022), "Open Source Cross-Sectional Asset Pricing",
// Critical Finance Review 11(2), 207–264.
//
// Run: node --experimental-strip-types scripts/v2/sources/osap.ts
// (fetches, then prints the parsed shape: predictors, first and last months,
// finite counts; no statistic of any return).

import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { parquetMetadata, parquetReadObjects, type Compressors, type SchemaElement } from "hyparquet";
import { monthDiff, monthRange } from "../../../lib/regime/months.ts";
import { TIME_HOLDOUT_BEFORE } from "../../../lib/v2/quarantine.ts";
import type { Month } from "../../../lib/v2/types.ts";
import { parseCsvRows, sleep } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, MANIFEST_FILE, readManifest, V2_CACHE, type FetchDeps, type FetchSpec, type ManifestEntry } from "../fetch-common.ts";

export const OSAP_SOURCE = "osap";
/** The data release, as its Hugging Face branch is named. Pinned: a later release is a new URL, recorded as a new manifest entry. */
export const OSAP_RELEASE = "Data-Release-2026.10";
export const OSAP_BASE_URL = `https://huggingface.co/datasets/OpenSourceAP/CrossSection/resolve/${OSAP_RELEASE}/`;
export const OSAP_LS_NAME = "PredictorLSretWide.parquet";
export const OSAP_LS_URL = `${OSAP_BASE_URL}Portfolios/Full%20Sets%20OP/${OSAP_LS_NAME}`;
export const OSAP_DOC_NAME = "SignalDoc.csv";
export const OSAP_DOC_URL = `${OSAP_BASE_URL}${OSAP_DOC_NAME}`;
export const OSAP_CITATION = 'Chen and Zimmermann, "Open Source Cross-Sectional Asset Pricing", Critical Finance Review 11(2), 2022, 207–264';
export const OSAP_LICENCE = `CC BY 4.0 (dataset card of OpenSourceAP/CrossSection on Hugging Face: "The data are licensed under CC BY 4.0. Please cite the paper below."; https://creativecommons.org/licenses/by/4.0/). Cite: ${OSAP_CITATION}`;
export const OSAP_SPEC: FetchSpec = { source: OSAP_SOURCE, name: OSAP_LS_NAME, url: OSAP_LS_URL, licence: OSAP_LICENCE };
export const OSAP_DOC_SPEC: FetchSpec = { source: OSAP_SOURCE, name: OSAP_DOC_NAME, url: OSAP_DOC_URL, licence: OSAP_LICENCE };

/** The long-short return file, parsed: one return per predictor per month, in decimal, NaN where the file has none. */
export type OsapLongShort = {
  /** Consecutive months, "YYYY-MM", from the file's first row to its last (a month without a row is NaN in every column). */
  months: Month[];
  /** Predictor acronym → monthly long-short return (decimal: the file's percent / 100), in the file's column order. */
  columns: Map<string, Float64Array>;
};

// ---------------------------------------------------------------------------
// ZSTD
// ---------------------------------------------------------------------------

type ZstdModule = { zstdDecompressSync?: (input: Uint8Array) => Uint8Array };

/**
 * The decompressors hyparquet needs for OSAP's parquet files: ZSTD from
 * node:zlib. Throws when this Node has no zstdDecompressSync (it arrived in
 * Node 22.15). `z` is for tests.
 */
export function zstdCompressors(z: ZstdModule = zlib): Compressors {
  const decompress = z.zstdDecompressSync;
  if (typeof decompress !== "function") {
    throw new Error(`osap: node:zlib has no zstdDecompressSync in Node ${process.version}; the OSAP parquet files are ZSTD-compressed and need Node 22.15 or later`);
  }
  return {
    ZSTD: (input: Uint8Array, outputLength: number) => {
      const out = new Uint8Array(decompress(input));
      if (out.length !== outputLength) throw new Error(`osap: a ZSTD page decompressed to ${out.length} bytes, its header says ${outputLength}`);
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export const OSAP_DATE_COLUMN = "date";
/** A predictor acronym as OSAP names its columns. */
const ACRONYM = /^[A-Za-z][A-Za-z0-9_]*$/;
/** A month-end date's day of the month is at least this (OSAP dates a return by the last trading day of its month). */
const MONTH_END_DAY_MIN = 20;

function isDate(e: SchemaElement): boolean {
  return e.type === "INT32" && (e.converted_type === "DATE" || e.logical_type?.type === "DATE");
}

/** The month of a parquet DATE (days since 1970-01-01, UTC), checked to be a month-end date. */
function monthOfDays(days: unknown): Month {
  if (typeof days !== "number" || !Number.isInteger(days)) throw new Error(`osap: ${OSAP_DATE_COLUMN} ${String(days)} is not a parquet DATE`);
  const iso = new Date(days * 86_400_000).toISOString().slice(0, 10);
  if (Number(iso.slice(8, 10)) < MONTH_END_DAY_MIN) {
    throw new Error(`osap: ${OSAP_DATE_COLUMN} ${iso} is not a month-end date (OSAP dates each return by the last trading day of its month)`);
  }
  return iso.slice(0, 7);
}

/** A cell as a decimal return: null and NaN are missing (NaN); a finite number is percent, divided by 100. */
function decimalReturn(v: unknown, name: string, month: Month): number {
  if (v === null || v === undefined) return NaN;
  if (typeof v !== "number") throw new Error(`osap: ${name} ${month} is not a number`);
  if (Number.isNaN(v)) return NaN;
  if (!Number.isFinite(v)) throw new Error(`osap: ${name} ${month} is ${v}, not a return`);
  return v / 100;
}

/**
 * PredictorLSretWide.parquet (as bytes): checks the layout (a flat schema, a
 * DATE column `date` first, then only DOUBLE columns named by acronym, at
 * least one), then reads every row. Months come from the dates (each must be a
 * month-end date, and they must increase); a month without a row is NaN in
 * every column. Values are percent in the file and decimal out; null and NaN
 * stay NaN. No I/O beyond the bytes given; `compressors` is for tests.
 */
export async function parseOsapLongShort(buf: Uint8Array, compressors: Compressors = zstdCompressors()): Promise<OsapLongShort> {
  const file = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const metadata = parquetMetadata(file);
  const [root, ...fields] = metadata.schema;
  if (!root || fields.length !== (root.num_children ?? 0) || fields.some((f) => (f.num_children ?? 0) > 0 || f.repetition_type === "REPEATED")) {
    throw new Error("osap: the long-short file's schema is not flat (one column per field)");
  }
  const [date, ...predictors] = fields;
  if (!date || date.name !== OSAP_DATE_COLUMN || !isDate(date)) {
    throw new Error(`osap: the long-short file's first column is ${date ? `${date.name} (${date.type})` : "missing"}, not a DATE column "${OSAP_DATE_COLUMN}"`);
  }
  if (!predictors.length) throw new Error("osap: the long-short file has no predictor column");
  const names = predictors.map((p) => p.name);
  for (const p of predictors) {
    if (!ACRONYM.test(p.name)) throw new Error(`osap: column "${p.name}" is not a predictor acronym`);
    if (p.type !== "DOUBLE") throw new Error(`osap: column ${p.name} is ${p.type}, not DOUBLE`);
  }
  if (new Set(names).size !== names.length) throw new Error("osap: two columns share a name");

  const rows = await parquetReadObjects({ file, metadata, compressors, columns: [OSAP_DATE_COLUMN, ...names], parsers: { dateFromDays: (days: number) => days } });
  if (!rows.length) throw new Error("osap: the long-short file has no rows");
  const rowMonths = rows.map((r) => monthOfDays(r[OSAP_DATE_COLUMN]));
  for (let i = 1; i < rowMonths.length; i++) {
    if (rowMonths[i] <= rowMonths[i - 1]) throw new Error(`osap: ${rowMonths[i]} follows ${rowMonths[i - 1]} (one row per month, in order)`);
  }
  const months = monthRange(rowMonths[0], rowMonths[rowMonths.length - 1]);
  const columns = new Map<string, Float64Array>();
  for (const name of names) {
    const v = new Float64Array(months.length).fill(NaN);
    rows.forEach((r, i) => {
      v[monthDiff(months[0], rowMonths[i])] = decimalReturn(r[name], name, rowMonths[i]);
    });
    columns.set(name, v);
  }
  return { months, columns };
}

/**
 * SignalDoc.csv's long descriptions, by acronym: only the Acronym and
 * LongDescription columns are read. Throws when either column is missing or an
 * acronym repeats. Pure.
 */
export function parseSignalDocLabels(text: string): Map<string, string> {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  const header = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const a = header.indexOf("acronym");
  const d = header.indexOf("longdescription");
  if (a < 0 || d < 0) throw new Error(`osap: ${OSAP_DOC_NAME} has no ${a < 0 ? "Acronym" : "LongDescription"} column`);
  const labels = new Map<string, string>();
  for (const r of rows.slice(1)) {
    const acronym = (r[a] ?? "").trim();
    if (!acronym) continue;
    if (labels.has(acronym)) throw new Error(`osap: ${OSAP_DOC_NAME} lists ${acronym} twice`);
    labels.set(acronym, (r[d] ?? "").replace(/\s+/g, " ").trim());
  }
  return labels;
}

/** The earliest Year this lab accepts for A33 (g)'s publication-year variant: its own sanity bound, with the current year as the latest (the protocol names no range). */
export const OSAP_YEAR_MIN = 1900;

/** A Year cell that is an integer: decimal digits, with an optional zero fraction (1996.0, as a spreadsheet export may write it). */
const YEAR_CELL = /^\d+(\.0+)?$/;

/**
 * SignalDoc.csv's Year column by acronym (amendments A17 and A33 (g)): the
 * publication year of each predictor's original paper. Only the Acronym and
 * Year columns are read, by header name. A Year cell that is an integer gives
 * that integer, whatever its range; any other non-blank cell gives NaN; a
 * blank cell gives no entry. A file without a Year column gives an empty map.
 * Nothing here refuses a year: the panel and every trial that is not a
 * publication-year variant ignore it, and a variant refuses each member whose
 * year signalDocYearProblem rejects, so no member is left unblanked. Throws, as
 * parseSignalDocLabels does, when the Acronym column is missing or an acronym
 * repeats. Pure.
 */
export function parseSignalDocYears(text: string): Map<string, number> {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  const header = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const a = header.indexOf("acronym");
  const y = header.indexOf("year");
  if (a < 0) throw new Error(`osap: ${OSAP_DOC_NAME} has no Acronym column`);
  const years = new Map<string, number>();
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    const acronym = (r[a] ?? "").trim();
    if (!acronym) continue;
    if (seen.has(acronym)) throw new Error(`osap: ${OSAP_DOC_NAME} lists ${acronym} twice`);
    seen.add(acronym);
    const cell = y < 0 ? "" : (r[y] ?? "").trim();
    if (!cell) continue;
    years.set(acronym, YEAR_CELL.test(cell) ? Number(cell) : NaN);
  }
  return years;
}

/**
 * Why a member's publication year cannot date A17's publication-year variant
 * (A33 (g)), or null when it can: "missing" (no Year cell), "not an integer",
 * or outside this lab's bound, OSAP_YEAR_MIN to thisYear (the current year;
 * the protocol names no range). Pure.
 */
export function signalDocYearProblem(year: number | undefined, thisYear: number): string | null {
  if (year === undefined) return "missing";
  if (!Number.isInteger(year)) return "not an integer";
  if (year < OSAP_YEAR_MIN || year > thisYear) return `${year} is outside ${OSAP_YEAR_MIN} to ${thisYear}`;
  return null;
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** Fetch the long-short file, then SignalDoc.csv, into .cache/v2/osap/; checks that both parse. */
export async function fetchOsap(
  deps: FetchDeps = {},
  pauseMs = 3000,
): Promise<{ parsed: OsapLongShort; labels: Map<string, string>; buf: Buffer; changed: boolean; note: string; docNote: string }> {
  const r = await fetchToCache(OSAP_SPEC, deps);
  const parsed = await parseOsapLongShort(r.buf);
  if (pauseMs > 0) await sleep(pauseMs);
  const doc = await fetchToCache(OSAP_DOC_SPEC, deps);
  const labels = parseSignalDocLabels(doc.buf.toString("utf8"));
  return { parsed, labels, buf: r.buf, changed: r.changed, note: fetchNote(r), docNote: fetchNote(doc) };
}

// ---------------------------------------------------------------------------
// Load from the cache
// ---------------------------------------------------------------------------

type CacheOpts = { cacheDir?: string; manifestFile?: string };
type Recorded = { sha256: string; url: string | null; licence: string };

/** The cached bytes of one OSAP file and the manifest entry (URL, licence) that records exactly those bytes. */
function cachedWithEntry(name: string, opts: CacheOpts): { buf: Buffer } & Recorded {
  const buf = cached(OSAP_SOURCE, name, opts.cacheDir ?? V2_CACHE);
  if (!buf) throw new Error(`no cached ${OSAP_SOURCE}/${name}: run node --experimental-strip-types scripts/v2/sources/osap.ts`);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const entry: ManifestEntry | undefined = readManifest(opts.manifestFile ?? MANIFEST_FILE)
    .entries.filter((e) => e.source === OSAP_SOURCE && e.name === name && e.sha256 === sha256)
    .pop();
  return { buf, sha256, url: entry?.url ?? null, licence: entry?.licence ?? OSAP_LICENCE };
}

/**
 * The cached long-short file, parsed, with the manifest entry (URL, licence)
 * of the exact bytes in the cache. Throws when it was never fetched.
 */
export async function loadOsapCached(opts: CacheOpts = {}): Promise<OsapLongShort & Recorded> {
  const { buf, ...rec } = cachedWithEntry(OSAP_LS_NAME, opts);
  return { ...(await parseOsapLongShort(buf)), ...rec };
}

/** The cached SignalDoc.csv's labels and publication years (A33 (g)) by acronym, with the manifest entry of its bytes. Throws when it was never fetched. */
export function loadOsapLabelsCached(opts: CacheOpts = {}): { labels: Map<string, string>; years: Map<string, number> } & Recorded {
  const { buf, ...rec } = cachedWithEntry(OSAP_DOC_NAME, opts);
  const text = buf.toString("utf8");
  return { labels: parseSignalDocLabels(text), years: parseSignalDocYears(text), ...rec };
}

/** Shape of the parsed file, for the fetch log: no values, only spans and finite counts (and how many predictors start before the time holdout ends). */
export function describeShape(ls: OsapLongShort, before: Month = TIME_HOLDOUT_BEFORE): string[] {
  const spans = [...ls.columns.entries()].map(([name, v]) => {
    const ok = [...v.keys()].filter((k) => Number.isFinite(v[k]));
    return { name, ok, first: ok.length ? ls.months[ok[0]] : null, last: ok.length ? ls.months[ok[ok.length - 1]] : null };
  });
  const head = `${ls.columns.size} predictors, ${ls.months.length} months ${ls.months[0]} .. ${ls.months[ls.months.length - 1]}; ${spans.filter((s) => s.first !== null && s.first < before).length} with data before ${before}; ${spans.filter((s) => !s.ok.length).length} with none`;
  return [head, ...spans.map((s) => `${s.name.padEnd(24)} ${s.first ? `${s.first} .. ${s.last}` : "none"}  finite ${s.ok.length}/${ls.months.length}`)];
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  fetchOsap()
    .then((r) => {
      console.log(`${OSAP_SOURCE}/${OSAP_LS_NAME} (${r.note}) from ${OSAP_LS_URL}`);
      console.log(`${OSAP_SOURCE}/${OSAP_DOC_NAME} (${r.docNote}): ${r.labels.size} acronyms`);
      for (const line of describeShape(r.parsed)) console.log(`  ${line}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
