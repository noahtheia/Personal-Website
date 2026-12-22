// Raw inputs for the regime engine (spec 6.1–6.4, amendments B3): a parser for
// each third-party format, the ALFRED real-time merge and as-of lookup, and
// loadRegimeInputs(), which reads only the git-ignored cache that
// scripts/fetch-regime-inputs.ts fills (.cache/regime/<source>/). Units are
// normalised here: returns are simple monthly decimals, yields and rates stay
// in percent as published, prices and index levels as published.
//
// Node only (it reads files and reuses the zip/xlsx/xls readers in
// scripts/macro-common.ts). It is imported by scripts and the build, never by
// a page, so it stays out of every client bundle.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, excelMonth, parseCsvRows, readXls, readXlsx, unzip, type Cell } from "../../scripts/macro-common.ts";
import { lastDay, seriesFrom } from "./months.ts";
import type { DailySeries, Month, MonthlySeries } from "./types.ts";

// ---------------------------------------------------------------------------
// Catalogue: what is fetched, from where, and where it sits in the cache
// ---------------------------------------------------------------------------

export const REGIME_CACHE = path.join(ROOT, ".cache", "regime");

export const SOURCES = ["fred", "alfred", "french", "goyal", "aqr", "shiller", "boe", "yahoo"] as const;
export type SourceId = (typeof SOURCES)[number];

/** Refetch after this many hours (French also revalidates its Last-Modified header on every run; BoE is fetched once). */
export const TTL_HOURS: Record<SourceId, number> = {
  fred: 20,
  alfred: 20,
  french: 24 * 7,
  goyal: 24 * 30,
  aqr: 24 * 30,
  shiller: 24 * 7,
  boe: Infinity,
  yahoo: 20,
};

/** Monthly FRED series, as published (percent for rates and yields, index levels for CPI, 0/1 for USREC). */
export const FRED_MONTHLY = ["FEDFUNDS", "GS1", "GS10", "TB3MS", "BAA", "AAA", "BAA10YM", "CPIAUCNS", "CPILFENS", "SAHMREALTIME", "USREC"] as const;
export type FredMonthlyId = (typeof FRED_MONTHLY)[number];
/** Daily FRED series (percent), reduced to month-end and also kept daily. */
export const FRED_DAILY = ["DGS1", "DGS2", "DGS5", "DGS10", "DGS1MO", "T10YIE"] as const;
export type FredDailyId = (typeof FRED_DAILY)[number];
/** Revised macro series read as real-time vintages from ALFRED. */
export const ALFRED_IDS = ["INDPRO", "PAYEMS", "UNRATE"] as const;
export type AlfredId = (typeof ALFRED_IDS)[number];

export const FRED_API = "https://api.stlouisfed.org/fred/series/observations";
/** FRED's earliest real-time date: every vintage ALFRED holds (INDPRO's begin in 1927). */
export const ALFRED_REALTIME_START = "1776-07-04";
export const ALFRED_LIMIT = 100000;
/** Open-ended real-time period end. */
export const RT_OPEN = "9999-12-31";

export const FRENCH_BASE = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/";
export const FRENCH_LIBRARY = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html";
export const FRENCH_FILES = {
  factors: "F-F_Research_Data_Factors_CSV.zip",
  daily: "F-F_Research_Data_Factors_daily_CSV.zip",
  ind12: "12_Industry_Portfolios_CSV.zip",
  intl: "F-F_International_Indices.zip",
  devExUs: "Developed_ex_US_3_Factors_CSV.zip",
} as const;
export type FrenchFileId = keyof typeof FRENCH_FILES;

export const IND12 = ["NoDur", "Durbl", "Manuf", "Enrgy", "Chems", "BusEq", "Telcm", "Utils", "Shops", "Hlth", "Money", "Other"] as const;
export type Ind12 = (typeof IND12)[number];

export const GOYAL_PAGE = "https://sites.google.com/view/agoyal145";
export const AQR_URL = "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Century-of-Factor-Premia-Monthly.xlsx";
/** The column read from the AQR workbook: a long-only commodity futures portfolio's return over cash, decimals per month. */
export const AQR_COLUMN = "Commodities Market";
export const SHILLER_PAGE = "https://shillerdata.com/";
export const BOE_CODE = "XUMLGPD";
export const BOE_URL =
  "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/1979&Dateto=30/Apr/2017&SeriesCodes=XUMLGPD&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N";

export const YAHOO_MONTHLY = ["SPY", "IVV", "IWM", "LQD", "DBC", "GLD", "EFA", "XLY", "XLI", "XLK", "XLP", "XLU", "XLV"] as const;
export type YahooMonthlyTicker = (typeof YAHOO_MONTHLY)[number];
/** Monthly bars are requested from here (every ETF above launched later). */
export const YAHOO_MONTHLY_FROM = "1993-01-01";
/** Daily series: which field, and from when (VWEHX from Dec 1984 so a January 1985 return can be formed). */
export const YAHOO_DAILY = {
  "^GSPC": { field: "close", from: "1950-01-01" },
  "DX-Y.NYB": { field: "close", from: "1971-01-01" },
  VWEHX: { field: "adjclose", from: "1984-12-01" },
} as const;
export type YahooDailyTicker = keyof typeof YAHOO_DAILY;
export type YahooField = "close" | "adjclose";

/** Cache file of one item, relative to the source's directory. */
export function cacheFile(source: SourceId, id: string): string {
  switch (source) {
    case "fred":
    case "alfred":
      return `${id}.json`;
    case "french":
      return FRENCH_FILES[id as FrenchFileId] ?? id;
    case "goyal":
      return "goyal-monthly.xlsx";
    case "aqr":
      return "century-of-factor-premia-monthly.xlsx";
    case "shiller":
      return "ie_data.xls";
    case "boe":
      return `${BOE_CODE}.csv`;
    case "yahoo":
      return `${id.replace(/[^A-Za-z0-9.-]/g, "_")}.json`;
  }
}

/** Every item each source holds, in fetch order. */
export function sourceItems(source: SourceId): string[] {
  switch (source) {
    case "fred":
      return [...FRED_MONTHLY, ...FRED_DAILY];
    case "alfred":
      return [...ALFRED_IDS];
    case "french":
      return Object.keys(FRENCH_FILES);
    case "goyal":
    case "aqr":
    case "shiller":
      return ["monthly"];
    case "boe":
      return [BOE_CODE];
    case "yahoo":
      return [...YAHOO_MONTHLY, ...Object.keys(YAHOO_DAILY)];
  }
}

