// Pull the growth, consumer and fiscal series behind the macro trackers into
// data/macro-activity.json. Every source is keyless:
//   Federal Reserve   G.17 industrial production and capacity utilization, G.19
//                     consumer credit, bank delinquency rates (each release's XML file)
//   BEA               GDP (NIPA table 1.1.5/1.1.6), personal income and outlays
//                     (2.6, 2.8.6), federal receipts and expenditures (3.2)
//   Census            monthly retail and food services sales
//   Chicago Fed       National Activity Index
//   New York Fed      Empire State Manufacturing Survey
//   Philadelphia Fed  Manufacturing Business Outlook Survey; GDPplus, its blend of
//                     GDP and GDI growth (the yardstick for the growth index); the
//                     Aruoba-Diebold-Scotti daily business conditions index
//   U. of Michigan    Surveys of Consumers
//   U.S. Treasury     Monthly Treasury Statement, table 1 (Fiscal Data API)
//   OECD              composite leading indicators, business and consumer confidence
// Monthly history runs from 1960 where the source has it.
// A series whose source fails keeps its stored copy. Run: `npm run macro:activity`.

import path from "node:path";
import {
  ROOT,
  cleanPoints,
  fedRelease,
  fedReleasePage,
  getBuffer,
  getText,
  mergeSnapshot,
  normalizePeriod,
  parseCsv,
  readSnapshot,
  readXlsx,
  report,
  settle,
  sleep,
  writeSnapshot,
  type Cell,
  type Fresh,
} from "./macro-common.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";
import { ADS_PAGE, fetchAds } from "./nowcast-sources.ts";

const OUT = path.join(ROOT, "data", "macro-activity.json");
const FROM = "1960-01-01";

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};
const monthNumber = (name: string) => MONTHS[name.trim().slice(0, 3).toLowerCase()];

