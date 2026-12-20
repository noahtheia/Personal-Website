// Pull the series behind the macro tracker's signal pages (recession risk,
// policy stance, commodities, valuation) into data/macro-signals.json. Every
// source is keyless:
//   New York Fed     yield-curve recession probability and NBER recession months,
//                    Laubach-Williams and Holston-Laubach-Williams natural rates
//                    of interest, the Global Supply Chain Pressure Index, and the
//                    Adrian-Crump-Moench 10-year term premium
//   Federal Reserve  Senior Loan Officer Opinion Survey; financial accounts (Z.1)
//                    market value of nonfinancial corporate equity
//   World Bank       commodity price indexes and prices (the Pink Sheet)
// A series whose source fails keeps its stored copy. Run: `npm run macro:signals`.

import path from "node:path";
import {
  FED_DDP,
  ROOT,
  cleanPoints,
  ddpPackage,
  excelMonth,
  getBuffer,
  getText,
  mergeSnapshot,
  normalizePeriod,
  readSnapshot,
  readXls,
  readXlsx,
  report,
  settle,
  unzip,
  writeSnapshot,
  type Cell,
  type Fresh,
} from "./macro-common.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-signals.json");
const NYFED = "https://www.newyorkfed.org/medialibrary/";
const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** "31-Jan-1998" → "1998-01". */
function dayMonthYear(s: Cell): string | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(s ?? "").trim());
  const month = m ? MONTHS[m[2].toLowerCase()] : undefined;
  return m && month ? `${m[3]}-${month}` : null;
}

const quarterOf = (month: string) => `${month.slice(0, 4)}-Q${Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1}`;
const num = (c: Cell): number | null => (typeof c === "number" && Number.isFinite(c) ? c : null);
const norm = (c: Cell) => String(c ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

function sheet(book: Map<string, Cell[][]>, name: string): Cell[][] {
  const rows = book.get(name);
  if (!rows) throw new Error(`workbook has no sheet "${name}" (has ${[...book.keys()].join(", ")})`);
  return rows;
}

async function fetchRecession(): Promise<Map<string, SeriesPoint[]>> {
  const rows = sheet(readXls(await getBuffer(`${NYFED}media/research/capital_markets/allmonth.xls`)), "rec_prob");
  const head = rows[0].map(norm);
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`recession file lacks "${name}" (has ${head.join(", ")})`);
    return i;
  };
  const [cDate, cSpread, cProb, cRec] = [col("date"), col("spread"), col("rec_prob"), col("nber_rec")];
  const spread: SeriesPoint[] = [];
  const prob: SeriesPoint[] = [];
  const rec: SeriesPoint[] = [];
  for (const r of rows.slice(1)) {
    const date = num(r[cDate]);
    if (date == null) continue;
    const month = excelMonth(date);
    const s = num(r[cSpread]);
    const p = num(r[cProb]);
    const n = num(r[cRec]);
    if (s != null) spread.push([month, s]);
    if (p != null) prob.push([month, p * 100]);
    if (n != null) rec.push([month, n]);
  }
  if (prob.length < 500 || rec.length < 500) throw new Error(`recession file is short (${prob.length} probabilities)`);
  return new Map([
    ["curve_spread", spread],
    ["rec_prob", prob],
    ["nber_recession", rec],
  ]);
}

