// World Bank Commodity Price Data (the Pink Sheet) for the Signals v2 lab:
// the group price indices behind panel P6 (research/v2/PROTOCOL.md section 2)
// and the single-commodity prices behind panel P8 (amendment A17: sheets
// "Monthly Prices" and "Index Weights").
//
// Source: the monthly historical workbook CMO-Historical-Data-Monthly.xlsx,
// sheet "Monthly Indices": price indices in nominal US dollars, 2010 = 100,
// from 1960-01. Its address changes with each edition, so it is read off the
// Commodity Markets page; both the page and the workbook go through
// fetchToCache, so the manifest records which page named which workbook.
// Monthly prices are averages of daily or weekly quotes (the workbook's
// Description sheet), not month-end prices.
//
// Licence: CC BY 4.0. The Commodity Markets page's "Data Access and Licensing"
// link points to https://datacatalog.worldbank.org/public-licenses#cc-by, the
// default licence for datasets the World Bank produces and distributes as open
// data (checked 2026-12-22). Attribution: World Bank Commodity Price Data (The
// Pink Sheet).
//
// Run: node --experimental-strip-types scripts/v2/sources/worldbank.ts
// (fetches, then prints the parsed shape: groups, first and last months, gaps).

import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readXlsx, sleep, type Cell } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, MANIFEST_FILE, readManifest, V2_CACHE, type FetchDeps, type FetchSpec } from "../fetch-common.ts";
import type { Month } from "../../../lib/v2/types.ts";

export const WB_SOURCE = "worldbank";
export const WB_PAGE_URL = "https://www.worldbank.org/en/research/commodity-markets";
export const WB_MONTHLY_NAME = "CMO-Historical-Data-Monthly.xlsx";
export const WB_INDEX_SHEET = "Monthly Indices";
export const WB_LICENCE = "CC BY 4.0 (World Bank open data; https://datacatalog.worldbank.org/public-licenses#cc-by)";
/**
 * The Commodity Markets page falls under the World Bank Group's website Terms
 * and Conditions (worldbank.org/ext/en/legal/terms-conditions, checked
 * 2026-12-22): materials without specific terms are for non-commercial use with
 * attribution, no derivative works. The page is read only for the workbook's
 * address; nothing from it is reproduced.
 */
export const WB_PAGE_LICENCE = "World Bank Group website Terms and Conditions: non-commercial use with attribution, no derivative works (page read only for the workbook link; nothing reproduced)";
export const WB_PAGE_SPEC: FetchSpec = { source: WB_SOURCE, name: "commodity-markets.html", url: WB_PAGE_URL, licence: WB_PAGE_LICENCE };

/**
 * The group indices read from the Monthly Indices sheet, by key, with the
 * header labels that name them (compared after normaliseLabel). Each must
 * match exactly one column.
 */
export const WB_GROUPS = {
  energy: ["energy"],
  non_energy: ["non-energy"],
  agriculture: ["agriculture"],
  beverages: ["beverages"],
  food: ["food"],
  raw_materials: ["raw materials"],
  fertilizers: ["fertilizers", "fertilisers"],
  metals_minerals: ["metals & minerals", "metals and minerals"],
  base_metals: ["base metals (ex. iron ore)", "base metals (ex iron ore)"],
  precious_metals: ["precious metals"],
} as const satisfies Record<string, readonly string[]>;
export type WbGroup = keyof typeof WB_GROUPS;
export const WB_GROUP_KEYS = Object.keys(WB_GROUPS) as WbGroup[];

