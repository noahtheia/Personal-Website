// Bank for International Settlements statistics for the Signals v2 lab: the US
// dollar exchange rates and policy rates of panel P10 (research/v2/PROTOCOL.md
// amendments A17 and A19), and the real effective exchange rates behind the FX
// value input of P3 and P10 (amendment A18).
//
// Source: the BIS SDMX REST API (v2, keyless), CSV output, four files, each
// fetched whole through fetchToCache:
//   bis/xru-m-e.csv    WS_XRU, US dollar exchange rates, monthly, end of period
//                      (COLLECTION E), in local currency units per US dollar,
//                      for XRU_AREAS (P10's economies);
//   bis/cbpol-m.csv    WS_CBPOL, central bank policy rates, monthly, percent per
//                      year (UNIT_MEASURE 368), for every economy in the dataset
//                      (key M.*): P10's members are read off this file;
//   bis/eer-m-r-n.csv  WS_EER, real (CPI-based) effective exchange rates,
//                      narrow basket (27 economies, monthly from 1964), and
//   bis/eer-m-r-b.csv  the broad basket (64 economies, from 1994), both for
//                      EER_AREAS (P3's and P10's economies).
// Area lists are sorted, so each URL, and the manifest's record of it, stays the
// same from one fetch to the next.
//
// Conventions, from the BIS documentation (checked 2026-12-22):
//   WS_XRU: "The exchange rates of the euro area legacy currencies are
//     expressed in euro. For the period preceding the introduction of the euro,
//     the legacy currency/USD exchange rate is divided by the fixed irrevocable
//     euro conversion rate" (Long series on US dollar bilateral nominal exchange
//     rates – data documentation, last updated 24 September 2026). France's
//     series (CURRENCY EUR) is therefore francs per dollar divided by 6.55957
//     before 1999 and euros per dollar after: a constant factor, which leaves
//     returns unchanged, and the series continues as the euro rate after
//     adoption (P10 cuts it there, lib/v2/panels/emfx.ts). Other series are in
//     the currency now in force back to their start (CURRENCY TRY, BRL, RON,
//     PEN, PLN, ...: earlier units are converted), so redenominations leave no
//     jump.
//   WS_CBPOL: "Monthly data are derived from daily data and correspond to the
//     value of the last business day of the reference month" (Central bank
//     policy rates – data documentation, last updated 24 September 2026). A
//     euro-area member's series is discontinued when it joins the euro. The US
//     rate is the mid-point of the Federal Reserve's target from 1985-12-19 and
//     the effective federal funds rate before.
//   WS_EER: index 2020 = 100 (UNIT_MEASURE 882); real indices are nominal
//     indices adjusted by relative consumer prices; monthly figures are averages
//     over business days; a rise is a real appreciation (BIS Data Portal,
//     topic EER). BIS revises them without keeping vintages.
// Missing observations (an empty or non-numeric OBS_VALUE, or OBS_STATUS L, M,
// Q or H) are left out: a month the BIS does not publish stays missing
// (amendment A16).
//
// Licence: BIS terms of permitted use of BIS statistics (BIS_TERMS below).
//
// Run: node --experimental-strip-types scripts/v2/sources/bis.ts [--cached]
// (fetches the four files, then prints their shape: areas, first and last
// months, counts of values; no values).

import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseCsvRows, sleep } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, MANIFEST_FILE, readManifest, V2_CACHE, type FetchDeps, type FetchSpec } from "../fetch-common.ts";
import type { Month } from "../../../lib/v2/types.ts";

export const BIS_SOURCE = "bis";
export const BIS_API = "https://stats.bis.org/api/v2/data/dataflow/BIS";

/**
 * The BIS terms of permitted use of BIS statistics (https://data.bis.org/help/legal,
 * checked 2026-12-22; the BIS website's own terms exclude the Data Portal's
 * statistics and point to these). The first condition and the closing sentence
 * are quoted exactly; the other conditions are summarised. The same page sets
 * the terms of the API the files are fetched through.
 */