async function fetchNaturalRates(): Promise<Map<string, SeriesPoint[]>> {
  const base = `${NYFED}media/research/economists/williams/data/`;
  const out = new Map<string, SeriesPoint[]>();
  // Laubach-Williams: one-sided (real-time) estimates of r* and the output gap.
  const lw = sheet(readXlsx(await getBuffer(`${base}Laubach_Williams_current_estimates.xlsx`)), "data");
  const lwHead = lw.findIndex((r) => norm(r[0]) === "date");
  if (lwHead < 0) throw new Error("Laubach-Williams file has no Date header");
  const headers = lw[lwHead].map(norm);
  const rstar = headers.indexOf("rstar");
  const gap = headers.indexOf("output gap");
  if (rstar < 0 || gap < 0) throw new Error(`Laubach-Williams columns not found (${headers.join(", ")})`);
  const lwR: SeriesPoint[] = [];
  const lwGap: SeriesPoint[] = [];
  for (const r of lw.slice(lwHead + 1)) {
    const d = num(r[0]);
    if (d == null) continue;
    const q = quarterOf(excelMonth(d));
    if (num(r[rstar]) != null) lwR.push([q, num(r[rstar])!]);
    if (num(r[gap]) != null) lwGap.push([q, num(r[gap])!]);
  }
  out.set("rstar_lw", lwR);
  out.set("output_gap_lw", lwGap);
  // Holston-Laubach-Williams: the US natural rate.
  const hlw = sheet(readXlsx(await getBuffer(`${base}Holston_Laubach_Williams_current_estimates.xlsx`)), "HLW Estimates");
  const hHead = hlw.findIndex((r) => norm(r[0]) === "date");
  const group = hlw[hHead - 1]?.findIndex((c) => norm(c).startsWith("natural rate")) ?? -1;
  const us = group < 0 ? -1 : hlw[hHead].findIndex((c, i) => i >= group && norm(c) === "us");
  if (hHead < 0 || us < 0) throw new Error("Holston-Laubach-Williams US r* column not found");
  const hlwR: SeriesPoint[] = [];
  for (const r of hlw.slice(hHead + 1)) {
    const d = num(r[0]);
    const v = num(r[us]);
    if (d != null && v != null) hlwR.push([quarterOf(excelMonth(d)), v]);
  }
  out.set("rstar_hlw", hlwR);
  for (const [id, points] of out) if (points.length < 200) throw new Error(`${id} is short (${points.length})`);
  return out;
}

async function fetchGscpi(): Promise<Map<string, SeriesPoint[]>> {
  const rows = sheet(readXls(await getBuffer(`${NYFED}research/interactives/gscpi/downloads/gscpi_data.xlsx`)), "GSCPI Monthly Data");
  const points: SeriesPoint[] = [];
  for (const r of rows) {
    const month = dayMonthYear(r[0]);
    const v = num(r[1]);
    if (month && v != null) points.push([month, v]);
  }
  if (points.length < 300) throw new Error(`GSCPI has ${points.length} months`);
  return new Map([["gscpi", points]]);
}

async function fetchTermPremium(): Promise<Map<string, SeriesPoint[]>> {
  const rows = sheet(readXls(await getBuffer(`${NYFED}media/research/data_indicators/ACMTermPremium.xls`, { timeout: 180000 })), "ACM Monthly");
  const col = rows[0].map(norm).indexOf("acmtp10");
  if (col < 0) throw new Error("ACM file has no ACMTP10 column");
  const points: SeriesPoint[] = [];
  for (const r of rows.slice(1)) {
    const month = dayMonthYear(r[0]);
    const v = num(r[col]);
    if (month && v != null) points.push([month, v]);
  }
  if (points.length < 600) throw new Error(`ACM term premium has ${points.length} months`);
  return new Map([["acm_tp10", points]]);
}

const SLOOS_CODES: Record<string, string> = {
  sloos_ci_large: "SUBLPDCILS_N.Q",
  sloos_ci_small: "SUBLPDCISS_N.Q",
  sloos_ci_demand: "SUBLPDCILD_N.Q",
  sloos_cards: "SUBLPDCLCS_N.Q",
  sloos_cre: "SUBLPDRCSN_N.Q",
};

