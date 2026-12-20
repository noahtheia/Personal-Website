// Pull headline CPI and US breakevens into data/inflation.json.
//
// Every market is keyless. A failed fetch keeps that market's previous
// series so a flaky statistics office does not wipe a good snapshot.
// Run from anywhere: `npm run inflation:fetch`.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchBlsCuFlatIndexes, BLS_USER_AGENT } from "./bls-cu-flatfile.ts";
import { buildContributionsView, type WeightBook } from "../lib/cpi-contributions.ts";
import { loadPolicyRates, loadUnemployment } from "./labor-data.ts";
import { withSince } from "../lib/data-status.ts";
import {
  breakevensFromCurves,
  parseQuarter,
  quarterlyYoyFromIndex,
  roundTo,
  yoyFromIndex,
  type BreakevenSeriesId,
  type CurvePoint,
  type CpiContributionsBlock,
  type DatedValue,
  type IndexPoint,
  type InflationSnapshot,
  type MonthPoint,
  type QuarterPoint,
  type SnapshotMarket,
} from "../lib/inflation-stats.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "inflation.json");
const WEIGHTS_JSON = path.join(ROOT, "data", "cpi-relative-importance.json");
const BEA_SECTION2_XLSX =
  "https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx";

const CPI_COMPONENT_SERIES = {
  headline: "CUUR0000SA0",
  energy: "CUUR0000SA0E",
  foodHome: "CUUR0000SAF11",
  foodAway: "CUUR0000SEFV",
  shelter: "CUUR0000SAH1",
  coreGoods: "CUUR0000SACL1E",
  servicesLessEnergy: "CUUR0000SASLE",
  autoInsurance: "CUUR0000SETE",
} as const;
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

// Node's fetch sends "accept-language: *" unless told otherwise, and the OECD's SDMX API answers
// that with HTTP 500 for any query it has not cached; a real language avoids it.
const ACCEPT_LANGUAGE = "en";

const KEEP_FROM = "1999-01";

type Group = SnapshotMarket["group"];

type MarketDraft = {
  id: string;
  name: string;
  group: Group;
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  notes: string;
  zHistory: "monthly" | "quarterly";
  series: MonthPoint[];
  quarterly: QuarterPoint[];
};

const AU_NOTE =
  "The monthly CPI index begins April 2024, so monthly year-over-year rates begin April 2025. Earlier cells are the official quarterly CPI, the percent change from the same quarter a year earlier, not an average of three monthly prints. Z-scores use the prior 10 years of those quarterly rates because a 10-year monthly sample does not exist.";