export const BIS_TERMS =
  "BIS terms of permitted use of BIS statistics (https://data.bis.org/help/legal, checked 2026-12-22): 'The use of the statistics is unrestricted, provided that: if the statistics are reproduced, the BIS must be cited in your publication or product as the source of the statistics'; further conditions: translations marked as not official BIS translations, no potentially misleading use (for example implying endorsement by or affiliation with the BIS), no additional charge for them in a commercial product, no warranty, not investment advice; 'No other use is permissible.'; fetched through the BIS API under the API terms on the same page; used for derived statistics only, credited 'Source: BIS'";

/** The XRU and CBPOL documentation each add this sentence (both last updated 24 September 2026). */
export const BIS_NATIONAL_SOURCE_NOTE =
  "the dataset documentation adds: 'Series may be downloaded, reproduced and disseminated as long as the appropriate national source is quoted and the BIS terms and conditions are observed' (the national sources are listed per economy in that documentation)";

export const BIS_LICENCES = {
  xru: `${BIS_TERMS}; ${BIS_NATIONAL_SOURCE_NOTE}`,
  cbpol: `${BIS_TERMS}; ${BIS_NATIONAL_SOURCE_NOTE}`,
  eer: BIS_TERMS,
} as const;

/**
 * The economies whose US dollar exchange rates are fetched: P10's members under
 * amendment A17's rule, as the WS_CBPOL dataset stood when checked (2026-12-22).
 * lib/v2/panels/emfx.ts derives P10's members from the CBPOL file at build time
 * and refuses a member that is not in this list (its test checks the two agree
 * on the fixture).
 */
export const XRU_AREAS: readonly string[] = [
  "AT", "BE", "BR", "CL", "CO", "CZ", "ES", "FR", "GR", "HU", "ID", "IL", "IN", "IS",
  "IT", "KR", "MX", "MY", "NL", "PE", "PH", "PL", "PT", "RO", "TH", "TR", "ZA",
];

/** The economies of P3's currencies, for their real effective exchange rates (EUR: DE before 1999-01, the euro area XM from it). */
export const P3_EER_AREAS: readonly string[] = ["AU", "CA", "CH", "DE", "DK", "GB", "JP", "NO", "NZ", "SE", "XM"];

/** Every economy whose real effective exchange rates are fetched, sorted. */
export const EER_AREAS: readonly string[] = [...new Set([...XRU_AREAS, ...P3_EER_AREAS])].sort();

/** A BIS data query as CSV: dataflow, version 1.0, series key. */
export function bisUrl(flow: string, key: string): string {
  return `${BIS_API}/${flow}/1.0/${key}?format=csv`;
}

export const BIS_SPECS = {
  xru: { source: BIS_SOURCE, name: "xru-m-e.csv", url: bisUrl("WS_XRU", `M.${[...XRU_AREAS].sort().join("+")}..E`), licence: BIS_LICENCES.xru },
  cbpol: { source: BIS_SOURCE, name: "cbpol-m.csv", url: bisUrl("WS_CBPOL", "M.*"), licence: BIS_LICENCES.cbpol },
  eerN: { source: BIS_SOURCE, name: "eer-m-r-n.csv", url: bisUrl("WS_EER", `M.R.N.${EER_AREAS.join("+")}`), licence: BIS_LICENCES.eer },
  eerB: { source: BIS_SOURCE, name: "eer-m-r-b.csv", url: bisUrl("WS_EER", `M.R.B.${EER_AREAS.join("+")}`), licence: BIS_LICENCES.eer },
} satisfies Record<string, FetchSpec>;
export type BisKey = keyof typeof BIS_SPECS;
export const BIS_KEYS = Object.keys(BIS_SPECS) as BisKey[];

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

/** One series by month; a month the BIS does not publish has no entry. */
export type MonthlyMap = Map<Month, number>;

/** A WS_XRU series: its CURRENCY code (EUR for euro-area legacy currencies) and the month-end rate in local currency units per US dollar. */
export type XruSeries = { currency: string; values: MonthlyMap };

