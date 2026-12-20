// Pull the global housing and liquidity series behind the macro trackers into
// data/macro-global.json. Every source is keyless:
//   BIS              residential property prices (WS_SPP), credit to the private
//                    non-financial sector (WS_TC), central bank total assets (WS_CBTA)
//   Federal Reserve  H.4.1 balance sheet (weekly), H.6 money stock, H.8 bank credit,
//                    from the Data Download Program's CSV packages
//   ECB              euro area M2 and euro reference exchange rates
//   Bank of Japan    M2 (Time-Series Data Search API)
//   Bank of England  M4 (Interactive Database)
// A series whose source fails keeps its stored copy. Run: `npm run macro:global`.

import path from "node:path";
import {
  ROOT,
  cleanPoints,
  getText,
  mergeSnapshot,
  parseCsv,
  parseCsvRows,
  readSnapshot,
  report,
  settle,
  sleep,
  writeSnapshot,
  type Fresh,
} from "./macro-common.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-global.json");

/** The 16 markets of the inflation heatmap, by BIS area code. */
export const MARKET_AREAS = ["US", "GB", "XM", "JP", "AU", "CN", "IN", "KR", "TW", "ID", "MY", "TH", "BR", "MX", "TR", "ZA"] as const;

/**
 * Central banks in the global balance-sheet total. The Eurosystem (XM) stands
 * for the euro area, so its national central banks are left out to avoid
 * counting them twice.
 */
export const CB_AREAS = [
  "US", "XM", "JP", "CN", "GB", "CH", "CA", "AU", "NZ", "KR", "IN", "ID", "MY", "TH", "PH", "SG", "HK",
  "BR", "MX", "CL", "PE", "AR", "TR", "ZA", "SA", "AE", "KW", "IL", "SE", "NO", "DK", "CZ", "PL", "HU",
] as const;

const BIS = "https://stats.bis.org/api/v2/data/dataflow/BIS";

async function bisCsv(flow: string, key: string, start: string): Promise<Record<string, string>[]> {
  return parseCsv(await getText(`${BIS}/${flow}/${key}?startPeriod=${start}&detail=dataonly&format=csv`, { timeout: 120000 }));
}

async function fetchPropertyPrices(): Promise<Map<string, SeriesPoint[]>> {
  const rows = await bisCsv("WS_SPP/1.0", `Q.${MARKET_AREAS.join("+")}.N+R.771`, "2000-Q1");
  const out = new Map<string, SeriesPoint[]>();
  for (const row of rows) {
    const value = Number(row.OBS_VALUE);
    if (!/^\d{4}-Q[1-4]$/.test(row.TIME_PERIOD) || row.OBS_VALUE === "" || !Number.isFinite(value)) continue;
    const id = `spp_${row.VALUE === "R" ? "r" : "n"}.${row.REF_AREA}`;
    out.set(id, [...(out.get(id) ?? []), [row.TIME_PERIOD, value]]);
  }
  if ((out.get("spp_n.US")?.length ?? 0) < 60) throw new Error("BIS property prices: US series is short");
  return out;
}

async function fetchCredit(): Promise<Map<string, SeriesPoint[]>> {
  const rows = await bisCsv("WS_TC/2.0", `Q.${MARKET_AREAS.join("+")}.P.A.M.XDC+770.A`, "2000-Q1");
  const out = new Map<string, SeriesPoint[]>();
  for (const row of rows) {
    const value = Number(row.OBS_VALUE);
    if (!/^\d{4}-Q[1-4]$/.test(row.TIME_PERIOD) || row.OBS_VALUE === "" || !Number.isFinite(value)) continue;
    const id = `${row.UNIT_TYPE === "770" ? "credit_gdp" : "credit"}.${row.BORROWERS_CTY}`;
    out.set(id, [...(out.get(id) ?? []), [row.TIME_PERIOD, value]]);
  }
  if ((out.get("credit.US")?.length ?? 0) < 60) throw new Error("BIS credit: US series is short");
  return out;
}

async function fetchCentralBankAssets(): Promise<Map<string, SeriesPoint[]>> {
  const others = CB_AREAS.filter((a) => a !== "US").join("+");
  const [usd, us] = await Promise.all([
    bisCsv("WS_CBTA/1.0", `M.${others}.B.USD._Z.N`, "2000-01"),
    bisCsv("WS_CBTA/1.0", "M.US.B.XDC.USD.N", "2000-01"),
  ]);
  const out = new Map<string, SeriesPoint[]>();
  for (const row of [...usd, ...us]) {
    const value = Number(row.OBS_VALUE);
    if (!/^\d{4}-\d{2}$/.test(row.TIME_PERIOD) || row.OBS_VALUE === "" || !Number.isFinite(value)) continue;
    const id = `cb_usd.${row.REF_AREA}`;
    out.set(id, [...(out.get(id) ?? []), [row.TIME_PERIOD, value]]);
  }
  for (const area of ["US", "XM", "JP", "CN"]) {
    if ((out.get(`cb_usd.${area}`)?.length ?? 0) < 120) throw new Error(`BIS central bank assets: ${area} is short`);
  }
  return out;
}

