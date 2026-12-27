// Federal Reserve Board sources for the Signals v2 lab (research/v2/PROTOCOL.md
// section 2), licence "Federal Reserve Board: public domain":
//
//   H.10 foreign exchange rates. The release's full-history XML (FED_RELEASES.H10)
//   holds the daily noon buying rates in New York from 1971-01-04, but no
//   discontinued series, so the German mark comes from the H.10 historical
//   pages (dat89_ge.htm through 1989, dat96_ge.htm for 1990-98). fxMonthEnd()
//   gives month-end spot in USD per unit of each P3 currency, EUR spliced from
//   DEM before 1999-01 at the fixed 1.95583 DEM per EUR.
//
//   The Gürkaynak-Sack-Wright (2007) nominal Treasury curve, feds200628.csv:
//   daily Svensson parameters from 1961-06-14. loadGswMonthEnd() gives the
//   month-end parameter sets that lib/v2/panels/curve.ts turns into panel P5
//   and the US 3-month yield that fills the OECD US rate's gaps. P4's US
//   10-year yield is the same file's par yield SVENPY10, read by
//   scripts/v2/sources/rates.ts (amendment A7).
//
// `node --experimental-strip-types scripts/v2/sources/fed.ts` fetches every
// file, sequentially, through fetchToCache (cache .cache/v2/fed/, manifest
// research/v2/manifest.json). Everything else here reads only the cache.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { addMonths, monthDiff, monthRange } from "../../../lib/regime/months.ts";
import type { Month } from "../../../lib/v2/types.ts";
import type { SvenssonParams } from "../../../lib/v2/panels/curve.ts";
import { FED_BOARD, FED_RELEASES, fedXmlSeries, parseCsvRows, sleep, unzip } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, V2_CACHE, type FetchSpec } from "../fetch-common.ts";

export const FED_SOURCE = "fed";
export const FED_LICENCE = "Federal Reserve Board: public domain";

export const H10_SPEC: FetchSpec = { source: FED_SOURCE, name: "h10.zip", url: FED_BOARD + FED_RELEASES.H10.xml, licence: FED_LICENCE };

/** H.10 historical German mark pages (the release XML has no discontinued series): through 1989, and 1990-98. */
export const DEM_SPECS: FetchSpec[] = ["dat89_ge.htm", "dat96_ge.htm"].map((f) => ({
  source: FED_SOURCE,
  name: `h10-hist-${f}`,
  url: `${FED_BOARD}releases/h10/hist/${f}`,
  licence: FED_LICENCE,
}));

export const GSW_SPEC: FetchSpec = {
  source: FED_SOURCE,
  name: "feds200628.csv",
  url: "https://www.federalreserve.gov/data/yield-curve-tables/feds200628.csv",
  licence: FED_LICENCE,
};

export const FED_SPECS: FetchSpec[] = [H10_SPEC, ...DEM_SPECS, GSW_SPEC];

/** Fetch every Fed file into the cache, one at a time with a pause between files. */
export async function fetchFed(specs: FetchSpec[] = FED_SPECS, pauseMs = 3000): Promise<void> {
  for (let i = 0; i < specs.length; i++) {
    if (i > 0) await sleep(pauseMs);
    const r = await fetchToCache(specs[i]);
    console.log(`${specs[i].source}/${specs[i].name}: ${r.buf.length} bytes, sha256 ${r.entry.sha256.slice(0, 12)}, ${fetchNote(r)}`);
  }
}

function cachedOrThrow(spec: FetchSpec, cacheDir: string): Buffer {
  const buf = cached(spec.source, spec.name, cacheDir);
  if (!buf) throw new Error(`${spec.source}/${spec.name} is not in ${cacheDir}; run node --experimental-strip-types scripts/v2/sources/fed.ts first`);
  return buf;
}

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------

/** A dated observation: "YYYY-MM-DD" and the value as published. */
export type DailyObs = [string, number][];

