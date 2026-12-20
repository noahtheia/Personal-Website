// Pull the US labor, inflation and housing indicators behind the macro
// trackers into data/macro-us.json. Every source is keyless:
//   BLS public API        payrolls, household survey, JOLTS, CPI detail, PPI, import prices
//   Census Bureau         housing starts, permits, new home sales and inventory (history workbooks)
//   FHFA                  purchase-only house price index, monthly, seasonally adjusted
//   Freddie Mac           Primary Mortgage Market Survey, weekly 30- and 15-year rates
//   University of Michigan  one-year and five-to-ten-year inflation expectations
// History runs from 1960 where the source has it. The BLS API serves ten years
// per keyless request, so each run fetches the last ten years and any history
// the stored file lacks, and lays them over the stored copy.
// A series whose source fails keeps its stored copy. Run: `npm run macro:us`.

import path from "node:path";
import {
  ROOT,
  cleanPoints,
  excelMonth,
  getBuffer,
  getText,
  historyPlan,
  mergeSnapshot,
  parseCsv,
  readSnapshot,
  readXlsx,
  report,
  settle,
  sleep,
  splicePoints,
  writeSnapshot,
  type Cell,
  type Fresh,
} from "./macro-common.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-us.json");
/** First year kept for every source. */
export const START_YEAR = 1960;

/** `since`: the first year BLS has the series, when that is after START_YEAR. */
type BlsSpec = { id: string; code: string; name: string; unit: string; detail: string; since?: number };

const BLS_URL = "https://www.bls.gov/";