// --- Federal Reserve Data Download Program -----------------------------------

const DDP = "https://www.federalreserve.gov/datadownload/Output.aspx";

/** Series of a DDP CSV package, by series code, converted to billions of dollars. */
async function ddpPackage(rel: string, hash: string, codes: string[], from = "01/01/2000"): Promise<Map<string, SeriesPoint[]>> {
  const url = `${DDP}?rel=${rel}&series=${hash}&lastobs=&from=${from}&to=12/31/2099&filetype=csv&label=include&layout=seriescolumn&type=package`;
  // The service answers 200 with an empty body when a request is too large (the
  // 224-series H.4.1 package over more than about ten years, which is why it is
  // not used) and, now and then, under load: retry.
  let rows: string[][] = [];
  let header = -1;
  for (let attempt = 0; attempt < 4 && header < 0; attempt++) {
    if (attempt) await sleep(5000 * attempt);
    rows = parseCsvRows(await getText(url, { timeout: 120000 }));
    header = rows.findIndex((r) => r[0] === "Time Period");
  }
  const multRow = rows.find((r) => /^Multiplier/.test(r[0]));
  if (header < 0) throw new Error(`${rel} package has no data header (${rows.length} rows: ${JSON.stringify(rows.slice(0, 2)).slice(0, 200)})`);
  const out = new Map<string, SeriesPoint[]>();
  for (const code of codes) {
    const col = rows[header].indexOf(code);
    if (col < 0) throw new Error(`${rel} package lacks ${code}`);
    const mult = Number(multRow?.[col] ?? 1) || 1;
    const points: SeriesPoint[] = [];
    for (const row of rows.slice(header + 1)) {
      const raw = row[col]?.trim();
      const value = Number(raw);
      if (!raw || raw === "ND" || !Number.isFinite(value)) continue;
      points.push([row[0], (value * mult) / 1e9]);
    }
    out.set(code, points);
  }
  return out;
}

async function fetchFed(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const assets = await ddpPackage("H41", "ccfdc0c8cb86be87af324da79a6f8826", ["RESPPMA_N.WW", "RESPPLLDT_N.WW", "RESPPLLR_N.WW"], "01/01/2002");
  await sleep(1500);
  const money = await ddpPackage("H6", "798e2796917702a5f8423426ba7e6b42", ["M2.M"]);
  await sleep(1500);
  const credit = await ddpPackage("H8", "17951c643555bee48d63bb6957a4a92e", ["B1001NCBA", "B1020NCBA"]);
  out.set("fed_assets", assets.get("RESPPMA_N.WW")!);
  out.set("fed_tga", assets.get("RESPPLLDT_N.WW")!);
  out.set("fed_rrp", assets.get("RESPPLLR_N.WW")!);
  out.set("m2_us", money.get("M2.M")!);
  out.set("us_bank_credit", credit.get("B1001NCBA")!);
  out.set("us_bank_loans", credit.get("B1020NCBA")!);
  if ((out.get("fed_assets")?.length ?? 0) < 400) throw new Error("H.4.1 total assets is short");
  return out;
}

// --- ECB, BoJ, BoE ------------------------------------------------------------

async function ecb(flow: string, key: string, start = "2000-01"): Promise<Record<string, string>[]> {
  return parseCsv(
    await getText(`https://data-api.ecb.europa.eu/service/data/${flow}/${key}?format=csvdata&detail=dataonly&startPeriod=${start}`, {
      timeout: 120000,
    }),
  );
}

async function fetchEcb(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const m2 = await ecb("BSI", "M.U2.Y.V.M20.X.1.U2.2300.Z01.E");
  out.set("m2_ea", m2.filter((r) => r.OBS_VALUE !== "").map((r) => [r.TIME_PERIOD, Number(r.OBS_VALUE) / 1000]));
  const fx = await ecb("EXR", "M.USD+JPY+GBP+CNY.EUR.SP00.A");
  for (const row of fx) {
    if (row.OBS_VALUE === "") continue;
    const id = `fx_${row.CURRENCY.toLowerCase()}`;
    out.set(id, [...(out.get(id) ?? []), [row.TIME_PERIOD, Number(row.OBS_VALUE)]]);
  }
  if ((out.get("m2_ea")?.length ?? 0) < 200 || (out.get("fx_usd")?.length ?? 0) < 200) throw new Error("ECB series are short");
  return out;
}