function envKey(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getText(
  url: string,
  { timeout = 45000, tries = 3, init }: { timeout?: number; tries?: number; init?: RequestInit } = {},
): Promise<string> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeout),
        headers: {
          "user-agent": UA,
          accept: "text/csv, application/json, application/xml, text/plain, */*",
          "accept-language": ACCEPT_LANGUAGE,
          ...(init?.headers ?? {}),
        },
      });
      const body = await res.text();
      if (!res.ok) {
        last = `${res.status} ${new URL(url).pathname}: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
        if (res.status === 429 || res.status >= 500) {
          await sleep(800 * (i + 1));
          continue;
        }
        throw new Error(last);
      }
      return body;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      if (i === tries - 1) break;
      await sleep(700 * (i + 1));
    }
  }
  throw new Error(last);
}

async function getBuffer(
  url: string,
  { timeout = 45000, tries = 3 }: { timeout?: number; tries?: number } = {},
): Promise<Buffer> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeout),
        headers: { "user-agent": UA, accept: "*/*", "accept-language": ACCEPT_LANGUAGE },
      });
      if (!res.ok) {
        last = `${res.status} ${new URL(url).pathname}`;
        if (res.status === 429 || res.status >= 500) {
          await sleep(800 * (i + 1));
          continue;
        }
        throw new Error(last);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      if (i === tries - 1) break;
      await sleep(700 * (i + 1));
    }
  }
  throw new Error(last);
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const header = rows[0] ?? [];
  return rows.slice(1).map((r) => {
    const out: Record<string, string> = {};
    header.forEach((key, i) => {
      out[key] = r[i] ?? "";
    });
    return out;
  });
}

function since(series: MonthPoint[], from = KEEP_FROM): MonthPoint[] {
  return series.filter((p) => p.date >= from);
}

function dedupeMonths(series: MonthPoint[]): MonthPoint[] {
  const map = new Map<string, number>();
  for (const p of series) {
    if (Number.isFinite(p.yoy)) map.set(p.date, roundTo(p.yoy, 2));
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, yoy]) => ({ date, yoy }));
}

async function fetchBls(): Promise<MonthPoint[]> {
  const key = envKey("BLS_API_KEY");
  const end = new Date().getUTCFullYear();
  const span = key ? 20 : 10;
  const chunks: [number, number][] = [];
  for (let y = 2001; y <= end; y += span) chunks.push([y, Math.min(end, y + span - 1)]);
  const points: { date: string; value: number }[] = [];
  for (const [start, stop] of chunks) {
    const body: Record<string, unknown> = {
      seriesid: ["CUUR0000SA0"],
      startyear: String(start),
      endyear: String(stop),
    };
    if (key) body.registrationkey = key;
    const text = await getText("https://api.bls.gov/publicAPI/v2/timeseries/data/", {
      timeout: 40000,
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    });
    const json = JSON.parse(text) as {
      status?: string;
      message?: string[];
      Results?: { series?: { data?: { year: string; period: string; value: string }[] }[] };
    };
    if (json.status !== "REQUEST_SUCCEEDED") {
      throw new Error(`BLS ${json.status ?? "error"} ${(json.message ?? []).join(" ")}`.trim());
    }
    for (const row of json.Results?.series?.[0]?.data ?? []) {
      if (!/^M(0[1-9]|1[0-2])$/.test(row.period)) continue;
      const value = Number(row.value);
      if (!Number.isFinite(value)) continue;
      points.push({ date: `${row.year}-${row.period.slice(1)}`, value });
    }
  }
  const yoy = since(yoyFromIndex(points));
  if (yoy.length < 120) throw new Error(`BLS returned ${yoy.length} year-over-year prints`);
  return yoy;
}

async function fetchOns(): Promise<MonthPoint[]> {
  const text = await getText(
    "https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/d7g7/mm23/data",
  );
  const json = JSON.parse(text) as { months?: { date: string; value: string }[] };
  const monthNum: Record<string, string> = {
    JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
    JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
  };
  const series: MonthPoint[] = [];
  for (const row of json.months ?? []) {
    const match = /^(\d{4})\s+([A-Z]{3})$/.exec(row.date.trim().toUpperCase());
    const mm = match ? monthNum[match[2]] : undefined;
    const yoy = Number(row.value);
    if (!match || !mm || !Number.isFinite(yoy)) continue;
    series.push({ date: `${match[1]}-${mm}`, yoy: roundTo(yoy, 2) });
  }
  const out = dedupeMonths(since(series));
  if (out.length < 120) throw new Error(`ONS returned ${out.length} prints`);
  return out;
}

async function fetchOecdArea(flow: string, area: string): Promise<MonthPoint[]> {
  const url =
    `https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,${flow},1.0/` +
    `${area}.M.N.CPI.PA._T.N.GY?startPeriod=1999-01&format=csvfilewithlabels`;
  // Retry a few times: the API still answers the odd request with 500 under load.
  let rows: Record<string, string>[] | null = null;
  let last = "OECD request failed";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      rows = parseCsv(await getText(url, { timeout: 60000, tries: 1 }));
      break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await sleep(4000 * (attempt + 1));
    }
  }
  if (!rows) throw new Error(last);
  const series: MonthPoint[] = [];
  for (const row of rows) {
    const date = row.TIME_PERIOD;
    const raw = row.OBS_VALUE;
    if (row.REF_AREA && row.REF_AREA !== area) continue;
    if (!/^\d{4}-\d{2}$/.test(date) || raw === "") continue;
    if (row.FREQ && row.FREQ !== "M") continue;
    const yoy = Number(raw);
    if (!Number.isFinite(yoy)) continue;
    series.push({ date, yoy: roundTo(yoy, 2) });
  }
  return dedupeMonths(since(series));
}

/** One area per request, so one market's failure does not cost the others. */
async function fetchOecdAreas(flow: string, areas: string[]): Promise<Map<string, MonthPoint[]>> {
  const map = new Map<string, MonthPoint[]>();
  const queue = [...areas];
  const worker = async () => {
    for (;;) {
      const area = queue.shift();
      if (!area) return;
      try {
        const series = await fetchOecdArea(flow, area);
        if (series.length) map.set(area, series);
        else console.error(`OECD ${area}: empty series`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`OECD ${area}: ${message.split("\n")[0].slice(0, 200)}`);
      }
      await sleep(1500);
    }
  };
  // One at a time, to stay gentle on the OECD API.
  await worker();
  return map;
}

async function fetchAllOecd(): Promise<{ y1999: Map<string, MonthPoint[]>; y2018: Map<string, MonthPoint[]> }> {
  const y1999 = await fetchOecdAreas("DSD_PRICES@DF_PRICES_ALL", ["CHN", "IND", "KOR", "IDN", "BRA"]);
  const y2018 = await fetchOecdAreas("DSD_PRICES_COICOP2018@DF_PRICES_C2018_ALL", [
    "EA",
    "JPN",
    "MEX",
    "TUR",
    "ZAF",
  ]);
  return { y1999, y2018 };
}

async function fetchAbs(): Promise<{ monthly: MonthPoint[]; quarterly: QuarterPoint[] }> {
  const base = "https://data.api.abs.gov.au/rest/data/ABS,CPI,2.0.0";
  const [monthlyCsv, quarterlyCsv] = await Promise.all([
    getText(`${base}/1.10001.10.50.M?startPeriod=1990-01&format=csvfilewithlabels`),
    getText(`${base}/1.10001.10.50.Q?startPeriod=1998-Q1&format=csvfilewithlabels`),
  ]);
  const monthlyIdx = parseCsv(monthlyCsv)
    .map((row) => ({ date: row.TIME_PERIOD, value: Number(row.OBS_VALUE) }))
    .filter((p) => /^\d{4}-\d{2}$/.test(p.date) && Number.isFinite(p.value));
  const quarterlyIdx = parseCsv(quarterlyCsv)
    .map((row) => ({ quarter: row.TIME_PERIOD, value: Number(row.OBS_VALUE) }))
    .filter((p) => /^\d{4}-Q[1-4]$/.test(p.quarter) && Number.isFinite(p.value));
  const monthly = since(yoyFromIndex(monthlyIdx), "2024-01");
  const quarterly = quarterlyYoyFromIndex(quarterlyIdx).filter((q) => q.quarter >= "1999-Q1");
  if (monthly.length < 6) throw new Error(`ABS monthly YoY has ${monthly.length} prints`);
  if (quarterly.length < 40) throw new Error(`ABS quarterly YoY has ${quarterly.length} prints`);
  return { monthly, quarterly };
}

async function fetchTaiwan(): Promise<MonthPoint[]> {
  const xml = await getText(
    "https://ws.dgbas.gov.tw/001/Upload/461/relfile/11525/230555/pr0101a1m.xml",
    { timeout: 60000 },
  );
  const series: MonthPoint[] = [];
  const obs = xml.split("<Obs>");
  for (const block of obs) {
    if (!block.includes("年增率")) continue;
    const item = /<Item>([^<]*)<\/Item>/.exec(block)?.[1] ?? "";
    if (!item.startsWith("總指數")) continue;
    const period = /<TIME_PERIOD>([^<]*)<\/TIME_PERIOD>/.exec(block)?.[1] ?? "";
    const raw = /<Item_VALUE>([^<]*)<\/Item_VALUE>/.exec(block)?.[1]?.trim() ?? "";
    const match = /^(\d{4})M(\d{1,2})$/.exec(period);
    const yoy = Number(raw);
    if (!match || !Number.isFinite(yoy)) continue;
    series.push({
      date: `${match[1]}-${match[2].padStart(2, "0")}`,
      yoy: roundTo(yoy, 2),
    });
  }
  const out = dedupeMonths(since(series));
  if (out.length < 120) throw new Error(`DGBAS returned ${out.length} headline YoY prints`);
  return out;
}

async function fetchBis(): Promise<Map<string, MonthPoint[]>> {
  const url =
    "https://stats.bis.org/api/v2/data/dataflow/BIS/WS_LONG_CPI/1.0/M.MY+TH.628" +
    "?startPeriod=2001-01&detail=dataonly&format=csv";
  const rows = parseCsv(await getText(url, { timeout: 60000 }));
  const grouped = new Map<string, { date: string; value: number }[]>();
  for (const row of rows) {
    const area = row.REF_AREA;
    const date = row.TIME_PERIOD;
    const value = Number(row.OBS_VALUE);
    if (!area || !/^\d{4}-\d{2}$/.test(date) || !Number.isFinite(value)) continue;
    const list = grouped.get(area) ?? [];
    list.push({ date, value });
    grouped.set(area, list);
  }
  const out = new Map<string, MonthPoint[]>();
  for (const [area, list] of grouped) out.set(area, since(yoyFromIndex(list), "2002-01"));
  if ((out.get("MY")?.length ?? 0) < 120) throw new Error("BIS Malaysia series is short");
  if ((out.get("TH")?.length ?? 0) < 120) throw new Error("BIS Thailand series is short");
  return out;
}

const FRED_NAMES: Record<BreakevenSeriesId, string> = {
  T5YIE: "5-year breakeven",
  T10YIE: "10-year breakeven",
  T5YIFR: "5y5y forward",
};

function fredStart(): string {
  const year = new Date().getUTCFullYear() - 3;
  return `${year}-01-01`;
}

function parseFredCsv(text: string, id: string): DatedValue[] {
  const out: DatedValue[] = [];
  for (const row of parseCsv(text)) {
    const date = (row.DATE || row.date || row.observation_date || "").slice(0, 10);
    const raw = row[id] || row.VALUE || row.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !raw || raw === ".") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    out.push({ date, value: roundTo(value, 2) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchFred(id: BreakevenSeriesId): Promise<DatedValue[]> {
  const start = fredStart();
  const csvUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${start}`;
  try {
    const csv = await getText(csvUrl, { timeout: 20000, tries: 1 });
    const points = parseFredCsv(csv, id);
    if (points.length < 100) throw new Error(`${id} CSV has ${points.length} points`);
    return points;
  } catch (csvError) {
    const key = envKey("FRED_API_KEY");
    if (!key) throw csvError;
    const api =
      `https://api.stlouisfed.org/fred/series/observations?series_id=${id}` +
      `&api_key=${key}&file_type=json&observation_start=${start}`;
    const text = await getText(api, { timeout: 30000, tries: 2 });
    const json = JSON.parse(text) as {
      error_message?: string;
      observations?: { date: string; value: string }[];
    };
    if (json.error_message) throw new Error(`FRED ${id}: ${json.error_message}`);
    const points = (json.observations ?? [])
      .filter((row) => row.value !== "." && Number.isFinite(Number(row.value)))
      .map((row) => ({ date: row.date, value: roundTo(Number(row.value), 2) }));
    if (points.length < 100) throw new Error(`${id} API has ${points.length} points`);
    return points;
  }
}

