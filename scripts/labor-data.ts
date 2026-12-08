// Policy rates and unemployment for data/inflation.json (free APIs).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PolicyRateMarket, PolicyRatePoint, PolicyRatesBlock } from "../lib/real-policy-rates.ts";
import type { UnemploymentBlock, UnemploymentMarket, UnemploymentPoint } from "../lib/unemployment-stats.ts";
import type { InflationSnapshot, SnapshotMarket } from "../lib/inflation-stats.ts";

type Group = SnapshotMarket["group"];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

const MARKET_ORDER = [
  "us", "uk", "ez", "jp", "au",
  "cn", "in", "kr", "tw", "id", "my", "th",
  "br", "mx", "tr", "za",
] as const;

const POLICY_BIS: Record<(typeof MARKET_ORDER)[number], string | null> = {
  us: "US",
  uk: "GB",
  ez: "XM",
  jp: "JP",
  au: "AU",
  cn: "CN",
  in: "IN",
  kr: "KR",
  tw: null,
  id: "ID",
  my: "MY",
  th: "TH",
  br: "BR",
  mx: "MX",
  tr: "TR",
  za: "ZA",
};

const POLICY_META: Record<
  string,
  { name: string; group: Group; source: string; detail: string; url: string }
> = {
  us: { name: "U.S.", group: "developed", source: "BIS", detail: "WS_CBPOL, United States (end-of-month policy rate).", url: "https://data.bis.org/topics/CBPOL" },
  uk: { name: "UK", group: "developed", source: "BIS", detail: "WS_CBPOL, United Kingdom.", url: "https://data.bis.org/topics/CBPOL" },
  ez: { name: "Eurozone", group: "developed", source: "BIS", detail: "WS_CBPOL, euro area policy rate (REF_AREA XM).", url: "https://data.bis.org/topics/CBPOL" },
  jp: { name: "Japan", group: "developed", source: "BIS", detail: "WS_CBPOL, Japan.", url: "https://data.bis.org/topics/CBPOL" },
  au: { name: "Australia", group: "developed", source: "BIS", detail: "WS_CBPOL, Australia.", url: "https://data.bis.org/topics/CBPOL" },
  cn: { name: "China", group: "em-asia", source: "BIS", detail: "WS_CBPOL, China (loan prime rate / policy bundle as compiled by BIS).", url: "https://data.bis.org/topics/CBPOL" },
  in: { name: "India", group: "em-asia", source: "BIS", detail: "WS_CBPOL, India.", url: "https://data.bis.org/topics/CBPOL" },
  kr: { name: "Korea", group: "em-asia", source: "BIS", detail: "WS_CBPOL, Korea.", url: "https://data.bis.org/topics/CBPOL" },
  tw: {
    name: "Taiwan",
    group: "em-asia",
    source: "CBC",
    detail: "Central Bank discount (rediscount) rate, end of month (EG2AM01). BIS has no Taiwan policy series.",
    url: "https://cpx.cbc.gov.tw/API/DataAPI/Get?FileName=EG2AM01",
  },
  id: { name: "Indonesia", group: "em-asia", source: "BIS", detail: "WS_CBPOL, Indonesia.", url: "https://data.bis.org/topics/CBPOL" },
  my: { name: "Malaysia", group: "em-asia", source: "BIS", detail: "WS_CBPOL, Malaysia.", url: "https://data.bis.org/topics/CBPOL" },
  th: { name: "Thailand", group: "em-asia", source: "BIS", detail: "WS_CBPOL, Thailand.", url: "https://data.bis.org/topics/CBPOL" },
  br: { name: "Brazil", group: "other-em", source: "BIS", detail: "WS_CBPOL, Brazil.", url: "https://data.bis.org/topics/CBPOL" },
  mx: { name: "Mexico", group: "other-em", source: "BIS", detail: "WS_CBPOL, Mexico.", url: "https://data.bis.org/topics/CBPOL" },
  tr: { name: "Turkey", group: "other-em", source: "BIS", detail: "WS_CBPOL, Turkey.", url: "https://data.bis.org/topics/CBPOL" },
  za: { name: "South Africa", group: "other-em", source: "BIS", detail: "WS_CBPOL, South Africa.", url: "https://data.bis.org/topics/CBPOL" },
};

const OECD_UNE_AREAS: Record<string, string> = {
  us: "USA",
  uk: "GBR",
  ez: "EA",
  jp: "JPN",
  au: "AUS",
  kr: "KOR",
  id: "IDN",
  br: "BRA",
  mx: "MEX",
  tr: "TUR",
  za: "ZAF",
};