async function fetchBoj(): Promise<SeriesPoint[]> {
  const json = JSON.parse(
    await getText("https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en&db=MD02&code=MAM1NAM2M2MO&startDate=200001", {
      accept: "application/json",
    }),
  ) as { STATUS?: number; MESSAGE?: string; RESULTSET?: { VALUES?: { SURVEY_DATES?: number[]; VALUES?: (number | null)[] } }[] };
  const values = json.RESULTSET?.[0]?.VALUES;
  if (json.STATUS !== 200 || !values?.SURVEY_DATES) throw new Error(`BoJ ${json.STATUS} ${json.MESSAGE ?? ""}`);
  const out: SeriesPoint[] = [];
  values.SURVEY_DATES.forEach((d, i) => {
    const v = values.VALUES?.[i];
    if (v == null || !Number.isFinite(v)) return;
    const s = String(d);
    // 100 million yen → billions of yen.
    out.push([`${s.slice(0, 4)}-${s.slice(4, 6)}`, v / 10]);
  });
  if (out.length < 200) throw new Error(`BoJ M2 has ${out.length} months`);
  return out;
}

const MON: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };

async function fetchBoe(): Promise<SeriesPoint[]> {
  const url =
    "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/2000&Dateto=now" +
    "&SeriesCodes=LPMAUYN&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N";
  const rows = parseCsvRows(await getText(url));
  const out: SeriesPoint[] = [];
  for (const [date, raw] of rows.slice(1)) {
    const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/.exec(date?.trim() ?? "");
    const value = Number(raw);
    if (!m || !MON[m[2]] || !Number.isFinite(value)) continue;
    // Millions of pounds → billions.
    out.push([`${m[3]}-${MON[m[2]]}`, value / 1000]);
  }
  if (out.length < 200) throw new Error(`BoE M4 has ${out.length} months`);
  return out;
}

// --- Assemble ----------------------------------------------------------------

const AREA_NAME: Record<string, string> = {
  US: "United States", GB: "United Kingdom", XM: "Euro area", JP: "Japan", AU: "Australia", CN: "China", IN: "India",
  KR: "Korea", TW: "Taiwan", ID: "Indonesia", MY: "Malaysia", TH: "Thailand", BR: "Brazil", MX: "Mexico", TR: "Turkey",
  ZA: "South Africa", CH: "Switzerland", CA: "Canada", NZ: "New Zealand", PH: "Philippines", SG: "Singapore",
  HK: "Hong Kong", CL: "Chile", PE: "Peru", AR: "Argentina", SA: "Saudi Arabia", AE: "United Arab Emirates",
  KW: "Kuwait", IL: "Israel", SE: "Sweden", NO: "Norway", DK: "Denmark", CZ: "Czechia", PL: "Poland", HU: "Hungary",
};

const BIS_SPP = "https://data.bis.org/topics/RPP";
const BIS_TC = "https://data.bis.org/topics/TOTAL_CREDIT";
const BIS_CBTA = "https://data.bis.org/topics/CBTA";
const FED_DDP = "https://www.federalreserve.gov/datadownload/";