export type ItemManifest = {
  file: string;
  fetchedAt: string;
  firstObs: string;
  lastObs: string;
  rows: number;
  sha256: string;
  /** Where it came from; FRED/ALFRED URLs never carry the API key. */
  url: string;
  lastModified?: string;
  note?: string;
};

/** .cache/regime/<source>/manifest.json */
export type SourceManifest = {
  source: SourceId;
  /** Latest item fetch. */
  fetchedAt: string;
  /** Latest observation over the items. */
  lastObs: string;
  /** SHA-256 over the items' "id:sha256" lines, sorted. */
  sha256: string;
  /** null: fetched once, never refreshed unless forced. */
  ttlHours: number | null;
  url: string;
  items: Record<string, ItemManifest>;
};

/** Each source's landing page, for manifests and source lines. */
export const SOURCE_URL: Record<SourceId, string> = {
  fred: "https://fred.stlouisfed.org/",
  alfred: "https://alfred.stlouisfed.org/",
  french: FRENCH_LIBRARY,
  goyal: GOYAL_PAGE,
  aqr: "https://www.aqr.com/Insights/Datasets/Century-of-Factor-Premia-Monthly",
  shiller: SHILLER_PAGE,
  boe: "https://www.bankofengland.co.uk/boeapps/database/",
  yahoo: "https://finance.yahoo.com/",
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const monthNum = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthStr = (n: number) => `${String(Math.floor(n / 12)).padStart(4, "0")}-${String((n % 12) + 1).padStart(2, "0")}`;

/**
 * Contiguous series from (month, value) pairs in any order; later pairs win;
 * gaps inside the span are NaN. Leading and trailing missing values are
 * trimmed, so the series runs from its first to its last value.
 */
function fromPairs(pairs: [Month, number][]): MonthlySeries {
  const map = new Map<Month, number>();
  for (const [m, v] of pairs) map.set(m, v);
  const s = seriesFrom(map);
  let a = 0;
  let b = s.values.length;
  while (a < b && !Number.isFinite(s.values[a])) a++;
  while (b > a && !Number.isFinite(s.values[b - 1])) b--;
  if (a === 0 && b === s.values.length) return s;
  return { start: a < b ? monthStr(monthNum(s.start) + a) : s.start, values: s.values.slice(a, b) };
}

/** First and last month with a finite value. */
export function seriesSpan(s: MonthlySeries): { first: Month | null; last: Month | null; n: number } {
  let first = -1;
  let last = -1;
  let n = 0;
  s.values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (first < 0) first = i;
    last = i;
    n++;
  });
  const base = monthNum(s.start);
  return { first: first < 0 ? null : monthStr(base + first), last: last < 0 ? null : monthStr(base + last), n };
}

/** Calendar date ("YYYY-MM-DD") of an instant in a time zone. */
export function zonedDate(ms: number, timeZone = "America/New_York"): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "YYYY-MM-DD" shifted by k days. */
export function addDays(date: string, k: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + k);
  return d.toISOString().slice(0, 10);
}

const num = (c: Cell | undefined): number => {
  if (typeof c === "number") return c;
  if (typeof c === "string" && c.trim() !== "" && Number.isFinite(Number(c))) return Number(c);
  return NaN;
};

// ---------------------------------------------------------------------------
// FRED
// ---------------------------------------------------------------------------

export type FredObs = { date: string; value: number };

/** FRED `series/observations` JSON → observations as published; "." (no value) becomes NaN. */
export function parseFredObservations(body: unknown): FredObs[] {
  const obs = (body as { observations?: { date: string; value: string }[] } | null)?.observations;
  if (!Array.isArray(obs)) throw new Error("FRED response has no observations");
  return obs.map((o) => ({ date: o.date, value: o.value === "." || o.value === "" ? NaN : Number(o.value) }));
}

/** Monthly FRED observations ("YYYY-MM-01") → MonthlySeries. */
export function fredMonthly(obs: FredObs[]): MonthlySeries {
  return fromPairs(obs.map((o) => [o.date.slice(0, 7), o.value]));
}

/** Dated observations → DailySeries: ascending, missing values dropped, one value per date (the last). */
export function dailyFrom(obs: FredObs[]): DailySeries {
  const map = new Map<string, number>();
  for (const o of obs) if (Number.isFinite(o.value)) map.set(o.date, o.value);
  const dates = [...map.keys()].sort();
  return { dates, values: dates.map((d) => map.get(d)!) };
}

