// Short rates and 10-year government bond yields for the Signals v2 lab
// (research/v2/PROTOCOL.md section 2: P3 carry and P4 bonds), for US, DE, GB,
// CA, JP, AU, CH, NZ, NO, SE and DK. Everything is returned in decimal annual
// rates on a consecutive monthly calendar, NaN where a month has no value.
// P4 is US, DE, GB, JP, AU and CH (amendment A6: Canada left P4, see below).
//
// Short rates (shortRates): the OECD's "Financial market" dataflow
// (OECD.SDD.STES DSD_STES@DF_FINMARK 4.0, measure IR3TIB: 3-month interbank or
// T-bill rates, monthly; treated as monthly averages, the OECD's usual
// convention for this measure, not checked against its metadata here). DE is
// the German rate before 1999-01 and the euro area's (EA20) from 1999-01. Where
// the OECD has no value (as fetched 2026-12: JP before 2002-04, CH before
// 1999-07, GB before 1986-01 and after 2026-02) a central-bank series fills in,
// and every month records which source it came from (`segments`):
//   GB: Bank of England 3-month Treasury bill discount rate (IUMAAJNB, monthly
//       average, 1975-2017), converted to a money-market yield (amendment A8,
//       tbillMoneyMarketYield: y = d / (1 − d·91/365), the 91-day bill on the
//       sterling 365-day basis), then SONIA (IUMASOIA, monthly average);
//   JP: Bank of Japan uncollateralized 3-month call rate (STRACLUC3M, monthly
//       average, from 1989-01), then the collateralized overnight call rate
//       (STRACLCOON, monthly average, from 1960-01);
//   CH: from CH_SHORT_FROM (1992-01), the Swiss National Bank's 3-month Swiss
//       government money-market rate (zimoma EG3M, money-market debt register
//       claims of the Confederation), then OECD CHE wherever it has a value
//       (amendment A14). Only EG3M is requested from zimoma: the table's 3-month
//       CHF LIBOR (3M0, ICE/BBA data the SNB carries from an outside source,
//       whose reuse rights the SNB terms leave to the user) is neither fetched
//       nor read, so CH's short rate, CHF in P3 and CH's returns in P4 start in
//       1992. The OECD CHE rate that follows from 1999-07 is itself 3-month
//       CHF LIBOR to March 2022 and SAR3M after, in the OECD's notes (A32).
// `{ oecdOnly: true }` returns the OECD series alone. Every switch of source
// is measured (`splices`, amendment A8): the two sources' levels compared over
// every month both publish from 1964-01, as mean, mean absolute and maximum
// absolute difference in percentage points. These are levels of inputs, not
// statistics of any return.
//
// 10-year yields (longYieldsMonthEnd) are MONTH-END values (averaged yields
// would put fake momentum into returns):
//   US  Fed Board GSW 10-year par yield SVENPY10 (coupon-equivalent, i.e.
//       semiannual, as GSW's notes state; daily → last business day). P4 uses
//       this par yield (amendment A7), not the GSW 10-year zero;
//   DE  Bundesbank par yield from the Svensson curve, annual coupons
//       (BBSIS.M.I.ZAR…R10XX; the monthly series is the month-end one: it
//       equals the daily series' last value in every month both cover);
//   GB  Bank of England end-month 10-year nominal zero-coupon yield (IUMMNZC,
//       from 1982-01; the par yield IUMMNPY starts only 1993-12, see GB_LONG),
//       continuously compounded as the BoE publishes it ("The yields (spot and
//       forward) are continuously compounded and quoted on an annual basis",
//       BoE yield-curve notes, checked 2026-12-22); returned as published
//       (compounding "continuous"), and P4 converts it to an annual-effective
//       yield, expm1(y), before its par-bond return and its carry and yield
//       inputs (amendment A13, lib/v2/panels/index.ts);
//   JP  Ministry of Finance constant-maturity JGB yield (daily, from 1986-07);
//   AU  RBA F2: last business day of the month before 1995-01 (the monthly
//       table averages daily yields from 1995), daily month-end from 1995-01
//       (the daily data start 1995-01-03, so no month has both month-end
//       figures and this splice's gap cannot be measured, amendment A8);
//   CH  SNB spot (zero-coupon) rate for Confederation bonds (rendoblim, which
//       equals the daily cube's last value in every month); the SNB pages
//       checked 2026-12-22 do not state its compounding; used as published.
//       The SNB stopped updating this table after 2025-07;
//   CA, NZ, NO, SE, DK  OECD long-term rates (IRLT), monthly averages only:
//       averageOnly is true and they are not P4 members. Canada's month-end
//       10-year yield (Bank of Canada Valet BD.CDN.10YR.DQ.YLD) is CanDeal data,
//       whose terms forbid reuse; it is no longer fetched or read (amendment A6).
// Each yield carries its compounding as far as it is known here (`compounding`:
// "semiannual" US, "annual" DE, "continuous" GB's zero; "unknown" where the
// source's notes checked do not state it or were not checked: JP, AU, CH, GB's
// par yield and the OECD averages).
// A month built from daily data takes the month's last observation, is NaN
// when that observation is more than MONTH_END_TOLERANCE_DAYS before the
// month's last day (listed in `dropped`), and the latest month counts only once
// the source covers its last weekday.
//
// `node --experimental-strip-types scripts/v2/sources/rates.ts` fetches every
// file, sequentially, through fetchToCache, then prints shapes (member counts,
// first and last months, NaN counts; no values). shortRates() and
// longYieldsMonthEnd() fetch then read; the *Cached loaders read the cache only.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { addMonths, lastDay, monthDiff, monthRange } from "../../../lib/regime/months.ts";
import { TIME_HOLDOUT_BEFORE } from "../../../lib/v2/quarantine.ts";
import type { Month } from "../../../lib/v2/types.ts";
import { parseCsv, parseCsvRows, readXls, sleep, type Cell } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, V2_CACHE, type FetchSpec } from "../fetch-common.ts";