async function fetchTreasuryBreakevens(): Promise<Record<BreakevenSeriesId, DatedValue[]>> {
  const year = new Date().getUTCFullYear();
  const years = [year - 2, year - 1, year];
  const nominal: CurvePoint[] = [];
  const real: CurvePoint[] = [];
  await Promise.all(
    years.flatMap((y) => [
      getText(
        "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml" +
          `?data=daily_treasury_yield_curve&field_tdr_date_value=${y}`,
        { timeout: 40000 },
      ).then((xml) => nominal.push(...parseTreasury(xml, "BC_5YEAR", "BC_10YEAR"))),
      getText(
        "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml" +
          `?data=daily_treasury_real_yield_curve&field_tdr_date_value=${y}`,
        { timeout: 40000 },
      ).then((xml) => real.push(...parseTreasury(xml, "TC_5YEAR", "TC_10YEAR"))),
    ]),
  );
  const curves = breakevensFromCurves(nominal, real);
  for (const id of ["T5YIE", "T10YIE", "T5YIFR"] as const) {
    if (curves[id].length < 100) throw new Error(`Treasury ${id} has ${curves[id].length} points`);
  }
  return curves;
}

function parseTreasury(xml: string, y5: string, y10: string): CurvePoint[] {
  const out: CurvePoint[] = [];
  for (const block of xml.split("<m:properties>").slice(1)) {
    const date = /<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/.exec(block)?.[1];
    const a = field(block, y5);
    const b = field(block, y10);
    if (!date || a == null || b == null) continue;
    out.push({ date, y5: a, y10: b });
  }
  return out;
}