async function fetchSloos(): Promise<Map<string, SeriesPoint[]>> {
  // The package CSV comes back empty for this release (too many series); the zip holds it all as XML.
  const files = unzip(await getBuffer(`${FED_DDP}Output.aspx?rel=SLOOS&filetype=zip`, { timeout: 180000 }));
  const xml = files.get("SLOOS_data.xml")?.toString("utf8");
  if (!xml) throw new Error("SLOOS zip has no SLOOS_data.xml");
  const out = new Map<string, SeriesPoint[]>();
  for (const [id, code] of Object.entries(SLOOS_CODES)) {
    const start = xml.indexOf(`SERIES_NAME="${code}"`);
    if (start < 0) throw new Error(`SLOOS lacks ${code}`);
    const body = xml.slice(start, xml.indexOf("</kf:Series>", start));
    const points: SeriesPoint[] = [];
    for (const m of body.matchAll(/OBS_VALUE="([^"]*)" TIME_PERIOD="(\d{4})-(\d{2})-\d{2}"/g)) {
      const v = Number(m[1]);
      if (m[1] === "" || !Number.isFinite(v)) continue;
      // Each survey is dated by the end of its quarter; it is taken in the quarter's first month.
      const month = String(Number(m[3]) - 2).padStart(2, "0");
      points.push([`${m[2]}-${month}`, v]);
    }
    out.set(id, points);
  }
  if ((out.get("sloos_ci_large")?.length ?? 0) < 100) throw new Error("SLOOS C&I standards series is short");
  return out;
}

async function fetchEquityValue(): Promise<Map<string, SeriesPoint[]>> {
  const z1 = await ddpPackage("Z1", "a8524445ed461a8257eab6a06d84c9b6", ["LM103164105.Q"], { from: "01/01/1960" });
  const points = z1.get("LM103164105.Q")!;
  if (points.length < 200) throw new Error(`Z.1 equity value has ${points.length} quarters`);
  return new Map([["eq_nonfin", points]]);
}

const WB_INDEXES: Record<string, string> = {
  wb_energy: "energy",
  wb_nonenergy: "non-energy",
  wb_agriculture: "agriculture",
  wb_food: "food",
  wb_fertilizers: "fertilizers",
  wb_metals: "metals & minerals",
  wb_precious: "precious metals",
};

const WB_PRICES: Record<string, string> = {
  brent: "crude oil, brent",
  wti: "crude oil, wti",
  natgas_us: "natural gas, us",
  natgas_eu: "natural gas, europe",
  copper: "copper",
  aluminum: "aluminum",
  iron_ore: "iron ore, cfr spot",
  gold: "gold",
  wheat: "wheat, us hrw",
  maize: "maize",
  soybeans: "soybeans",
  urea: "urea",
};

const WB_FROM = "1985-01";