const num = (raw: Cell | string | undefined): number | null => {
  if (raw == null || raw === "" || raw === "ND" || raw === "NaN" || raw === ".") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

// --- Federal Reserve -----------------------------------------------------------

async function fetchFed(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const ip = await fedRelease("G17", ["IP.B50001.S", "IP.B00004.S", "IP.B52100.S", "CAPUTL.B50001.S"], { from: FROM, units: "raw" });
  out.set("ip_total", ip.get("IP.B50001.S")!);
  out.set("ip_mfg", ip.get("IP.B00004.S")!);
  out.set("ip_equipment", ip.get("IP.B52100.S")!);
  out.set("cap_util", ip.get("CAPUTL.B50001.S")!);
  await sleep(3000);
  const credit = await fedRelease("G19", ["DTCTL.M", "DTCTLR.M"], { from: FROM });
  out.set("consumer_credit", credit.get("DTCTL.M")!);
  out.set("revolving_credit", credit.get("DTCTLR.M")!);
  await sleep(3000);
  const delinquency = await fedRelease("CHGDEL", ["STFBQDCC%STFBAILCC_XEOP_MA.Q", "STFBQDC%STFBAILC_XEOP_MA.Q"], { from: FROM, units: "raw" });
  out.set("delinq_cards", delinquency.get("STFBQDCC%STFBAILCC_XEOP_MA.Q")!);
  out.set("delinq_consumer", delinquency.get("STFBQDC%STFBAILC_XEOP_MA.Q")!);
  if ((out.get("ip_total")?.length ?? 0) < 300) throw new Error("G.17 industrial production is short");
  return out;
}

// --- BEA ---------------------------------------------------------------------------

const BEA = "https://apps.bea.gov/national/Release/XLS/Survey/";

/** One line of a NIPA table sheet, by series code: periods "1947Q1" / "2026M10" become "1947-Q1" / "2026-10". */
function beaLine(book: Map<string, Cell[][]>, sheet: string, code: string, scale = 1): SeriesPoint[] {
  const rows = book.get(sheet);
  if (!rows) throw new Error(`BEA workbook lacks ${sheet}`);
  const header = rows.find((r) => r[0] === "Line");
  const line = rows.find((r) => r[2] === code);
  if (!header || !line) throw new Error(`BEA ${sheet} lacks ${code}`);
  const out: SeriesPoint[] = [];
  for (let c = 3; c < header.length; c++) {
    const period = String(header[c] ?? "");
    const value = num(line[c]);
    if (!/^\d{4}(Q[1-4]|M\d{2})$/.test(period) || value == null) continue;
    out.push([normalizePeriod(period), value * scale]);
  }
  return out;
}

async function fetchBea(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const gdp = readXlsx(await getBuffer(`${BEA}Section1All_xls.xlsx`, { timeout: 180000 }));
  // Millions of dollars at annual rates → billions.
  out.set("gdp_real", beaLine(gdp, "T10106-Q", "A191RX", 1e-3));
  // Chained-dollar components start in 2007; the quantity index runs from 1947.
  out.set("resinv_real", beaLine(gdp, "T10103-Q", "A011RA"));
  out.set("gdp_nominal", beaLine(gdp, "T10105-Q", "A191RC", 1e-3));
  out.set("profits_nonfin", beaLine(gdp, "T11400-Q", "W328RC", 1e-3));
  const income = readXlsx(await getBuffer(`${BEA}Section2All_xls.xlsx`, { timeout: 180000 }));
  out.set("dpi_real", beaLine(income, "T20600-M", "A067RX", 1e-3));
  out.set("income_ex_transfers_real", beaLine(income, "T20600-M", "W875RX", 1e-3));
  out.set("saving_rate", beaLine(income, "T20600-M", "A072RC"));
  // Monthly chained-dollar spending starts in 2007. Before that, nominal spending
  // deflated by the PCE price index implied by table 2.6's disposable income in
  // current and chained dollars, which matches DPCERX to a millionth since 2007.
  const chained = beaLine(income, "T20806-M", "DPCERX", 1e-3);
  const nominalDpi = new Map(beaLine(income, "T20600-M", "A067RC", 1e-3));
  const realDpi = new Map(out.get("dpi_real")!);
  const firstChained = chained[0]?.[0] ?? "9999";
  const deflated = beaLine(income, "T20600-M", "DPCERC", 1e-3).flatMap(([d, v]): SeriesPoint[] => {
    const n = nominalDpi.get(d);
    const r = realDpi.get(d);
    return d < firstChained && n && r ? [[d, (v * r) / n]] : [];
  });
  out.set("pce_real", [...deflated, ...chained]);
  const fiscal = readXlsx(await getBuffer(`${BEA}Section3All_xls.xlsx`, { timeout: 180000 }));
  // Current receipts and expenditures, and their difference (net saving),
  // leave out capital transfers: one-offs such as the 2017 repatriation tax
  // booked in a single quarter would otherwise swamp the quarterly changes.
  out.set("fed_receipts", beaLine(fiscal, "T30200-Q", "W005RC", 1e-3));
  out.set("fed_expenditures", beaLine(fiscal, "T30200-Q", "W013RC", 1e-3));
  out.set("fed_net_saving", beaLine(fiscal, "T30200-Q", "A923RC", 1e-3));
  out.set("fed_interest", beaLine(fiscal, "T30200-Q", "A091RC", 1e-3));
  for (const [id, points] of out) if (points.length < 40) throw new Error(`BEA ${id} has ${points.length} periods`);
  return out;
}

// --- Census retail sales ---------------------------------------------------------

async function fetchRetail(): Promise<Map<string, SeriesPoint[]>> {
  const book = readXlsx(await getBuffer("https://www.census.gov/retail/mrts/www/mrtssales92-present.xlsx", { timeout: 120000 }));
  const total: SeriesPoint[] = [];
  const core: SeriesPoint[] = [];
  for (const [name, rows] of book) {
    if (!/^\d{4}$/.test(name)) continue;
    const header = rows.find((r) => r.some((c) => typeof c === "string" && /^[A-Z][a-z]{2}\.? \d{4}/.test(c)));
    const adjusted = rows.findIndex((r) => typeof r[1] === "string" && /^ADJUSTED/.test(r[1]));
    if (!header || adjusted < 0) continue;
    const pick = (label: RegExp, into: SeriesPoint[]) => {
      const row = rows.slice(adjusted).find((r) => typeof r[1] === "string" && label.test(r[1].trim()));
      if (!row) return;
      header.forEach((cell, c) => {
        const m = typeof cell === "string" ? /^([A-Z][a-z]{2})\.? (\d{4})/.exec(cell) : null;
        const value = num(row[c]);
        if (m && monthNumber(m[1]) && value != null) into.push([`${m[2]}-${monthNumber(m[1])}`, value / 1000]);
      });
    };
    pick(/^Retail and food services sales, total$/, total);
    pick(/^Retail sales and food services excl motor vehicle and parts and gasoline stations$/, core);
  }
  if (total.length < 300) throw new Error(`Census retail sales has ${total.length} months`);
  return new Map([
    ["retail_sales", total],
    ["retail_core", core],
  ]);
}

// --- Regional Fed surveys and the Chicago Fed activity index ------------------

async function fetchSurveys(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const cfnai = parseCsv(await getText("https://api.data.chicagofed.org/CFNAI/cfnai-data-series-csv.csv"));
  const ma3: SeriesPoint[] = [];
  const single: SeriesPoint[] = [];
  for (const r of cfnai) {
    const m = /^(\d{4})\/(\d{2})$/.exec(r.Date ?? "");
    if (!m) continue;
    const month = `${m[1]}-${m[2]}`;
    const a = num(r.CFNAI_MA3);
    const b = num(r.CFNAI);
    if (a != null) ma3.push([month, a]);
    if (b != null) single.push([month, b]);
  }
  out.set("cfnai_ma3", ma3);
  out.set("cfnai", single);

  const empire: SeriesPoint[] = [];
  for (const r of parseCsv(await getText("https://www.newyorkfed.org/medialibrary/media/survey/empire/data/esms_seasonallyadjusted_diffusion.csv"))) {
    const value = num(r.GACDISA);
    if (/^\d{4}-\d{2}/.test(r.surveyDate ?? "") && value != null) empire.push([r.surveyDate.slice(0, 7), value]);
  }
  out.set("empire", empire);

  const philly: SeriesPoint[] = [];
  const phillyCsv = await getText(
    "https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/MBOS/Historical-Data/Diffusion-Indexes/bos_dif.csv?sc_lang=en",
  );
  for (const r of parseCsv(phillyCsv)) {
    const m = /^([A-Za-z]{3})-(\d{2})$/.exec(r.DATE ?? "");
    const value = num(r.GAC);
    if (!m || !monthNumber(m[1]) || value == null) continue;
    const yy = Number(m[2]);
    philly.push([`${yy >= 60 ? 1900 + yy : 2000 + yy}-${monthNumber(m[1])}`, value]);
  }
  out.set("philly", philly);
  for (const [id, points] of out) if (points.length < 200) throw new Error(`${id} has ${points.length} months`);
  return out;
}

// --- University of Michigan ------------------------------------------------------

async function fetchMichigan(): Promise<Map<string, SeriesPoint[]>> {
  const base = "https://www.sca.isr.umich.edu/files/";
  const read = (rows: Record<string, string>[], col: string) => {
    const out: SeriesPoint[] = [];
    for (const r of rows) {
      const mm = monthNumber(r.Month ?? "");
      const value = num(r[col]);
      if (mm && /^\d{4}$/.test(r.YYYY ?? "") && value != null) out.push([`${r.YYYY}-${mm}`, value]);
    }
    return out;
  };
  const sentiment = parseCsv(await getText(`${base}tbmics.csv`));
  const parts = parseCsv(await getText(`${base}tbmiccice.csv`));
  const out = new Map([
    ["umich_sentiment", read(sentiment, "ICS_ALL")],
    ["umich_current", read(parts, "ICC")],
    ["umich_expectations", read(parts, "ICE")],
  ]);
  for (const [id, points] of out) if (points.length < 400) throw new Error(`${id} has ${points.length} months`);
  return out;
}

// --- Monthly Treasury Statement --------------------------------------------------

type MtsRow = {
  record_date: string;
  classification_desc: string;
  classification_id: string;
  parent_id: string;
  current_month_gross_rcpt_amt: string;
  current_month_gross_outly_amt: string;
  sequence_level_nbr: string;
};

/**
 * Receipts, outlays and the deficit by month, in billions. Each statement's
 * table 1 lists every month of the prior fiscal year and the current one so
 * far, under "FY 2026"-style headers; a month takes its figures from the
 * latest statement that lists it, so revisions carry through.
 */
async function fetchMts(): Promise<Map<string, SeriesPoint[]>> {
  const fields = [
    "record_date",
    "classification_desc",
    "classification_id",
    "parent_id",
    "current_month_gross_rcpt_amt",
    "current_month_gross_outly_amt",
    "sequence_level_nbr",
  ].join(",");
  const rows: MtsRow[] = [];
  for (let page = 1; page < 20; page++) {
    const body = JSON.parse(
      await getText(
        `https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/mts/mts_table_1?fields=${fields}&sort=record_date&page%5Bsize%5D=5000&page%5Bnumber%5D=${page}`,
      ),
    ) as { data: MtsRow[]; meta: { "total-pages": number } };
    rows.push(...body.data);
    if (page >= body.meta["total-pages"]) break;
  }
  const fiscalYear = new Map<string, number>();
  for (const r of rows) {
    const fy = /^FY (\d{4})$/.exec(r.classification_desc.trim());
    if (fy) fiscalYear.set(`${r.record_date}|${r.classification_id}`, Number(fy[1]));
  }
  const best = new Map<string, { asOf: string; receipts: number; outlays: number }>();
  for (const r of rows) {
    const mm = monthNumber(r.classification_desc);
    const fy = fiscalYear.get(`${r.record_date}|${r.parent_id}`);
    if (!mm || !fy || r.classification_desc.trim().length < 3 || /year/i.test(r.classification_desc)) continue;
    const receipts = num(r.current_month_gross_rcpt_amt);
    const outlays = num(r.current_month_gross_outly_amt);
    if (receipts == null || outlays == null) continue;
    const month = `${Number(mm) >= 10 ? fy - 1 : fy}-${mm}`;
    const prev = best.get(month);
    if (!prev || r.record_date > prev.asOf) best.set(month, { asOf: r.record_date, receipts: receipts / 1e9, outlays: outlays / 1e9 });
  }
  const months = [...best.keys()].sort();
  if (months.length < 100) throw new Error(`Monthly Treasury Statement has ${months.length} months`);
  return new Map([
    ["mts_receipts", months.map((m): SeriesPoint => [m, best.get(m)!.receipts])],
    ["mts_outlays", months.map((m): SeriesPoint => [m, best.get(m)!.outlays])],
    ["mts_deficit", months.map((m): SeriesPoint => [m, best.get(m)!.outlays - best.get(m)!.receipts])],
  ]);
}

// --- OECD --------------------------------------------------------------------------

/** OECD area → the BIS-style code used across the macro snapshots. */
const OECD_AREAS: Record<string, { code: string; name: string; measures: ("LI" | "BCICP" | "CCICP")[] }> = {
  USA: { code: "US", name: "United States", measures: ["LI", "BCICP", "CCICP"] },
  GBR: { code: "GB", name: "United Kingdom", measures: ["LI", "BCICP", "CCICP"] },
  // No euro-area leading indicator: the OECD's big-four Europe aggregate
  // (France, Germany, Italy, Spain) stands in; confidence is the euro area's.
  G4E: { code: "XM", name: "Euro area", measures: ["LI"] },
  EA20: { code: "XM", name: "Euro area", measures: ["BCICP", "CCICP"] },
  JPN: { code: "JP", name: "Japan", measures: ["LI", "BCICP", "CCICP"] },
  AUS: { code: "AU", name: "Australia", measures: ["LI", "BCICP", "CCICP"] },
  CAN: { code: "CA", name: "Canada", measures: ["LI", "BCICP", "CCICP"] },
  CHN: { code: "CN", name: "China", measures: ["LI", "BCICP", "CCICP"] },
  IND: { code: "IN", name: "India", measures: ["LI", "BCICP", "CCICP"] },
  KOR: { code: "KR", name: "Korea", measures: ["LI", "BCICP", "CCICP"] },
  IDN: { code: "ID", name: "Indonesia", measures: ["LI", "BCICP", "CCICP"] },
  BRA: { code: "BR", name: "Brazil", measures: ["LI", "BCICP", "CCICP"] },
  MEX: { code: "MX", name: "Mexico", measures: ["LI", "BCICP", "CCICP"] },
  TUR: { code: "TR", name: "Turkey", measures: ["LI", "BCICP", "CCICP"] },
  ZAF: { code: "ZA", name: "South Africa", measures: ["LI", "BCICP", "CCICP"] },
};
const OECD_PREFIX = { LI: "cli", BCICP: "bci", CCICP: "cci" } as const;
const OECD_NAME = { LI: "leading indicator", BCICP: "business confidence", CCICP: "consumer confidence" } as const;
const OECD_URL = "https://data-explorer.oecd.org/";

async function fetchOecd(): Promise<Map<string, SeriesPoint[]>> {
  const areas = Object.keys(OECD_AREAS).join("+");
  const csv = await getText(
    `https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI,4.1/${areas}.M.LI+BCICP+CCICP.IX..AA.IX..H?startPeriod=1960-01&dimensionAtObservation=AllDimensions&format=csvfile`,
    // The OECD service answers 500 now and then; it clears on a retry.
    { timeout: 180000, tries: 5 },
  );
  const out = new Map<string, SeriesPoint[]>();
  for (const r of parseCsv(csv)) {
    const area = OECD_AREAS[r.REF_AREA];
    const measure = r.MEASURE as keyof typeof OECD_PREFIX;
    const value = num(r.OBS_VALUE);
    if (!area || !area.measures.includes(measure) || !/^\d{4}-\d{2}$/.test(r.TIME_PERIOD ?? "") || value == null) continue;
    const id = `${OECD_PREFIX[measure]}.${area.code}`;
    if (!out.has(id)) out.set(id, []);
    out.get(id)!.push([r.TIME_PERIOD, value]);
  }
  if ((out.get("cli.US")?.length ?? 0) < 200) throw new Error("OECD US leading indicator is short");
  return out;
}

// --- Philadelphia Fed GDPplus -------------------------------------------------------

const GDPPLUS_PAGE = "https://www.philadelphiafed.org/surveys-and-data/real-time-data-research/gdpplus";
const GDPPLUS_FILE = "https://www.philadelphiafed.org/-/media/FRBP/Assets/Surveys-And-Data/gdpplus/GDPplus_Vintages.xlsx";

/** One column per vintage, oldest first: each quarter's latest estimate is the last number in its row. */
function parseGdpplus(rows: Cell[][]): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (const row of rows) {
    const m = /^(\d{4}):0?([1-4])$/.exec(String(row[0] ?? "").trim());
    if (!m) continue;
    for (let c = row.length - 1; c >= 1; c--) {
      const v = row[c];
      if (typeof v === "number" && Number.isFinite(v)) {
        out.push([`${m[1]}-Q${m[2]}`, v]);
        break;
      }
    }
  }
  return out;
}