function field(block: string, name: string): number | null {
  const raw = new RegExp(`<d:${name}[^>]*>([^<]+)`).exec(block)?.[1];
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

type Fetched = {
  bls: MonthPoint[] | null;
  ons: MonthPoint[] | null;
  oecd1999: Map<string, MonthPoint[]> | null;
  oecd2018: Map<string, MonthPoint[]> | null;
  abs: { monthly: MonthPoint[]; quarterly: QuarterPoint[] } | null;
  taiwan: MonthPoint[] | null;
  bis: Map<string, MonthPoint[]> | null;
};

function oecdSeries(map: Map<string, MonthPoint[]> | null, area: string): MonthPoint[] | null {
  const series = map?.get(area);
  return series && series.length >= 120 ? series : null;
}

function draft(
  id: string,
  name: string,
  group: Group,
  source: string,
  sourceDetail: string,
  sourceUrl: string,
  series: MonthPoint[],
  extra: Partial<Pick<MarketDraft, "notes" | "zHistory" | "quarterly">> = {},
): MarketDraft {
  return {
    id,
    name,
    group,
    source,
    sourceDetail,
    sourceUrl,
    notes: extra.notes ?? "",
    zHistory: extra.zHistory ?? "monthly",
    series,
    quarterly: extra.quarterly ?? [],
  };
}

const OECD_1999_URL = "https://data-explorer.oecd.org/";
const OECD_2018_URL = "https://data-explorer.oecd.org/";

function assemble(fetched: Fetched): { markets: MarketDraft[]; failures: { id: string; message: string }[] } {
  const failures: { id: string; message: string }[] = [];
  const take = (id: string, series: MonthPoint[] | null, message: string): MonthPoint[] | null => {
    if (series && series.length) return series;
    failures.push({ id, message });
    return null;
  };

  const specs: { id: string; build: () => MarketDraft | null }[] = [
    {
      id: "us",
      build: () => {
        const series = fetched.bls ?? oecdSeries(fetched.oecd1999, "USA");
        if (!series) return null;
        const fromFredSibling = !fetched.bls;
        return draft(
          "us",
          "U.S.",
          "developed",
          fromFredSibling ? "OECD" : "U.S. Bureau of Labor Statistics",
          fromFredSibling
            ? "National CPI, all items, year-over-year (OECD COICOP 1999). BLS did not respond; this is the fallback."
            : "CPI-U, all items, not seasonally adjusted (CUUR0000SA0). Year-over-year percent computed from the index. October 2025 was not published (2025 lapse in appropriations), so October 2026 year-over-year cannot be computed.",
          fromFredSibling ? OECD_1999_URL : "https://www.bls.gov/cpi/",
          series,
        );
      },
    },
    {
      id: "uk",
      build: () => {
        const series = fetched.ons ?? oecdSeries(fetched.oecd1999, "GBR");
        if (!series) return null;
        const fallback = !fetched.ons;
        return draft(
          "uk",
          "UK",
          "developed",
          fallback ? "OECD" : "Office for National Statistics",
          fallback
            ? "National CPI, all items, year-over-year (OECD COICOP 1999). ONS did not respond; this is the fallback."
            : "CPI annual rate, all items (CDID D7G7).",
          fallback
            ? OECD_1999_URL
            : "https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/d7g7/mm23",
          series,
        );
      },
    },
    {
      id: "ez",
      build: () => {
        const series = oecdSeries(fetched.oecd2018, "EA");
        if (!series) return null;
        return draft(
          "ez",
          "Eurozone",
          "developed",
          "OECD",
          "Euro area all-items consumer price index, year-over-year (COICOP 2018, series EA). Direct Eurostat SDMX rejected a 2026 query from this environment.",
          OECD_2018_URL,
          series,
        );
      },
    },
    {
      id: "jp",
      build: () => {
        const series = oecdSeries(fetched.oecd2018, "JPN");
        if (!series) return null;
        return draft(
          "jp",
          "Japan",
          "developed",
          "OECD",
          "National CPI, all items, year-over-year (COICOP 2018). Statistics Bureau of Japan via OECD; the e-Stat API needs a free app ID.",
          OECD_2018_URL,
          series,
        );
      },
    },
    {
      id: "au",
      build: () => {
        if (!fetched.abs) return null;
        return draft(
          "au",
          "Australia",
          "developed",
          "Australian Bureau of Statistics",
          "Monthly CPI, all groups, original (dataflow CPI 2.0.0, series 1.10001.10.50.M), year-over-year from the index. Quarters without three monthly prints use the quarterly CPI (1.10001.10.50.Q).",
          "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/consumer-price-index-australia",
          fetched.abs.monthly,
          { quarterly: fetched.abs.quarterly, zHistory: "quarterly", notes: AU_NOTE },
        );
      },
    },
    ...([
      ["cn", "China", "CHN"],
      ["in", "India", "IND"],
      ["kr", "Korea", "KOR"],
      ["id", "Indonesia", "IDN"],
      ["br", "Brazil", "BRA"],
    ] as const).map(([id, name, area]) => ({
      id,
      build: () => {
        const series = oecdSeries(fetched.oecd1999, area);
        if (!series) return null;
        return draft(
          id,
          name,
          id === "br" ? "other-em" : "em-asia",
          "OECD",
          `National headline CPI, all items, year-over-year (COICOP 1999, ${area}).`,
          OECD_1999_URL,
          series,
        );
      },
    })),
    {
      id: "tw",
      build: () => {
        if (!fetched.taiwan) return null;
        return draft(
          "tw",
          "Taiwan",
          "em-asia",
          "DGBAS",
          "Headline CPI (總指數), year-over-year percent, from the open CPI XML (data.gov.tw dataset 6019).",
          "https://data.gov.tw/dataset/6019",
          fetched.taiwan,
        );
      },
    },
    {
      id: "my",
      build: () => {
        const series = fetched.bis?.get("MY") ?? null;
        if (!series) return null;
        return draft(
          "my",
          "Malaysia",
          "em-asia",
          "BIS",
          "Long CPI index, Malaysia (WS_LONG_CPI, MY, unit 628), year-over-year computed from the index. National series compiled by the BIS from the Department of Statistics.",
          "https://data.bis.org/topics/CPI",
          series,
        );
      },
    },
    {
      id: "th",
      build: () => {
        const series = fetched.bis?.get("TH") ?? null;
        if (!series) return null;
        return draft(
          "th",
          "Thailand",
          "em-asia",
          "BIS",
          "Long CPI index, Thailand (WS_LONG_CPI, TH, unit 628), year-over-year computed from the index. National series compiled by the BIS from the Ministry of Commerce.",
          "https://data.bis.org/topics/CPI",
          series,
        );
      },
    },
    ...([
      ["mx", "Mexico", "MEX"],
      ["tr", "Turkey", "TUR"],
      ["za", "South Africa", "ZAF"],
    ] as const).map(([id, name, area]) => ({
      id,
      build: () => {
        const series = oecdSeries(fetched.oecd2018, area);
        if (!series) return null;
        return draft(
          id,
          name,
          "other-em",
          "OECD",
          `National headline CPI, all items, year-over-year (COICOP 2018, ${area}).`,
          OECD_2018_URL,
          series,
        );
      },
    })),
  ];

  const markets: MarketDraft[] = [];
  for (const spec of specs) {
    const built = spec.build();
    const series = take(spec.id, built?.series ?? null, built ? "empty series" : "source unavailable");
    if (built && series) markets.push(built);
  }
  return { markets, failures };
}

function readPrev(): InflationSnapshot | null {
  try {
    return JSON.parse(readFileSync(OUT, "utf8")) as InflationSnapshot;
  } catch {
    return null;
  }
}

function sameMonths(a: MonthPoint[], b: MonthPoint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].date !== b[i].date || a[i].yoy !== b[i].yoy) return false;
  }
  return true;
}