const UNE_META: Record<string, { name: string; group: Group }> = {
  us: { name: "U.S.", group: "developed" },
  uk: { name: "UK", group: "developed" },
  ez: { name: "Eurozone", group: "developed" },
  jp: { name: "Japan", group: "developed" },
  au: { name: "Australia", group: "developed" },
  cn: { name: "China", group: "em-asia" },
  in: { name: "India", group: "em-asia" },
  kr: { name: "Korea", group: "em-asia" },
  tw: { name: "Taiwan", group: "em-asia" },
  id: { name: "Indonesia", group: "em-asia" },
  my: { name: "Malaysia", group: "em-asia" },
  th: { name: "Thailand", group: "em-asia" },
  br: { name: "Brazil", group: "other-em" },
  mx: { name: "Mexico", group: "other-em" },
  tr: { name: "Turkey", group: "other-em" },
  za: { name: "South Africa", group: "other-em" },
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function getText(url: string, opts: { timeout?: number; init?: RequestInit } = {}): Promise<string> {
  const res = await fetch(url, {
    ...opts.init,
    signal: AbortSignal.timeout(opts.timeout ?? 60000),
    headers: { "user-agent": UA, accept: "*/*", ...(opts.init?.headers ?? {}) },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${url}: ${body.slice(0, 120)}`);
  return body;
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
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

function dedupeRates(points: PolicyRatePoint[]): PolicyRatePoint[] {
  const m = new Map<string, number>();
  for (const p of points) m.set(p.date, Math.round(p.rate * 1000) / 1000);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, rate]) => ({ date, rate }));
}

function dedupeUne(points: UnemploymentPoint[]): UnemploymentPoint[] {
  const m = new Map<string, number>();
  for (const p of points) m.set(p.date, Math.round(p.rate * 100) / 100);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, rate]) => ({ date, rate }));
}

async function fetchBisPolicyBatch(): Promise<Map<string, PolicyRatePoint[]>> {
  const areas = [...new Set(Object.values(POLICY_BIS).filter(Boolean))].join("+");
  const url =
    `https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/M.${areas}` +
    `?startPeriod=2001-01&detail=dataonly&format=csv`;
  const rows = parseCsv(await getText(url));
  const grouped = new Map<string, PolicyRatePoint[]>();
  for (const row of rows) {
    const area = row.REF_AREA;
    const date = row.TIME_PERIOD;
    const rate = Number(row.OBS_VALUE);
    if (!area || !/^\d{4}-\d{2}$/.test(date) || !Number.isFinite(rate)) continue;
    const list = grouped.get(area) ?? [];
    list.push({ date, rate });
    grouped.set(area, list);
  }
  for (const [k, v] of grouped) grouped.set(k, dedupeRates(v));
  return grouped;
}

async function fetchTaiwanPolicy(): Promise<PolicyRatePoint[]> {
  const url = "https://cpx.cbc.gov.tw/API/DataAPI/Get?FileName=EG2AM01";
  try {
    const json = JSON.parse(await getText(url, { timeout: 45000 })) as {
      data?: { dataSets?: string[][] };
    };
    const points: PolicyRatePoint[] = [];
    for (const row of json.data?.dataSets ?? []) {
      const period = row[0];
      const raw = row[1];
      const m = /^(\d{4})M(\d{1,2})$/.exec(period);
      const rate = Number(raw);
      if (!m || !Number.isFinite(rate)) continue;
      points.push({ date: `${m[1]}-${m[2].padStart(2, "0")}`, rate });
    }
    return dedupeRates(points);
  } catch {
    return [];
  }
}

async function fetchOecdUnemployment(area: string): Promise<UnemploymentPoint[]> {
  const key = `${area}.UNE_LF_M.PT_LF_SUB._Z.Y._T.Y_GE15._Z.M`;
  const url =
    `https://sdmx.oecd.org/public/rest/data/OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,1.0/${key}` +
    `?startPeriod=2012-01&format=csvfilewithlabels`;
  let rows: Record<string, string>[] | null = null;
  let last = "OECD unemployment failed";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      rows = parseCsv(await getText(url, { timeout: 60000 }));
      break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await sleep(2500 * (attempt + 1));
    }
  }
  if (!rows) throw new Error(last);
  const out: UnemploymentPoint[] = [];
  for (const row of rows) {
    const date = row.TIME_PERIOD;
    const raw = row.OBS_VALUE;
    if (row.REF_AREA && row.REF_AREA !== area) continue;
    if (!/^\d{4}-\d{2}$/.test(date) || raw === "") continue;
    const rate = Number(raw);
    if (!Number.isFinite(rate)) continue;
    out.push({ date, rate });
  }
  return dedupeUne(out);
}

async function fetchOnsUnemployment(): Promise<UnemploymentPoint[]> {
  const text = await getText(
    "https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms/data",
  );
  const json = JSON.parse(text) as { months?: { date: string; value: string }[] };
  const monthNum: Record<string, string> = {
    JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
    JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
  };
  const out: UnemploymentPoint[] = [];
  for (const row of json.months ?? []) {
    const match = /^(\d{4})\s+([A-Z]{3})$/.exec(row.date.trim().toUpperCase());
    const mm = match ? monthNum[match[2]] : undefined;
    const rate = Number(row.value);
    if (!match || !mm || !Number.isFinite(rate)) continue;
    const date = `${match[1]}-${mm}`;
    if (date < "2012-01") continue;
    out.push({ date, rate });
  }
  return dedupeUne(out);
}

async function fetchChinaUnemployment(): Promise<UnemploymentPoint[]> {
  const json = JSON.parse(
    await getText("https://api.db.nomics.world/v22/series/NBS/M_A0E01/A0E0101?observations=1"),
  ) as { series?: { docs?: { period: string; value: number }[] } };
  const out: UnemploymentPoint[] = [];
  for (const row of json.series?.docs ?? []) {
    if (!/^\d{4}-\d{2}$/.test(row.period)) continue;
    if (!Number.isFinite(row.value)) continue;
    out.push({ date: row.period, rate: row.value });
  }
  return dedupeUne(out);
}

async function fetchTaiwanUnemployment(): Promise<UnemploymentPoint[]> {
  const xml = await getText("https://ws.dgbas.gov.tw/public/data/open/Cen/MP0101A07.xml");
  const out: UnemploymentPoint[] = [];
  for (const block of xml.split("<Row>")) {
    const period = /<項目別_Iterm>([^<]*)<\/項目別_Iterm>/.exec(block)?.[1] ?? "";
    const total = /<總計_Total>([^<]*)<\/總計_Total>/.exec(block)?.[1]?.trim() ?? "";
    const m = /^(\d{4})M(\d{1,2})$/.exec(period);
    const rate = Number(total);
    if (!m || !Number.isFinite(rate)) continue;
    out.push({ date: `${m[1]}-${m[2].padStart(2, "0")}`, rate });
  }
  return dedupeUne(out);
}

function expandMonthlyToQuarterly(series: UnemploymentPoint[]): { quarter: string; rate: number }[] {
  const monthly = new Map(series.map((p) => [p.date, p.rate]));
  const quarters: { quarter: string; rate: number }[] = [];
  const seen = new Set<string>();
  for (const { date } of series) {
    const q = `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5)) / 3)}`;
    if (seen.has(q)) continue;
    seen.add(q);
    const { start } = (() => {
      const [y, qn] = q.split("-Q").map(Number);
      const sm = (qn - 1) * 3 + 1;
      return { start: `${y}-${String(sm).padStart(2, "0")}` };
    })();
    const months = [0, 1, 2].map((i) => {
      const [y, m] = start.split("-").map(Number);
      const t = new Date(Date.UTC(y, m - 1 + i, 1));
      return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
    });
    const vals = months.map((m) => monthly.get(m)).filter((v): v is number => v != null);
    if (vals.length) quarters.push({ quarter: q, rate: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 });
  }
  return quarters;
}

function carryForwardMonthly(series: UnemploymentPoint[], through: string): UnemploymentPoint[] {
  if (!series.length) return series;
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date));
  const out = [...sorted];
  let last = sorted[sorted.length - 1];
  let cur = last.date;
  while (cur < through) {
    const [y, m] = cur.split("-").map(Number);
    const next = new Date(Date.UTC(y, m, 1));
    cur = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
    if (cur > through) break;
    if (!out.some((p) => p.date === cur)) out.push({ date: cur, rate: last.rate });
    last = out[out.length - 1];
  }
  return dedupeUne(out);
}