/** Last weekday (Monday to Friday) of month m, "YYYY-MM-DD". */
export function lastWeekday(m: Month): string {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7));
  const d = new Date(Date.UTC(y, mo, 0));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The last complete month of a source whose latest date is `latest`: the
 * month of `latest` when `latest` is on or after that month's last weekday,
 * otherwise the month before (a month still in progress has no month-end).
 * A last weekday that is a holiday leaves its month out until the source
 * covers a later date.
 */
export function lastCompleteMonth(latest: string): Month {
  const m = latest.slice(0, 7);
  return latest >= lastWeekday(m) ? m : addMonths(m, -1);
}

/** The last finite, positive observation in each calendar month (the month's last available business day). */
export function lastInMonth(obs: DailyObs): Map<Month, { date: string; value: number }> {
  const out = new Map<Month, { date: string; value: number }>();
  for (const [date, value] of obs) {
    if (!Number.isFinite(value) || value <= 0) continue;
    const m = date.slice(0, 7);
    const prev = out.get(m);
    if (!prev || date > prev.date) out.set(m, { date, value });
  }
  return out;
}

// ---------------------------------------------------------------------------
// H.10 exchange rates
// ---------------------------------------------------------------------------

export const FX_CURRENCIES = ["AUD", "CAD", "CHF", "DKK", "EUR", "GBP", "JPY", "NOK", "NZD", "SEK"] as const;
export type FxCurrency = (typeof FX_CURRENCIES)[number];

/** H.10 daily (FREQ 9, business day) series per currency. */
export const H10_DAILY: Record<FxCurrency, string> = {
  AUD: "RXI$US_N.B.AL",
  CAD: "RXI_N.B.CA",
  CHF: "RXI_N.B.SZ",
  DKK: "RXI_N.B.DN",
  EUR: "RXI$US_N.B.EU",
  GBP: "RXI$US_N.B.UK",
  JPY: "RXI_N.B.JA",
  NOK: "RXI_N.B.NO",
  NZD: "RXI$US_N.B.NZ",
  SEK: "RXI_N.B.SD",
};

/** Fixed conversion rate of 1998-12-31: 1 EUR = 1.95583 DEM. */
export const DEM_PER_EUR = 1.95583;
/** EUR is the H.10 euro rate from this month on and DEM × DEM_PER_EUR before it. */
export const EURO_START: Month = "1999-01";
/** First month of fxMonthEnd(). */
export const FX_START: Month = "1971-01";

export type H10Quote = "usd-per-unit" | "units-per-usd";

/** Quote direction from the H.10 series name: "RXI$US_…" is USD per unit of the currency, "RXI_…" units of the currency per USD. */
export function h10Quote(code: string): H10Quote {
  if (code.startsWith("RXI$US_")) return "usd-per-unit";
  if (code.startsWith("RXI_")) return "units-per-usd";
  throw new Error(`h10Quote: ${code} is not an H.10 exchange-rate series`);
}

/** A published rate in USD per unit of the foreign currency. */
export function toUsdPerUnit(value: number, quote: H10Quote): number {
  return quote === "usd-per-unit" ? value : 1 / value;
}