function sameQuarters(a: QuarterPoint[], b: QuarterPoint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].quarter !== b[i].quarter || a[i].yoy !== b[i].yoy) return false;
  }
  return true;
}

function latestOf(series: MonthPoint[]): string | null {
  return series.length ? series[series.length - 1].date : null;
}

function mergeMarket(
  id: string,
  fresh: MarketDraft | undefined,
  prev: SnapshotMarket | undefined,
  failure: string | undefined,
): { market: SnapshotMarket | null; failure?: { id: string; message: string } } {
  if (!fresh || !fresh.series.length) {
    if (prev) return { market: prev, failure: { id, message: failure ?? "fetch failed; kept the previous snapshot" } };
    return { market: null, failure: { id, message: failure ?? "fetch failed and no snapshot exists" } };
  }
  const freshLatest = latestOf(fresh.series);
  const prevLatest = prev ? latestOf(prev.series) : null;
  if (prev && freshLatest && prevLatest && freshLatest < prevLatest) {
    return {
      market: prev,
      failure: { id, message: `fetched ${freshLatest}, older than snapshot ${prevLatest}; kept the previous snapshot` },
    };
  }
  const unchanged =
    prev &&
    sameMonths(prev.series, fresh.series) &&
    sameQuarters(prev.quarterly ?? [], fresh.quarterly) &&
    prev.source === fresh.source &&
    prev.notes === fresh.notes;
  const market: SnapshotMarket = {
    id: fresh.id,
    name: fresh.name,
    group: fresh.group,
    source: fresh.source,
    sourceDetail: fresh.sourceDetail,
    sourceUrl: fresh.sourceUrl,
    retrievedAt: unchanged ? prev.retrievedAt : new Date().toISOString(),
    notes: fresh.notes,
    zHistory: fresh.zHistory,
    historyStart: earliestMonth(fresh),
    latest: freshLatest,
    series: fresh.series,
    quarterly: fresh.quarterly,
  };
  return { market };
}