async function fetchGdpplus(): Promise<Map<string, SeriesPoint[]>> {
  const book = readXlsx(await getBuffer(GDPPLUS_FILE, { timeout: 120000 }));
  const points = parseGdpplus([...book.values()][0] ?? []);
  if (points.length < 200) throw new Error(`GDPplus has ${points.length} quarters`);
  return new Map([["gdpplus", points]]);
}

// --- Assemble ----------------------------------------------------------------------

function meta(): Record<string, Omit<Fresh, "points">> {
  const fed = (rel: string, name: string, detail: string, unit: string, freq: "M" | "Q" = "M") => ({ name, source: "Federal Reserve", sourceUrl: fedReleasePage(rel), detail, unit, freq });
  const bea = (name: string, detail: string, unit: string, freq: "M" | "Q") => ({
    name,
    source: "BEA",
    sourceUrl: "https://apps.bea.gov/iTable/?reqid=19&step=2&isuri=1&categories=survey",
    detail,
    unit,
    freq,
  });
  const out: Record<string, Omit<Fresh, "points">> = {
    ip_total: fed("G17", "Industrial production", "G.17, industrial production, total index, seasonally adjusted (IP.B50001.S).", "index, 2022 = 100"),
    ip_mfg: fed("G17", "Manufacturing output", "G.17, industrial production, manufacturing (SIC), seasonally adjusted (IP.B00004.S).", "index, 2022 = 100"),
    ip_equipment: fed("G17", "Business equipment output", "G.17, industrial production, business equipment, seasonally adjusted (IP.B52100.S).", "index, 2022 = 100"),
    cap_util: fed("G17", "Capacity utilization", "G.17, capacity utilization, total industry, seasonally adjusted (CAPUTL.B50001.S).", "% of capacity"),
    consumer_credit: fed("G19", "Consumer credit", "G.19, total consumer credit owned and securitized, seasonally adjusted, level (DTCTL.M).", "US$ billions"),
    revolving_credit: fed("G19", "Revolving consumer credit", "G.19, revolving consumer credit owned and securitized, seasonally adjusted, level (DTCTLR.M).", "US$ billions"),
    delinq_cards: fed("CHGDEL", "Credit card delinquency rate", "Delinquency rate on credit card loans, all commercial banks, seasonally adjusted (STFBQDCC%STFBAILCC_XEOP_MA.Q).", "%", "Q"),
    delinq_consumer: fed("CHGDEL", "Consumer loan delinquency rate", "Delinquency rate on consumer loans, all commercial banks, seasonally adjusted (STFBQDC%STFBAILC_XEOP_MA.Q).", "%", "Q"),
    gdp_real: bea("Real GDP", "NIPA table 1.1.6, real gross domestic product, chained dollars, seasonally adjusted at annual rates (A191RX).", "US$ billions, chained", "Q"),
    gdp_nominal: bea("Nominal GDP", "NIPA table 1.1.5, gross domestic product, seasonally adjusted at annual rates (A191RC).", "US$ billions", "Q"),
    profits_nonfin: bea("Nonfinancial corporate profits", "NIPA table 1.14, profits after tax with inventory valuation and capital consumption adjustments, domestic nonfinancial corporate business, seasonally adjusted at annual rates (W328RC).", "US$ billions", "Q"),
    dpi_real: bea("Real disposable income", "NIPA table 2.6, real disposable personal income, chained dollars, seasonally adjusted at annual rates (A067RX).", "US$ billions, chained", "M"),
    income_ex_transfers_real: bea("Real income excluding transfers", "NIPA table 2.6, real personal income excluding current transfer receipts, chained dollars, seasonally adjusted at annual rates (W875RX).", "US$ billions, chained", "M"),
    saving_rate: bea("Personal saving rate", "NIPA table 2.6, personal saving as a percentage of disposable personal income (A072RC).", "%", "M"),
    pce_real: bea("Real consumer spending", "NIPA table 2.8.6, real personal consumption expenditures, chained dollars, seasonally adjusted at annual rates (DPCERX), from 2007; before that, table 2.6 spending (DPCERC) deflated by the PCE price index implied by disposable income in current and chained dollars (A067RC, A067RX).", "US$ billions, chained", "M"),
    resinv_real: bea("Real residential investment", "NIPA table 1.1.3, real private residential fixed investment, quantity index, seasonally adjusted (A011RA).", "index, 2017 = 100", "Q"),
    ads: { name: "ADS business conditions index", source: "Philadelphia Fed", sourceUrl: ADS_PAGE, detail: "Aruoba-Diebold-Scotti business conditions index: a daily estimate of real activity from weekly jobless claims, monthly payrolls, industrial production, real personal income less transfers, real manufacturing and trade sales, and quarterly real GDP. Zero is average growth; units are standard deviations. Stored as monthly averages of the daily readings (the current month averages the days so far); the whole history is re-estimated with each update.", unit: "index", freq: "M" },
    gdpplus: { name: "GDPplus", source: "Philadelphia Fed", sourceUrl: GDPPLUS_PAGE, detail: "GDPplus, the Philadelphia Fed's estimate of quarterly real output growth from GDP and GDI together, percent at an annual rate; latest vintage (GDPplus_Vintages.xlsx).", unit: "% q/q annualized", freq: "Q" },
    fed_receipts: bea("Federal current receipts", "NIPA table 3.2, federal government current receipts, seasonally adjusted at annual rates (W005RC).", "US$ billions", "Q"),
    fed_expenditures: bea("Federal current expenditures", "NIPA table 3.2, federal government current expenditures, seasonally adjusted at annual rates (W013RC).", "US$ billions", "Q"),
    fed_net_saving: bea("Federal net saving", "NIPA table 3.2, net federal government saving: current receipts less current expenditures, seasonally adjusted at annual rates (A923RC).", "US$ billions", "Q"),
    fed_interest: bea("Federal interest payments", "NIPA table 3.2, federal government interest payments, seasonally adjusted at annual rates (A091RC).", "US$ billions", "Q"),
    retail_sales: { name: "Retail sales", source: "Census Bureau", sourceUrl: "https://www.census.gov/retail/sales.html", detail: "Monthly retail and food services sales, total, seasonally adjusted.", unit: "US$ billions", freq: "M" },
    retail_core: { name: "Retail sales ex autos and gas", source: "Census Bureau", sourceUrl: "https://www.census.gov/retail/sales.html", detail: "Monthly retail and food services sales excluding motor vehicles and parts and gasoline stations, seasonally adjusted.", unit: "US$ billions", freq: "M" },
    cfnai_ma3: { name: "Chicago Fed National Activity Index, 3-month average", source: "Chicago Fed", sourceUrl: "https://www.chicagofed.org/research/data/cfnai/current-data", detail: "Weighted average of 85 monthly indicators of national activity, 3-month moving average. Zero is trend growth; below −0.7 has tended to mark recessions.", unit: "index", freq: "M" },
    cfnai: { name: "Chicago Fed National Activity Index", source: "Chicago Fed", sourceUrl: "https://www.chicagofed.org/research/data/cfnai/current-data", detail: "Weighted average of 85 monthly indicators of national activity. Zero is trend growth.", unit: "index", freq: "M" },
    empire: { name: "Empire State general business conditions", source: "New York Fed", sourceUrl: "https://www.newyorkfed.org/survey/empire/empiresurvey_overview", detail: "Empire State Manufacturing Survey, general business conditions, current, seasonally adjusted diffusion index (GACDISA).", unit: "diffusion index", freq: "M" },
    philly: { name: "Philadelphia Fed general activity", source: "Philadelphia Fed", sourceUrl: "https://www.philadelphiafed.org/surveys-and-data/regional-economic-analysis/manufacturing-business-outlook-survey", detail: "Manufacturing Business Outlook Survey, general activity, current, seasonally adjusted diffusion index (GAC).", unit: "diffusion index", freq: "M" },
    umich_sentiment: { name: "Consumer sentiment", source: "University of Michigan", sourceUrl: "https://www.sca.isr.umich.edu/", detail: "Surveys of Consumers, index of consumer sentiment (1966Q1 = 100).", unit: "index", freq: "M" },
    umich_current: { name: "Current economic conditions", source: "University of Michigan", sourceUrl: "https://www.sca.isr.umich.edu/", detail: "Surveys of Consumers, index of current economic conditions.", unit: "index", freq: "M" },
    umich_expectations: { name: "Consumer expectations", source: "University of Michigan", sourceUrl: "https://www.sca.isr.umich.edu/", detail: "Surveys of Consumers, index of consumer expectations.", unit: "index", freq: "M" },
    mts_receipts: { name: "Federal receipts, monthly", source: "U.S. Treasury", sourceUrl: "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/", detail: "Monthly Treasury Statement, table 1, gross receipts of the month, not seasonally adjusted.", unit: "US$ billions", freq: "M" },
    mts_outlays: { name: "Federal outlays, monthly", source: "U.S. Treasury", sourceUrl: "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/", detail: "Monthly Treasury Statement, table 1, gross outlays of the month, not seasonally adjusted.", unit: "US$ billions", freq: "M" },
    mts_deficit: { name: "Federal deficit, monthly", source: "U.S. Treasury", sourceUrl: "https://fiscaldata.treasury.gov/datasets/monthly-treasury-statement/", detail: "Monthly Treasury Statement, table 1, outlays less receipts of the month, not seasonally adjusted.", unit: "US$ billions", freq: "M" },
  };
  for (const [oecdArea, area] of Object.entries(OECD_AREAS)) {
    for (const measure of area.measures) {
      out[`${OECD_PREFIX[measure]}.${area.code}`] = {
        name: `${area.name} ${OECD_NAME[measure]}`,
        source: "OECD",
        sourceUrl: OECD_URL,
        detail:
          measure === "LI"
            ? `Composite leading indicator, amplitude adjusted (long-term average = 100), ${oecdArea === "G4E" ? "France, Germany, Italy and Spain combined" : oecdArea} (DF_CLI ${oecdArea}.M.LI).`
            : `${measure === "BCICP" ? "Business" : "Consumer"} confidence indicator, amplitude adjusted (long-term average = 100) (DF_CLI ${oecdArea}.M.${measure}).`,
        unit: "index, 100 = long-term average",
        freq: "M",
      };
    }
  }
  return out;
}