/** Last Monday–Friday of a month, "YYYY-MM-DD". */
export function lastWeekday(m: Month): string {
  const d = new Date(`${lastDay(m)}T00:00:00Z`);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Month-end reduction: the last valid observation in each complete month.
 * A month is complete once the series holds an observation dated on or after
 * its last weekday; any observation in a later month proves it too. H.15
 * yields reach FRED about one business day late (the 2025-12-31 DGS10 first
 * appeared on 2026-01-02), so on the first days of a month the previous
 * month's last value is often missing and the second-to-last day would pass
 * for the month-end. When the last weekday is a market holiday (31 May 2027,
 * Memorial Day) the month waits for the next month's first observation.
 * Months from `dropFrom` on are also left out (pass the month the data was
 * fetched in, so a month still in progress never passes for a complete one).
 */
export function monthEnd(d: DailySeries, dropFrom?: Month): MonthlySeries {
  const pairs: [Month, number][] = [];
  const latest = d.dates.length ? d.dates[d.dates.length - 1] : "";
  const latestMonth = latest.slice(0, 7);
  const latestComplete = latest !== "" && latest >= lastWeekday(latestMonth);
  for (let i = 0; i < d.dates.length; i++) {
    const m = d.dates[i].slice(0, 7);
    if (dropFrom && m >= dropFrom) continue;
    if (m === latestMonth && !latestComplete) continue;
    if (Number.isFinite(d.values[i])) pairs.push([m, d.values[i]]);
  }
  return fromPairs(pairs);
}

// ---------------------------------------------------------------------------
// ALFRED (spec 6.3): output_type=1 rows, paging, incremental merge, as-of
// ---------------------------------------------------------------------------

/** One real-time period of one observation: `value` was in force from rtStart to rtEnd (inclusive). NaN = not in that vintage. */
export type AlfredRow = { obs: Month; value: number; rtStart: string; rtEnd: string };

/** The ALFRED request for one page (no API key: the fetcher adds it). */
export function alfredUrl(id: string, realtimeStart: string, offset: number, limit = ALFRED_LIMIT): string {
  const u = new URL(FRED_API);
  u.searchParams.set("series_id", id);
  u.searchParams.set("output_type", "1");
  u.searchParams.set("realtime_start", realtimeStart);
  u.searchParams.set("realtime_end", RT_OPEN);
  u.searchParams.set("limit", String(limit));
  u.searchParams.set("offset", String(offset));
  u.searchParams.set("file_type", "json");
  return u.toString();
}

/** One ALFRED `output_type=1` JSON page → rows plus the paging fields. */
export function parseAlfredPage(body: unknown): { rows: AlfredRow[]; count: number; offset: number; limit: number } {
  const b = body as { observations?: { date: string; value: string; realtime_start: string; realtime_end: string }[]; count?: number; offset?: number; limit?: number } | null;
  if (!b || !Array.isArray(b.observations)) throw new Error("ALFRED response has no observations");
  const rows = b.observations.map((o) => ({
    obs: o.date.slice(0, 7),
    value: o.value === "." || o.value === "" ? NaN : Number(o.value),
    rtStart: o.realtime_start,
    rtEnd: o.realtime_end,
  }));
  return { rows, count: Number(b.count ?? rows.length), offset: Number(b.offset ?? 0), limit: Number(b.limit ?? ALFRED_LIMIT) };
}

/** Every row of an ALFRED request, paged by `offset` until a page comes back short. */
export async function fetchAlfredPages(getPage: (offset: number) => Promise<unknown>, limit = ALFRED_LIMIT): Promise<AlfredRow[]> {
  const out: AlfredRow[] = [];
  for (let offset = 0, guard = 0; guard < 1000; guard++) {
    const page = parseAlfredPage(await getPage(offset));
    out.push(...page.rows);
    offset += page.rows.length;
    if (page.rows.length < limit || offset >= page.count) break;
  }
  return sortAlfred(out);
}

/** Rows by observation, then real-time start. */
export function sortAlfred(rows: AlfredRow[]): AlfredRow[] {
  return [...rows].sort((a, b) => (a.obs < b.obs ? -1 : a.obs > b.obs ? 1 : a.rtStart < b.rtStart ? -1 : a.rtStart > b.rtStart ? 1 : 0));
}

const sameValue = (a: number, b: number) => a === b || (Number.isNaN(a) && Number.isNaN(b));

/** Where an incremental update re-requests from: the latest cached real-time start less 7 days. */
export function alfredIncrementalStart(rows: AlfredRow[]): string {
  let max = "";
  for (const r of rows) if (r.rtStart > max) max = r.rtStart;
  if (!max) throw new Error("no cached ALFRED rows");
  return addDays(max, -7);
}

/**
 * Merge an incremental download into the cache. `fresh` was requested with
 * realtime_start = `from`, so ALFRED clipped every period that began earlier
 * to start at `from`. Cached periods that end before `from` are kept; those
 * that straddle it keep their part before `from`; the rest are replaced by
 * the fresh rows. A straddling period and its clipped continuation with the
 * same value are joined again, so the result equals a full download.
 */
export function mergeAlfred(cached: AlfredRow[], fresh: AlfredRow[], from: string): AlfredRow[] {
  const before = addDays(from, -1);
  const kept: AlfredRow[] = [];
  for (const r of cached) {
    if (r.rtEnd < from) kept.push(r);
    else if (r.rtStart < from) kept.push({ ...r, rtEnd: before });
  }
  const tail = new Map<Month, AlfredRow>();
  for (const r of kept) if (r.rtEnd === before) tail.set(r.obs, r);
  const out = [...kept];
  for (const r of fresh) {
    if (r.rtStart < from) throw new Error(`ALFRED row for ${r.obs} starts ${r.rtStart}, before the request's ${from}`);
    const t = r.rtStart === from ? tail.get(r.obs) : undefined;
    if (t && sameValue(t.value, r.value)) {
      t.rtEnd = r.rtEnd;
      tail.delete(r.obs);
    } else out.push({ ...r });
  }
  return sortAlfred(out);
}

/** Problems with a row set: overlapping or inverted real-time periods within one observation. Empty when sound. */
export function checkAlfred(rows: AlfredRow[]): string[] {
  const out: string[] = [];
  const sorted = sortAlfred(rows);
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    if (r.rtEnd < r.rtStart) out.push(`${r.obs}: period ${r.rtStart}..${r.rtEnd} is inverted`);
    const next = sorted[i + 1];
    if (next && next.obs === r.obs && next.rtStart <= r.rtEnd) out.push(`${r.obs}: ${r.rtStart}..${r.rtEnd} overlaps ${next.rtStart}..${next.rtEnd}`);
  }
  return out;
}

type AlfredIndex = { month: Int32Array; starts: string[][]; ends: string[][]; values: number[][] };
const alfredIndexes = new WeakMap<AlfredRow[], AlfredIndex>();

function alfredIndex(rows: AlfredRow[]): AlfredIndex {
  const hit = alfredIndexes.get(rows);
  if (hit) return hit;
  const groups = new Map<Month, AlfredRow[]>();
  for (const r of rows) {
    let g = groups.get(r.obs);
    if (!g) groups.set(r.obs, (g = []));
    g.push(r);
  }
  const obs = [...groups.keys()].sort();
  const ix: AlfredIndex = { month: new Int32Array(obs.length), starts: [], ends: [], values: [] };
  obs.forEach((m, i) => {
    const g = groups.get(m)!.sort((a, b) => (a.rtStart < b.rtStart ? -1 : a.rtStart > b.rtStart ? 1 : 0));
    ix.month[i] = monthNum(m);
    ix.starts.push(g.map((r) => r.rtStart));
    ix.ends.push(g.map((r) => r.rtEnd));
    ix.values.push(g.map((r) => r.value));
  });
  alfredIndexes.set(rows, ix);
  return ix;
}

/**
 * The vintage in force on `date` ("YYYY-MM-DD"): for each observation, the
 * value whose real-time period covers the date (rtStart ≤ date ≤ rtEnd). The
 * series runs from the first to the last observation that vintage holds;
 * empty (no values) before the first vintage. Rows are indexed by
 * observation once per array and searched by binary search on rtStart, so
 * one call costs O(observations · log periods).
 */
export function asOf(rows: AlfredRow[], date: string): MonthlySeries {
  const ix = alfredIndex(rows);
  let lo = Infinity;
  let hi = -Infinity;
  const found: number[] = new Array(ix.month.length);
  for (let i = 0; i < ix.month.length; i++) {
    const s = ix.starts[i];
    let a = 0;
    let b = s.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (s[mid] <= date) a = mid + 1;
      else b = mid;
    }
    const k = a - 1;
    const v = k >= 0 && ix.ends[i][k] >= date ? ix.values[i][k] : NaN;
    found[i] = v;
    if (Number.isFinite(v)) {
      if (ix.month[i] < lo) lo = ix.month[i];
      if (ix.month[i] > hi) hi = ix.month[i];
    }
  }
  if (lo === Infinity) return { start: ix.month.length ? monthStr(ix.month[0]) : "1900-01", values: [] };
  const values = new Array<number>(hi - lo + 1).fill(NaN);
  for (let i = 0; i < ix.month.length; i++) if (ix.month[i] >= lo && ix.month[i] <= hi) values[ix.month[i] - lo] = found[i];
  return { start: monthStr(lo), values };
}