async function* chunksOf(buf: Buffer, size: number): AsyncGenerator<Buffer> {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

/**
 * The named daily series from the H.10 release XML zip, as published (dated
 * observations, "ND" dropped). Throws when a series is missing, empty, not
 * business-daily or scaled.
 */
export async function readH10Zip(zip: Buffer, codes: string[], chunkSize = 1 << 20): Promise<Map<string, DailyObs>> {
  const entry = [...unzip(zip).entries()].find(([name]) => /_data\.xml$/i.test(name));
  if (!entry) throw new Error("H.10 XML zip has no *_data.xml file");
  const found = await fedXmlSeries(chunksOf(entry[1], chunkSize), codes);
  const out = new Map<string, DailyObs>();
  for (const code of codes) {
    const s = found.get(code);
    if (!s || !s.obs.length) throw new Error(`H.10 XML lacks ${code}`);
    if (s.freq !== "9") throw new Error(`H.10 ${code}: frequency ${s.freq}, expected 9 (business day)`);
    if (s.unitMult !== 1) throw new Error(`H.10 ${code}: unit multiplier ${s.unitMult}, expected 1`);
    out.set(code, s.obs);
  }
  return out;
}

const MONTH_ABBR: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/**
 * An H.10 historical page (releases/h10/hist/datNN_xx.htm): its table title
 * (e.g. "GERMANY -- SPOT EXCHANGE RATE, DM/US$") and daily rows, dates
 * "4-Jan-71" read as 1971-01-04 (two-digit years 50-99 are 19xx), values as
 * published, "ND" rows dropped.
 */
export function parseH10HistPage(html: string): { title: string; obs: DailyObs } {
  const title = /<table[^>]*summary="([^"]*)"/i.exec(html)?.[1]?.trim() ?? "";
  const obs: DailyObs = [];
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const text = m[1]
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const row = /^(\d{1,2})-\s*([A-Za-z]{3})-\s*(\d{2}) (ND|\d+(?:\.\d+)?)$/.exec(text);
    if (!row) continue;
    if (row[4] === "ND") continue;
    const mo = MONTH_ABBR[row[2].toLowerCase()];
    if (!mo) throw new Error(`parseH10HistPage: bad month in "${text}"`);
    const yy = Number(row[3]);
    const date = `${yy >= 50 ? 1900 + yy : 2000 + yy}-${mo}-${row[1].padStart(2, "0")}`;
    obs.push([date, Number(row[4])]);
  }
  obs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (let i = 1; i < obs.length; i++) if (obs[i][0] === obs[i - 1][0]) throw new Error(`parseH10HistPage: date ${obs[i][0]} twice`);
  return { title, obs };
}

/**
 * EUR month-end spot in USD per EUR: from the euro series from EURO_START on,
 * and before it from the German mark (USD per DEM) × DEM_PER_EUR.
 */
export function spliceEur(eurUsdPerEur: Map<Month, number>, demUsdPerDem: Map<Month, number>): Map<Month, number> {
  const out = new Map<Month, number>();
  for (const [m, v] of demUsdPerDem) if (m < EURO_START) out.set(m, v * DEM_PER_EUR);
  for (const [m, v] of eurUsdPerEur) if (m >= EURO_START) out.set(m, v);
  return out;
}

export type FxMonthEnd = {
  /** FX_START to the last complete month, consecutive. */
  months: Month[];
  /** USD per unit of the currency at the month's last available business day; NaN where the month has none. EUR before EURO_START is DEM × DEM_PER_EUR. */
  spot: Record<FxCurrency, Float64Array>;
  /** The date each spot value was observed ("" where none), for audits. */
  asOf: Record<FxCurrency, string[]>;
  sources: { name: string; url: string; licence: string }[];
};

export const FX_SOURCES: FxMonthEnd["sources"] = [
  { name: "Federal Reserve Board H.10 foreign exchange rates (release XML, daily noon buying rates in New York)", url: H10_SPEC.url, licence: FED_LICENCE },
  ...DEM_SPECS.map((s) => ({ name: `Federal Reserve Board H.10 historical rates, German mark (${s.url.split("/").pop()})`, url: s.url, licence: FED_LICENCE })),
];