const BLS: BlsSpec[] = [
  // Labor
  { id: "payems", code: "CES0000000001", name: "Nonfarm payrolls", unit: "thousands", detail: "Total nonfarm employment, establishment survey, seasonally adjusted (CES0000000001)." },
  { id: "unrate", code: "LNS14000000", name: "Unemployment rate", unit: "%", detail: "Unemployment rate, 16 and over, seasonally adjusted (LNS14000000)." },
  { id: "u6", code: "LNS13327709", name: "U-6 underemployment rate", unit: "%", detail: "Unemployed plus marginally attached plus part time for economic reasons, seasonally adjusted (LNS13327709).", since: 1994 },
  { id: "civpart", code: "LNS11300000", name: "Labor force participation", unit: "%", detail: "Participation rate, 16 and over, seasonally adjusted (LNS11300000)." },
  { id: "epop_prime", code: "LNS12300060", name: "Prime-age employment rate", unit: "%", detail: "Employment-population ratio, 25 to 54, seasonally adjusted (LNS12300060)." },
  { id: "unemployed", code: "LNS13000000", name: "Unemployed persons", unit: "thousands", detail: "Unemployment level, 16 and over, seasonally adjusted (LNS13000000)." },
  { id: "ahe", code: "CES0500000003", name: "Average hourly earnings", unit: "$", detail: "Average hourly earnings of all employees, total private, seasonally adjusted (CES0500000003).", since: 2006 },
  { id: "hours", code: "CES0500000002", name: "Average weekly hours", unit: "hours", detail: "Average weekly hours of all employees, total private, seasonally adjusted (CES0500000002).", since: 2006 },
  { id: "agg_hours", code: "CES0500000016", name: "Aggregate weekly hours", unit: "index, 2007 = 100", detail: "Index of aggregate weekly hours of all employees, total private, seasonally adjusted (CES0500000016).", since: 2006 },
  { id: "agg_hours_prod", code: "CES0500000034", name: "Aggregate weekly hours, production and nonsupervisory", unit: "index, 2002 = 100", detail: "Index of aggregate weekly hours of production and nonsupervisory employees, total private, seasonally adjusted (CES0500000034); stands in for all employees before 2006.", since: 1964 },
  { id: "ahe_prod", code: "CES0500000008", name: "Average hourly earnings, production and nonsupervisory", unit: "$", detail: "Average hourly earnings of production and nonsupervisory employees, total private, seasonally adjusted (CES0500000008); stands in for all employees before 2006.", since: 1964 },
  { id: "hours_prod", code: "CES0500000007", name: "Average weekly hours, production and nonsupervisory", unit: "hours", detail: "Average weekly hours of production and nonsupervisory employees, total private, seasonally adjusted (CES0500000007); stands in for all employees before 2006.", since: 1964 },
  { id: "temp_help", code: "CES6056132001", name: "Temporary help employment", unit: "thousands", detail: "Temporary help services employment, seasonally adjusted (CES6056132001).", since: 1990 },
  { id: "jolts_openings", code: "JTS000000000000000JOL", name: "Job openings", unit: "thousands", detail: "JOLTS job openings, total nonfarm, seasonally adjusted (JTS000000000000000JOL).", since: 2000 },
  { id: "jolts_quits", code: "JTS000000000000000QUR", name: "Quits rate", unit: "%", detail: "JOLTS quits rate, total nonfarm, seasonally adjusted (JTS000000000000000QUR).", since: 2000 },
  { id: "jolts_hires", code: "JTS000000000000000HIR", name: "Hires rate", unit: "%", detail: "JOLTS hires rate, total nonfarm, seasonally adjusted (JTS000000000000000HIR).", since: 2000 },
  { id: "jolts_layoffs", code: "JTS000000000000000LDR", name: "Layoffs and discharges rate", unit: "%", detail: "JOLTS layoffs and discharges rate, total nonfarm, seasonally adjusted (JTS000000000000000LDR).", since: 2000 },
  // Inflation
  { id: "cpi", code: "CUSR0000SA0", name: "CPI, all items", unit: "index", detail: "CPI-U all items, seasonally adjusted (CUSR0000SA0)." },
  { id: "core_cpi", code: "CUSR0000SA0L1E", name: "Core CPI", unit: "index", detail: "CPI-U all items less food and energy, seasonally adjusted (CUSR0000SA0L1E)." },
  { id: "supercore", code: "CUSR0000SASL2RS", name: "Services less shelter", unit: "index", detail: "CPI-U services less rent of shelter, seasonally adjusted (CUSR0000SASL2RS).", since: 1985 },
  { id: "core_goods", code: "CUSR0000SACL1E", name: "Core goods", unit: "index", detail: "CPI-U commodities less food and energy commodities, seasonally adjusted (CUSR0000SACL1E)." },
  { id: "shelter", code: "CUSR0000SAH1", name: "Shelter", unit: "index", detail: "CPI-U shelter, seasonally adjusted (CUSR0000SAH1)." },
  { id: "oer", code: "CUSR0000SEHC", name: "Owners' equivalent rent", unit: "index", detail: "CPI-U owners' equivalent rent of residences, seasonally adjusted (CUSR0000SEHC).", since: 1983 },
  { id: "rent", code: "CUSR0000SEHA", name: "Rent of primary residence", unit: "index", detail: "CPI-U rent of primary residence, seasonally adjusted (CUSR0000SEHA).", since: 1981 },
  { id: "ppi_fd", code: "WPSFD4", name: "PPI final demand", unit: "index", detail: "Producer price index, final demand, seasonally adjusted (WPSFD4).", since: 2009 },
  { id: "ppi_core", code: "WPSFD49116", name: "PPI ex food, energy, trade", unit: "index", detail: "PPI final demand less foods, energy and trade services, seasonally adjusted (WPSFD49116).", since: 2013 },
  { id: "import_prices", code: "EIUIR", name: "Import prices", unit: "index", detail: "Import price index, all commodities, not seasonally adjusted (EIUIR).", since: 1982 },
  { id: "import_ex_fuel", code: "EIUIREXFUELS", name: "Import prices ex fuel", unit: "index", detail: "Import price index, all imports excluding fuels, not seasonally adjusted (EIUIREXFUELS).", since: 2001 },
];

type BlsJson = {
  status?: string;
  message?: string[];
  Results?: { series?: { seriesID: string; data?: { year: string; period: string; value: string }[] }[] };
};