/** Sorted distinct real-time start dates (the vintages). */
export function alfredVintages(rows: AlfredRow[]): string[] {
  return [...new Set(rows.map((r) => r.rtStart))].sort();
}

// ---------------------------------------------------------------------------
// Ken French Data Library
// ---------------------------------------------------------------------------

export type FrenchTable = {
  /** Text lines above the table (its title and notes), joined. */
  title: string;
  columns: string[];
  freq: "daily" | "monthly" | "annual";
  /** "YYYY-MM-DD", "YYYY-MM" or "YYYY". */
  dates: string[];
  /** Values as printed (percent for returns). */
  rows: number[][];
};

const DATE_TOKEN = /^(\d{4})(\d{2})?(\d{2})?$/;

/**
 * Every table in a French CSV or .Dat text file. Files hold several tables
 * (monthly, then annual; value- then equal-weighted; dollar then local
 * returns), each a header line and dated rows; the text above each is kept as
 * its title so callers can pick one.
 */
export function parseFrenchText(text: string): FrenchTable[] {
  const tables: FrenchTable[] = [];
  let pending: string[] = [];
  let current: FrenchTable | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      current = null;
      continue;
    }
    const csv = line.includes(",");
    const tokens = csv ? line.split(",").map((t) => t.trim()) : line.trim().split(/\s+/);
    while (csv && tokens.length > 1 && tokens[tokens.length - 1] === "") tokens.pop();
    const date = DATE_TOKEN.exec(tokens[0]);
    const numeric = tokens.length > 1 && tokens.slice(1).every((t) => t !== "" && Number.isFinite(Number(t)));
    if (date && numeric) {
      const freq: FrenchTable["freq"] = date[3] ? "daily" : date[2] ? "monthly" : "annual";
      if (!current || current.freq !== freq) {
        const header = pending.length ? pending[pending.length - 1] : "";
        const columns = csv || header.includes(",") ? header.split(",").map((t) => t.trim()).slice(1) : header.trim().split(/\s+/);
        current = { title: pending.slice(0, -1).map((t) => t.trim()).join(" "), columns, freq, dates: [], rows: [] };
        tables.push(current);
        pending = [];
      }
      current.dates.push(date[3] ? `${date[1]}-${date[2]}-${date[3]}` : date[2] ? `${date[1]}-${date[2]}` : date[1]);
      current.rows.push(tokens.slice(1).map(Number));
    } else {
      if (current) pending = [];
      current = null;
      pending.push(line);
    }
  }
  return tables;
}

/** The first table of a frequency whose title matches. */
export function frenchTable(tables: FrenchTable[], freq: FrenchTable["freq"], title?: RegExp): FrenchTable {
  const t = tables.find((x) => x.freq === freq && (!title || title.test(x.title)));
  if (!t) throw new Error(`no ${freq} table${title ? ` titled ${title}` : ""} (tables: ${tables.map((x) => `${x.freq} "${x.title.slice(0, 60)}"`).join("; ")})`);
  return t;
}

/** A French value as a decimal; the missing-data codes −99.99 and −999 (and anything at or below −99.99) are NaN. */
export const frenchDecimal = (v: number) => (Number.isFinite(v) && v > -99.99 ? v / 100 : NaN);

/** One column of a monthly table as decimals. */
export function frenchColumn(t: FrenchTable, name: string): MonthlySeries {
  const j = t.columns.indexOf(name);
  if (j < 0) throw new Error(`column ${name} not in [${t.columns.join(", ")}]`);
  if (t.freq !== "monthly") throw new Error(`${name}: table is ${t.freq}`);
  return fromPairs(t.dates.map((d, i) => [d, frenchDecimal(t.rows[i][j])]));
}

const addSeries = (a: MonthlySeries, b: MonthlySeries): MonthlySeries => {
  const pairs: [Month, number][] = [];
  const base = monthNum(a.start);
  a.values.forEach((v, i) => {
    const m = monthStr(base + i);
    const k = monthNum(m) - monthNum(b.start);
    pairs.push([m, v + (k >= 0 && k < b.values.length ? b.values[k] : NaN)]);
  });
  return fromPairs(pairs);
};

/** The text of a member of a French zip (the only member unless `member` picks one). */
export function frenchZipText(buf: Buffer, member?: RegExp): string {
  const files = unzip(buf);
  const names = [...files.keys()].filter((n) => !n.endsWith("/"));
  const name = member ? names.find((n) => member.test(n)) : names.length === 1 ? names[0] : undefined;
  if (!name) throw new Error(`zip member ${member ?? "(single)"} not in [${names.join(", ")}]`);
  return files.get(name)!.toString("latin1");
}

export type FrenchFactors = { mkt: MonthlySeries; mktRf: MonthlySeries; rf: MonthlySeries; smb: MonthlySeries; hml: MonthlySeries };

/** F-F_Research_Data_Factors.csv: the monthly table (not the annual one). mkt = Mkt−RF + RF. */
export function parseFrenchFactors(text: string): FrenchFactors {
  const t = frenchTable(parseFrenchText(text), "monthly");
  const mktRf = frenchColumn(t, "Mkt-RF");
  const rf = frenchColumn(t, "RF");
  return { mkt: addSeries(mktRf, rf), mktRf, rf, smb: frenchColumn(t, "SMB"), hml: frenchColumn(t, "HML") };
}

/** F-F_Research_Data_Factors_daily.csv: daily total market return (Mkt−RF + RF) in decimals. */
export function parseFrenchDaily(text: string): DailySeries {
  const t = frenchTable(parseFrenchText(text), "daily");
  const a = t.columns.indexOf("Mkt-RF");
  const b = t.columns.indexOf("RF");
  if (a < 0 || b < 0) throw new Error(`daily factors lack Mkt-RF/RF: [${t.columns.join(", ")}]`);
  const dates: string[] = [];
  const values: number[] = [];
  t.dates.forEach((d, i) => {
    const v = frenchDecimal(t.rows[i][a]) + frenchDecimal(t.rows[i][b]);
    if (Number.isFinite(v)) {
      dates.push(d);
      values.push(v);
    }
  });
  return { dates, values };
}