async function fetchWorldBank(): Promise<Map<string, SeriesPoint[]>> {
  // The workbook's address changes with each year's edition: take it from the Pink Sheet page.
  const page = await getText("https://www.worldbank.org/en/research/commodity-markets");
  const url = /https:\/\/thedocs\.worldbank\.org\/[^"'\s]*CMO-Historical-Data-Monthly\.xlsx/.exec(page)?.[0];
  if (!url) throw new Error("Pink Sheet page has no monthly workbook link");
  const book = readXlsx(await getBuffer(url, { timeout: 180000 }));
  const out = new Map<string, SeriesPoint[]>();
  const read = (name: string, wanted: Record<string, string>) => {
    const rows = sheet(book, name);
    const first = rows.findIndex((r) => /^\d{4}M\d{2}$/.test(String(r[0] ?? "")));
    if (first < 0) throw new Error(`${name} has no monthly rows`);
    // Labels sit in the header rows above the data, one level per row.
    const labels = new Map<string, number>();
    for (const r of rows.slice(0, first)) r.forEach((c, j) => j > 0 && norm(c) && !labels.has(norm(c)) && labels.set(norm(c), j));
    for (const [id, label] of Object.entries(wanted)) {
      const j = labels.get(label);
      if (j == null) throw new Error(`${name} has no "${label}" column`);
      const points: SeriesPoint[] = [];
      for (const r of rows.slice(first)) {
        const period = String(r[0] ?? "");
        const v = num(r[j]);
        if (!/^\d{4}M\d{2}$/.test(period) || v == null) continue;
        const month = normalizePeriod(period);
        if (month >= WB_FROM) points.push([month, v]);
      }
      out.set(id, points);
    }
  };
  read("Monthly Indices", WB_INDEXES);
  read("Monthly Prices", WB_PRICES);
  if ((out.get("brent")?.length ?? 0) < 400) throw new Error("World Bank Brent series is short");
  return out;
}

function meta(): Record<string, Omit<Fresh, "points">> {
  const sloos = (name: string, code: string, what: string) => ({
    name,
    source: "Federal Reserve",
    sourceUrl: "https://www.federalreserve.gov/data/sloos.htm",
    detail: `Senior Loan Officer Opinion Survey, net percentage of domestic banks ${what} (${code}). Quarterly; dated by the survey month.`,
    unit: "net %",
    freq: "M" as const,
  });
  const wbIndex = (name: string) => ({
    name: `${name} price index`,
    source: "World Bank",
    sourceUrl: "https://www.worldbank.org/en/research/commodity-markets",
    detail: `Commodity price data (the Pink Sheet), ${name.toLowerCase()} price index in nominal US dollars, 2010 = 100, monthly.`,
    unit: "index, 2010 = 100",
    freq: "M" as const,
  });
  const wbPrice = (name: string, unit: string, what: string) => ({
    name,
    source: "World Bank",
    sourceUrl: "https://www.worldbank.org/en/research/commodity-markets",
    detail: `Commodity price data (the Pink Sheet), ${what}, monthly average in nominal US dollars.`,
    unit,
    freq: "M" as const,
  });
  const nyfed = (name: string, url: string, detail: string, unit: string, freq: "M" | "Q") => ({ name, source: "New York Fed", sourceUrl: url, detail, unit, freq });
  return {
    curve_spread: nyfed("Yield curve, 10-year less 3-month", "https://www.newyorkfed.org/research/capital_markets/ycfaq", "10-year Treasury yield less the 3-month bill on a bond-equivalent basis, monthly average, as used in the New York Fed's recession model.", "pp", "M"),
    rec_prob: nyfed("Recession probability, 12 months ahead", "https://www.newyorkfed.org/research/capital_markets/ycfaq", "Probability of a US recession in each month implied by the yield curve 12 months earlier (Estrella-Mishkin probit), dated by the month it refers to, so it runs a year past the latest data.", "%", "M"),
    nber_recession: nyfed("NBER recession months", "https://www.newyorkfed.org/research/capital_markets/ycfaq", "1 in months the NBER dates as recession, 0 otherwise, from the New York Fed's recession-probability file.", "0/1", "M"),
    rstar_lw: nyfed("Natural rate of interest (Laubach-Williams)", "https://www.newyorkfed.org/research/policy/rstar", "Laubach-Williams estimate of the real neutral rate, one-sided (each quarter estimated with data up to that quarter), percent.", "%", "Q"),
    output_gap_lw: nyfed("Output gap (Laubach-Williams)", "https://www.newyorkfed.org/research/policy/rstar", "Laubach-Williams estimate of real GDP's gap from potential, one-sided, percent of potential.", "% of potential", "Q"),
    rstar_hlw: nyfed("Natural rate of interest (Holston-Laubach-Williams)", "https://www.newyorkfed.org/research/policy/rstar", "Holston-Laubach-Williams estimate of the US real neutral rate, one-sided, percent.", "%", "Q"),
    gscpi: nyfed("Global Supply Chain Pressure Index", "https://www.newyorkfed.org/research/policy/gscpi", "New York Fed GSCPI: 27 measures of shipping costs and manufacturing-survey delivery times, backlogs and inventories across seven economies, in standard deviations from the average.", "standard deviations", "M"),
    acm_tp10: nyfed("10-year term premium (ACM)", "https://www.newyorkfed.org/research/data_indicators/term-premia-tabs", "Adrian-Crump-Moench estimate of the 10-year Treasury term premium: the extra yield over the expected path of short rates, month-end, percent.", "%", "M"),
    sloos_ci_large: sloos("Lending standards, business loans to large firms", "SUBLPDCILS_N.Q", "tightening standards for C&I loans to large and middle-market firms"),
    sloos_ci_small: sloos("Lending standards, business loans to small firms", "SUBLPDCISS_N.Q", "tightening standards for C&I loans to small firms"),
    sloos_ci_demand: sloos("Demand for business loans", "SUBLPDCILD_N.Q", "reporting stronger demand for C&I loans from large and middle-market firms"),
    sloos_cards: sloos("Lending standards, credit cards", "SUBLPDCLCS_N.Q", "tightening standards for credit card loans"),
    sloos_cre: sloos("Lending standards, commercial real estate", "SUBLPDRCSN_N.Q", "tightening standards for commercial real estate loans secured by nonfarm nonresidential structures"),
    eq_nonfin: { name: "Market value of nonfinancial corporate equity", source: "Federal Reserve", sourceUrl: "https://www.federalreserve.gov/releases/z1/", detail: "Financial accounts of the United States (Z.1), nonfinancial corporate business; corporate equities; liability, market value, end of quarter (LM103164105.Q).", unit: "US$ billions", freq: "Q" },
    wb_energy: wbIndex("Energy"),
    wb_nonenergy: wbIndex("Non-energy"),
    wb_agriculture: wbIndex("Agriculture"),
    wb_food: wbIndex("Food"),
    wb_fertilizers: wbIndex("Fertilizer"),
    wb_metals: wbIndex("Metals and minerals"),
    wb_precious: wbIndex("Precious metals"),
    brent: wbPrice("Brent crude oil", "$/bbl", "Brent crude, $ per barrel"),
    wti: wbPrice("WTI crude oil", "$/bbl", "West Texas Intermediate crude, $ per barrel"),
    natgas_us: wbPrice("US natural gas", "$/mmbtu", "Henry Hub natural gas, $ per million British thermal units"),
    natgas_eu: wbPrice("European natural gas", "$/mmbtu", "Netherlands TTF natural gas, $ per million British thermal units"),
    copper: wbPrice("Copper", "$/mt", "copper, LME grade A, $ per metric ton"),
    aluminum: wbPrice("Aluminum", "$/mt", "aluminum, LME, $ per metric ton"),
    iron_ore: wbPrice("Iron ore", "$/dmtu", "iron ore, China import cfr, $ per dry metric ton unit"),
    gold: wbPrice("Gold", "$/troy oz", "gold, London, $ per troy ounce"),
    wheat: wbPrice("Wheat", "$/mt", "US hard red winter wheat, $ per metric ton"),
    maize: wbPrice("Maize", "$/mt", "US maize (corn), $ per metric ton"),
    soybeans: wbPrice("Soybeans", "$/mt", "US soybeans, $ per metric ton"),
    urea: wbPrice("Urea", "$/mt", "urea fertilizer, $ per metric ton"),
  };
}

async function main(): Promise<void> {
  const prev = readSnapshot(OUT);
  const META = meta();
  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  const put = (id: string, points: SeriesPoint[]) => {
    if (META[id]) fresh.set(id, { ...META[id], points: cleanPoints(points) });
  };
  const groups = [
    ["recession", fetchRecession, ["curve_spread", "rec_prob", "nber_recession"]],
    ["rstar", fetchNaturalRates, ["rstar_lw", "output_gap_lw", "rstar_hlw"]],
    ["gscpi", fetchGscpi, ["gscpi"]],
    ["acm", fetchTermPremium, ["acm_tp10"]],
    ["sloos", fetchSloos, Object.keys(SLOOS_CODES)],
    ["z1", fetchEquityValue, ["eq_nonfin"]],
    ["worldbank", fetchWorldBank, [...Object.keys(WB_INDEXES), ...Object.keys(WB_PRICES)]],
  ] as const;
  const results = await Promise.all(groups.map(([id, fn]) => settle(id, fn)));
  groups.forEach(([, , ids], i) => {
    const result = results[i];
    if (result.ok) for (const [id, points] of result.value) put(id, points);
    else for (const id of ids) failures.set(id, result.error);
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
