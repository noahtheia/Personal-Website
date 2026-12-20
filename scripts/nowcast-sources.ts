// Readers for the real-time trackers. All are keyless downloads:
//   Atlanta Fed GDPNow           GDPTrackingModelDataAndForecasts.xlsx: every
//                                nowcast since July 2011 with the releases behind
//                                it, and BEA's advance estimate for each quarter
//   New York Fed Staff Nowcast   the "Chart Data" download: each quarter's weekly
//                                nowcasts since the model's 2023 relaunch
//   Cleveland Fed                inflation nowcasts (nowcast_month.json, the data
//                                behind its chart): daily estimates of each month's
//                                CPI, core CPI, PCE and core PCE change since 2013
//   Philadelphia Fed ADS index   daily business conditions since 1960 (stored in
//                                data/macro-activity.json as monthly averages)

import type { SeriesPoint } from "../lib/macro-series.ts";
import type { NowcastQuarter } from "../lib/nowcast.ts";
import { getBuffer, getText, monthlyFrom, readXlsx, type Cell } from "./macro-common.ts";

export const GDPNOW_FILE =
  "https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/gdpnow/GDPTrackingModelDataAndForecasts.xlsx";
export const GDPNOW_PAGE = "https://www.atlantafed.org/cqer/research/gdpnow";
export const NYFED_FILE =
  "https://www.newyorkfed.org/medialibrary/Research/Interactives/Data/NowCast/downloads/New-York-Fed-Staff-Nowcast_download_data.xlsx";
export const NYFED_PAGE = "https://www.newyorkfed.org/research/policy/nowcast";
export const CLEVELAND_FILE = "https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/nowcast_month.json";
export const CLEVELAND_PAGE = "https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting";
export const ADS_FILE = "https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/ads/ADS_Index_Most_Current_Vintage.xlsx";
export const ADS_PAGE = "https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/ads";

const DAY = 86400000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** An Excel date serial as "YYYY-MM-DD" (the time of day, if any, dropped). */
export function excelDay(serial: number): string {
  return new Date(EXCEL_EPOCH + Math.floor(serial) * DAY).toISOString().slice(0, 10);
}

/** "2026-09-30" → "2026-Q3". */
export function quarterOfDay(day: string): string {
  return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
}

const num = (c: Cell | undefined): number | null => (typeof c === "number" && Number.isFinite(c) ? c : null);
const text = (c: Cell | undefined) => String(c ?? "").replace(/\s+/g, " ").trim();

function sheet(book: Map<string, Cell[][]>, name: string): Cell[][] {
  const rows = book.get(name);
  if (!rows) throw new Error(`workbook has no sheet "${name}"`);
  return rows;
}

function column(header: Cell[], name: string, where: string): number {
  const i = header.findIndex((c) => text(c).toLowerCase() === name.toLowerCase());
  if (i < 0) throw new Error(`${where} has no "${name}" column`);
  return i;
}

export type Update = { date: string; value: number; releases: string };

/** Add an update to its quarter, the last one on a date winning. */
function add(byQuarter: Map<string, Map<string, Update>>, quarter: string, update: Update) {
  let q = byQuarter.get(quarter);
  if (!q) byQuarter.set(quarter, (q = new Map()));
  q.set(update.date, update);
}

/** The last day of a quarter, "2026-Q3" → "2026-09-30". */
export function quarterEnd(quarter: string): string {
  const y = Number(quarter.slice(0, 4));
  const q = Number(quarter.slice(6));
  return new Date(Date.UTC(y, q * 3, 0)).toISOString().slice(0, 10);
}

/**
 * GDPNow's archive sheets (TrackingDeepArchives, 2011–2014, and TrackingArchives
 * since): one row per update, with the date, the quarter being forecast (as its
 * last day), the GDP nowcast and, in the newer sheet, the releases behind it.
 * Each row also carries the day its quarter's advance estimate came out, which
 * goes into `published`.
 */
export function parseGdpnowArchive(
  rows: Cell[][],
  byQuarter: Map<string, Map<string, Update>>,
  published: Map<string, string>,
  where: string,
): void {
  const header = rows[0] ?? [];
  const dateCol = column(header, "Forecast Date", where);
  const quarterCol = column(header, "Quarter being forecasted", where);
  const gdpCol = column(header, "GDP Nowcast", where);
  const releasesCol = header.findIndex((c) => text(c).toLowerCase() === "data releases");
  const publishedCol = header.findIndex((c) => text(c).toLowerCase() === "publication date of advance estimate");
  for (const row of rows.slice(1)) {
    const date = num(row[dateCol]);
    const quarterDay = num(row[quarterCol]);
    const value = num(row[gdpCol]);
    if (date == null || quarterDay == null || value == null) continue;
    const quarter = quarterOfDay(excelDay(quarterDay));
    add(byQuarter, quarter, {
      date: excelDay(date),
      value,
      releases: releasesCol >= 0 ? text(row[releasesCol]) : "",
    });
    const day = publishedCol >= 0 ? num(row[publishedCol]) : null;
    if (day != null && excelDay(day) > quarterEnd(quarter)) published.set(quarter, excelDay(day));
  }
}