/** 12_Industry_Portfolios.csv: "Average Value Weighted Returns -- Monthly" only. */
export function parseFrenchInd12(text: string): Record<Ind12, MonthlySeries> {
  const t = frenchTable(parseFrenchText(text), "monthly", /Value Weighted Returns -- Monthly/i);
  return Object.fromEntries(IND12.map((k) => [k, frenchColumn(t, k)])) as Record<Ind12, MonthlySeries>;
}

/**
 * F-F_International_Indices.zip, member Ind_all.Dat (all major non-US
 * markets, countries weighted by EAFE + Canada weight): the first table,
 * "Value-Weight Dollar Returns  All 4 Data Items Not Reqd", column Mkt.
 * Monthly from 1975-01; updated once a year.
 */
export function parseFrenchIntl(text: string): MonthlySeries {
  const t = frenchTable(parseFrenchText(text), "monthly", /Value-Weight Dollar Returns.*Not Req/i);
  return frenchColumn(t, "Mkt");
}

/** Developed_ex_US_3_Factors.csv: Mkt−RF + RF (US-dollar total return) from 1990-07. */
export function parseFrenchDevExUs(text: string): MonthlySeries {
  const t = frenchTable(parseFrenchText(text), "monthly");
  return addSeries(frenchColumn(t, "Mkt-RF"), frenchColumn(t, "RF"));
}

/** The CRSP/Bloomberg vintage a French file names in its first line ("created using the 202610 CRSP database"). */
export function frenchVintage(text: string): string | null {
  const m = /using the (\d{6}) (\w+) database/i.exec(text.slice(0, 400));
  return m ? `${m[1].slice(0, 4)}-${m[1].slice(4)} ${m[2]}` : null;
}

// ---------------------------------------------------------------------------
// Workbook sheets (Goyal, AQR, Shiller)
// ---------------------------------------------------------------------------

type Sheets = Map<string, Cell[][]>;

/** The sheet (preferred name first, then any) and row index of a header row that satisfies `isHeader`. */
function findHeader(sheets: Sheets, prefer: string, isHeader: (row: Cell[]) => boolean): { rows: Cell[][]; at: number; sheet: string } {
  const order = [...sheets.keys()].sort((a, b) => (a === prefer ? -1 : b === prefer ? 1 : 0));
  for (const name of order) {
    const rows = sheets.get(name)!;
    const at = rows.findIndex((r) => Array.isArray(r) && isHeader(r));
    if (at >= 0) return { rows, at, sheet: name };
  }
  throw new Error(`no sheet with the expected header (sheets: ${[...sheets.keys()].join(", ")})`);
}

const label = (c: Cell | undefined) => (typeof c === "string" ? c.trim() : "");

/**
 * Goyal–Welch–Zafirov data, sheet "Monthly": `ltr` (long government bond
 * return) and `corpr` (corporate bond return), decimals; months as yyyymm.
 */
export function parseGoyal(sheets: Sheets): { ltr: MonthlySeries; corpr: MonthlySeries } {
  const { rows, at } = findHeader(sheets, "Monthly", (r) => label(r[0]).toLowerCase() === "yyyymm" && r.some((c) => label(c) === "corpr"));
  const head = rows[at].map(label);
  const iL = head.indexOf("ltr");
  const iC = head.indexOf("corpr");
  if (iL < 0 || iC < 0) throw new Error("Goyal Monthly sheet lacks ltr or corpr");
  const ltr: [Month, number][] = [];
  const corpr: [Month, number][] = [];
  for (const r of rows.slice(at + 1)) {
    const ym = num(r?.[0]);
    if (!Number.isInteger(ym) || ym < 100000) continue;
    const m = `${Math.floor(ym / 100)}-${String(ym % 100).padStart(2, "0")}`;
    ltr.push([m, num(r[iL])]);
    corpr.push([m, num(r[iC])]);
  }
  if (!ltr.length) throw new Error("Goyal Monthly sheet has no rows");
  return { ltr: fromPairs(ltr), corpr: fromPairs(corpr) };
}

/** The Sheets id of the "All data ... in excel" link on Goyal's page, or null. */
export function goyalSheetId(html: string): string | null {
  const text = html.replace(/&amp;/g, "&");
  const anchor = text.search(/All data up to \d{4}/i);
  const scope = anchor >= 0 ? text.slice(anchor) : text;
  const m = /docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(scope);
  return m ? m[1] : null;
}

export const goyalExportUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;

/** AQR "Century of Factor Premia" monthly workbook: the Commodities Market column (excess return over cash, decimals). */
export function parseAqr(sheets: Sheets, column = AQR_COLUMN): MonthlySeries {
  const { rows, at } = findHeader(sheets, "Century of Factor Premia", (r) => label(r[0]) === "Date" && r.some((c) => label(c) === column));
  const j = rows[at].map(label).indexOf(column);
  const pairs: [Month, number][] = [];
  for (const r of rows.slice(at + 1)) {
    const d = r?.[0];
    let m: Month | null = null;
    if (typeof d === "number") m = excelMonth(d);
    else if (typeof d === "string") {
      const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d.trim());
      const iso = /^(\d{4})-(\d{2})-\d{2}/.exec(d.trim());
      if (us) m = `${us[3]}-${us[1].padStart(2, "0")}`;
      else if (iso) m = `${iso[1]}-${iso[2]}`;
    }
    if (m) pairs.push([m, num(r[j])]);
  }
  if (!pairs.length) throw new Error(`AQR sheet has no ${column} rows`);
  return fromPairs(pairs);
}