async function main(): Promise<void> {
  const prev = readSnapshot(OUT);
  const META = meta();
  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  const put = (id: string, points: SeriesPoint[]) => {
    if (META[id]) fresh.set(id, { ...META[id], points: cleanPoints(points) });
  };
  const fail = (prefix: string[], error: string) => {
    for (const id of Object.keys(META)) if (prefix.some((p) => id === p || id.startsWith(`${p}.`))) failures.set(id, error);
  };

  const groups = [
    ["fed", fetchFed, ["ip_total", "ip_mfg", "ip_equipment", "cap_util", "consumer_credit", "revolving_credit", "delinq_cards", "delinq_consumer"]],
    ["bea", fetchBea, ["gdp_real", "resinv_real", "gdp_nominal", "profits_nonfin", "dpi_real", "income_ex_transfers_real", "saving_rate", "pce_real", "fed_receipts", "fed_expenditures", "fed_net_saving", "fed_interest"]],
    ["gdpplus", fetchGdpplus, ["gdpplus"]],
    ["ads", fetchAds, ["ads"]],
    ["census", fetchRetail, ["retail_sales", "retail_core"]],
    ["surveys", fetchSurveys, ["cfnai_ma3", "cfnai", "empire", "philly"]],
    ["umich", fetchMichigan, ["umich_sentiment", "umich_current", "umich_expectations"]],
    ["mts", fetchMts, ["mts_receipts", "mts_outlays", "mts_deficit"]],
    ["oecd", fetchOecd, ["cli", "bci", "cci"]],
  ] as const;
  const results = await Promise.all(groups.map(([id, fn]) => settle(id, fn)));
  groups.forEach(([, , prefixes], i) => {
    const result = results[i];
    if (result.ok) for (const [id, points] of result.value) put(id, points);
    else fail([...prefixes], result.error);
  });

  const expected = Object.keys(META).filter((id) => fresh.has(id) || prev?.series[id] != null);
  if (!expected.length) throw new Error("no source returned any series");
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