function earliestMonth(draft: MarketDraft): string | null {
  const months = draft.series.map((p) => p.date);
  for (const q of draft.quarterly) months.push(parseQuarter(q.quarter).start);
  months.sort();
  return months[0] ?? null;
}

function samePoints(a: DatedValue[], b: DatedValue[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].date !== b[i].date || a[i].value !== b[i].value) return false;
  }
  return true;
}

async function loadBreakevens(prev: InflationSnapshot | null): Promise<{
  block: InflationSnapshot["breakevens"] | null;
  failure?: { id: string; message: string };
}> {
  let source = "";
  let sourceDetail = "";
  let sourceUrl = "";
  let series: InflationSnapshot["breakevens"]["series"] | null = null;
  try {
    const ids: BreakevenSeriesId[] = ["T5YIE", "T10YIE", "T5YIFR"];
    const points = await Promise.all(ids.map((id) => fetchFred(id)));
    series = ids.map((id, i) => ({ id, name: FRED_NAMES[id], points: points[i] }));
    source = "FRED";
    sourceDetail = "Daily T5YIE (5-year breakeven), T10YIE (10-year breakeven), and T5YIFR (5-year, 5-year forward). Keyless CSV when it responds; FRED_API_KEY uses the FRED API instead.";
    sourceUrl = "https://fred.stlouisfed.org/series/T5YIE";
  } catch (fredError) {
    const why = fredError instanceof Error ? fredError.message : String(fredError);
    console.error(`FRED unavailable (${why.split("\n")[0].slice(0, 180)}). Falling back to Treasury yields.`);
    try {
      const curves = await fetchTreasuryBreakevens();
      series = (["T5YIE", "T10YIE", "T5YIFR"] as const).map((id) => ({
        id,
        name: FRED_NAMES[id],
        points: curves[id],
      }));
      source = "U.S. Treasury";
      sourceDetail =
        "5-year and 10-year breakevens are the H.15 constant-maturity nominal yield minus the constant-maturity TIPS real yield, the inputs to FRED T5YIE and T10YIE. The 5y5y forward is ((1+be10)^10 / (1+be5)^5)^(1/5) − 1, the T5YIFR identity. FRED's keyless CSV did not respond; set FRED_API_KEY to store the published FRED series instead.";
      sourceUrl = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates";
    } catch (treasuryError) {
      const message = treasuryError instanceof Error ? treasuryError.message : String(treasuryError);
      if (prev?.breakevens?.series?.length) {
        return {
          block: prev.breakevens,
          failure: { id: "breakevens", message: `FRED and Treasury failed (${message}); kept the previous snapshot` },
        };
      }
      return { block: null, failure: { id: "breakevens", message } };
    }
  }
  if (!series) return { block: null, failure: { id: "breakevens", message: "no breakeven series" } };
  const prevSeries = prev?.breakevens?.series ?? [];
  const unchanged =
    prev?.breakevens &&
    prev.breakevens.source === source &&
    series.every((s) => {
      const old = prevSeries.find((p) => p.id === s.id);
      return old ? samePoints(old.points, s.points) : false;
    });
  return {
    block: {
      source,
      sourceDetail,
      sourceUrl,
      retrievedAt: unchanged ? prev!.breakevens.retrievedAt : new Date().toISOString(),
      series,
    },
  };
}

function payloadChanged(prev: InflationSnapshot | null, next: InflationSnapshot): boolean {
  if (!prev) return true;
  const strip = (s: InflationSnapshot) =>
    JSON.stringify({
      markets: s.markets.map((m) => ({
        id: m.id,
        series: m.series,
        quarterly: m.quarterly,
        source: m.source,
        notes: m.notes,
      })),
      breakevens: {
        source: s.breakevens?.source,
        series: s.breakevens?.series,
      },
      cpiContributions: s.cpiContributions?.indexes,
      policyRates: s.policyRates?.markets,
      unemployment: s.unemployment?.markets,
    });
  return strip(prev) !== strip(next);
}

function dedupeIndex(points: IndexPoint[]): IndexPoint[] {
  const map = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) map.set(p.date, roundTo(p.value, 3));
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({ date, value }));
}