/**
 * GDPNow's CurrentQtrEvolution sheet: the quarter in progress, laid out in
 * side-by-side blocks of Date, Major Releases and GDP* columns.
 */
export function parseGdpnowCurrent(rows: Cell[][], quarter: string, byQuarter: Map<string, Map<string, Update>>): void {
  const header = (rows[0] ?? []).map((c) => text(c).toLowerCase());
  const blocks = header.flatMap((c, i) => (c === "date" && header[i + 1] === "major releases" && header[i + 2]?.startsWith("gdp") ? [i] : []));
  if (!blocks.length) throw new Error("CurrentQtrEvolution has no Date, Major Releases, GDP* columns");
  for (const row of rows.slice(1)) {
    for (const i of blocks) {
      const date = num(row[i]);
      const value = num(row[i + 2]);
      if (date != null && value != null) add(byQuarter, quarter, { date: excelDay(date), value, releases: text(row[i + 1]) });
    }
  }
}

/** The quarter GDPNow is tracking now, from the TrackingHistory sheet's title ("... for 2026q4"). */
export function gdpnowCurrentQuarter(rows: Cell[][]): string | null {
  for (const row of rows.slice(0, 5)) {
    for (const c of row) {
      const m = /for (\d{4})\s*q([1-4])\b/i.exec(text(c));
      if (m) return `${m[1]}-Q${m[2]}`;
    }
  }
  return null;
}

export type Advance = { value: number; date: string };

/**
 * GDPNow's TrackRecord sheet: each quarter's BEA advance estimate and the day it
 * came out. The archive's publication day wins: the newest TrackRecord row has
 * given the quarter's own last day as its release day. A day that is not after
 * the quarter ends is never used.
 */
export function parseTrackRecord(rows: Cell[][], published = new Map<string, string>()): Map<string, Advance> {
  const out = new Map<string, Advance>();
  for (const row of rows.slice(1)) {
    const quarterDay = num(row[0]);
    const advance = num(row[2]);
    if (quarterDay == null || advance == null) continue;
    const quarter = quarterOfDay(excelDay(quarterDay));
    const released = num(row[3]);
    const listed = released != null && excelDay(released) > quarterEnd(quarter) ? excelDay(released) : null;
    const date = published.get(quarter) ?? listed;
    if (date) out.set(quarter, { value: advance, date });
  }
  return out;
}

export type GdpnowData = { updates: Map<string, Update[]>; advance: Map<string, Advance> };

export function parseGdpnow(book: Map<string, Cell[][]>): GdpnowData {
  const byQuarter = new Map<string, Map<string, Update>>();
  const published = new Map<string, string>();
  parseGdpnowArchive(sheet(book, "TrackingDeepArchives"), byQuarter, published, "TrackingDeepArchives");
  parseGdpnowArchive(sheet(book, "TrackingArchives"), byQuarter, published, "TrackingArchives");
  const current = gdpnowCurrentQuarter(sheet(book, "TrackingHistory"));
  if (!current) throw new Error("could not tell which quarter GDPNow is tracking");
  parseGdpnowCurrent(sheet(book, "CurrentQtrEvolution"), current, byQuarter);
  const updates = new Map([...byQuarter].map(([q, m]) => [q, [...m.values()].sort((a, b) => a.date.localeCompare(b.date))]));
  return { updates, advance: parseTrackRecord(sheet(book, "TrackRecord"), published) };
}

/**
 * The New York Fed's "Forecasts By Quarter" sheet: a header row of quarters
 * ("2026Q4") after "Forecast Date", then one row per weekly update.
 */