/** Month-end spot from the raw files: the H.10 XML zip and the German mark pages (any order). */
export async function fxMonthEndFrom(h10Zip: Buffer, demPages: string[]): Promise<FxMonthEnd> {
  const codes = FX_CURRENCIES.map((c) => H10_DAILY[c]);
  const series = await readH10Zip(h10Zip, codes);

  const dem: DailyObs = [];
  for (const html of demPages) {
    const page = parseH10HistPage(html);
    if (!/GERMANY/i.test(page.title) || !/DM\/US\$/i.test(page.title)) throw new Error(`German mark page has an unexpected title: "${page.title}"`);
    dem.push(...page.obs);
  }
  dem.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (let i = 1; i < dem.length; i++) if (dem[i][0] === dem[i - 1][0]) throw new Error(`German mark pages overlap at ${dem[i][0]}`);
  if (!dem.length) throw new Error("German mark pages hold no observations");

  let latest = "";
  for (const obs of series.values()) for (const [d] of obs) if (d > latest) latest = d;
  const last = lastCompleteMonth(latest);
  const months = monthRange(FX_START, last);

  const monthly = new Map<FxCurrency, Map<Month, { date: string; value: number }>>();
  for (const c of FX_CURRENCIES) {
    const code = H10_DAILY[c];
    const quote = h10Quote(code);
    const daily: DailyObs = series.get(code)!.map(([d, v]) => [d, toUsdPerUnit(v, quote)]);
    monthly.set(c, lastInMonth(daily));
  }
  const demMonthly = lastInMonth(dem.map(([d, v]) => [d, toUsdPerUnit(v, "units-per-usd")]));
  const eurMonthly = monthly.get("EUR")!;
  const eurSpliced = spliceEur(new Map([...eurMonthly].map(([m, x]) => [m, x.value])), new Map([...demMonthly].map(([m, x]) => [m, x.value])));
  const eurDates = new Map<Month, string>();
  for (const [m, x] of demMonthly) if (m < EURO_START) eurDates.set(m, x.date);
  for (const [m, x] of eurMonthly) if (m >= EURO_START) eurDates.set(m, x.date);

  const spot = {} as Record<FxCurrency, Float64Array>;
  const asOf = {} as Record<FxCurrency, string[]>;
  for (const c of FX_CURRENCIES) {
    const v = new Float64Array(months.length).fill(NaN);
    const at = new Array<string>(months.length).fill("");
    months.forEach((m, k) => {
      if (c === "EUR") {
        const x = eurSpliced.get(m);
        if (x !== undefined) {
          v[k] = x;
          at[k] = eurDates.get(m) ?? "";
        }
      } else {
        const x = monthly.get(c)!.get(m);
        if (x) {
          v[k] = x.value;
          at[k] = x.date;
        }
      }
    });
    spot[c] = v;
    asOf[c] = at;
  }
  return { months, spot, asOf, sources: FX_SOURCES };
}

/** Month-end spot per P3 currency (USD per unit), from the cache only. */
export async function fxMonthEnd(opts: { cacheDir?: string } = {}): Promise<FxMonthEnd> {
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const zip = cachedOrThrow(H10_SPEC, cacheDir);
  const pages = DEM_SPECS.map((s) => cachedOrThrow(s, cacheDir).toString("latin1"));
  return fxMonthEndFrom(zip, pages);
}

// ---------------------------------------------------------------------------
// Gürkaynak-Sack-Wright nominal yield curve
// ---------------------------------------------------------------------------

/** Longest maturity GSW publishes (SVENY30). */
export const GSW_MAX_MATURITY = 30;

export type GswDay = {
  date: string;
  /** Svensson parameters as published: betas in percent, taus in years; beta3 = 0 and tau2 = NaN where GSW fit Nelson-Siegel (TAU2 published as -999.99). */
  params: SvenssonParams;
  /** Longest maturity k (years) with SVENY01..SVENYk all published that day; 0 when none. GSW only publishes yields where its fit covers the maturity. */
  maxMaturity: number;
  /** The published zero yields SVENY01..SVENY{maxMaturity}, percent (for checking the parameters). */
  sveny: number[];
};

function num(s: string | undefined): number {
  if (s === undefined) return NaN;
  const t = s.trim();
  if (t === "" || t.toUpperCase() === "NA") return NaN;
  return Number(t);
}

/**
 * Parse feds200628.csv: skip the notes above the "Date,…" header, keep each
 * day with finite BETA0, BETA1, BETA2 and TAU1 > 0. Also returns the latest
 * date in the file (any row, published or not), which dates the file.
 */