async function fetchBlsIndexBatch(
  seriesids: string[],
  startYear = 2000,
): Promise<Map<string, IndexPoint[]>> {
  const key = envKey("BLS_API_KEY");
  const end = new Date().getUTCFullYear();
  const span = key ? 20 : 10;
  const byId = new Map<string, IndexPoint[]>(seriesids.map((id) => [id, []]));
  for (let y = startYear; y <= end; y += span) {
    const stop = Math.min(end, y + span - 1);
    const body: Record<string, unknown> = {
      seriesid: seriesids,
      startyear: String(y),
      endyear: String(stop),
    };
    if (key) body.registrationkey = key;
    const endpoints = [
      "https://api.bls.gov/publicAPI/v1/timeseries/data/",
      "https://api.bls.gov/publicAPI/v2/timeseries/data/",
    ];
    type BlsBatchJson = {
      status?: string;
      message?: string[];
      Results?: { series?: { seriesID: string; data?: { year: string; period: string; value: string }[] }[] };
    };
    let json: BlsBatchJson | null = null;
    let lastErr = "";
    for (const url of endpoints) {
      try {
        const text = await getText(url, {
          timeout: 40000,
          init: {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "user-agent": BLS_USER_AGENT,
            },
            body: JSON.stringify(body),
          },
        });
        json = JSON.parse(text) as BlsBatchJson;
        if (json?.status === "REQUEST_SUCCEEDED") break;
        lastErr = `${json?.status ?? "error"} ${(json?.message ?? []).join(" ")}`.trim();
        json = null;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    if (!json || json.status !== "REQUEST_SUCCEEDED") {
      throw new Error(`BLS batch ${lastErr}`);
    }
    for (const block of json.Results?.series ?? []) {
      const bucket = byId.get(block.seriesID);
      if (!bucket) continue;
      for (const row of block.data ?? []) {
        if (!/^M(0[1-9]|1[0-2])$/.test(row.period)) continue;
        const value = Number(row.value);
        if (!Number.isFinite(value)) continue;
        bucket.push({ date: `${row.year}-${row.period.slice(1)}`, value });
      }
    }
  }
  for (const [id, points] of byId) {
    byId.set(id, dedupeIndex(points));
    if ((byId.get(id)?.length ?? 0) < 120) {
      throw new Error(`BLS ${id} returned ${byId.get(id)?.length ?? 0} index prints`);
    }
  }
  return byId;
}

async function fetchComponentIndexesFromApi(): Promise<CpiContributionsBlock["indexes"]> {
  const ids = Object.values(CPI_COMPONENT_SERIES);
  const batch = await fetchBlsIndexBatch(ids, 2000);
  const out: Partial<CpiContributionsBlock["indexes"]> = {};
  for (const [key, id] of Object.entries(CPI_COMPONENT_SERIES)) {
    out[key as keyof typeof CPI_COMPONENT_SERIES] = batch.get(id)!;
  }
  return out as CpiContributionsBlock["indexes"];
}

async function fetchComponentIndexes(): Promise<CpiContributionsBlock["indexes"]> {
  const ids = Object.values(CPI_COMPONENT_SERIES);
  const key = envKey("BLS_API_KEY");
  if (key) {
    try {
      return await fetchComponentIndexesFromApi();
    } catch (err) {
      console.log(`WARN cpi API: ${err instanceof Error ? err.message : err}`);
    }
  }
  try {
    const { byId, source } = await fetchBlsCuFlatIndexes(ids);
    console.log(`cpi-components  BLS flat files (${source})`);
    const out: Partial<CpiContributionsBlock["indexes"]> = {};
    for (const [name, id] of Object.entries(CPI_COMPONENT_SERIES)) {
      out[name as keyof typeof CPI_COMPONENT_SERIES] = byId.get(id)!;
    }
    return out as CpiContributionsBlock["indexes"];
  } catch (flatErr) {
    if (!key) {
      try {
        return await fetchComponentIndexesFromApi();
      } catch {
        /* fall through */
      }
    }
    throw flatErr;
  }
}

async function fetchPceIndexes(): Promise<{ headline: IndexPoint[]; core: IndexPoint[] }> {
  const buf = await getBuffer(BEA_SECTION2_XLSX, { timeout: 120000 });
  const tmp = path.join(ROOT, ".cache", "bea-section2.xlsx");
  mkdirSync(path.dirname(tmp), { recursive: true });
  writeFileSync(tmp, buf);
  const py = path.join(ROOT, "scripts", "read-bea-pce.py");
  const run = spawnSync("python3", [py, tmp], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(run.stderr || run.stdout || "BEA PCE parse failed");
  const parsed = JSON.parse(run.stdout) as { headline: IndexPoint[]; core: IndexPoint[] };
  return {
    headline: dedupeIndex(parsed.headline),
    core: dedupeIndex(parsed.core),
  };
}

async function loadContributions(
  prev: InflationSnapshot | null,
): Promise<{ block: CpiContributionsBlock | undefined; failure?: { id: string; message: string } }> {
  try {
    const weights = JSON.parse(readFileSync(WEIGHTS_JSON, "utf8")) as WeightBook;
    let indexes = prev?.cpiContributions?.indexes;
    try {
      const fresh = await fetchComponentIndexes();
      const pce = await fetchPceIndexes();
      indexes = { ...fresh, headlinePce: pce.headline, corePce: pce.core };
    } catch (err) {
      if (!indexes) throw err;
      console.log(`WARN cpi-components: ${err instanceof Error ? err.message : err} (keeping previous indexes)`);
    }
    if (!indexes) throw new Error("no CPI component indexes");

    const view = buildContributionsView(weights, indexes);
    console.log(
      `cpi-contrib  latest=${view.latest ?? "—"}  mean|residual|=${view.meanAbsResidual.toFixed(3)}pp  max=${view.maxAbsResidual.toFixed(3)}pp`,
    );

    const unchanged =
      prev?.cpiContributions &&
      JSON.stringify(prev.cpiContributions.indexes) === JSON.stringify(indexes);

    return {
      block: {
        source: "U.S. Bureau of Labor Statistics",
        sourceDetail:
          "Not seasonally adjusted CPI-U indexes by major component; contributions use December relative-importance weights from data/cpi-relative-importance.json.",
        sourceUrl: "https://www.bls.gov/cpi/",
        retrievedAt: unchanged ? prev!.cpiContributions!.retrievedAt : new Date().toISOString(),
        weightsNote: weights.note,
        indexes,
      },
    };
  } catch (err) {
    if (prev?.cpiContributions) {
      console.log(`WARN cpi-contrib: ${err instanceof Error ? err.message : err} (keeping previous block)`);
      return { block: prev.cpiContributions };
    }
    return {
      block: undefined,
      failure: { id: "cpi-contrib", message: err instanceof Error ? err.message : String(err) },
    };
  }
}

async function main(): Promise<void> {
  const prev = readPrev();
  const failures: { id: string; message: string }[] = [];

  const [bls, ons, oecd, abs, taiwan, bis] = await Promise.all([
    settle("bls", fetchBls),
    settle("ons", fetchOns),
    settle("oecd", fetchAllOecd),
    settle("abs", fetchAbs),
    settle("taiwan", fetchTaiwan),
    settle("bis", fetchBis),
  ]);
  for (const item of [bls, ons, oecd, abs, taiwan, bis]) {
    if (!item.ok) failures.push({ id: item.id, message: item.error });
  }

  const assembled = assemble({
    bls: bls.ok ? bls.value : null,
    ons: ons.ok ? ons.value : null,
    oecd1999: oecd.ok ? oecd.value.y1999 : null,
    oecd2018: oecd.ok ? oecd.value.y2018 : null,
    abs: abs.ok ? abs.value : null,
    taiwan: taiwan.ok ? taiwan.value : null,
    bis: bis.ok ? bis.value : null,
  });

  const prevById = new Map((prev?.markets ?? []).map((m) => [m.id, m]));
  const failById = new Map(assembled.failures.map((f) => [f.id, f.message]));
  const markets: SnapshotMarket[] = [];
  const order = [
    "us", "uk", "ez", "jp", "au",
    "cn", "in", "kr", "tw", "id", "my", "th",
    "br", "mx", "tr", "za",
  ];
  for (const id of order) {
    const fresh = assembled.markets.find((m) => m.id === id);
    const merged = mergeMarket(id, fresh, prevById.get(id), failById.get(id));
    if (merged.failure) failures.push(merged.failure);
    if (merged.market) markets.push(merged.market);
  }

  const breakevens = await loadBreakevens(prev);
  if (breakevens.failure) failures.push(breakevens.failure);

  const contributions = await loadContributions(prev);
  if (contributions.failure) failures.push(contributions.failure);

  const policyRates = await loadPolicyRates(prev);
  const { block: unemployment, failures: unemploymentFailures } = await loadUnemployment(prev);
  failures.push(...unemploymentFailures);

  // `since` carries forward while a failure repeats, for scripts/check-data.ts.
  const uniqueFailures = withSince(dedupeFailures(failures), prev?.failures, new Date().toISOString());
  const next: InflationSnapshot = {
    generatedAt: prev?.generatedAt ?? new Date().toISOString(),
    markets,
    breakevens: breakevens.block ?? prev?.breakevens ?? emptyBreakevens(),
    ...(contributions.block ? { cpiContributions: contributions.block } : {}),
    ...(policyRates ? { policyRates } : {}),
    ...(unemployment ? { unemployment } : {}),
    ...(uniqueFailures.length ? { failures: uniqueFailures } : {}),
  };
  if (payloadChanged(prev, next) || JSON.stringify(prev?.failures ?? []) !== JSON.stringify(uniqueFailures)) {
    next.generatedAt = new Date().toISOString();
  } else if (prev) {
    next.generatedAt = prev.generatedAt;
  }

  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Wrote ${path.relative(ROOT, OUT)}`);
  for (const market of markets) {
    const last = market.series[market.series.length - 1];
    const first = market.series[0];
    console.log(
      `${market.id.padEnd(3)} ${market.name.padEnd(14)} ${market.source.padEnd(32)} ` +
        `${first?.date ?? "—"} → ${last?.date ?? "—"}  ${last ? last.yoy.toFixed(2) : "—"}  n=${market.series.length}` +
        (market.quarterly.length ? `  q=${market.quarterly.length}` : ""),
    );
  }
  const be = next.breakevens;
  if (be) {
    console.log(`breakevens  ${be.source}`);
    for (const series of be.series) {
      const last = series.points[series.points.length - 1];
      console.log(`  ${series.id.padEnd(8)} ${last ? `${last.date}  ${last.value.toFixed(2)}` : "—"}  n=${series.points.length}`);
    }
  }
  for (const failure of uniqueFailures) console.log(`WARN ${failure.id}: ${failure.message}`);

  const missing = order.filter((id) => !markets.some((m) => m.id === id));
  if (missing.length || !be?.series?.length) {
    console.error(`Missing: ${missing.join(", ") || "none"}; breakevens=${Boolean(be?.series?.length)}`);
    process.exitCode = 1;
  }
}

function emptyBreakevens(): InflationSnapshot["breakevens"] {
  return {
    source: "",
    sourceDetail: "",
    sourceUrl: "",
    retrievedAt: "",
    series: [],
  };
}

function dedupeFailures(failures: { id: string; message: string }[]): { id: string; message: string }[] {
  const map = new Map<string, string>();
  for (const f of failures) {
    if (!map.has(f.id)) map.set(f.id, f.message);
  }
  return [...map.entries()].map(([id, message]) => ({ id, message }));
}

async function settle<T>(id: string, fn: () => Promise<T>): Promise<
  { id: string; ok: true; value: T } | { id: string; ok: false; error: string }
> {
  try {
    return { id, ok: true, value: await fn() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`FAIL ${id}: ${message.split("\n")[0].slice(0, 300)}`);
    return { id, ok: false, error: message.split("\n")[0].slice(0, 300) };
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