export async function loadPolicyRates(prev: InflationSnapshot | null): Promise<PolicyRatesBlock | undefined> {
  try {
    const bis = await fetchBisPolicyBatch();
    const tw = await fetchTaiwanPolicy();
    const markets: PolicyRateMarket[] = [];
    for (const id of MARKET_ORDER) {
      const meta = POLICY_META[id];
      const bisCode = POLICY_BIS[id];
      let series: PolicyRatePoint[] = [];
      if (bisCode) series = bis.get(bisCode) ?? [];
      else if (id === "tw") series = tw;
      const prevM = prev?.policyRates?.markets.find((m) => m.id === id);
      if (series.length < 24 && prevM?.series.length) series = prevM.series;
      if (series.length < 12) continue;
      markets.push({
        id,
        name: meta.name,
        group: meta.group,
        source: meta.source,
        sourceDetail: meta.detail,
        sourceUrl: meta.url,
        series,
      });
    }
    if (markets.length < 10) throw new Error(`only ${markets.length} policy markets`);
    const unchanged =
      prev?.policyRates && JSON.stringify(prev.policyRates.markets) === JSON.stringify(markets);
    return {
      source: "Bank for International Settlements",
      sourceDetail:
        "Central bank policy rates (WS_CBPOL), end of month, except Taiwan (CBC rediscount / discount rate, EG2AM01). Eurozone uses BIS REF_AREA XM.",
      sourceUrl: "https://data.bis.org/topics/CBPOL",
      retrievedAt: unchanged ? prev!.policyRates!.retrievedAt : new Date().toISOString(),
      markets,
    };
  } catch (err) {
    console.log(`WARN policy-rates: ${err instanceof Error ? err.message : err}`);
    return prev?.policyRates;
  }
}