function meta(): Record<string, Omit<Fresh, "points">> {
  const out: Record<string, Omit<Fresh, "points">> = {};
  for (const area of MARKET_AREAS) {
    const name = AREA_NAME[area];
    if (area !== "TW") {
      out[`spp_n.${area}`] = { name: `${name} house prices`, source: "BIS", sourceUrl: BIS_SPP, detail: `Selected residential property prices, nominal, year-over-year percent (WS_SPP Q.${area}.N.771).`, unit: "% y/y", freq: "Q" };
      out[`spp_r.${area}`] = { name: `${name} real house prices`, source: "BIS", sourceUrl: BIS_SPP, detail: `Selected residential property prices, deflated by CPI, year-over-year percent (WS_SPP Q.${area}.R.771).`, unit: "% y/y", freq: "Q" };
    }
    out[`credit.${area}`] = { name: `${name} private credit`, source: "BIS", sourceUrl: BIS_TC, detail: `Credit to the private non-financial sector from all sectors, market value, domestic currency, adjusted for breaks (WS_TC Q.${area}.P.A.M.XDC.A).`, unit: "billions, local currency", freq: "Q" };
    out[`credit_gdp.${area}`] = { name: `${name} private credit, % GDP`, source: "BIS", sourceUrl: BIS_TC, detail: `Credit to the private non-financial sector from all sectors, percent of GDP (WS_TC Q.${area}.P.A.M.770.A).`, unit: "% of GDP", freq: "Q" };
  }
  for (const area of CB_AREAS) {
    out[`cb_usd.${area}`] = { name: `${AREA_NAME[area]} central bank assets`, source: "BIS", sourceUrl: BIS_CBTA, detail: `Central bank total assets, end of month, billions of US dollars (WS_CBTA M.${area}.B.${area === "US" ? "XDC.USD" : "USD._Z"}.N).`, unit: "US$ billions", freq: "M" };
  }
  const fed = (name: string, detail: string, freq: "W" | "M" = "W") => ({ name, source: "Federal Reserve", sourceUrl: FED_DDP, detail, unit: "US$ billions", freq });
  Object.assign(out, {
    fed_assets: fed("Fed total assets", "H.4.1, total assets less eliminations from consolidation, Wednesday level (RESPPMA_N.WW)."),
    fed_tga: fed("Treasury General Account", "H.4.1, U.S. Treasury General Account deposits at the Federal Reserve, Wednesday level (RESPPLLDT_N.WW)."),
    fed_rrp: fed("Reverse repos", "H.4.1, reverse repurchase agreements, all counterparties (the overnight facility and foreign official accounts), Wednesday level (RESPPLLR_N.WW)."),
    m2_us: fed("US M2", "H.6 money stock, M2, seasonally adjusted, monthly (M2.M).", "M"),
    us_bank_credit: fed("US bank credit", "H.8, bank credit, all commercial banks, seasonally adjusted, weekly (B1001NCBA)."),
    us_bank_loans: fed("US bank loans and leases", "H.8, loans and leases in bank credit, all commercial banks, seasonally adjusted, weekly (B1020NCBA)."),
    m2_ea: { name: "Euro area M2", source: "ECB", sourceUrl: "https://data.ecb.europa.eu/", detail: "Monetary aggregate M2, outstanding amounts, seasonally and calendar adjusted (BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E).", unit: "€ billions", freq: "M" },
    m2_jp: { name: "Japan M2", source: "Bank of Japan", sourceUrl: "https://www.stat-search.boj.or.jp/", detail: "Money stock, M2, average amounts outstanding, not seasonally adjusted (MD02 MAM1NAM2M2MO).", unit: "¥ billions", freq: "M" },
    m4_uk: { name: "UK M4", source: "Bank of England", sourceUrl: "https://www.bankofengland.co.uk/boeapps/database/", detail: "M4 amounts outstanding, seasonally adjusted, end of month (LPMAUYN). The Bank of England's broad money measure; it publishes no M2.", unit: "£ billions", freq: "M" },
    fx_usd: { name: "US dollars per euro", source: "ECB", sourceUrl: "https://data.ecb.europa.eu/", detail: "Euro reference rate, monthly average (EXR.M.USD.EUR.SP00.A).", unit: "USD per EUR", freq: "M" },
    fx_jpy: { name: "Yen per euro", source: "ECB", sourceUrl: "https://data.ecb.europa.eu/", detail: "Euro reference rate, monthly average (EXR.M.JPY.EUR.SP00.A).", unit: "JPY per EUR", freq: "M" },
    fx_gbp: { name: "Pounds per euro", source: "ECB", sourceUrl: "https://data.ecb.europa.eu/", detail: "Euro reference rate, monthly average (EXR.M.GBP.EUR.SP00.A).", unit: "GBP per EUR", freq: "M" },
    fx_cny: { name: "Yuan per euro", source: "ECB", sourceUrl: "https://data.ecb.europa.eu/", detail: "Euro reference rate, monthly average (EXR.M.CNY.EUR.SP00.A).", unit: "CNY per EUR", freq: "M" },
  });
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

  const [spp, credit, cbta, fed, ecbData, boj, boe] = await Promise.all([
    settle("bis-spp", fetchPropertyPrices),
    settle("bis-credit", fetchCredit),
    settle("bis-cbta", fetchCentralBankAssets),
    settle("fed", fetchFed),
    settle("ecb", fetchEcb),
    settle("boj", fetchBoj),
    settle("boe", fetchBoe),
  ]);
  for (const [result, prefixes] of [
    [spp, ["spp_n", "spp_r"]],
    [credit, ["credit", "credit_gdp"]],
    [cbta, ["cb_usd"]],
    [fed, ["fed_assets", "fed_tga", "fed_rrp", "m2_us", "us_bank_credit", "us_bank_loans"]],
    [ecbData, ["m2_ea", "fx_usd", "fx_jpy", "fx_gbp", "fx_cny"]],
  ] as const) {
    if (result.ok) for (const [id, points] of result.value) put(id, points);
    else fail([...prefixes], result.error);
  }
  if (boj.ok) put("m2_jp", boj.value);
  else fail(["m2_jp"], boj.error);
  if (boe.ok) put("m4_uk", boe.value);
  else fail(["m4_uk"], boe.error);

  // A market a source does not cover (Taiwan in the BIS credit data, for one)
  // is neither fetched nor stored, so it is not expected and not a failure.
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