export const COUNTRIES = ["US", "DE", "GB", "CA", "JP", "AU", "CH", "NZ", "NO", "SE", "DK"] as const;
export type Country = (typeof COUNTRIES)[number];
/** Panel P4's members (protocol section 2 as amended by A6: Canada left P4). */
export const P4_COUNTRIES: readonly Country[] = ["US", "DE", "GB", "JP", "AU", "CH"];

/** Euro-area short rate from this month on (DE before it). */
export const EURO_SHORT_FROM: Month = "1999-01";
/** RBA monthly F2 figures are last-business-day values before this month and averages of daily yields from it. */
export const RBA_DAILY_FROM: Month = "1995-01";
/** A month whose last daily observation is more than this many days before its last day has no month-end value. */
export const MONTH_END_TOLERANCE_DAYS = 7;
/** GB long yield: "zero" (IUMMNZC, from 1982-01) or "par" (IUMMNPY, from 1993-12). */
export const GB_LONG: "zero" | "par" = "zero";
/** CH's short rate starts here, with the SNB's EG3M (amendment A14: the SNB's CHF LIBOR column is not used; the OECD rate that follows from 1999-07 is CHF LIBOR to March 2022, A32). */
export const CH_SHORT_FROM: Month = "1992-01";
/** The one zimoma series read (amendment A14); the table's CHF LIBOR series (3M0) is neither requested nor read. */
export const SNB_EG3M = "EG3M";

// ---------------------------------------------------------------------------
// Sources and licences (as found on each publisher's site, 2026-12-22)
// ---------------------------------------------------------------------------

export const LICENCES = {
  oecd: "CC BY 4.0 (OECD terms and conditions)",
  fed: "Federal Reserve Board: public domain",
  bundesbank:
    "Deutsche Bundesbank Terms of Use, 'Terms of use regarding the reuse of ESCB statistics' (checked 2026-12-22): publicly available ESCB statistics may be reused free of charge, for commercial or non-commercial use, on condition that the source is quoted and the statistics (including metadata) are not modified; third-party data need the originator's prior permission; used for derived statistics only (the series is not republished), credited 'Source: Deutsche Bundesbank'",
  boe: "UK Open Government Licence v3.0 (Bank of England database terms)",
  boeSonia:
    "UK Open Government Licence v3.0 (Bank of England database terms); SONIA data licensed under the Open Government Licence v3.0 and copyright the Governor and Company of the Bank of England",
  mof: "Public Data License 1.0 (PDL 1.0, CC BY 4.0 compatible)",
  rba: "CC BY 4.0 (RBA copyright notice), third-party material excepted",
  snb: "SNB terms: non-commercial use with reference to the source",
  snbMoney:
    "SNB terms: non-commercial use with reference to the source; only the EG3M series (3-month Swiss government money-market rate) is requested and used; CHF LIBOR (3M0 in the same table, outside-source data from ICE Benchmark Administration, BBA before 2014, whose reuse rights the SNB terms leave to the user) is not used (amendment A14)",
  boj: "Bank of Japan copyright notice: reproduction with credit to the Bank of Japan; commercial use needs permission",
} as const;

const OECD_AREAS: Record<Country, string> = { US: "USA", DE: "DEU", GB: "GBR", CA: "CAN", JP: "JPN", AU: "AUS", CH: "CHE", NZ: "NZL", NO: "NOR", SE: "SWE", DK: "DNK" };
/** Bank of England database CSV for series codes (the database refuses start dates before 1963). */
const boeUrl = (codes: string) =>
  `https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/1963&Dateto=now&SeriesCodes=${codes}&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N`;

export const SPECS = {
  oecd: {
    source: "oecd",
    name: "finmark-ir3tib-irlt.csv",
    url: "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,4.0/USA+DEU+EA20+GBR+CAN+JPN+AUS+CHE+NZL+NOR+SWE+DNK.M.IR3TIB+IRLT.PA.....?dimensionAtObservation=AllDimensions&format=csvfile",
    licence: LICENCES.oecd,
  },
  gsw: { source: "fed", name: "feds200628.csv", url: "https://www.federalreserve.gov/data/yield-curve-tables/feds200628.csv", licence: LICENCES.fed },
  bundesbank: {
    source: "bundesbank",
    name: "bbsis-10y-monthly.csv",
    url: "https://api.statistiken.bundesbank.de/rest/data/BBSIS/M.I.ZAR+ZST.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A?format=sdmx_csv&lang=en",
    licence: LICENCES.bundesbank,
  },
  boeGilt: { source: "boe", name: "gilt-10y-month-end.csv", url: boeUrl("IUMMNPY,IUMMNZC"), licence: LICENCES.boe },
  boeTbill: { source: "boe", name: "tbill-3m-monthly-average.csv", url: boeUrl("IUMAAJNB"), licence: LICENCES.boe },
  boeSonia: { source: "boe", name: "sonia-monthly-average.csv", url: boeUrl("IUMASOIA"), licence: LICENCES.boeSonia },
  mofAll: { source: "mof-jp", name: "jgbcme_all.csv", url: "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv", licence: LICENCES.mof },
  mofCurrent: { source: "mof-jp", name: "jgbcme.csv", url: "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv", licence: LICENCES.mof },
  rbaMonthlyHist: { source: "rba", name: "f02histhist.xls", url: "https://www.rba.gov.au/statistics/tables/xls-hist/f02histhist.xls", licence: LICENCES.rba },
  rbaDailyHist: { source: "rba", name: "f02dhist.xls", url: "https://www.rba.gov.au/statistics/tables/xls-hist/f02dhist.xls", licence: LICENCES.rba },
  rbaDaily: { source: "rba", name: "f2-data.csv", url: "https://www.rba.gov.au/statistics/tables/csv/f2-data.csv", licence: LICENCES.rba },
  snbLong: { source: "snb", name: "rendoblim-10y.csv", url: "https://data.snb.ch/api/cube/rendoblim/data/csv/en?dimSel=D0(10J)&fromDate=1900-01", licence: LICENCES.snb },
  snbMoney: { source: "snb", name: "zimoma-3m.csv", url: "https://data.snb.ch/api/cube/zimoma/data/csv/en?dimSel=D0(EG3M)&fromDate=1900-01", licence: LICENCES.snbMoney },
  boj: {
    source: "boj",
    name: "fm02-call-rates.json",
    url: "https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en&db=FM02&code=STRACLUC3M,STRACLCOON&startDate=196001",
    licence: LICENCES.boj,
  },
} satisfies Record<string, FetchSpec>;
export type SpecKey = keyof typeof SPECS;