/** Shiller's fractional date (1871.01 = January; 1871.1 = October) → "YYYY-MM". */
export function shillerMonth(x: number): Month | null {
  if (!Number.isFinite(x)) return null;
  const y = Math.floor(x);
  const m = Math.round((x - y) * 100);
  return m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, "0")}` : null;
}

const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * The trailing months of `s` that a footnote marks as not final. `pattern`
 * captures the month names the note lists ("Dec", "Nov/Dec"); only a run of
 * months at the end of the series whose calendar months are all named counts,
 * so a stale note that names other months marks nothing.
 */
function shillerFlagged(notes: string[], pattern: RegExp, pairs: [Month, number][]): Month[] {
  const named = new Set<number>();
  for (const n of notes) {
    const m = pattern.exec(n);
    if (m) for (const w of m[1].split(/\s*[/,&]\s*|\s+and\s+/i)) if (MONTH_ABBR.includes(w.slice(0, 3).toLowerCase())) named.add(MONTH_ABBR.indexOf(w.slice(0, 3).toLowerCase()) + 1);
  }
  const out: Month[] = [];
  for (let i = pairs.length - 1; i >= 0 && named.size; i--) {
    const [month, v] = pairs[i];
    if (!Number.isFinite(v)) continue;
    if (!named.has(Number(month.slice(5, 7))) || out.length >= named.size) break;
    out.push(month);
  }
  return out.reverse();
}

/** "Dec price is Dec 3rd close": that month's P is one day's close, not the monthly average. */
const SHILLER_PARTIAL_P = /^([A-Za-z]{3,9})\.?\s+price\s+is\b.*\bclose\b/i;
/** "Nov/Dec CPI estimated": Shiller's own estimates ahead of the BLS release. */
const SHILLER_ESTIMATED_CPI = /^([A-Za-z]{3,9}(?:\s*(?:[/,&]|\band\b)\s*[A-Za-z]{3,9})*)\.?\s+CPI\b.*\bestimated\b/i;

export type ShillerData = {
  /** Monthly average S&P composite price; a month whose P is a single day's close is excluded. */
  p: MonthlySeries;
  /** 12-month earnings; ends months before P. */
  e: MonthlySeries;
  /** CPI-U as Shiller carries it; months he estimates ahead of BLS are excluded. */
  cpi: MonthlySeries;
  /** Footnotes under the table, e.g. "Dec price is Dec 3rd close". */
  notes: string[];
  /** Months present in the file but excluded above: P that is a partial-month close, CPI that is estimated. */
  excluded: { p: Month[]; cpi: Month[] };
};

/**
 * Shiller ie_data.xls, sheet "Data": P, E and CPI by month, footnotes as
 * `notes`. The latest row usually holds a partial month ("Dec price is Dec
 * 3rd close") and estimated CPI ("Nov/Dec CPI estimated"); those months are
 * left out of `p` and `cpi` and listed in `excluded`, so the engine takes the
 * ^GSPC monthly average and FRED CPI there instead.
 */
export function parseShiller(sheets: Sheets): ShillerData {
  const { rows, at } = findHeader(sheets, "Data", (r) => label(r[0]) === "Date" && label(r[1]) === "P" && r.some((c) => label(c) === "CPI"));
  const head = rows[at].map(label);
  const iP = head.indexOf("P");
  const iE = head.indexOf("E");
  const iC = head.indexOf("CPI");
  const p: [Month, number][] = [];
  const e: [Month, number][] = [];
  const cpi: [Month, number][] = [];
  const notes: string[] = [];
  for (const r of rows.slice(at + 1)) {
    const m = typeof r?.[0] === "number" ? shillerMonth(r[0]) : null;
    if (m) {
      p.push([m, num(r[iP])]);
      e.push([m, num(r[iE])]);
      cpi.push([m, num(r[iC])]);
    } else if (p.length) for (const c of r ?? []) if (typeof c === "string" && c.trim()) notes.push(c.trim());
  }
  if (!p.length) throw new Error("Shiller Data sheet has no rows");
  const excluded = { p: shillerFlagged(notes, SHILLER_PARTIAL_P, p), cpi: shillerFlagged(notes, SHILLER_ESTIMATED_CPI, cpi) };
  const drop = (pairs: [Month, number][], months: Month[]) => pairs.map(([m, v]): [Month, number] => [m, months.includes(m) ? NaN : v]);
  return { p: fromPairs(drop(p, excluded.p)), e: fromPairs(e), cpi: fromPairs(drop(cpi, excluded.cpi)), notes, excluded };
}

/** The ie_data.xls link on shillerdata.com (protocol-relative links get https:), or null. Never the stale Yale copy. */
export function shillerLink(html: string): string | null {
  for (const m of html.matchAll(/href="([^"]*ie_data\.xlsx?[^"]*)"/gi)) {
    const href = m[1].replace(/&amp;/g, "&");
    if (/yale\.edu/i.test(href)) continue;
    return href.startsWith("//") ? `https:${href}` : href.startsWith("http") ? href : new URL(href, SHILLER_PAGE).toString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bank of England
// ---------------------------------------------------------------------------

const MONTHS: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

/** BoE database CSV ("DATE,XUMLGPD" / "31 Jan 1979,233.7") → MonthlySeries by month. */
export function parseBoe(text: string, code = BOE_CODE): MonthlySeries {
  const rows = parseCsvRows(text);
  const at = rows.findIndex((r) => r[0]?.trim().toUpperCase() === "DATE");
  const j = at >= 0 ? rows[at].findIndex((c) => c.trim() === code) : -1;
  if (j < 0) throw new Error(`BoE CSV lacks a DATE,${code} header`);
  const pairs: [Month, number][] = [];
  for (const r of rows.slice(at + 1)) {
    const d = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(r[0]?.trim() ?? "");
    const mm = d ? MONTHS[d[2][0].toUpperCase() + d[2].slice(1).toLowerCase()] : undefined;
    if (d && mm) pairs.push([`${d[3]}-${mm}`, r[j] === "" ? NaN : Number(r[j])]);
  }
  if (!pairs.length) throw new Error(`BoE CSV has no ${code} rows`);
  return fromPairs(pairs);
}

// ---------------------------------------------------------------------------
// Yahoo chart API (as scripts/asset-sources.ts reads it)
// ---------------------------------------------------------------------------

type YahooChartBody = {
  chart?: {
    result?: ({
      meta?: { exchangeTimezoneName?: string; symbol?: string };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[]; adjclose?: { adjclose?: (number | null)[] }[] };
      events?: {
        dividends?: Record<string, { amount?: number; date?: number }>;
        splits?: Record<string, { date?: number; splitRatio?: string }>;
      };
    } | null)[] | null;
    error?: { code?: string; description?: string } | null;
  };
};

/** [date in the exchange's time zone, close, adjusted close (null for an index)]. */
export type YahooBar = [string, number, number | null];

export function yahooUrl(ticker: string, interval: "1mo" | "1d", from: string, nowMs = Date.now()): string {
  const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${p1}&period2=${Math.floor(nowMs / 1000)}&interval=${interval}&events=div,split`;
}

/**
 * Yahoo chart JSON → completed bars. Each bar is dated in the exchange's time
 * zone. A bar that is not yet complete at `fetchedAt` is dropped: for monthly
 * bars, any bar in the fetch's calendar month or later (this also drops the
 * extra latest-quote bar Yahoo appends inside the current month); for daily
 * bars, any bar dated on the fetch day or later. Null and non-positive closes
 * are dropped; a later bar on the same date (month) wins.
 */
export type YahooParsed = {
  bars: YahooBar[];
  dropped: number;
  timezone: string;
  /** Ex-dividend dates and amounts per share, and splits ("3:1"), as Yahoo reports them. */
  dividends: [string, number][];
  splits: [string, string][];
};