export async function loadUnemployment(prev: InflationSnapshot | null): Promise<UnemploymentBlock | undefined> {
  try {
    const cap = new Date().toISOString().slice(0, 7);
    const markets: UnemploymentMarket[] = [];
    for (const id of MARKET_ORDER) {
      const meta = UNE_META[id];
      let series: UnemploymentPoint[] = [];
      let source = "OECD";
      let detail = `Harmonised monthly unemployment rate (IALFS UNE_LF_M), 15+, seasonally adjusted.`;
      let url = "https://data-explorer.oecd.org/";
      let notes = "";
      const oecdArea = OECD_UNE_AREAS[id];
      if (id === "uk") {
        try {
          series = await fetchOnsUnemployment();
          source = "Office for National Statistics";
          detail = "Unemployment rate (16+, SA, three-month average), CDID MGSX.";
          url = "https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms";
        } catch (e) {
          console.log(`WARN une uk: ${e instanceof Error ? e.message : e}`);
        }
      } else if (oecdArea) {
        try {
          await sleep(3500);
          series = await fetchOecdUnemployment(oecdArea);
        } catch (e) {
          console.log(`WARN une ${id}: ${e instanceof Error ? e.message : e}`);
        }
      } else if (id === "cn") {
        series = await fetchChinaUnemployment();
        source = "NBS via DBnomics";
        detail = "Surveyed urban unemployment rate (全国城镇调查失业率), monthly.";
        url = "https://data.stats.gov.cn/";
      } else if (id === "tw") {
        series = await fetchTaiwanUnemployment();
        source = "DGBAS";
        detail = "Total unemployment rate from open XML (may lag national database).";
        url = "https://ws.dgbas.gov.tw/public/data/open/Cen/MP0101A07.xml";
        notes = "Open-data XML last updated through 2022; latest months may be missing until the national API is wired.";
      } else if (id === "in") {
        notes = "No monthly harmonised OECD series; quarterly prints are carried forward until PLFS monthly is available via API.";
      } else if (id === "my" || id === "th") {
        notes = "No OECD monthly unemployment in this dataflow; series may be empty pending national source.";
      }
      const prevM = prev?.unemployment?.markets.find((m) => m.id === id);
      if (series.length < 24 && prevM?.series.length) series = prevM.series;
      if (id === "in" && series.length < 6 && prevM?.series.length) series = carryForwardMonthly(prevM.series, cap);
      if (series.length < 12 && id !== "in") {
        if (prevM?.series.length) series = prevM.series;
        else continue;
      }
      if (id === "my" || id === "th") {
        notes = notes || "Malaysia/Thailand: no OECD IALFS monthly row yet; national source TBD.";
      }
      if (id === "tw" || id === "in") series = carryForwardMonthly(series, cap);
      const quarterly = expandMonthlyToQuarterly(series);
      markets.push({
        id,
        name: meta.name,
        group: meta.group,
        source,
        sourceDetail: detail,
        sourceUrl: url,
        retrievedAt: new Date().toISOString(),
        notes,
        zHistory: "monthly",
        latest: series[series.length - 1]?.date ?? null,
        series,
        quarterly,
      });
    }
    if (markets.length < 8) throw new Error(`only ${markets.length} unemployment markets`);
    const unchanged =
      prev?.unemployment && JSON.stringify(prev.unemployment.markets) === JSON.stringify(markets);
    return {
      source: "OECD / national statistics",
      sourceDetail:
        "Harmonised unemployment (OECD IALFS) where available; China surveyed urban (NBS); Taiwan DGBAS; gaps may be carried forward.",
      sourceUrl: "https://data-explorer.oecd.org/",
      retrievedAt: unchanged ? prev!.unemployment!.retrievedAt : new Date().toISOString(),
      markets,
    };
  } catch (err) {
    console.log(`WARN unemployment: ${err instanceof Error ? err.message : err}`);
    return prev?.unemployment;
  }
}