export const SHORT_SPECS: SpecKey[] = ["oecd", "boeTbill", "boeSonia", "boj", "snbMoney"];
export const LONG_SPECS: SpecKey[] = ["oecd", "gsw", "bundesbank", "boeGilt", "mofAll", "mofCurrent", "rbaMonthlyHist", "rbaDailyHist", "rbaDaily", "snbLong"];

/** Fetch files into the cache, one at a time with a pause between files. */
export async function fetchRates(keys: SpecKey[] = [...new Set<SpecKey>([...SHORT_SPECS, ...LONG_SPECS])], pauseMs = 3000): Promise<void> {
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) await sleep(pauseMs);
    const spec = SPECS[keys[i]];
    const r = await fetchToCache(spec);
    console.log(`${spec.source}/${spec.name}: ${r.buf.length} bytes, sha256 ${r.entry.sha256.slice(0, 12)}, ${fetchNote(r)}`);
  }
}

function cachedOrThrow(key: SpecKey, cacheDir: string): Buffer {
  const spec = SPECS[key];
  const buf = cached(spec.source, spec.name, cacheDir);
  if (!buf) throw new Error(`${spec.source}/${spec.name} is not in ${cacheDir}; run node --experimental-strip-types scripts/v2/sources/rates.ts first`);
  return buf;
}

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------

/** A dated observation: "YYYY-MM-DD" and the value as published (percent). */
export type DailyObs = [string, number][];

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

function isoDate(y: string, m: string, d: string): string {
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/** "31 Jan 1982" (BoE) or "31-Jan-1982" (RBA) → "1982-01-31"; null otherwise. */
export function dayMonthNameYear(s: string): string | null {
  const m = /^(\d{1,2})[ -]([A-Za-z]{3})[ -](\d{4})$/.exec(s.trim());
  const mm = m ? MONTHS[m[2].toLowerCase()] : undefined;
  return m && mm ? isoDate(m[3], mm, m[1]) : null;
}

/** Excel serial date (1900 system) → "YYYY-MM-DD". */
export function excelDate(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000).toISOString().slice(0, 10);
}