/** Real effective exchange rates by basket ("N" narrow, "B" broad) and economy; an economy is in a basket iff the basket's file has a series for it. */
export type EerData = { N: Map<string, MonthlyMap>; B: Map<string, MonthlyMap> };

/** The four files, parsed. */
export type BisData = {
  /** Area → its US dollar rate (local per USD, end of month). */
  xru: Map<string, XruSeries>;
  /** Area → its policy rate at month end, percent per year (as published). */
  cbpol: Map<string, MonthlyMap>;
  eer: EerData;
};

/** OBS_STATUS codes that mark a missing value: M and Q, the BIS CL_OBS_STATUS missing codes, plus H and L, the other SDMX cross-domain ones. */
export const MISSING_STATUS: readonly string[] = ["H", "L", "M", "Q"];

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * A BIS SDMX CSV as records keyed by its header (quoted fields may hold commas,
 * quotes and line breaks; a leading byte-order mark is dropped). Throws when a
 * required column is missing, or when a row has more or fewer fields than the
 * header (a stray quote or comma would otherwise shift values into the wrong
 * columns without a sound).
 */
export function parseBisCsv(text: string, required: readonly string[], label: string): Record<string, string>[] {
  const rows = parseCsvRows(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`${label}: no ${missing.join(", ")} column${missing.length > 1 ? "s" : ""} (header: ${header.join(",")})`);
  return rows.slice(1).map((r, i) => {
    if (r.length !== header.length) throw new Error(`${label}: data row ${i + 1} has ${r.length} fields, the header ${header.length}`);
    return Object.fromEntries(header.map((key, j) => [key, r[j]]));
  });
}

/** One observation's value: NaN when missing (empty or non-numeric OBS_VALUE, or a missing-value OBS_STATUS). Throws on a unit multiplier other than 0 or a month that is not "YYYY-MM". */
function observation(r: Record<string, string>, label: string): { month: Month; value: number } {
  const month = r.TIME_PERIOD.trim();
  if (!MONTH.test(month)) throw new Error(`${label}: ${r.REF_AREA} TIME_PERIOD "${month}" is not a month`);
  const mult = (r.UNIT_MULT ?? "").trim();
  if (mult !== "" && Number(mult) !== 0) throw new Error(`${label}: ${r.REF_AREA} ${month} has UNIT_MULT ${mult} (expected 0, units)`);
  const raw = (r.OBS_VALUE ?? "").trim();
  const status = (r.OBS_STATUS ?? "").trim();
  if (raw === "" || MISSING_STATUS.includes(status)) return { month, value: NaN };
  const value = Number(raw);
  return { month, value: Number.isFinite(value) ? value : NaN };
}

/** Record one observation (a missing one only as seen); throws when the area's month was already seen. */
function put(seen: Set<string>, map: MonthlyMap, month: Month, value: number, label: string, area: string): void {
  const key = `${area}|${month}`;
  if (seen.has(key)) throw new Error(`${label}: ${area} ${month} appears twice`);
  seen.add(key);
  if (Number.isFinite(value)) map.set(month, value);
}

/** WS_XRU CSV: area → currency and month-end rate (local per USD). Monthly end-of-period rows only. Throws when an area has two currencies or a rate is not positive. */
export function parseXruCsv(text: string): Map<string, XruSeries> {
  const label = "BIS WS_XRU csv";
  const out = new Map<string, XruSeries>();
  const seen = new Set<string>();
  for (const r of parseBisCsv(text, ["FREQ", "REF_AREA", "CURRENCY", "COLLECTION", "TIME_PERIOD", "OBS_VALUE"], label)) {
    if (r.FREQ !== "M" || r.COLLECTION !== "E") continue;
    const area = r.REF_AREA.trim();
    const currency = r.CURRENCY.trim();
    const { month, value } = observation(r, label);
    if (Number.isFinite(value) && !(value > 0)) throw new Error(`${label}: ${area} ${month} rate ${value} is not positive`);
    let s = out.get(area);
    if (!s) out.set(area, (s = { currency, values: new Map() }));
    else if (s.currency !== currency) throw new Error(`${label}: ${area} has two currencies (${s.currency}, ${currency})`);
    put(seen, s.values, month, value, label, area);
  }
  return out;
}