/** BLS series by code, from the stored copy where it has history and from the API for the rest. */
async function fetchBls(stored: Map<string, SeriesPoint[]>): Promise<Map<string, SeriesPoint[]>> {
  const key = process.env.BLS_API_KEY?.trim();
  const span = key ? 20 : 10;
  const perQuery = key ? 50 : 25;
  const end = new Date().getUTCFullYear();
  const byCode = new Map<string, SeriesPoint[]>(BLS.map((s) => [s.code, []]));
  const storedFrom = new Map(BLS.map((s) => {
    const points = stored.get(s.code);
    return [s.code, points?.length ? Number(points[0][0].slice(0, 4)) : null] as const;
  }));
  const plan = historyPlan(BLS.map((s) => ({ code: s.code, since: Math.max(START_YEAR, s.since ?? START_YEAR) })), storedFrom, end, span, perQuery);
  console.log(`BLS: ${plan.length} request(s): ${plan.map((w) => `${w.start}–${w.end} × ${w.codes.length}`).join(", ")}`);
  for (const window of plan) {
    const body: Record<string, unknown> = { seriesid: window.codes, startyear: String(window.start), endyear: String(window.end) };
    if (key) body.registrationkey = key;
    let json: BlsJson | null = null;
    let last = "";
    for (const url of ["https://api.bls.gov/publicAPI/v2/timeseries/data/", "https://api.bls.gov/publicAPI/v1/timeseries/data/"]) {
      try {
        json = JSON.parse(
          await getText(url, {
            timeout: 60000,
            init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
          }),
        ) as BlsJson;
        if (json.status === "REQUEST_SUCCEEDED") break;
        last = `${json.status} ${(json.message ?? []).join(" ")}`;
        json = null;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
    }
    if (!json) {
      // Missing history is fetched again next run; the recent window is what keeps the data current.
      if (window.end < end) {
        console.warn(`BLS ${window.start}–${window.end}: ${last}; history left for the next run`);
        continue;
      }
      throw new Error(`BLS ${window.start}–${window.end}: ${last}`);
    }
    for (const series of json.Results?.series ?? []) {
      const bucket = byCode.get(series.seriesID);
      if (!bucket) continue;
      for (const row of series.data ?? []) {
        if (!/^M(0[1-9]|1[0-2])$/.test(row.period)) continue;
        const value = Number(row.value);
        if (row.value.trim() === "" || !Number.isFinite(value)) continue;
        bucket.push([`${row.year}-${row.period.slice(1)}`, value]);
      }
    }
    await sleep(500);
  }
  // Fetched months override the stored ones; months not fetched keep the stored values.
  return new Map(BLS.map((s) => [s.code, splicePoints(stored.get(s.code) ?? [], byCode.get(s.code) ?? []).filter(([d]) => d >= `${START_YEAR}-01`)]));
}

// --- Census ------------------------------------------------------------------

const CENSUS_UA_HEADERS = { accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*" };

/** Column `col` of the dated rows in a Census history sheet. */
function censusColumn(rows: Cell[][], col: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (const row of rows) {
    const date = row[0];
    const value = row[col];
    if (typeof date !== "number" || date < 20000 || typeof value !== "number") continue;
    const month = excelMonth(date);
    if (month >= `${START_YEAR}-01`) out.push([month, value]);
  }
  return out;
}

async function censusSheet(url: string, sheet: string): Promise<Cell[][]> {
  const book = readXlsx(await getBuffer(url, { init: { headers: CENSUS_UA_HEADERS } }));
  const rows = book.get(sheet);
  if (!rows) throw new Error(`${path.basename(url)}: no sheet "${sheet}"`);
  return rows;
}

/** Find the header cell matching `pattern` in the first rows of a sheet: returns its column. */
function findColumn(rows: Cell[][], pattern: RegExp, from = 0): number {
  for (const row of rows.slice(0, 12)) {
    for (let c = from; c < row.length; c++) {
      if (typeof row[c] === "string" && pattern.test(row[c] as string)) return c;
    }
  }
  throw new Error(`no column ${pattern}`);
}

async function fetchCensus(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const starts = await censusSheet("https://www.census.gov/construction/nrc/xls/starts_cust.xlsx", "Seasonally Adjusted");
  out.set("starts", censusColumn(starts, 1));
  const permits = await censusSheet("https://www.census.gov/construction/nrc/xls/permits_cust.xlsx", "Seasonally Adjusted");
  out.set("permits", censusColumn(permits, 1));
  const sold = await censusSheet("https://www.census.gov/construction/nrs/xls/sold_cust.xlsx", "Monthly");
  // Not-seasonally-adjusted columns come first; the US seasonally adjusted rate starts the second block.
  out.set("new_home_sales", censusColumn(sold, findColumn(sold, /seasonally adjusted annual rate/i)));
  const forSale = await censusSheet("https://www.census.gov/construction/nrs/xls/fsale_cust.xlsx", "Monthly");
  const saBlock = findColumn(forSale, /^seasonally adjusted$/i);
  out.set("new_homes_for_sale", censusColumn(forSale, saBlock));
  out.set("months_supply", censusColumn(forSale, saBlock + 1));
  for (const [id, points] of out) if (points.length < 200) throw new Error(`Census ${id} has ${points.length} months`);
  return out;
}

async function fetchFhfa(): Promise<SeriesPoint[]> {
  const book = readXlsx(await getBuffer("https://www.fhfa.gov/hpi/download/monthly/hpi_po_monthly_hist.xlsx"));
  const rows = [...book.values()][0] ?? [];
  const col = findColumn(rows, /^USA[\s\S]*\(SA\)/);
  const points = censusColumn(rows, col);
  if (points.length < 200) throw new Error(`FHFA has ${points.length} months`);
  return points;
}

async function fetchPmms(): Promise<{ y30: SeriesPoint[]; y15: SeriesPoint[] }> {
  const rows = parseCsv(await getText("https://www.freddiemac.com/pmms/docs/PMMS_history.csv"));
  const y30: SeriesPoint[] = [];
  const y15: SeriesPoint[] = [];
  for (const row of rows) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(row.date?.trim() ?? "");
    if (!m) continue;
    const date = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    if (date < `${START_YEAR}-01-01`) continue;
    const a = Number(row.pmms30);
    const b = Number(row.pmms15);
    if (row.pmms30?.trim() && Number.isFinite(a)) y30.push([date, a]);
    if (row.pmms15?.trim() && Number.isFinite(b)) y15.push([date, b]);
  }
  if (y30.length < 500) throw new Error(`PMMS has ${y30.length} weeks`);
  return { y30, y15 };
}

const MONTHS: Record<string, string> = {
  January: "01", February: "02", March: "03", April: "04", May: "05", June: "06",
  July: "07", August: "08", September: "09", October: "10", November: "11", December: "12",
};

async function fetchUmich(): Promise<{ y1: SeriesPoint[]; y5: SeriesPoint[] }> {
  const rows = parseCsv(await getText("https://www.sca.isr.umich.edu/files/tbmpx1px5.csv"));
  const y1: SeriesPoint[] = [];
  const y5: SeriesPoint[] = [];
  for (const row of rows) {
    const mm = MONTHS[row.Month?.trim()];
    const year = row.YYYY?.trim();
    if (!mm || !/^\d{4}$/.test(year)) continue;
    const date = `${year}-${mm}`;
    if (date < `${START_YEAR}-01`) continue;
    if (row.PX_MD?.trim() && Number.isFinite(Number(row.PX_MD))) y1.push([date, Number(row.PX_MD)]);
    if (row.PX5_MD?.trim() && Number.isFinite(Number(row.PX5_MD))) y5.push([date, Number(row.PX5_MD)]);
  }
  if (y1.length < 200) throw new Error(`UMich has ${y1.length} months`);
  return { y1, y5 };
}

// --- Assemble ----------------------------------------------------------------

const CENSUS_URL = "https://www.census.gov/construction/";

const META: Record<string, Omit<Fresh, "points">> = {
  ...Object.fromEntries(
    BLS.map((s) => [s.id, { name: s.name, source: "U.S. Bureau of Labor Statistics", sourceUrl: BLS_URL, detail: s.detail, unit: s.unit, freq: "M" as const }]),
  ),
  starts: { name: "Housing starts", source: "U.S. Census Bureau", sourceUrl: `${CENSUS_URL}nrc/`, detail: "New privately-owned housing units started, total, seasonally adjusted annual rate (starts_cust.xlsx).", unit: "thousands, annual rate", freq: "M" },
  permits: { name: "Building permits", source: "U.S. Census Bureau", sourceUrl: `${CENSUS_URL}nrc/`, detail: "New privately-owned housing units authorized by building permits, total, seasonally adjusted annual rate (permits_cust.xlsx).", unit: "thousands, annual rate", freq: "M" },
  new_home_sales: { name: "New home sales", source: "U.S. Census Bureau", sourceUrl: `${CENSUS_URL}nrs/`, detail: "New single-family houses sold, seasonally adjusted annual rate (sold_cust.xlsx).", unit: "thousands, annual rate", freq: "M" },
  new_homes_for_sale: { name: "New homes for sale", source: "U.S. Census Bureau", sourceUrl: `${CENSUS_URL}nrs/`, detail: "New single-family houses for sale at the end of the month, seasonally adjusted (fsale_cust.xlsx).", unit: "thousands", freq: "M" },
  months_supply: { name: "Months' supply of new homes", source: "U.S. Census Bureau", sourceUrl: `${CENSUS_URL}nrs/`, detail: "Months' supply of new houses for sale at the current sales rate, seasonally adjusted (fsale_cust.xlsx).", unit: "months", freq: "M" },
  fhfa_hpi: { name: "FHFA house price index", source: "Federal Housing Finance Agency", sourceUrl: "https://www.fhfa.gov/data/hpi", detail: "Purchase-only house price index, United States, seasonally adjusted, January 1991 = 100 (hpi_po_monthly_hist.xlsx).", unit: "index", freq: "M" },
  mortgage30: { name: "30-year mortgage rate", source: "Freddie Mac", sourceUrl: "https://www.freddiemac.com/pmms", detail: "Primary Mortgage Market Survey, 30-year fixed rate, weekly.", unit: "%", freq: "W" },
  mortgage15: { name: "15-year mortgage rate", source: "Freddie Mac", sourceUrl: "https://www.freddiemac.com/pmms", detail: "Primary Mortgage Market Survey, 15-year fixed rate, weekly.", unit: "%", freq: "W" },
  umich_1y: { name: "Expected inflation, next year", source: "University of Michigan", sourceUrl: "https://www.sca.isr.umich.edu/", detail: "Surveys of Consumers, median expected price change over the next 12 months (table 32, PX_MD).", unit: "%", freq: "M" },
  umich_5y: { name: "Expected inflation, 5–10 years", source: "University of Michigan", sourceUrl: "https://www.sca.isr.umich.edu/", detail: "Surveys of Consumers, median expected price change over the next 5 to 10 years (table 32, PX5_MD).", unit: "%", freq: "M" },
};

async function main(): Promise<void> {
  const prev = readSnapshot(OUT);
  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  const put = (id: string, points: SeriesPoint[]) => fresh.set(id, { ...META[id], points: cleanPoints(points) });
  const fail = (ids: string[], error: string) => ids.forEach((id) => failures.set(id, error));

  const storedBls = new Map(BLS.map((s) => [s.code, prev?.series[s.id]?.points ?? []]));
  const [bls, census, fhfa, pmms, umich] = await Promise.all([
    settle("bls", () => fetchBls(storedBls)),
    settle("census", fetchCensus),
    settle("fhfa", fetchFhfa),
    settle("pmms", fetchPmms),
    settle("umich", fetchUmich),
  ]);
  if (bls.ok) {
    for (const spec of BLS) {
      const points = bls.value.get(spec.code) ?? [];
      if (points.length >= 24) put(spec.id, points);
      else failures.set(spec.id, `BLS returned ${points.length} months for ${spec.code}`);
    }
  } else fail(BLS.map((s) => s.id), bls.error);
  if (census.ok) for (const [id, points] of census.value) put(id, points);
  else fail(["starts", "permits", "new_home_sales", "new_homes_for_sale", "months_supply"], census.error);
  if (fhfa.ok) put("fhfa_hpi", fhfa.value);
  else fail(["fhfa_hpi"], fhfa.error);
  if (pmms.ok) {
    put("mortgage30", pmms.value.y30);
    put("mortgage15", pmms.value.y15);
  } else fail(["mortgage30", "mortgage15"], pmms.error);
  if (umich.ok) {
    put("umich_1y", umich.value.y1);
    put("umich_5y", umich.value.y5);
  } else fail(["umich_1y", "umich_5y"], umich.error);

  const expected = Object.keys(META);
  const { snapshot, refreshed, changed } = mergeSnapshot(prev, fresh, expected, failures);
  writeSnapshot(OUT, snapshot);
  console.log(`${changed ? "Wrote" : "Unchanged:"} ${path.relative(ROOT, OUT)}`);
  report(snapshot, expected, refreshed);
  if (refreshed < expected.length * 0.7) {
    console.error(`Only ${refreshed} of ${expected.length} series refreshed.`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