export function parseGswCsv(text: string): { days: GswDay[]; latest: string } {
  const rows = parseCsvRows(text);
  const hi = rows.findIndex((r) => r[0]?.trim() === "Date");
  if (hi < 0) throw new Error("GSW csv: no Date header row");
  const header = rows[hi].map((c) => c.trim());
  const col = (name: string): number => {
    const j = header.indexOf(name);
    if (j < 0) throw new Error(`GSW csv: no ${name} column`);
    return j;
  };
  const jb = ["BETA0", "BETA1", "BETA2", "BETA3", "TAU1", "TAU2"].map(col);
  const jy = Array.from({ length: GSW_MAX_MATURITY }, (_, k) => col(`SVENY${String(k + 1).padStart(2, "0")}`));
  const days: GswDay[] = [];
  let latest = "";
  for (const r of rows.slice(hi + 1)) {
    const date = r[0]?.trim() ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (date > latest) latest = date;
    const [b0, b1, b2, b3raw, t1, t2raw] = jb.map((j) => num(r[j]));
    if (![b0, b1, b2, t1].every(Number.isFinite) || t1 <= 0) continue;
    let b3 = b3raw;
    let t2 = t2raw;
    if (!(Number.isFinite(t2) && t2 > 0)) {
      // Nelson-Siegel days: GSW publishes BETA3 = 0 and TAU2 = -999.99.
      if (Number.isFinite(b3) && b3 !== 0) throw new Error(`GSW csv ${date}: BETA3 ${b3} without a valid TAU2`);
      b3 = 0;
      t2 = NaN;
    } else if (!Number.isFinite(b3)) throw new Error(`GSW csv ${date}: TAU2 without BETA3`);
    const sveny: number[] = [];
    while (sveny.length < GSW_MAX_MATURITY) {
      const y = num(r[jy[sveny.length]]);
      if (!Number.isFinite(y)) break;
      sveny.push(y);
    }
    days.push({ date, params: { beta0: b0, beta1: b1, beta2: b2, beta3: b3, tau1: t1, tau2: t2 }, maxMaturity: sveny.length, sveny });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (let i = 1; i < days.length; i++) if (days[i].date === days[i - 1].date) throw new Error(`GSW csv: date ${days[i].date} twice`);
  return { days, latest };
}

export type GswMonthEnd = {
  /** First month with a published day to the last complete month, consecutive. */
  months: Month[];
  /** The month's last published day (params and at least SVENY01), or null when the month has none. */
  days: (GswDay | null)[];
};

/** Month-end parameter sets: the last day in each month with a published curve (maxMaturity ≥ 1). */
export function gswMonthEnd(parsed: { days: GswDay[]; latest: string }): GswMonthEnd {
  const byMonth = new Map<Month, GswDay>();
  for (const d of parsed.days) {
    if (d.maxMaturity < 1) continue;
    const m = d.date.slice(0, 7);
    const prev = byMonth.get(m);
    if (!prev || d.date > prev.date) byMonth.set(m, d);
  }
  if (!byMonth.size) return { months: [], days: [] };
  const first = [...byMonth.keys()].sort()[0];
  const last = lastCompleteMonth(parsed.latest);
  if (monthDiff(first, last) < 0) return { months: [], days: [] };
  const months = monthRange(first, last);
  return { months, days: months.map((m) => byMonth.get(m) ?? null) };
}

export const GSW_SOURCE = {
  name: "Federal Reserve Board, Gürkaynak-Sack-Wright nominal Treasury yield curve (feds200628.csv)",
  url: GSW_SPEC.url,
  licence: FED_LICENCE,
};

/** GSW month-end parameter sets, from the cache only. */
export function loadGswMonthEnd(opts: { cacheDir?: string } = {}): GswMonthEnd {
  const buf = cachedOrThrow(GSW_SPEC, opts.cacheDir ?? V2_CACHE);
  return gswMonthEnd(parseGswCsv(buf.toString("utf8")));
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  fetchFed().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