export function parseNyfed(book: Map<string, Cell[][]>): Map<string, SeriesPoint[]> {
  const rows = sheet(book, "Forecasts By Quarter");
  const at = rows.findIndex((r) => text(r[0]).toLowerCase() === "forecast date");
  if (at < 0) throw new Error('"Forecasts By Quarter" has no Forecast Date header');
  const quarters = rows[at].map((c) => {
    const m = /^(\d{4})\s*:?\s*Q([1-4])$/i.exec(text(c));
    return m ? `${m[1]}-Q${m[2]}` : null;
  });
  const out = new Map<string, SeriesPoint[]>();
  for (const row of rows.slice(at + 1)) {
    const date = num(row[0]);
    if (date == null) continue;
    quarters.forEach((q, i) => {
      const value = num(row[i]);
      if (!q || value == null) return;
      if (!out.has(q)) out.set(q, []);
      out.get(q)!.push([excelDay(date), value]);
    });
  }
  for (const points of out.values()) points.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

/** Stored ids of the Cleveland Fed's four month-over-month nowcasts, by the chart's series name. */
export const CLEVELAND_SERIES: Record<string, string> = {
  "CPI Inflation": "clev_cpi",
  "Core CPI Inflation": "clev_core_cpi",
  "PCE Inflation": "clev_pce",
  "Core PCE Inflation": "clev_core_pce",
};

type ClevelandChart = {
  chart?: { subcaption?: string };
  dataset?: { seriesname?: string; data?: { value?: string }[] }[];
};

/**
 * The Cleveland Fed's month chart file: one chart per target month ("2026-12"),
 * each with a daily path of nowcasts of that month's percent change. The stored
 * point for a month is its latest nowcast, the one standing when the official
 * figure came out (or today, for months not yet published). The "Actual" lines
 * are left out: the official figures come from BLS and BEA.
 */
export function parseClevelandMonthly(charts: ClevelandChart[]): Map<string, SeriesPoint[]> {
  const out = new Map<string, SeriesPoint[]>(Object.values(CLEVELAND_SERIES).map((id) => [id, []]));
  for (const chart of charts) {
    const m = /^(\d{4})-(\d{1,2})$/.exec(String(chart.chart?.subcaption ?? "").trim());
    if (!m) continue;
    const month = `${m[1]}-${m[2].padStart(2, "0")}`;
    for (const ds of chart.dataset ?? []) {
      const id = CLEVELAND_SERIES[String(ds.seriesname ?? "").trim()];
      if (!id) continue;
      const values = (ds.data ?? []).map((d) => (d.value == null || d.value === "" ? NaN : Number(d.value))).filter(Number.isFinite);
      if (values.length) out.get(id)!.push([month, values[values.length - 1]]);
    }
  }
  for (const points of out.values()) points.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

/** The ADS workbook's daily rows ("1960:03:01", value) as monthly averages; the current month averages the days so far. */
export function parseAds(rows: Cell[][]): SeriesPoint[] {
  const daily: SeriesPoint[] = [];
  for (const row of rows) {
    const m = /^(\d{4})[:-](\d{2})[:-](\d{2})$/.exec(text(row[0]));
    const v = num(row[1]);
    if (m && v != null) daily.push([`${m[1]}-${m[2]}-${m[3]}`, v]);
  }
  return monthlyFrom(daily);
}

export async function fetchCleveland(): Promise<Map<string, SeriesPoint[]>> {
  const out = parseClevelandMonthly(JSON.parse(await getText(CLEVELAND_FILE, { timeout: 120000 })) as ClevelandChart[]);
  const cpi = out.get("clev_cpi") ?? [];
  if (cpi.length < 100) throw new Error(`Cleveland Fed CPI nowcast has ${cpi.length} months`);
  return out;
}

export async function fetchAds(): Promise<Map<string, SeriesPoint[]>> {
  const book = readXlsx(await getBuffer(ADS_FILE, { timeout: 120000 }));
  const points = parseAds([...book.values()][0] ?? []);
  if (points.length < 600) throw new Error(`ADS index has ${points.length} months`);
  return new Map([["ads", points]]);
}

export async function fetchGdpnow(): Promise<GdpnowData> {
  return parseGdpnow(readXlsx(await getBuffer(GDPNOW_FILE, { timeout: 180000 })));
}

export async function fetchNyfed(): Promise<Map<string, SeriesPoint[]>> {
  return parseNyfed(readXlsx(await getBuffer(NYFED_FILE, { timeout: 120000 })));
}

/** One record per quarter either source has, oldest first. */
export function assembleQuarters(gdpnow: GdpnowData, nyfed: Map<string, SeriesPoint[]>): NowcastQuarter[] {
  const keys = [...new Set([...gdpnow.updates.keys(), ...nyfed.keys()])].sort();
  return keys.map((quarter) => {
    const updates = gdpnow.updates.get(quarter) ?? [];
    const advance = gdpnow.advance.get(quarter);
    return {
      quarter,
      advance: advance?.value ?? null,
      advanceDate: advance?.date ?? null,
      gdpnow: updates.map((u) => [u.date, u.value] as SeriesPoint),
      gdpnowReleases: updates.map((u) => u.releases),
      nyfed: nyfed.get(quarter) ?? [],
    };
  });
}
