// Policy rates and unemployment for data/inflation.json (free APIs).

import type { PolicyRateMarket, PolicyRatePoint, PolicyRatesBlock } from "../lib/real-policy-rates.ts";
import type { UnemploymentBlock, UnemploymentMarket, UnemploymentPoint } from "../lib/unemployment-stats.ts";
import type { InflationSnapshot, SnapshotMarket } from "../lib/inflation-stats.ts";

type Group = SnapshotMarket["group"];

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
  mx: "MEX",
  tr: "TUR",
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
    // Node's fetch otherwise sends "accept-language: *", which the OECD's SDMX API answers with HTTP 500.
    headers: { "user-agent": UA, accept: "*/*", "accept-language": "en", ...(opts.init?.headers ?? {}) },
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

/**
 * One point per month, sorted. Where a month appears twice the later point wins, except that a month filled by
 * carrying a print forward never replaces a real print: so merging fresh prints over an old series both updates
 * revised months and clears the carried-forward mark from months that now have their own print.
 */
export function dedupeUne(points: UnemploymentPoint[]): UnemploymentPoint[] {
  const m = new Map<string, UnemploymentPoint>();
  for (const p of points) {
    const prev = m.get(p.date);
    if (prev && !prev.carriedForward && p.carriedForward) continue;
    m.set(p.date, { date: p.date, rate: Math.round(p.rate * 100) / 100, carriedForward: p.carriedForward });
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function carriedDates(series: UnemploymentPoint[]): string[] {
  return series.filter((p) => p.carriedForward).map((p) => p.date);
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

async function fetchChinaUnemploymentDbnomics(): Promise<UnemploymentPoint[]> {
  const json = JSON.parse(
    await getText("https://api.db.nomics.world/v22/series/NBS/M_A0E01/A0E0101?observations=1"),
  ) as {
    series?: { docs?: { period: string[]; value: number[] } }[] | { docs?: { period: string; value: number }[] };
  };
  const out: UnemploymentPoint[] = [];
  const raw = json.series;
  const docs = Array.isArray(raw) ? raw : raw?.docs;
  if (Array.isArray(docs) && docs[0] && Array.isArray((docs[0] as { period: string[] }).period)) {
    const row = docs[0] as { period: string[]; value: number[] };
    row.period.forEach((period, i) => {
      const rate = row.value[i];
      if (!/^\d{4}-\d{2}$/.test(period) || !Number.isFinite(rate)) return;
      out.push({ date: period, rate });
    });
  } else {
    for (const row of (docs as { period: string; value: number }[]) ?? []) {
      if (!/^\d{4}-\d{2}$/.test(row.period)) continue;
      if (!Number.isFinite(row.value)) continue;
      out.push({ date: row.period, rate: row.value });
    }
  }
  return dedupeUne(out);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NBS_RELEASES = "https://www.stats.gov.cn/english/PressRelease/";
/** List pages to read at most: about a month of releases each, so enough to catch up after a long outage. */
const NBS_MAX_PAGES = 15;

/**
 * The surveyed urban unemployment rate in an NBS monthly "National Economy" release, as a dated point. The release's
 * path gives the year and month it came out (".../202612/t20261215_..."); the month it reports is named in the text.
 */
export function parseNbsRelease(path: string, html: string): UnemploymentPoint | null {
  const out = /(?:^|\/)(\d{4})(\d{2})\/t\d{8}_/.exec(path);
  if (!out) return null;
  const text = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const m = /In ([A-Z][a-z]+), the (?:urban surveyed|surveyed urban) unemployment rate (?:was|stood at) (\d+(?:\.\d+)?) percent/.exec(text);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  if (!m || !month) return null;
  // December's figure comes out in January, so a month later in the year than the release belongs to the year before.
  const year = Number(out[1]) - (month > Number(out[2]) ? 1 : 0);
  return { date: `${year}-${String(month).padStart(2, "0")}`, rate: Number(m[2]) };
}

/** Monthly prints after `after` (YYYY-MM), read from NBS's English press releases, newest list page first. */
async function fetchChinaUnemploymentNbs(after: string): Promise<UnemploymentPoint[]> {
  const out: UnemploymentPoint[] = [];
  for (let page = 0; page < NBS_MAX_PAGES; page++) {
    const list = await getText(`${NBS_RELEASES}${page ? `index_${page}.html` : ""}`);
    const links = [...list.matchAll(/href="\.\/(\d{6}\/t\d{8}_\d+\.html)"[^>]*>([^<]*)</g)].map((m) => ({ path: m[1], title: m[2] }));
    if (!links.length) break;
    for (const link of links.filter((l) => /National Economy/i.test(l.title))) {
      const point = parseNbsRelease(link.path, await getText(NBS_RELEASES + link.path));
      if (point && point.date > after) out.push(point);
    }
    // A release reports the month before it, so once a page reaches releases from `after`'s month, every print
    // still to come is one we already have.
    const oldest = links.map((l) => l.path.slice(0, 6)).sort()[0];
    if (oldest <= after.replace("-", "")) break;
    await sleep(500);
  }
  return dedupeUne(out);
}

/**
 * China's surveyed urban unemployment rate: NBS's series through DBnomics, kept on top of the last snapshot's
 * series, then any newer months from NBS's own monthly releases. DBnomics has stopped updating at times and has
 * gone down altogether; the releases carry each month's figure in a fixed sentence.
 */
async function fetchChinaUnemployment(previous: UnemploymentPoint[]): Promise<{ series: UnemploymentPoint[]; errors: string[] }> {
  const errors: string[] = [];
  let series = dedupeUne(previous.filter((p) => !p.carriedForward));
  try {
    series = dedupeUne([...series, ...(await fetchChinaUnemploymentDbnomics())]);
  } catch (e) {
    errors.push(`DBnomics: ${e instanceof Error ? e.message : e}`);
  }
  try {
    const after = series[series.length - 1]?.date ?? "2017-12";
    series = dedupeUne([...series, ...(await fetchChinaUnemploymentNbs(after))]);
  } catch (e) {
    errors.push(`NBS releases: ${e instanceof Error ? e.message : e}`);
  }
  return { series, errors };
}

async function fetchBrazilUnemployment(): Promise<UnemploymentPoint[]> {
  const rows = JSON.parse(
    await getText("https://apisidra.ibge.gov.br/values/t/4099/n1/1/v/4099/p/all"),
  ) as { D3C?: string; V?: string }[];
  const quarterly: { quarter: string; rate: number }[] = [];
  for (const row of rows.slice(1)) {
    const code = row.D3C ?? "";
    const rate = Number(row.V);
    const m = /^(\d{4})(\d{2})$/.exec(code);
    if (!m || !Number.isFinite(rate)) continue;
    const qn = Number(m[2]);
    if (qn < 1 || qn > 4) continue;
    quarterly.push({ quarter: `${m[1]}-Q${qn}`, rate });
  }
  quarterly.sort((a, b) => a.quarter.localeCompare(b.quarter));
  const out: UnemploymentPoint[] = [];
  for (const { quarter, rate } of quarterly) {
    const [y, q] = quarter.split("-Q").map(Number);
    const end = q * 3;
    for (let mm = end - 2; mm <= end; mm++) {
      const date = `${y}-${String(mm).padStart(2, "0")}`;
      out.push({ date, rate, carriedForward: mm < end });
    }
  }
  return dedupeUne(out);
}

async function fetchMalaysiaUnemployment(): Promise<UnemploymentPoint[]> {
  // Newest first: sorted oldest first, a row limit cuts off the latest months (200 rows from 2010 ended at 2026-08).
  const url = "https://api.data.gov.my/data-catalogue/?id=lfs_month&sort=-date&limit=400";
  const rows = JSON.parse(await getText(url)) as { date: string; u_rate: number }[];
  const out: UnemploymentPoint[] = [];
  for (const row of rows) {
    const date = row.date?.slice(0, 7);
    const rate = Number(row.u_rate);
    if (!/^\d{4}-\d{2}$/.test(date) || !Number.isFinite(rate)) continue;
    if (date < "2012-01") continue;
    out.push({ date, rate });
  }
  return dedupeUne(out);
}

async function fetchIndonesiaBps(): Promise<UnemploymentPoint[]> {
  const key = process.env.BPS_API_KEY?.trim();
  if (!key) return [];
  const years = [2020, 2021, 2022, 2023, 2024, 2025];
  const semiannual: { date: string; rate: number }[] = [];
  for (const year of years) {
    for (const half of [1, 2]) {
      const th = `${year}${half}`; // BPS period id (approx.; override via refresh when API returns empty)
      const url =
        `https://webapi.bps.go.id/v1/api/list/model/data/lang/eng/domain/0000/var/523/th/${th}/key/${key}`;
      try {
        const json = JSON.parse(await getText(url, { timeout: 45000 })) as {
          data?: { val: number | string; label?: string; tahun: string }[];
        };
        const row = json.data?.[0];
        const rate = Number(row?.val);
        if (!Number.isFinite(rate)) continue;
        const month = half === 1 ? "06" : "12";
        semiannual.push({ date: `${year}-${month}`, rate });
      } catch {
        /* try next semester */
      }
    }
  }
  if (!semiannual.length) return [];
  semiannual.sort((a, b) => a.date.localeCompare(b.date));
  const out: UnemploymentPoint[] = [];
  for (let i = 0; i < semiannual.length; i++) {
    const { date, rate } = semiannual[i];
    const next = semiannual[i + 1]?.date ?? "2999-12";
    let cur = date;
    while (cur <= next) {
      out.push({ date: cur, rate, carriedForward: cur !== date });
      const [y, m] = cur.split("-").map(Number);
      const nxt = new Date(Date.UTC(y, m, 1));
      cur = `${nxt.getUTCFullYear()}-${String(nxt.getUTCMonth() + 1).padStart(2, "0")}`;
      if (cur === next && semiannual[i + 1]) break;
      if (cur > next) break;
    }
  }
  return dedupeUne(out);
}

async function fetchThailandBot(): Promise<UnemploymentPoint[]> {
  const token = process.env.BOT_API_KEY?.trim();
  if (!token) return [];
  const url =
    "https://gateway.api.bot.or.th/observations/?series_code=RLLFSWKM00079&start_period=2012-01-01";
  const json = JSON.parse(
    await getText(url, {
      init: { headers: { Authorization: token } },
      timeout: 45000,
    }),
  ) as { result?: { data?: { period: string; value: string }[] } };
  const out: UnemploymentPoint[] = [];
  for (const row of json.result?.data ?? []) {
    const date = row.period?.slice(0, 7);
    const rate = Number(row.value);
    if (!/^\d{4}-\d{2}$/.test(date) || !Number.isFinite(rate)) continue;
    out.push({ date, rate });
  }
  return dedupeUne(out);
}

async function fetchIndiaPlfsMonthly(): Promise<UnemploymentPoint[]> {
  const url =
    "https://api.mospi.gov.in/api/plfs/getData?Format=JSON&indicator_code=3&frequency_code=3" +
    "&state_code=99&gender_code=3&age_code=1&sector_code=3&limit=200";
  const json = JSON.parse(await getText(url, { timeout: 60000 })) as {
    data?: { year: string; month: string; value: string }[];
  };
  const monthNum: Record<string, string> = {
    January: "01", February: "02", March: "03", April: "04", May: "05", June: "06",
    July: "07", August: "08", September: "09", October: "10", November: "11", December: "12",
  };
  const out: UnemploymentPoint[] = [];
  for (const row of json.data ?? []) {
    const mm = monthNum[row.month];
    const rate = Number(row.value);
    if (!mm || !Number.isFinite(rate)) continue;
    const date = `${row.year}-${mm}`;
    if (date < "2018-01") continue;
    out.push({ date, rate });
  }
  return dedupeUne(out);
}

/**
 * DGBAS's labour force table (A040107010) through its SDMX-JSON query. The key is indicator.sex.<second
 * classification>.frequency: 12 is the unemployment rate, 1 both sexes, and the table's second classification is
 * empty but still needs its place ("12.1.M" is refused as a parameter error).
 */
export const TAIWAN_SDMX = "https://nstatdb.dgbas.gov.tw/dgbasAll/webMain.aspx?sys=220&sdmx=A040107010/12.1..M";

type DgbasSdmx = {
  data?: {
    dataSets?: { series?: Record<string, { observations?: Record<string, (number | null)[]> }> }[];
    structure?: { dimensions?: { observation?: { id: string; values: { id: string }[] }[] } };
  };
};

/** Months from a DGBAS SDMX-JSON reply. Observations are keyed by position in the time dimension; months past the
 * latest release come back as 0, which no unemployment rate is. */
export function parseDgbasSdmx(json: DgbasSdmx): UnemploymentPoint[] {
  const obs = Object.values(json.data?.dataSets?.[0]?.series ?? {})[0]?.observations ?? {};
  const times = json.data?.structure?.dimensions?.observation?.find((d) => d.id === "ym")?.values ?? [];
  const out: UnemploymentPoint[] = [];
  for (const [index, val] of Object.entries(obs)) {
    const m = /^(\d{4})-M(\d{1,2})$/.exec(times[Number(index)]?.id ?? "");
    const rate = val?.[0];
    if (!m || rate == null || !Number.isFinite(rate) || rate <= 0) continue;
    out.push({ date: `${m[1]}-${m[2].padStart(2, "0")}`, rate });
  }
  return dedupeUne(out);
}

async function fetchTaiwanUnemploymentApi(through: string): Promise<UnemploymentPoint[]> {
  // The table starts in January 1978, as the open-data XML did.
  const body = await getText(`${TAIWAN_SDMX}&startTime=1978-01&endTime=${through}`, { timeout: 90000 });
  if (!body.trimStart().startsWith("{")) throw new Error(`DGBAS SDMX: ${body.slice(0, 80)}`);
  return parseDgbasSdmx(JSON.parse(body.replace(/^\uFEFF/, "")) as DgbasSdmx);
}

/** Taiwan from the SDMX query; failing that, the open-data XML, which stopped at 2022-08. */
async function fetchTaiwanUnemployment(through: string): Promise<{ series: UnemploymentPoint[]; error?: string }> {
  let error: string | undefined;
  try {
    const api = await fetchTaiwanUnemploymentApi(through);
    if (api.length >= 24) return { series: api };
    error = `DGBAS SDMX returned ${api.length} months`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const xml = await getText("https://ws.dgbas.gov.tw/public/data/open/Cen/MP0101A07.xml");
  const out: UnemploymentPoint[] = [];
  for (const block of xml.split(/<失業率>|<Row>/)) {
    const period = /<項目別_Iterm>([^<]*)<\/項目別_Iterm>/.exec(block)?.[1] ?? "";
    const total = /<總計_Total>([^<]*)<\/總計_Total>/.exec(block)?.[1]?.trim() ?? "";
    const m = /^(\d{4})M(\d{1,2})$/.exec(period);
    const rate = Number(total);
    if (!m || !Number.isFinite(rate)) continue;
    out.push({ date: `${m[1]}-${m[2].padStart(2, "0")}`, rate });
  }
  return { series: dedupeUne(out), error };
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
    if (!out.some((p) => p.date === cur)) {
      out.push({ date: cur, rate: last.rate, carriedForward: true });
    }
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

export type UnemploymentLoad = {
  block?: UnemploymentBlock;
  /** Markets whose source failed this run, as `unemployment.<id>`; their series stays as it was. */
  failures: { id: string; message: string }[];
};

export async function loadUnemployment(prev: InflationSnapshot | null): Promise<UnemploymentLoad> {
  const failures: UnemploymentLoad["failures"] = [];
  try {
    const cap = new Date().toISOString().slice(0, 7);
    const markets: UnemploymentMarket[] = [];
    for (const id of MARKET_ORDER) {
      const meta = UNE_META[id];
      const prevM = prev?.unemployment?.markets.find((m) => m.id === id);
      const fail = (message: string) => {
        console.log(`WARN une ${id}: ${message}`);
        failures.push({ id: `unemployment.${id}`, message });
      };
      let series: UnemploymentPoint[] = [];
      let source = "OECD";
      let detail = `Harmonised monthly unemployment rate (IALFS UNE_LF_M), 15+, seasonally adjusted.`;
      let url = "https://data-explorer.oecd.org/";
      let notes = "";
      const oecdArea = OECD_UNE_AREAS[id];
      // One market's source failing keeps that market's last series and leaves the others to update.
      try {
        if (id === "uk") {
          source = "Office for National Statistics";
          detail = "Unemployment rate (16+, SA, three-month average), CDID MGSX.";
          url = "https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms";
          series = await fetchOnsUnemployment();
        } else if (oecdArea) {
          await sleep(3500);
          series = await fetchOecdUnemployment(oecdArea);
        } else if (id === "cn") {
          source = "NBS via DBnomics and NBS releases";
          detail =
            "Surveyed urban unemployment rate (全国城镇调查失业率), monthly: NBS's series through DBnomics, with months DBnomics does not have yet read from NBS's monthly National Economy releases.";
          url = "https://www.stats.gov.cn/english/PressRelease/";
          const china = await fetchChinaUnemployment(prevM?.series ?? []);
          series = china.series;
          for (const e of china.errors) console.log(`WARN une cn: ${e}`);
          // Either source alone keeps the series current; only both failing is a failure.
          if (china.errors.length === 2) fail(china.errors.join("; "));
        } else if (id === "br") {
          series = await fetchBrazilUnemployment();
          source = "IBGE SIDRA";
          detail = "PNAD Contínua unemployment rate (table 4099, variable 4099), quarterly official prints expanded to months.";
          url = "https://apisidra.ibge.gov.br/";
          notes = "Quarterly PNADC; non-release months reuse the quarter’s rate (marked cf).";
        } else if (id === "tw") {
          source = "DGBAS";
          detail = "Unemployment rate (失業率), both sexes, from DGBAS's labour force table (A040107010) through its SDMX query.";
          url = "https://nstatdb.dgbas.gov.tw/dgbasAll/webMain.aspx?sys=210&funid=A040107010";
          const taiwan = await fetchTaiwanUnemployment(cap);
          series = taiwan.series;
          if (taiwan.error) {
            // The open-data XML ends in 2022; months the query returned on earlier runs stay.
            series = dedupeUne([...series, ...(prevM?.series ?? []).filter((p) => !p.carriedForward)]);
            fail(`${taiwan.error}; kept the last series`);
          }
        } else if (id === "in") {
          series = await fetchIndiaPlfsMonthly();
          source = "MOSPI PLFS";
          detail = "Monthly PLFS unemployment rate (All India, 15+, rural+urban) via api.mospi.gov.in.";
          url = "https://api.mospi.gov.in/api/plfs/getData";
        } else if (id === "my") {
          series = await fetchMalaysiaUnemployment();
          source = "DOSM via data.gov.my";
          detail = "Monthly unemployment rate (u_rate) from lfs_month open-data catalogue.";
          url = "https://api.data.gov.my/data-catalogue/?id=lfs_month";
        } else if (id === "th") {
          series = await fetchThailandBot();
          source = "Bank of Thailand";
          detail = "Monthly labour-force unemployment (BOT gateway series RLLFSWKM00079).";
          url = "https://portal.api.bot.or.th/";
          notes = series.length ? "" : "Set BOT_API_KEY (free portal token) to load Thailand from the BOT API.";
        } else if (id === "za") {
          notes =
            "Stats SA QLFS SuperWEB API is blocked by Incapsula from this host; quarterly official prints TBD via QLFS_API_KEY.";
          url = "https://www.statssa.gov.za/";
        } else if (id === "id") {
          series = await fetchIndonesiaBps();
          source = "BPS";
          detail = "Sakernas open unemployment rate (var 523), semiannual expanded to months.";
          url = "https://webapi.bps.go.id/";
          notes = series.length ? "Semiannual Sakernas; months between releases are carried forward (cf)." : "Set BPS_API_KEY (free WebAPI registration) to load Indonesia.";
        }
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
        series = [];
      }
      // A source that answers with nothing, with an older latest month than last time, or with under half the
      // history it had is treated as a failed fetch, and the market keeps its last series. (A fixed minimum length
      // used to do this, and froze China and India, whose sources only ever return a year or two.)
      const prevReal = (prevM?.series ?? []).filter((p) => !p.carriedForward);
      const lastDate = (s: UnemploymentPoint[]) => s[s.length - 1]?.date ?? "";
      if (prevM?.series.length && (!series.length || lastDate(series) < lastDate(prevReal) || series.length < prevReal.length / 2)) {
        series = prevM.series;
      }
      if (series.length < 12 && !prevM?.series.length) continue;
      if (id === "my" || id === "th") {
        notes = notes || "Malaysia/Thailand: no OECD IALFS monthly row yet; national source TBD.";
      }
      if (id === "tw" || id === "in") series = carryForwardMonthly(series, cap);
      const quarterly = expandMonthlyToQuarterly(series);
      const carriedForwardDates = carriedDates(series);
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
        carriedForwardDates,
      });
    }
    if (markets.length < 12) throw new Error(`only ${markets.length} unemployment markets`);
    const unchanged =
      prev?.unemployment && JSON.stringify(prev.unemployment.markets) === JSON.stringify(markets);
    const block: UnemploymentBlock = {
      source: "OECD / national statistics",
      sourceDetail:
        "Harmonised unemployment (OECD IALFS) where available; China surveyed urban (NBS); Taiwan DGBAS; gaps may be carried forward.",
      sourceUrl: "https://data-explorer.oecd.org/",
      retrievedAt: unchanged ? prev!.unemployment!.retrievedAt : new Date().toISOString(),
      markets,
    };
    return { block, failures };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`WARN unemployment: ${message}`);
    return { block: prev?.unemployment, failures: [...failures, { id: "unemployment", message }] };
  }
}