export function parseYahooChart(body: unknown, interval: "1mo" | "1d", fetchedAt: Date): YahooParsed {
  const chart = (body as YahooChartBody | null)?.chart;
  const result = chart?.result?.[0];
  if (!result) throw new Error(`Yahoo chart has no result${chart?.error?.description ? `: ${chart.error.description}` : ""}`);
  const timezone = result.meta?.exchangeTimezoneName ?? "America/New_York";
  const ts = result.timestamp ?? [];
  const close = result.indicators?.quote?.[0]?.close ?? [];
  const adj = result.indicators?.adjclose?.[0]?.adjclose;
  const today = zonedDate(fetchedAt.getTime(), timezone);
  const cutoff = interval === "1mo" ? today.slice(0, 7) : today;
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const byKey = new Map<string, YahooBar>();
  let dropped = 0;
  ts.forEach((t, i) => {
    const c = close[i];
    if (c == null || !Number.isFinite(c) || c <= 0) return;
    const date = fmt.format(new Date(t * 1000));
    const key = interval === "1mo" ? date.slice(0, 7) : date;
    if (key >= cutoff) {
      dropped++;
      return;
    }
    const a = adj?.[i];
    byKey.set(key, [interval === "1mo" ? `${key}-01` : date, c, a != null && Number.isFinite(a) && a > 0 ? a : null]);
  });
  const bars = [...byKey.values()].sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const dayOf = (t: number | undefined) => (t == null ? "" : fmt.format(new Date(t * 1000)));
  const dividends = Object.values(result.events?.dividends ?? {})
    .filter((d) => d.date != null && Number.isFinite(d.amount))
    .map((d): [string, number] => [dayOf(d.date), d.amount!])
    .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const splits = Object.values(result.events?.splits ?? {})
    .filter((d) => d.date != null && d.splitRatio)
    .map((d): [string, string] => [dayOf(d.date), d.splitRatio!])
    .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return { bars, dropped, timezone, dividends, splits };
}

/**
 * A digest of what determines a Yahoo series: dates, closes, dividends and
 * splits. Yahoo recomputes adjusted closes on every request and they differ
 * in the last float32 bits (up to ~3e-6 relative) from one request to the
 * next, so hashing them would report a change every day. The fetcher hashes
 * this instead and keeps the cached file when it is unchanged.
 */
export function yahooStableKey(p: Pick<YahooParsed, "bars" | "dividends" | "splits">): string {
  return JSON.stringify({ bars: p.bars.map((b) => [b[0], b[1]]), dividends: p.dividends, splits: p.splits });
}

const barValue = (b: YahooBar, field: YahooField) => (field === "adjclose" ? (b[2] ?? b[1]) : b[1]);

/** Monthly bars → month-end level of `field` (adjusted close falls back to close where Yahoo has none). */
export function yahooMonthly(bars: YahooBar[], field: YahooField = "adjclose"): MonthlySeries {
  return fromPairs(bars.map((b) => [b[0].slice(0, 7), barValue(b, field)]));
}

/** Daily bars → DailySeries of `field`. */
export function yahooDaily(bars: YahooBar[], field: YahooField): DailySeries {
  return { dates: bars.map((b) => b[0]), values: bars.map((b) => barValue(b, field)) };
}

// ---------------------------------------------------------------------------
// Cache files written by scripts/fetch-regime-inputs.ts
// ---------------------------------------------------------------------------

/** .cache/regime/fred/<ID>.json */
export type FredCacheFile = { id: string; obs: [string, number | null][] };
/** .cache/regime/alfred/<ID>.json: rows as [obs "YYYY-MM", value or null, rtStart, rtEnd]. */
export type AlfredCacheFile = { id: string; realtimeStart: string; rows: [Month, number | null, string, string][] };
/** .cache/regime/yahoo/<ticker>.json: completed bars only. */
export type YahooCacheFile = {
  ticker: string;
  interval: "1mo" | "1d";
  field: YahooField;
  timezone: string;
  bars: YahooBar[];
  dividends?: [string, number][];
  splits?: [string, string][];
};

export const fredToCache = (id: string, obs: FredObs[]): FredCacheFile => ({ id, obs: obs.map((o) => [o.date, Number.isFinite(o.value) ? o.value : null]) });
export const fredFromCache = (f: FredCacheFile): FredObs[] => f.obs.map(([date, v]) => ({ date, value: v ?? NaN }));
export const alfredToCache = (id: string, rows: AlfredRow[]): AlfredCacheFile => ({
  id,
  realtimeStart: ALFRED_REALTIME_START,
  rows: rows.map((r) => [r.obs, Number.isFinite(r.value) ? r.value : null, r.rtStart, r.rtEnd]),
});
export const alfredFromCache = (f: AlfredCacheFile): AlfredRow[] => f.rows.map(([obs, v, rtStart, rtEnd]) => ({ obs, value: v ?? NaN, rtStart, rtEnd }));

// ---------------------------------------------------------------------------
// loadRegimeInputs
// ---------------------------------------------------------------------------

export type FrenchInputs = {
  /** Total US market return, Mkt−RF + RF (decimals). */
  mkt: MonthlySeries;
  mktRf: MonthlySeries;
  rf: MonthlySeries;
  smb: MonthlySeries;
  /** Value-weighted 12 industries. */
  ind12: Record<Ind12, MonthlySeries>;
  /** All major non-US markets, US-dollar value-weighted total return (International Indices, Ind_all, Mkt). */
  intlIndAll: MonthlySeries;
  /** Developed ex US market, US-dollar total return, Mkt−RF + RF. */
  devExUsMkt: MonthlySeries;
  /** Daily total US market return, Mkt−RF + RF. */
  dailyMkt: DailySeries;
};

export type RegimeInputs = {
  french: FrenchInputs;
  goyal: { ltr: MonthlySeries; corpr: MonthlySeries };
  aqr: { commodities: MonthlySeries };
  shiller: ShillerData;
  boe: { goldUsdMonthEnd: MonthlySeries };
  yahoo: { monthly: Record<YahooMonthlyTicker, MonthlySeries>; daily: Record<YahooDailyTicker, DailySeries> };
  fred: {
    monthly: Record<FredMonthlyId, MonthlySeries>;
    /** Last valid daily observation in each complete month (see monthEnd: the month must be over when fetched and its last weekday published). */
    monthEnd: Record<FredDailyId, MonthlySeries>;
    daily: Record<FredDailyId, DailySeries>;
  };
  alfred: Record<AlfredId, AlfredRow[]>;
  /** Keyed "<source>/<item>", e.g. "fred/DGS10", "french/factors", "yahoo/SPY". */
  manifest: Record<string, { fetchedAt: string; lastObs: string; sha256: string; url: string }>;
  /** Items absent from the cache (only non-empty with `allowMissing`). */
  missing: string[];
};