/** Last weekday (Monday to Friday) of month m, "YYYY-MM-DD". */
export function lastWeekday(m: Month): string {
  const d = new Date(`${lastDay(m)}T00:00:00Z`);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function num(s: string | undefined): number {
  const t = (s ?? "").trim();
  if (t === "" || t === "-" || t === "." || t.toUpperCase() === "NA") return NaN;
  return Number(t);
}

/**
 * Month-end values from daily observations: each month's last finite
 * observation (negative yields allowed). A month whose last observation is
 * more than `toleranceDays` before its last day is dropped (a gap in the
 * source, not a month-end). The latest month counts only when the source
 * covers its last weekday (a month in progress has no month-end).
 */
export function monthEndFromDaily(obs: DailyObs, toleranceDays = MONTH_END_TOLERANCE_DAYS): { values: Map<Month, number>; dropped: Month[] } {
  const last = new Map<Month, [string, number]>();
  let latest = "";
  for (const [date, value] of obs) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`monthEndFromDaily: bad date ${date}`);
    if (date > latest) latest = date;
    if (!Number.isFinite(value)) continue;
    const m = date.slice(0, 7);
    const prev = last.get(m);
    if (!prev || date > prev[0]) last.set(m, [date, value]);
  }
  const values = new Map<Month, number>();
  const dropped: Month[] = [];
  const latestMonth = latest.slice(0, 7);
  for (const m of [...last.keys()].sort()) {
    const [date, value] = last.get(m)!;
    if (m === latestMonth && latest < lastWeekday(m)) continue;
    const gapDays = (Date.parse(`${lastDay(m)}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000;
    if (gapDays > toleranceDays) dropped.push(m);
    else values.set(m, value);
  }
  return { values, dropped };
}

/** A month → value map as a consecutive calendar from its first to its last month, NaN in gaps, scaled (percent → decimal by default). */
export function toCalendar(values: Map<Month, number>, scale = 0.01): { months: Month[]; values: Float64Array } {
  const keys = [...values.keys()].filter((m) => Number.isFinite(values.get(m))).sort();
  if (!keys.length) return { months: [], values: new Float64Array(0) };
  const months = monthRange(keys[0], keys[keys.length - 1]);
  return { months, values: Float64Array.from(months, (m) => (values.has(m) ? values.get(m)! * scale : NaN)) };
}

/** A run of consecutive months taken from one source. */
export type Segment = { from: Month; to: Month; source: string };

/** Per month, the first layer with a finite value; and the runs of months each layer supplied. */
export function spliceByPriority(layers: { source: string; values: Map<Month, number> }[]): { values: Map<Month, number>; segments: Segment[] } {
  const all = new Set<Month>();
  for (const l of layers) for (const [m, v] of l.values) if (Number.isFinite(v)) all.add(m);
  const values = new Map<Month, number>();
  const segments: Segment[] = [];
  for (const m of [...all].sort()) {
    const l = layers.find((x) => Number.isFinite(x.values.get(m)));
    if (!l) continue;
    values.set(m, l.values.get(m)!);
    const s = segments[segments.length - 1];
    if (s && s.source === l.source && monthDiff(s.to, m) === 1) s.to = m;
    else segments.push({ from: m, to: m, source: l.source });
  }
  return { values, segments };
}

function between(values: Map<Month, number>, from: Month | null, to: Month | null): Map<Month, number> {
  return new Map([...values].filter(([m]) => (from === null || m >= from) && (to === null || m <= to)));
}

// ---------------------------------------------------------------------------
// Parsers (pure; each publisher's format)
// ---------------------------------------------------------------------------

/** OECD SDMX csvfile: area → measure → month → percent. Monthly, per-annum rows only. */
export function parseOecdCsv(text: string): Map<string, Map<string, Map<Month, number>>> {
  const out = new Map<string, Map<string, Map<Month, number>>>();
  const rows = parseCsv(text);
  if (rows.length && !("REF_AREA" in rows[0] && "TIME_PERIOD" in rows[0] && "OBS_VALUE" in rows[0])) throw new Error("OECD csv: missing REF_AREA/TIME_PERIOD/OBS_VALUE columns");
  for (const r of rows) {
    if (r.FREQ !== "M" || (r.UNIT_MEASURE && r.UNIT_MEASURE !== "PA") || !/^\d{4}-\d{2}$/.test(r.TIME_PERIOD)) continue;
    const v = num(r.OBS_VALUE);
    if (!Number.isFinite(v)) continue;
    if (Number(r.UNIT_MULT || 0) !== 0) throw new Error(`OECD csv: unexpected UNIT_MULT ${r.UNIT_MULT}`);
    if (!out.has(r.REF_AREA)) out.set(r.REF_AREA, new Map());
    const area = out.get(r.REF_AREA)!;
    if (!area.has(r.MEASURE)) area.set(r.MEASURE, new Map());
    area.get(r.MEASURE)!.set(r.TIME_PERIOD, v);
  }
  return out;
}

/** One column of feds200628.csv (default SVENPY10, the 10-year par yield) as daily observations; the notes above the "Date" header are skipped. */
export function parseGswColumn(text: string, column = "SVENPY10"): DailyObs {
  const rows = parseCsvRows(text);
  const hi = rows.findIndex((r) => r[0]?.trim() === "Date");
  if (hi < 0) throw new Error("GSW csv: no Date header row");
  const j = rows[hi].findIndex((c) => c.trim() === column);
  if (j < 0) throw new Error(`GSW csv: no ${column} column`);
  const out: DailyObs = [];
  for (const r of rows.slice(hi + 1)) {
    const date = r[0]?.trim() ?? "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) out.push([date, num(r[j])]);
  }
  return out;
}

/** Bundesbank SDMX-CSV: the observations of one BBK_SEIS_ITEM ("ZAR" par, "ZST" zero), by TIME_PERIOD; "." is no value. */
export function parseBundesbankCsv(text: string, item: string): Map<string, number> {
  const rows = parseCsv(text);
  if (rows.length && !("BBK_SEIS_ITEM" in rows[0] && "TIME_PERIOD" in rows[0] && "OBS_VALUE" in rows[0])) throw new Error("Bundesbank csv: missing BBK_SEIS_ITEM/TIME_PERIOD/OBS_VALUE columns");
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.BBK_SEIS_ITEM !== item) continue;
    if (r.BBK_UNIT_MULT && Number(r.BBK_UNIT_MULT) !== 0) throw new Error(`Bundesbank csv: unexpected unit multiplier ${r.BBK_UNIT_MULT}`);
    const v = num(r.OBS_VALUE);
    if (Number.isFinite(v)) out.set(r.TIME_PERIOD, v);
  }
  return out;
}

/** Bank of England database CSV ("DATE,CODE,…" / "31 Jan 1982,…"): one series as dated observations. */
export function parseBoeCsv(text: string, code: string): DailyObs {
  const rows = parseCsvRows(text);
  const hi = rows.findIndex((r) => r[0]?.trim().toUpperCase() === "DATE");
  if (hi < 0) throw new Error(`BoE csv: no DATE header (got ${JSON.stringify((rows[0] ?? []).slice(0, 2))})`);
  const j = rows[hi].findIndex((c) => c.trim() === code);
  if (j < 0) throw new Error(`BoE csv: no ${code} column`);
  const out: DailyObs = [];
  for (const r of rows.slice(hi + 1)) {
    const date = dayMonthNameYear(r[0] ?? "");
    if (date) out.push([date, num(r[j])]);
  }
  return out;
}

/** Japan MOF JGB interest-rate CSV ("Date,1Y,…,10Y,…" / "1974/9/24,…", "-" where none): one tenor as daily observations. */
export function parseMofCsv(text: string, tenor = "10Y"): DailyObs {
  const rows = parseCsvRows(text);
  const hi = rows.findIndex((r) => r[0]?.trim() === "Date");
  if (hi < 0) throw new Error("MOF csv: no Date header row");
  const j = rows[hi].findIndex((c) => c.trim() === tenor);
  if (j < 0) throw new Error(`MOF csv: no ${tenor} column`);
  const out: DailyObs = [];
  for (const r of rows.slice(hi + 1)) {
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(r[0]?.trim() ?? "");
    if (m) out.push([isoDate(m[1], m[2], m[3]), num(r[j])]);
  }
  return out;
}

/** RBA statistical-table CSV (title rows, "Series ID,…", then "20-May-2013,…"): one series by its ID. */
export function parseRbaCsv(text: string, seriesId: string): DailyObs {
  const rows = parseCsvRows(text);
  const hi = rows.findIndex((r) => r[0]?.trim() === "Series ID");
  if (hi < 0) throw new Error("RBA csv: no Series ID row");
  const j = rows[hi].findIndex((c) => c.trim() === seriesId);
  if (j < 0) throw new Error(`RBA csv: no ${seriesId} column`);
  const out: DailyObs = [];
  for (const r of rows.slice(hi + 1)) {
    const date = dayMonthNameYear(r[0] ?? "");
    if (date) out.push([date, num(r[j])]);
  }
  return out;
}

/** RBA historical workbook rows (readXls output: a "Mnemonic" row, then Excel-serial dates in column 0): one series by its mnemonic. */
export function parseRbaRows(rows: Cell[][], mnemonic: string): DailyObs {
  const hi = rows.findIndex((r) => String(r?.[0] ?? "").trim() === "Mnemonic");
  if (hi < 0) throw new Error("RBA workbook: no Mnemonic row");
  const j = rows[hi].findIndex((c) => String(c ?? "").trim() === mnemonic);
  if (j < 0) throw new Error(`RBA workbook: no ${mnemonic} column`);
  const out: DailyObs = [];
  for (const r of rows.slice(hi + 1)) {
    const d = r?.[0];
    if (typeof d !== "number" || !Number.isFinite(d)) continue;
    const v = r[j];
    out.push([excelDate(d), typeof v === "number" ? v : num(v == null ? "" : String(v))]);
  }
  return out;
}

/** SNB data-portal CSV (semicolon-separated, quoted, "Date";"D0";"Value"): dimension item → [date or month, value]. */
export function parseSnbCsv(text: string): Map<string, [string, number][]> {
  const out = new Map<string, [string, number][]>();
  let header = false;
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const cells = line.split(";").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
    if (!header) {
      header = cells[0] === "Date" && cells[cells.length - 1] === "Value";
      continue;
    }
    if (cells.length < 3 || !/^\d{4}-\d{2}(-\d{2})?$/.test(cells[0])) continue;
    const item = cells.slice(1, -1).join("|");
    if (!out.has(item)) out.set(item, []);
    out.get(item)!.push([cells[0], num(cells[cells.length - 1])]);
  }
  if (!header) throw new Error('SNB csv: no "Date";…;"Value" header');
  return out;
}

/** Bank of Japan time-series API JSON (getDataCode): series code → month → value. */
export function parseBojJson(text: string): Map<string, Map<Month, number>> {
  const json = JSON.parse(text) as {
    STATUS?: number;
    MESSAGE?: string;
    NEXTPOSITION?: unknown;
    RESULTSET?: { SERIES_CODE?: string; FREQUENCY?: string; VALUES?: { SURVEY_DATES?: (number | string)[]; VALUES?: (number | null)[] } }[];
  };
  if (json.STATUS !== 200) throw new Error(`BoJ json: status ${json.STATUS} ${json.MESSAGE ?? ""}`);
  if (json.NEXTPOSITION != null && json.NEXTPOSITION !== "") throw new Error("BoJ json: response continues past this page (NEXTPOSITION set)");
  const out = new Map<string, Map<Month, number>>();
  for (const rs of json.RESULTSET ?? []) {
    if (!rs.SERIES_CODE || rs.FREQUENCY !== "MONTHLY") continue;
    const map = new Map<Month, number>();
    const dates = rs.VALUES?.SURVEY_DATES ?? [];
    dates.forEach((d, i) => {
      const s = String(d);
      const v = rs.VALUES?.VALUES?.[i];
      if (/^\d{6}$/.test(s) && typeof v === "number" && Number.isFinite(v)) map.set(`${s.slice(0, 4)}-${s.slice(4, 6)}`, v);
    });
    out.set(rs.SERIES_CODE, map);
  }
  return out;
}

function monthly(obs: [string, number][]): Map<Month, number> {
  const out = new Map<Month, number>();
  for (const [d, v] of obs) if (Number.isFinite(v)) out.set(d.slice(0, 7), v);
  return out;
}

// ---------------------------------------------------------------------------
// Short rates
// ---------------------------------------------------------------------------

export type ShortRate = {
  months: Month[];
  /** Decimal annual rate, NaN where no source has the month. */
  rate: Float64Array;
  /** Which source each run of months came from. */
  segments: Segment[];
  /** The measured gap at every switch of source (amendment A8); empty when one source supplies every month. */
  splices: SpliceGap[];
};

/**
 * A switch of source inside a spliced rate and the gap between the two sources
 * over the months both publish, from SPLICE_GAP_FROM. Levels of rates only
 * (inputs, not statistics of returns), in percentage points.
 */
export type SpliceGap = {
  /** The source used before the first switch, and the one used after it. */
  before: string;
  after: string;
  /** First month taken from `after` at the first switch. */
  at: Month;
  /** Times the rate switches between these two sources (a filler can plug several gaps). */
  switches: number;
  /** Months both sources publish from SPLICE_GAP_FROM, and the first and last of them (null when they never overlap). */
  overlap: number;
  overlapFrom: Month | null;
  overlapTo: Month | null;
  /** Mean of (before − after), mean and maximum of |before − after|, percentage points; NaN without an overlap. */
  meanDiff: number;
  meanAbsDiff: number;
  maxAbsDiff: number;
};

/** Splice gaps are measured from this month on (the time holdout's end: nothing earlier is compared). */
export const SPLICE_GAP_FROM: Month = TIME_HOLDOUT_BEFORE;

/**
 * The gap between two sources of one rate over the months both publish from
 * `from` (values in percent, so differences are percentage points).
 */
export function measureGap(before: ReadonlyMap<Month, number>, after: ReadonlyMap<Month, number>, from: Month = SPLICE_GAP_FROM): Pick<SpliceGap, "overlap" | "overlapFrom" | "overlapTo" | "meanDiff" | "meanAbsDiff" | "maxAbsDiff"> {
  let n = 0;
  let sum = 0;
  let sumAbs = 0;
  let maxAbs = 0;
  let a: Month | null = null;
  let b: Month | null = null;
  for (const m of [...before.keys()].sort()) {
    if (m < from) continue;
    const x = before.get(m)!;
    const y = after.get(m);
    if (!Number.isFinite(x) || y === undefined || !Number.isFinite(y)) continue;
    const d = x - y;
    n++;
    sum += d;
    sumAbs += Math.abs(d);
    maxAbs = Math.max(maxAbs, Math.abs(d));
    if (a === null) a = m;
    b = m;
  }
  return { overlap: n, overlapFrom: a, overlapTo: b, meanDiff: n ? sum / n : NaN, meanAbsDiff: n ? sumAbs / n : NaN, maxAbsDiff: n ? maxAbs : NaN };
}

/**
 * Every switch of source in a spliced rate, once per pair of sources (in the
 * order first met), with the gap between the two sources measured on their
 * full series (`full`, by source; the layer values when absent), not only on
 * the months each supplied.
 */
export function spliceGaps(segments: readonly Segment[], full: ReadonlyMap<string, ReadonlyMap<Month, number>>, from: Month = SPLICE_GAP_FROM): SpliceGap[] {
  const out: SpliceGap[] = [];
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1].source;
    const next = segments[i].source;
    if (prev === next) continue;
    const have = out.find((g) => (g.before === prev && g.after === next) || (g.before === next && g.after === prev));
    if (have) {
      have.switches++;
      continue;
    }
    const a = full.get(prev);
    const b = full.get(next);
    if (!a || !b) throw new Error(`spliceGaps: no series for ${a ? next : prev}`);
    out.push({ before: prev, after: next, at: segments[i].from, switches: 1, ...measureGap(a, b, from) });
  }
  return out;
}

/** Days to maturity of the Bank of England 3-month Treasury bill, and the sterling money-market day basis. */
export const TBILL_DAYS = 91;
export const STERLING_DAY_BASIS = 365;

/**
 * A Treasury bill discount rate d as a money-market (simple, ACT/365) yield:
 * y = d / (1 − d·n/365), n = 91 days. The bill costs 1 − d·n/365 per unit of
 * face and pays 1, so the yield on the money paid is d·(n/365)/(1 − d·n/365) over
 * n days, annualised on the same 365-day basis as sterling deposit rates. In
 * and out in percent per annum.
 */
export function tbillMoneyMarketYield(discountPct: number, days = TBILL_DAYS, basis = STERLING_DAY_BASIS): number {
  const d = discountPct / 100;
  const price = 1 - (d * days) / basis;
  return price > 0 ? (100 * d) / price : NaN;
}

function mapValues(m: ReadonlyMap<Month, number>, f: (v: number) => number): Map<Month, number> {
  return new Map([...m].map(([k, v]) => [k, f(v)]));
}

/** Parsed inputs for the short rates (percent). */
export type ShortInputs = {
  oecd: Map<string, Map<string, Map<Month, number>>>;
  /** The BoE 3-month Treasury bill discount rate as published (assembleShortRates converts it to a yield). */
  boeTbill: Map<Month, number>;
  boeSonia: Map<Month, number>;
  boj: Map<string, Map<Month, number>>;
  /** The SNB's EG3M only (amendment A14: not the table's CHF LIBOR column). */
  snbEg3m: Map<Month, number>;
};

export const SHORT_SOURCE_NAMES = {
  oecd: "OECD IR3TIB (3-month rate, monthly average)",
  oecdEa: "OECD EA20 IR3TIB (euro area 3-month rate, monthly average)",
  boeTbill: "BoE IUMAAJNB (3-month Treasury bill discount rate, monthly average, as a money-market yield d/(1 − 91d/365))",
  boeSonia: "BoE IUMASOIA (SONIA, monthly average)",
  boj3m: "BoJ STRACLUC3M (uncollateralized 3-month call rate, monthly average)",
  bojOn: "BoJ STRACLCOON (collateralized overnight call rate, monthly average)",
  snbEg3m: "SNB zimoma EG3M (3-month Swiss government money-market rate, money-market debt register claims of the Confederation)",
} as const;

/**
 * Every country's short rate from parsed inputs, with the gap at every switch
 * of source (`splices`). The GB Treasury bill discount rate is converted to a
 * money-market yield before it is spliced or compared (tbillMoneyMarketYield).
 * DE's switch from the German to the euro-area rate at EURO_SHORT_FROM is
 * measured on the two OECD series as published, wherever both have values.
 * CH's filler is the SNB's EG3M from CH_SHORT_FROM only (amendment A14), so
 * CH has no rate before 1992-01.
 */
export function assembleShortRates(inp: ShortInputs, opts: { oecdOnly?: boolean } = {}): Map<Country, ShortRate> {
  const ir3 = (area: string) => inp.oecd.get(area)?.get("IR3TIB") ?? new Map<Month, number>();
  const out = new Map<Country, ShortRate>();
  for (const c of COUNTRIES) {
    const layers: { source: string; values: Map<Month, number>; full?: Map<Month, number> }[] = [];
    if (c === "DE") {
      layers.push({ source: `${SHORT_SOURCE_NAMES.oecd} DEU`, values: between(ir3("DEU"), null, addMonths(EURO_SHORT_FROM, -1)), full: ir3("DEU") });
      layers.push({ source: SHORT_SOURCE_NAMES.oecdEa, values: between(ir3("EA20"), EURO_SHORT_FROM, null), full: ir3("EA20") });
    } else layers.push({ source: `${SHORT_SOURCE_NAMES.oecd} ${OECD_AREAS[c]}`, values: ir3(OECD_AREAS[c]) });
    if (!opts.oecdOnly) {
      if (c === "GB") {
        layers.push({ source: SHORT_SOURCE_NAMES.boeTbill, values: mapValues(inp.boeTbill, (d) => tbillMoneyMarketYield(d)) });
        layers.push({ source: SHORT_SOURCE_NAMES.boeSonia, values: inp.boeSonia });
      } else if (c === "JP") {
        layers.push({ source: SHORT_SOURCE_NAMES.boj3m, values: inp.boj.get("STRACLUC3M") ?? new Map() });
        layers.push({ source: SHORT_SOURCE_NAMES.bojOn, values: inp.boj.get("STRACLCOON") ?? new Map() });
      } else if (c === "CH") {
        layers.push({ source: SHORT_SOURCE_NAMES.snbEg3m, values: between(inp.snbEg3m, CH_SHORT_FROM, null), full: inp.snbEg3m });
      }
    }
    const { values, segments } = spliceByPriority(layers);
    const cal = toCalendar(values);
    const splices = spliceGaps(segments, new Map(layers.map((l) => [l.source, l.full ?? l.values])));
    out.set(c, { months: cal.months, rate: cal.values, segments, splices });
  }
  return out;
}

/** The SNB zimoma file's EG3M series by month (amendment A14); any other series in the file (an older cached copy's CHF LIBOR, 3M0) is ignored. */
export function snbEg3mFrom(text: string): Map<Month, number> {
  const obs = parseSnbCsv(text).get(SNB_EG3M);
  if (!obs) throw new Error(`SNB zimoma csv: no ${SNB_EG3M} series`);
  return monthly(obs);
}

export function readShortInputs(cacheDir = V2_CACHE): ShortInputs {
  const text = (k: SpecKey) => cachedOrThrow(k, cacheDir).toString("utf8");
  return {
    oecd: parseOecdCsv(text("oecd")),
    boeTbill: monthly(parseBoeCsv(text("boeTbill"), "IUMAAJNB")),
    boeSonia: monthly(parseBoeCsv(text("boeSonia"), "IUMASOIA")),
    boj: parseBojJson(text("boj")),
    snbEg3m: snbEg3mFrom(text("snbMoney")),
  };
}

/** Short rates from the cache only. */
export function shortRatesCached(opts: { cacheDir?: string; oecdOnly?: boolean } = {}): Map<Country, ShortRate> {
  return assembleShortRates(readShortInputs(opts.cacheDir), opts);
}

/** Fetch the short-rate files, then read them. */
export async function shortRates(opts: { oecdOnly?: boolean; pauseMs?: number } = {}): Promise<Map<Country, ShortRate>> {
  await fetchRates(opts.oecdOnly ? ["oecd"] : SHORT_SPECS, opts.pauseMs);
  return shortRatesCached(opts);
}

// ---------------------------------------------------------------------------
// 10-year yields at month-end
// ---------------------------------------------------------------------------

/** A yield's compounding as its publisher quotes it; "unknown" where the notes checked do not state it (or were not checked). */
export type Compounding = "continuous" | "annual" | "semiannual" | "unknown";

export type LongYield = {
  months: Month[];
  /** Decimal annual yield at month-end (monthly average when averageOnly), NaN where missing. */
  y10: Float64Array;
  /** True when the source has only monthly averages: not a month-end yield, not a P4 member. */
  averageOnly: boolean;
  /** "par", "zero", "constant-maturity" or "average". */
  kind: string;
  /** The yield's compounding as published, where known (amendment A13: P4 converts "continuous" to annual-effective). */
  compounding: Compounding;
  segments: Segment[];
  /** Months whose daily data stopped more than MONTH_END_TOLERANCE_DAYS before month-end (left NaN). */
  dropped: Month[];
};

/** Parsed inputs for the 10-year yields (percent). */
export type LongInputs = {
  oecd: Map<string, Map<string, Map<Month, number>>>;
  gswPar10: DailyObs;
  bundesbankPar10: Map<Month, number>;
  boeGilt: { par: DailyObs; zero: DailyObs };
  mof10: DailyObs;
  rbaMonthly10: DailyObs;
  rbaDaily10: DailyObs;
  snb10: Map<Month, number>;
};

export const LONG_SOURCE_NAMES = {
  US: "Fed Board GSW SVENPY10 (10-year par yield, coupon-equivalent, daily, month-end)",
  DE: "Bundesbank BBSIS.M.I.ZAR.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A (10-year par yield, annual coupons, month-end)",
  GBzero: "BoE IUMMNZC (end-month 10-year nominal zero-coupon yield, continuously compounded)",
  GBpar: "BoE IUMMNPY (end-month 10-year nominal par yield)",
  JP: "Japan MOF JGB 10Y constant-maturity yield (daily, month-end)",
  AUmonthly: "RBA F2 FCMYGBAG10 (10-year, last business day of the month)",
  AUdaily: "RBA F2 FCMYGBAG10D (10-year, daily, month-end)",
  CH: "SNB rendoblim 10J (10-year Confederation spot rate, month-end)",
  average: "OECD IRLT (long-term government bond yield, monthly average)",
} as const;

function fromDaily(obs: DailyObs, source: string, kind: string, compounding: Compounding): LongYield {
  const { values, dropped } = monthEndFromDaily(obs);
  const cal = toCalendar(values);
  return { months: cal.months, y10: cal.values, averageOnly: false, kind, compounding, segments: spliceByPriority([{ source, values }]).segments, dropped };
}

function fromMonthly(values: Map<Month, number>, source: string, kind: string, compounding: Compounding, averageOnly = false): LongYield {
  const cal = toCalendar(values);
  return { months: cal.months, y10: cal.values, averageOnly, kind, compounding, segments: spliceByPriority([{ source, values }]).segments, dropped: [] };
}

/** Every country's 10-year yield from parsed inputs, as published (GB's zero stays continuously compounded here; P4 converts it, amendment A13). */
export function assembleLongYields(inp: LongInputs): Map<Country, LongYield> {
  const out = new Map<Country, LongYield>();
  out.set("US", fromDaily(inp.gswPar10, LONG_SOURCE_NAMES.US, "par", "semiannual"));
  out.set("DE", fromMonthly(inp.bundesbankPar10, LONG_SOURCE_NAMES.DE, "par", "annual"));
  out.set(
    "GB",
    GB_LONG === "zero" ? fromMonthly(monthly(inp.boeGilt.zero), LONG_SOURCE_NAMES.GBzero, "zero", "continuous") : fromMonthly(monthly(inp.boeGilt.par), LONG_SOURCE_NAMES.GBpar, "par", "unknown"),
  );
  out.set("JP", fromDaily(inp.mof10, LONG_SOURCE_NAMES.JP, "constant-maturity", "unknown"));
  // AU: last-business-day monthly figures before RBA_DAILY_FROM, daily month-ends from it.
  const auDaily = monthEndFromDaily(inp.rbaDaily10.filter(([d]) => d.slice(0, 7) >= RBA_DAILY_FROM));
  const auMonthly = between(monthly(inp.rbaMonthly10), null, addMonths(RBA_DAILY_FROM, -1));
  const au = spliceByPriority([
    { source: LONG_SOURCE_NAMES.AUmonthly, values: auMonthly },
    { source: LONG_SOURCE_NAMES.AUdaily, values: auDaily.values },
  ]);
  const auCal = toCalendar(au.values);
  out.set("AU", { months: auCal.months, y10: auCal.values, averageOnly: false, kind: "constant-maturity", compounding: "unknown", segments: au.segments, dropped: auDaily.dropped });
  out.set("CH", fromMonthly(inp.snb10, LONG_SOURCE_NAMES.CH, "zero", "unknown"));
  for (const c of ["CA", "NZ", "NO", "SE", "DK"] as const) {
    out.set(c, fromMonthly(inp.oecd.get(OECD_AREAS[c])?.get("IRLT") ?? new Map(), `${LONG_SOURCE_NAMES.average} ${OECD_AREAS[c]}`, "average", "unknown", true));
  }
  return out;
}

export function readLongInputs(cacheDir = V2_CACHE): LongInputs {
  const buf = (k: SpecKey) => cachedOrThrow(k, cacheDir);
  const text = (k: SpecKey) => buf(k).toString("utf8");
  const sheet = (k: SpecKey) => {
    const book = readXls(buf(k));
    const rows = book.get("Data") ?? [...book.values()][0];
    if (!rows) throw new Error(`${SPECS[k].name}: no sheets`);
    return rows;
  };
  const boe = text("boeGilt");
  const snb = parseSnbCsv(text("snbLong")).get("10J") ?? [];
  return {
    oecd: parseOecdCsv(text("oecd")),
    gswPar10: parseGswColumn(text("gsw"), "SVENPY10"),
    bundesbankPar10: parseBundesbankCsv(text("bundesbank"), "ZAR"),
    boeGilt: { par: parseBoeCsv(boe, "IUMMNPY"), zero: parseBoeCsv(boe, "IUMMNZC") },
    // The historical file ends with the last complete month; the current-month file follows it. latin1 keeps a stray non-ASCII header byte harmless.
    mof10: [...parseMofCsv(buf("mofAll").toString("latin1")), ...parseMofCsv(buf("mofCurrent").toString("latin1"))],
    rbaMonthly10: parseRbaRows(sheet("rbaMonthlyHist"), "FCMYGBAG10"),
    rbaDaily10: [...parseRbaRows(sheet("rbaDailyHist"), "FCMYGBAG10D"), ...parseRbaCsv(text("rbaDaily"), "FCMYGBAG10D")],
    snb10: monthly(snb),
  };
}

/** 10-year yields from the cache only. */
export function longYieldsMonthEndCached(opts: { cacheDir?: string } = {}): Map<Country, LongYield> {
  return assembleLongYields(readLongInputs(opts.cacheDir));
}

/** Fetch the long-yield files, then read them. */
export async function longYieldsMonthEnd(opts: { pauseMs?: number } = {}): Promise<Map<Country, LongYield>> {
  await fetchRates(LONG_SPECS, opts.pauseMs);
  return longYieldsMonthEndCached();
}

/** Source lines for a panel built from these series (Panel.sources). */
export function ratesSources(keys: SpecKey[]): { name: string; url: string; licence: string }[] {
  return keys.map((k) => ({ name: `${SPECS[k].source}/${SPECS[k].name}`, url: SPECS[k].url, licence: SPECS[k].licence }));
}

// ---------------------------------------------------------------------------
// CLI: fetch, then print shapes only (no values)
// ---------------------------------------------------------------------------

function shape(months: Month[], v: Float64Array): string {
  let nan = 0;
  for (const x of v) if (!Number.isFinite(x)) nan++;
  return `${months[0] ?? "-"} to ${months[months.length - 1] ?? "-"}, ${months.length} months, ${nan} NaN`;
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  (async () => {
    if (!process.argv.includes("--cached")) await fetchRates();
    console.log("Short rates (decimal; segments = source by month):");
    for (const [c, s] of shortRatesCached()) {
      console.log(`  ${c}: ${shape(s.months, s.rate)}`);
      for (const g of s.segments) console.log(`      ${g.from}..${g.to} ${g.source}`);
      for (const g of s.splices) console.log(`      splice at ${g.at} (${g.switches}x): ${g.before} → ${g.after}; overlap ${g.overlap} months; mean ${g.meanDiff.toFixed(2)}, mean |Δ| ${g.meanAbsDiff.toFixed(2)}, max |Δ| ${g.maxAbsDiff.toFixed(2)} pp`);
    }
    console.log("10-year yields:");
    for (const [c, s] of longYieldsMonthEndCached()) {
      console.log(`  ${c}: ${shape(s.months, s.y10)}, ${s.averageOnly ? "averageOnly" : "month-end"}, ${s.kind}, compounding ${s.compounding}, ${s.dropped.length} dropped${P4_COUNTRIES.includes(c) ? " [P4]" : ""}`);
      for (const g of s.segments) console.log(`      ${g.from}..${g.to} ${g.source}`);
    }
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
