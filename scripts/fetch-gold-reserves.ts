// Pull official gold holdings for every IMF reporter into data/gold-reserves.json.
//
// Source: IMF International Liquidity (IL) dataset, indicator RGV_REVS
// ("Gold reserves (volume)"), monthly, in fine troy ounces. Keyless SDMX API.
// Holdings are stored in tonnes; the page derives monthly flows from them.
//
// If the IMF request fails or looks wrong, the previous file is left alone.
// The file is rewritten only when a number changed, so `retrievedAt` stays put
// on days the IMF published nothing new. Run: `npm run gold:fetch`.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OZ_PER_TONNE, shortName, type GoldCountry, type GoldReservesSnapshot } from "../lib/gold-flows.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "gold-reserves.json");

const API = "https://api.imf.org/external/sdmx/2.1";
const DATA_URL = `${API}/data/IMF.STA,IL/.RGV_REVS..M?detail=dataonly&startPeriod=2010-01`;
const CODELIST_URL = `${API}/codelist/IMF/CL_COUNTRY/latest`;
const KEEP_FROM = "2010-01";
const UA = "Personal-Website-Gold-Fetch/1.0 (+https://github.com/noahtheia/Personal-Website)";

/** Reporter codes that are aggregates or international organizations, not central banks. */
const SKIP = new Set(["BIS", "IMF"]);

async function getText(url: string, accept: string, tries = 3): Promise<string> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(120000),
        headers: { "user-agent": UA, accept },
      });
      const body = await res.text();
      if (res.ok) return body;
      last = `${res.status} ${new URL(url).pathname}: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
      if (res.status !== 429 && res.status < 500) break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(last);
}

/** Minimal CSV parser for the IMF's SDMX-CSV (quoted fields may contain commas). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1);
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

async function fetchNames(): Promise<Map<string, string>> {
  const xml = await getText(CODELIST_URL, "application/xml");
  const names = new Map<string, string>();
  const re = /<str:Code id="([^"]+)"[^>]*>[\s\S]*?<com:Name xml:lang="en">([^<]*)<\/com:Name>/g;
  for (const m of xml.matchAll(re)) names.set(m[1], decodeXml(m[2]).trim());
  return names;
}

function monthIndex(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + (m - 1);
}

function monthFromIndex(i: number): string {
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

async function fetchHoldings(names: Map<string, string>): Promise<GoldCountry[]> {
  const csv = await getText(DATA_URL, "application/vnd.sdmx.data+csv;version=1.0.0");
  const [header, ...rows] = parseCsv(csv);
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`IMF CSV has no ${name} column`);
    return i;
  };
  const iCountry = col("COUNTRY");
  const iUnit = col("UNIT");
  const iFreq = col("FREQUENCY");
  const iTime = col("TIME_PERIOD");
  const iValue = col("OBS_VALUE");

  const byCountry = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const code = r[iCountry];
    if (r[iFreq] !== "M" || r[iUnit] !== "FTO") continue;
    if (!/^[A-Z]{3}$/.test(code) || SKIP.has(code)) continue;
    const period = /^(\d{4})-M(\d{2})$/.exec(r[iTime]);
    const oz = Number(r[iValue]);
    if (!period || r[iValue] === "" || !Number.isFinite(oz) || oz < 0) continue;
    const month = `${period[1]}-${period[2]}`;
    if (month < KEEP_FROM) continue;
    if (!byCountry.has(code)) byCountry.set(code, new Map());
    byCountry.get(code)!.set(month, Math.round((oz / OZ_PER_TONNE) * 1000) / 1000);
  }

  const countries: GoldCountry[] = [];
  for (const [code, points] of byCountry) {
    const months = [...points.keys()].sort();
    if (!months.length) continue;
    const first = monthIndex(months[0]);
    const last = monthIndex(months[months.length - 1]);
    const tonnes: (number | null)[] = [];
    for (let i = first; i <= last; i++) tonnes.push(points.get(monthFromIndex(i)) ?? null);
    countries.push({
      code,
      name: shortName(code, names.get(code)),
      imfName: names.get(code) ?? code,
      start: months[0],
      tonnes,
    });
  }
  return countries.sort((a, b) => a.code.localeCompare(b.code));
}

function check(countries: GoldCountry[]): void {
  if (countries.length < 100) throw new Error(`only ${countries.length} reporters; expected 100+`);
  for (const code of ["USA", "CHN", "DEU", "IND"]) {
    const c = countries.find((x) => x.code === code);
    if (!c) throw new Error(`${code} missing from IMF response`);
    const lastMonth = monthFromIndex(monthIndex(c.start) + c.tonnes.length - 1);
    if (lastMonth < "2025-01") throw new Error(`${code} ends ${lastMonth}; IMF response looks stale`);
  }
}

/** One country per line keeps daily diffs readable. */
function serialize(snapshot: GoldReservesSnapshot): string {
  const { countries, ...meta } = snapshot;
  const head = JSON.stringify(meta, null, 2).replace(/\n}$/, "");
  const lines = countries.map((c) => `    ${JSON.stringify(c)}`);
  return `${head},\n  "countries": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

async function main() {
  const prev = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as GoldReservesSnapshot) : null;
  const names = await fetchNames();
  const countries = await fetchHoldings(names);
  check(countries);

  if (prev && JSON.stringify(prev.countries) === JSON.stringify(countries)) {
    console.log(`Gold reserves unchanged (${countries.length} reporters).`);
    return;
  }

  const snapshot: GoldReservesSnapshot = {
    source: "International Monetary Fund",
    dataset: "International Liquidity (IL)",
    indicator: "RGV_REVS",
    sourceDetail:
      "Official reserve assets, gold reserves (volume), monthly, in fine troy ounces; converted to tonnes at 32,150.7466 oz per tonne. Reporters are national central banks and monetary authorities plus the ECB, BCEAO, and BEAC; the BIS and IMF are left out.",
    sourceUrl: "https://data.imf.org/en/datasets/IMF.STA:IL",
    apiUrl: DATA_URL,
    retrievedAt: new Date().toISOString(),
    unit: "tonnes",
    ozPerTonne: OZ_PER_TONNE,
    countries,
  };
  writeFileSync(OUT, serialize(snapshot));
  const newest = countries
    .map((c) => monthFromIndex(monthIndex(c.start) + c.tonnes.length - 1))
    .sort()
    .pop();
  console.log(`Wrote ${path.relative(ROOT, OUT)}: ${countries.length} reporters, newest month ${newest}.`);
}

main().catch((err) => {
  console.error(`Gold reserves fetch failed; keeping the previous file. ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