const EMPTY_M: MonthlySeries = { start: "1900-01", values: [] };
const EMPTY_D: DailySeries = { dates: [], values: [] };

export function readManifest(cacheDir: string, source: SourceId): SourceManifest | null {
  const file = path.join(cacheDir, source, "manifest.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as SourceManifest;
}

/**
 * Everything the regime engine reads, from the cache only. Throws one error
 * naming every missing source item unless `allowMissing` is set, in which
 * case missing items come back empty and are listed in `missing`.
 */
export function loadRegimeInputs(cacheDir: string = REGIME_CACHE, opts: { allowMissing?: boolean } = {}): RegimeInputs {
  const missing: string[] = [];
  const manifest: RegimeInputs["manifest"] = {};
  const manifests = new Map<SourceId, SourceManifest | null>(SOURCES.map((s) => [s, readManifest(cacheDir, s)]));
  const load = <T>(source: SourceId, id: string, read: (file: string, fetchedAt: string) => T, empty: T): T => {
    const entry = manifests.get(source)?.items[id];
    const file = path.join(cacheDir, source, cacheFile(source, id));
    if (!entry || !existsSync(file)) {
      missing.push(`${source}/${id}`);
      return empty;
    }
    manifest[`${source}/${id}`] = { fetchedAt: entry.fetchedAt, lastObs: entry.lastObs, sha256: entry.sha256, url: entry.url };
    try {
      return read(file, entry.fetchedAt);
    } catch (error) {
      throw new Error(`regime cache ${source}/${id} (${file}) is unreadable: ${(error as Error).message}`);
    }
  };
  const json = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
  const fetchedMonth = (fetchedAt: string) => zonedDate(Date.parse(fetchedAt)).slice(0, 7);

  const fredMonthlyOut = {} as Record<FredMonthlyId, MonthlySeries>;
  for (const id of FRED_MONTHLY) fredMonthlyOut[id] = load("fred", id, (f) => fredMonthly(fredFromCache(json<FredCacheFile>(f))), EMPTY_M);
  const fredDailyOut = {} as Record<FredDailyId, DailySeries>;
  const fredMonthEnd = {} as Record<FredDailyId, MonthlySeries>;
  for (const id of FRED_DAILY) {
    let fetched = "";
    fredDailyOut[id] = load(
      "fred",
      id,
      (f, at) => {
        fetched = at;
        return dailyFrom(fredFromCache(json<FredCacheFile>(f)));
      },
      EMPTY_D,
    );
    fredMonthEnd[id] = fetched ? monthEnd(fredDailyOut[id], fetchedMonth(fetched)) : EMPTY_M;
  }
  const alfred = {} as Record<AlfredId, AlfredRow[]>;
  for (const id of ALFRED_IDS) alfred[id] = load("alfred", id, (f) => alfredFromCache(json<AlfredCacheFile>(f)), [] as AlfredRow[]);

  const zipText = (f: string, member?: RegExp) => frenchZipText(readFileSync(f), member);
  const factors = load<FrenchFactors | null>("french", "factors", (f) => parseFrenchFactors(zipText(f)), null);
  const ind12 = load<Record<Ind12, MonthlySeries> | null>("french", "ind12", (f) => parseFrenchInd12(zipText(f)), null);
  const french: FrenchInputs = {
    mkt: factors?.mkt ?? EMPTY_M,
    mktRf: factors?.mktRf ?? EMPTY_M,
    rf: factors?.rf ?? EMPTY_M,
    smb: factors?.smb ?? EMPTY_M,
    ind12: ind12 ?? (Object.fromEntries(IND12.map((k) => [k, EMPTY_M])) as Record<Ind12, MonthlySeries>),
    intlIndAll: load("french", "intl", (f) => parseFrenchIntl(zipText(f, /^Ind_all\.Dat$/i)), EMPTY_M),
    devExUsMkt: load("french", "devExUs", (f) => parseFrenchDevExUs(zipText(f)), EMPTY_M),
    dailyMkt: load("french", "daily", (f) => parseFrenchDaily(zipText(f)), EMPTY_D),
  };

  const goyal = load("goyal", "monthly", (f) => parseGoyal(readXlsx(readFileSync(f))), { ltr: EMPTY_M, corpr: EMPTY_M });
  const aqr = { commodities: load("aqr", "monthly", (f) => parseAqr(readXlsx(readFileSync(f))), EMPTY_M) };
  const shiller = load<ShillerData>("shiller", "monthly", (f) => parseShiller(readXls(readFileSync(f))), { p: EMPTY_M, e: EMPTY_M, cpi: EMPTY_M, notes: [], excluded: { p: [], cpi: [] } });
  const boe = { goldUsdMonthEnd: load("boe", BOE_CODE, (f) => parseBoe(readFileSync(f, "utf8")), EMPTY_M) };

  const yahooM = {} as Record<YahooMonthlyTicker, MonthlySeries>;
  for (const t of YAHOO_MONTHLY) yahooM[t] = load("yahoo", t, (f) => yahooMonthly(json<YahooCacheFile>(f).bars, "adjclose"), EMPTY_M);
  const yahooD = {} as Record<YahooDailyTicker, DailySeries>;
  for (const t of Object.keys(YAHOO_DAILY) as YahooDailyTicker[]) {
    yahooD[t] = load("yahoo", t, (f) => yahooDaily(json<YahooCacheFile>(f).bars, YAHOO_DAILY[t].field), EMPTY_D);
  }

  if (missing.length && !opts.allowMissing) {
    const bySource = new Map<string, string[]>();
    for (const m of missing) {
      const [s, id] = m.split("/");
      bySource.set(s, [...(bySource.get(s) ?? []), id]);
    }
    const parts = [...bySource.entries()].map(([s, ids]) => (ids.length === sourceItems(s as SourceId).length ? `${s} (all)` : `${s}: ${ids.join(", ")}`));
    throw new Error(`regime inputs missing from ${cacheDir}: ${parts.join("; ")}. Run \`node --experimental-strip-types scripts/fetch-regime-inputs.ts\`${bySource.has("fred") || bySource.has("alfred") ? " (FRED and ALFRED need FRED_API_KEY)" : ""}.`);
  }
  return {
    french,
    goyal,
    aqr,
    shiller,
    boe,
    yahoo: { monthly: yahooM, daily: yahooD },
    fred: { monthly: fredMonthlyOut, monthEnd: fredMonthEnd, daily: fredDailyOut },
    alfred,
    manifest,
    missing,
  };
}