/** The Monthly Indices sheet, parsed: one index level per group per month, NaN where blank. */
export type WorldBankIndices = {
  /** Consecutive months, "YYYY-MM". */
  months: Month[];
  index: Record<WbGroup, Float64Array>;
  /** The sheet's "Updated on ..." date as "YYYY-MM-DD", or null when the sheet has none. */
  updated: string | null;
};

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** The monthly historical workbook's address on the Commodity Markets page. */
export function findMonthlyWorkbookUrl(html: string): string {
  const m = /https?:\/\/thedocs\.worldbank\.org\/[^"'\s<>]*\/CMO-Historical-Data-Monthly\.xlsx/i.exec(html);
  if (!m) throw new Error("Pink Sheet page has no CMO-Historical-Data-Monthly.xlsx link");
  return m[0].replace(/^http:/i, "https:");
}

/** Fetch the Commodity Markets page, then the workbook it links, into .cache/v2/worldbank/; checks that the workbook parses. */
export async function fetchWorldBank(deps: FetchDeps = {}, pauseMs = 3000): Promise<{ url: string; buf: Buffer; changed: boolean; note: string; pageNote: string }> {
  const page = await fetchToCache(WB_PAGE_SPEC, deps);
  const url = findMonthlyWorkbookUrl(page.buf.toString("utf8"));
  if (pauseMs > 0) await sleep(pauseMs);
  const r = await fetchToCache({ source: WB_SOURCE, name: WB_MONTHLY_NAME, url, licence: WB_LICENCE }, deps);
  const book = readXlsx(r.buf);
  parseMonthlyIndices(book);
  parseMonthlyPrices(book);
  return { url, buf: r.buf, changed: r.changed, note: fetchNote(r), pageNote: fetchNote(page) };
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

/** A header cell as a comparable label: footnote stars and "a/"-style markers dropped, spaces collapsed, lower case. */
export function normaliseLabel(c: Cell): string {
  return String(c ?? "")
    .replace(/\*/g, "")
    .replace(/\s+[a-z0-9]\/(?=\s|$)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const PERIOD = /^(\d{4})M(\d{2})$/;
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function periodMonth(c: Cell): Month | null {
  const m = PERIOD.exec(String(c ?? "").trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `${m[1]}-${m[2]}`;
}

function nextMonth(m: Month): Month {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7));
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}

function updatedOn(rows: Cell[][]): string | null {
  for (const r of rows) {
    for (const c of r ?? []) {
      const m = /updated on\s+([a-z]+)\s+(\d{1,2}),\s*(\d{4})/i.exec(String(c ?? ""));
      const mo = m ? MONTH_NAMES.indexOf(m[1].toLowerCase()) : -1;
      if (m && mo >= 0) return `${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    }
  }
  return null;
}

/**
 * The Monthly Indices sheet of a Pink Sheet workbook (as read by readXlsx).
 * Data rows have a "YYYYMmm" period in the first column; the group labels sit
 * in the header rows above them, one hierarchy level per row. Non-numeric
 * cells ("…", blanks) become NaN. Throws when a group's column is missing or
 * ambiguous, when the months are not consecutive, or when a level is not
 * positive.
 */
export function parseMonthlyIndices(book: Map<string, Cell[][]>): WorldBankIndices {
  const sheetName = [...book.keys()].find((k) => k.trim().toLowerCase() === WB_INDEX_SHEET.toLowerCase());
  if (!sheetName) throw new Error(`workbook has no "${WB_INDEX_SHEET}" sheet (has ${[...book.keys()].join(", ")})`);
  const rows = book.get(sheetName)!;
  const first = rows.findIndex((r) => periodMonth(r?.[0] ?? null) != null);
  if (first < 0) throw new Error(`${WB_INDEX_SHEET}: no monthly rows`);

  const columns = new Map<string, number[]>();
  for (const r of rows.slice(0, first)) {
    (r ?? []).forEach((c, j) => {
      const label = normaliseLabel(c);
      if (j === 0 || !label) return;
      if (!columns.has(label)) columns.set(label, []);
      if (!columns.get(label)!.includes(j)) columns.get(label)!.push(j);
    });
  }
  const col = {} as Record<WbGroup, number>;
  for (const key of WB_GROUP_KEYS) {
    const hits = [...new Set(WB_GROUPS[key].flatMap((label) => columns.get(label) ?? []))];
    if (hits.length !== 1) {
      throw new Error(`${WB_INDEX_SHEET}: ${hits.length ? "several columns" : "no column"} for ${key} (${WB_GROUPS[key].join(" / ")}); headers: ${[...columns.keys()].join(", ")}`);
    }
    col[key] = hits[0];
  }
  if (new Set(Object.values(col)).size !== WB_GROUP_KEYS.length) throw new Error(`${WB_INDEX_SHEET}: two groups share a column`);

  const months: Month[] = [];
  const values: number[][] = [];
  for (const r of rows.slice(first)) {
    const m = periodMonth(r?.[0] ?? null);
    if (!m) continue;
    const prev = months[months.length - 1];
    if (prev && m !== nextMonth(prev)) throw new Error(`${WB_INDEX_SHEET}: ${m} follows ${prev} (months must be consecutive)`);
    months.push(m);
    values.push(
      WB_GROUP_KEYS.map((key) => {
        const c = r[col[key]];
        if (typeof c !== "number" || !Number.isFinite(c)) return NaN;
        if (c <= 0) throw new Error(`${WB_INDEX_SHEET}: ${key} ${m} is not a positive index level`);
        return c;
      }),
    );
  }
  const index = Object.fromEntries(WB_GROUP_KEYS.map((key, g) => [key, Float64Array.from(values, (v) => v[g])])) as Record<WbGroup, Float64Array>;
  return { months, index, updated: updatedOn(rows.slice(0, first)) };
}

// ---------------------------------------------------------------------------
// Monthly Prices and Index Weights (panel P8, amendment A17)
// ---------------------------------------------------------------------------

export const WB_PRICE_SHEET = "Monthly Prices";
export const WB_WEIGHT_SHEET = "Index Weights";

/** The Monthly Prices sheet, parsed: one nominal US-dollar price per series per month (monthly average), NaN where blank. Series are keyed by their normalised header label. */
export type WorldBankPrices = {
  months: Month[];
  /** Normalised header label (normaliseLabel) → price per month. */
  prices: Map<string, Float64Array>;
  /** Normalised header label → unit as printed, for example "($/bbl)". */
  units: Map<string, string>;
  updated: string | null;
};

function sheetByName(book: Map<string, Cell[][]>, name: string): Cell[][] {
  const key = [...book.keys()].find((k) => k.trim().toLowerCase() === name.toLowerCase());
  if (!key) throw new Error(`workbook has no "${name}" sheet (has ${[...book.keys()].join(", ")})`);
  return book.get(key)!;
}

/**
 * The Monthly Prices sheet of a Pink Sheet workbook (as read by readXlsx).
 * Data rows have a "YYYYMmm" period in the first column; the series labels are
 * on the header row two above the first data row and the units on the row
 * just above it. Non-numeric cells ("…", blanks) and zero or negative
 * entries become NaN. Throws when two columns share a label or when the months
 * are not consecutive.
 */
export function parseMonthlyPrices(book: Map<string, Cell[][]>): WorldBankPrices {
  const rows = sheetByName(book, WB_PRICE_SHEET);
  const first = rows.findIndex((r) => periodMonth(r?.[0] ?? null) != null);
  if (first < 2) throw new Error(`${WB_PRICE_SHEET}: no monthly rows below a label row and a unit row`);
  const labelRow = rows[first - 2] ?? [];
  const unitRow = rows[first - 1] ?? [];
  const cols: { label: string; j: number }[] = [];
  labelRow.forEach((c, j) => {
    const label = normaliseLabel(c);
    if (j === 0 || !label) return;
    if (cols.some((x) => x.label === label)) throw new Error(`${WB_PRICE_SHEET}: two columns are labelled "${label}"`);
    cols.push({ label, j });
  });
  if (!cols.length) throw new Error(`${WB_PRICE_SHEET}: no series labels`);
  const months: Month[] = [];
  const values = cols.map(() => [] as number[]);
  for (const r of rows.slice(first)) {
    const m = periodMonth(r?.[0] ?? null);
    if (!m) continue;
    const prev = months[months.length - 1];
    if (prev && m !== nextMonth(prev)) throw new Error(`${WB_PRICE_SHEET}: ${m} follows ${prev} (months must be consecutive)`);
    months.push(m);
    cols.forEach(({ j }, k) => {
      const c = r[j];
      if (typeof c !== "number" || !Number.isFinite(c)) {
        values[k].push(NaN);
        return;
      }
      // A zero or negative entry is a placeholder, not a price (the sheet has a few in series P8 does not use): missing (A16).
      values[k].push(c > 0 ? c : NaN);
    });
  }
  return {
    months,
    prices: new Map(cols.map(({ label }, k) => [label, Float64Array.from(values[k])])),
    units: new Map(cols.map(({ label, j }) => [label, String(unitRow[j] ?? "").trim()])),
    updated: updatedOn(rows.slice(0, first)),
  };
}

/**
 * The names of the Index Weights sheet's weighted rows, groups and
 * commodities alike (the first text cell of each row that also holds a
 * number; the sheet indents each level by one column), normalised, footnote
 * numbers dropped, in sheet order. Used only to check that every P8 member is
 * a commodity the World Bank's indices weight.
 */
export function parseIndexWeightNames(book: Map<string, Cell[][]>): string[] {
  const rows = sheetByName(book, WB_WEIGHT_SHEET);
  const out: string[] = [];
  for (const r of rows) {
    const j = (r ?? []).findIndex((c) => typeof c === "string" && c.trim() !== "");
    if (j < 0 || !(r ?? []).slice(j + 1).some((c) => typeof c === "number" && Number.isFinite(c))) continue;
    const name = normaliseLabel(String(r[j]).replace(/\s+\d+\/\s*$/, ""));
    if (name && !out.includes(name)) out.push(name);
  }
  if (!out.length) throw new Error(`${WB_WEIGHT_SHEET}: no weighted rows`);
  return out;
}

// ---------------------------------------------------------------------------
// Load from the cache
// ---------------------------------------------------------------------------

/**
 * The cached workbook, parsed, with the manifest entry (URL, licence) of the
 * exact bytes in the cache. Throws when the workbook was never fetched.
 */
export function loadWorldBankIndices(opts: { cacheDir?: string; manifestFile?: string } = {}): WorldBankIndices & { sha256: string; url: string | null; licence: string } {
  const buf = cached(WB_SOURCE, WB_MONTHLY_NAME, opts.cacheDir ?? V2_CACHE);
  if (!buf) throw new Error(`no cached ${WB_SOURCE}/${WB_MONTHLY_NAME}: run node --experimental-strip-types scripts/v2/sources/worldbank.ts`);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const entry = readManifest(opts.manifestFile ?? MANIFEST_FILE)
    .entries.filter((e) => e.source === WB_SOURCE && e.name === WB_MONTHLY_NAME && e.sha256 === sha256)
    .pop();
  return { ...parseMonthlyIndices(readXlsx(buf)), sha256, url: entry?.url ?? null, licence: entry?.licence ?? WB_LICENCE };
}

/** The cached workbook's Monthly Prices and Index Weights sheets, with the manifest entry of the cached bytes. Throws when the workbook was never fetched. */
export function loadWorldBankPrices(opts: { cacheDir?: string; manifestFile?: string } = {}): WorldBankPrices & { weightNames: string[]; sha256: string; url: string | null; licence: string } {
  const buf = cached(WB_SOURCE, WB_MONTHLY_NAME, opts.cacheDir ?? V2_CACHE);
  if (!buf) throw new Error(`no cached ${WB_SOURCE}/${WB_MONTHLY_NAME}: run node --experimental-strip-types scripts/v2/sources/worldbank.ts`);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const entry = readManifest(opts.manifestFile ?? MANIFEST_FILE)
    .entries.filter((e) => e.source === WB_SOURCE && e.name === WB_MONTHLY_NAME && e.sha256 === sha256)
    .pop();
  const book = readXlsx(buf);
  return { ...parseMonthlyPrices(book), weightNames: parseIndexWeightNames(book), sha256, url: entry?.url ?? null, licence: entry?.licence ?? WB_LICENCE };
}

/** Shape of a parsed sheet, for the fetch log: no values, only spans and gap counts. */
export function describeShape(wb: WorldBankIndices): string[] {
  return WB_GROUP_KEYS.map((key) => {
    const v = wb.index[key];
    const ok = [...v.keys()].filter((k) => Number.isFinite(v[k]));
    const span = ok.length ? `${wb.months[ok[0]]} .. ${wb.months[ok[ok.length - 1]]}` : "none";
    return `${key.padEnd(16)} ${span}  finite ${ok.length}/${v.length}`;
  });
}

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  fetchWorldBank()
    .then((r) => {
      const wb = parseMonthlyIndices(readXlsx(r.buf));
      console.log(`${WB_PAGE_SPEC.source}/${WB_PAGE_SPEC.name} (${r.pageNote})`);
      console.log(`${WB_SOURCE}/${WB_MONTHLY_NAME} (${r.note}) from ${r.url}`);
      console.log(`${WB_INDEX_SHEET}: ${wb.months.length} months ${wb.months[0]} .. ${wb.months[wb.months.length - 1]}, updated ${wb.updated ?? "?"}`);
      for (const line of describeShape(wb)) console.log(`  ${line}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