/** The CBPOL unit code for percent per year (BIS CL_BIS_UNIT 368). */
export const PERCENT_PER_YEAR = "368";

/** WS_CBPOL CSV: area → month-end policy rate in percent per year. Monthly rows only; throws on any other unit. */
export function parseCbpolCsv(text: string): Map<string, MonthlyMap> {
  const label = "BIS WS_CBPOL csv";
  const out = new Map<string, MonthlyMap>();
  const seen = new Set<string>();
  for (const r of parseBisCsv(text, ["FREQ", "REF_AREA", "UNIT_MEASURE", "TIME_PERIOD", "OBS_VALUE"], label)) {
    if (r.FREQ !== "M") continue;
    const area = r.REF_AREA.trim();
    if (r.UNIT_MEASURE.trim() !== PERCENT_PER_YEAR) throw new Error(`${label}: ${area} UNIT_MEASURE ${r.UNIT_MEASURE} is not ${PERCENT_PER_YEAR} (percent per year)`);
    const { month, value } = observation(r, label);
    if (!out.has(area)) out.set(area, new Map());
    put(seen, out.get(area)!, month, value, label, area);
  }
  return out;
}

/** WS_EER CSV of one basket ("N" or "B"): area → real effective exchange rate index. Real, monthly rows only; throws on a row of another basket or a level that is not positive. */
export function parseEerCsv(text: string, basket: "N" | "B"): Map<string, MonthlyMap> {
  const label = `BIS WS_EER ${basket} csv`;
  const out = new Map<string, MonthlyMap>();
  const seen = new Set<string>();
  for (const r of parseBisCsv(text, ["FREQ", "EER_TYPE", "EER_BASKET", "REF_AREA", "TIME_PERIOD", "OBS_VALUE"], label)) {
    if (r.FREQ !== "M" || r.EER_TYPE !== "R") continue;
    if (r.EER_BASKET !== basket) throw new Error(`${label}: a row of basket ${r.EER_BASKET} in the ${basket} file`);
    const area = r.REF_AREA.trim();
    const { month, value } = observation(r, label);
    if (Number.isFinite(value) && !(value > 0)) throw new Error(`${label}: ${area} ${month} index ${value} is not positive`);
    if (!out.has(area)) out.set(area, new Map());
    put(seen, out.get(area)!, month, value, label, area);
  }
  return out;
}

/** Parse the four files' texts. */
export function parseBis(text: Record<BisKey, string>): BisData {
  return { xru: parseXruCsv(text.xru), cbpol: parseCbpolCsv(text.cbpol), eer: { N: parseEerCsv(text.eerN, "N"), B: parseEerCsv(text.eerB, "B") } };
}

function checkParsed(key: BisKey, text: string): void {
  const n = key === "xru" ? parseXruCsv(text).size : key === "cbpol" ? parseCbpolCsv(text).size : parseEerCsv(text, key === "eerN" ? "N" : "B").size;
  if (!n) throw new Error(`${BIS_SOURCE}/${BIS_SPECS[key].name}: no series`);
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** Fetch the BIS files into the cache, one at a time with a pause between them; each must parse and hold at least one series. */
export async function fetchBis(deps: FetchDeps = {}, pauseMs = 3000, keys: readonly BisKey[] = BIS_KEYS): Promise<{ key: BisKey; bytes: number; note: string }[]> {
  const out: { key: BisKey; bytes: number; note: string }[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (i > 0 && pauseMs > 0) await sleep(pauseMs);
    const r = await fetchToCache(BIS_SPECS[keys[i]], deps);
    checkParsed(keys[i], r.buf.toString("utf8"));
    out.push({ key: keys[i], bytes: r.buf.length, note: fetchNote(r) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Load from the cache
// ---------------------------------------------------------------------------

/** The manifest's record of a cached file's exact bytes (url null when the bytes are not in the manifest). */
export type BisFileRecord = { sha256: string; url: string | null; licence: string; retrievedAt: string | null };

export type BisCached = BisData & { files: Record<BisKey, BisFileRecord> };

/**
 * The four cached files, parsed, with the manifest entry (URL, licence,
 * retrieval time) of the exact bytes in the cache. Throws when a file was never
 * fetched.
 */
export function loadBisCached(opts: { cacheDir?: string; manifestFile?: string } = {}): BisCached {
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const entries = readManifest(opts.manifestFile ?? MANIFEST_FILE).entries;
  const text = {} as Record<BisKey, string>;
  const files = {} as Record<BisKey, BisFileRecord>;
  for (const key of BIS_KEYS) {
    const spec = BIS_SPECS[key];
    const buf = cached(spec.source, spec.name, cacheDir);
    if (!buf) throw new Error(`no cached ${spec.source}/${spec.name}: run node --experimental-strip-types scripts/v2/sources/bis.ts`);
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const e = entries.filter((x) => x.source === spec.source && x.name === spec.name && x.sha256 === sha256).pop();
    text[key] = buf.toString("utf8");
    files[key] = { sha256, url: e?.url ?? null, licence: e?.licence ?? spec.licence, retrievedAt: e?.retrievedAt ?? null };
  }
  return { ...parseBis(text), files };
}

/**
 * A panel source line for a cached BIS file: its manifest key, the URL the
 * manifest recorded for its bytes, and the licence terms the code states
 * (BIS_SPECS), so that staleTerms can compare them with the terms the manifest
 * recorded (amendment A11). Throws when the bytes are not in the manifest.
 */
export function bisSource(loaded: Pick<BisCached, "files">, key: BisKey): { name: string; url: string; licence: string } {
  const f = loaded.files[key];
  const name = `${BIS_SOURCE}/${BIS_SPECS[key].name}`;
  if (!f.url) throw new Error(`bis: the cached ${name} is not in the manifest; fetch it again`);
  return { name, url: f.url, licence: BIS_SPECS[key].licence };
}

// ---------------------------------------------------------------------------
// Shape (for the fetch log: no values)
// ---------------------------------------------------------------------------

function span(m: MonthlyMap): string {
  const keys = [...m.keys()].sort();
  return keys.length ? `${keys[0]} .. ${keys[keys.length - 1]}  finite ${keys.length}` : "none";
}

/** One line per series: area, first and last month with a value, and the count of values. No values. */
export function describeBisShape(d: BisData): string[] {
  const lines: string[] = [];
  lines.push(`WS_XRU (${d.xru.size} areas):`);
  for (const a of [...d.xru.keys()].sort()) lines.push(`  ${a} ${d.xru.get(a)!.currency.padEnd(4)} ${span(d.xru.get(a)!.values)}`);
  lines.push(`WS_CBPOL (${d.cbpol.size} areas): ${[...d.cbpol.keys()].sort().join(" ")}`);
  for (const a of [...d.cbpol.keys()].sort()) lines.push(`  ${a} ${span(d.cbpol.get(a)!)}`);
  for (const b of ["N", "B"] as const) {
    lines.push(`WS_EER real ${b === "N" ? "narrow" : "broad"} (${d.eer[b].size} areas):`);
    for (const a of [...d.eer[b].keys()].sort()) lines.push(`  ${a} ${span(d.eer[b].get(a)!)}`);
  }
  return lines;
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  (async () => {
    if (!process.argv.includes("--cached")) {
      for (const r of await fetchBis()) console.log(`${BIS_SOURCE}/${BIS_SPECS[r.key].name}: ${r.bytes} bytes, ${r.note}`);
    }
    for (const line of describeBisShape(loadBisCached())) console.log(line);
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
