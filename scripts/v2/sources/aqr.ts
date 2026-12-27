// AQR Data Library for the Signals v2 lab: the international equity factors
// behind panel P12 (research/v2/PROTOCOL.md section 11, amendments A24 to A28).
// The panel itself is assembled by lib/v2/panels/aqrfactors.ts.
//
// Files (www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/, the only AQR
// paths fetch-common admits, A30):
//   Betting-Against-Beta-Equity-Factors-Monthly.xlsx    sheet "BAB Factors"
//   Quality-Minus-Junk-Factors-Monthly.xlsx              sheet "QMJ Factors"
//   The-Devil-in-HMLs-Details-Factors-Monthly.xlsx       sheets "HML Devil", "SMB", "UMD"
//   Century-of-Factor-Premia-Monthly.xlsx                bytes and SHA-256 only: read
//     once at Stage 3, in confirm mode, as A28's reported replication; never parsed here.
// Each factor sheet: notes rows ("monthly self-financing … returns"; the
// workbook's copyright line on its main sheet), then a header row
// "DATE | AUS … USA (24 countries) | Global | Global Ex USA | Europe |
// North America | Pacific", then one row per month dated mm/dd/yyyy at month
// end. AQR reconstructs the full history at each update and keeps no vintages
// (A26: pseudo-real-time; A25 R4 pins the version grid 3 reads).
//
// A25 R1: the reader (readXlsx) parses whole sheets, so `factorColumns`
// keeps only the declared countries' columns and drops the rest (the other
// countries and the five aggregates, which contain held-out members) at once;
// nothing about them is printed or stored except their header text.
//
// Terms: AQR's site terms forbid publishing information from the site without
// AQR's written consent; the site owner reported AQR's consent (A22) and, asked
// on 2026-12-22 whether it extends to AQR's other datasets for v2 research,
// including publishing derived statistics, answered on 2026-12-22 "yes, use all
// datasets from aqr and fred" (A24). Disclosures:
// research/v2/aqr-disclosures.md. Derived statistics only (A25 R5).
//
// Run: npm run v2:fetch:fred (A24's one fetch of AQR and FRED together; prints spans and counts only).

import { createHash } from "node:crypto";
import { monthDiff, monthRange } from "../../../lib/regime/months.ts";
import { P12_COUNTRY, P12_FACTOR_SHEET, P12_FACTORS, type P12Factor } from "../../../lib/v2/panels/a24-members.ts";
import type { Month } from "../../../lib/v2/types.ts";
import { readXlsx, sleep, UA, xlsxDate1904, xlsxSheetNames, type Cell } from "../../macro-common.ts";
import { AQR_DATA_PATH, cached, fetchNote, fetchToCache, loadArchived, MANIFEST_FILE, readManifest, refusedUrl, V2_CACHE, type FetchDeps, type FetchSpec } from "../fetch-common.ts";

export const AQR_SOURCE = "aqr";
export const AQR_CITATION = "AQR Capital Management, LLC";

export type AqrWorkbook = "bab" | "qmj" | "hmld" | "century";

/** Each workbook: file name, its copyright line as printed, and the citation of its paper. */
export const AQR_WORKBOOKS: Readonly<Record<AqrWorkbook, { file: string; copyright: string | null; title: string }>> = {
  bab: { file: "Betting-Against-Beta-Equity-Factors-Monthly.xlsx", copyright: "Copyright ©2014 Andrea Frazzini and Lasse Heje Pedersen", title: "Betting Against Beta: Equity Factors, Monthly" },
  qmj: { file: "Quality-Minus-Junk-Factors-Monthly.xlsx", copyright: "Copyright ©2014 Cliff Asness, Andrea Frazzini and Lasse Heje Pedersen", title: "Quality Minus Junk: Factors, Monthly" },
  hmld: { file: "The-Devil-in-HMLs-Details-Factors-Monthly.xlsx", copyright: "Copyright ©2013 Cliff Asness and Andrea Frazzini", title: "The Devil in HML's Details: Factors, Monthly" },
  century: { file: "Century-of-Factor-Premia-Monthly.xlsx", copyright: "Copyright ©2019, AQR", title: "Century of Factor Premia, Monthly" },
};

export const aqrUrl = (w: AqrWorkbook): string => `https://www.aqr.com${AQR_DATA_PATH}${AQR_WORKBOOKS[w].file}`;

/** The licence string recorded with every AQR file in the manifest (A11, A24). */
export function aqrLicence(w: AqrWorkbook): string {
  const b = AQR_WORKBOOKS[w];
  return `AQR Data Library, ${b.title}. AQR's terms of use forbid publishing information from www.aqr.com without AQR's express prior written consent; used on the site owner's reported AQR consent (amendment A22), which the owner, asked on 2026-12-22 whether it extends to AQR's other datasets for v2 research including publishing derived statistics, answered "yes, use all datasets from aqr and fred" (A24); the workbook's Disclosures tab is recorded in research/v2/aqr-disclosures.md; derived statistics only. Cite: ${AQR_CITATION}. ${b.copyright}`;
}

export const AQR_SPECS: Readonly<Record<AqrWorkbook, FetchSpec>> = Object.fromEntries(
  (Object.keys(AQR_WORKBOOKS) as AqrWorkbook[]).map((w) => [w, { source: AQR_SOURCE, name: AQR_WORKBOOKS[w].file, url: aqrUrl(w), licence: aqrLicence(w) }]),
) as Record<AqrWorkbook, FetchSpec>;

/** The 24 countries and 5 aggregates of every factor sheet's header row, in order (research record; checked on every parse). */
export const AQR_COUNTRIES = ["AUS", "AUT", "BEL", "CAN", "CHE", "DEU", "DNK", "ESP", "FIN", "FRA", "GBR", "GRC", "HKG", "IRL", "ISR", "ITA", "JPN", "NLD", "NOR", "NZL", "PRT", "SGP", "SWE", "USA"] as const;
export const AQR_AGGREGATES = ["Global", "Global Ex USA", "Europe", "North America", "Pacific"] as const;
export const AQR_HEADER = ["DATE", ...AQR_COUNTRIES, ...AQR_AGGREGATES] as const;

/** A month-end date's day of the month is at least this. */
const MONTH_END_DAY_MIN = 25;
/** A monthly long-short return above this in absolute value is not a decimal return (a unit check; nothing is printed). */
const MAX_ABS_RETURN = 1;

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export type FactorColumns = {
  /** Consecutive months from the sheet's first dated row to its last. */
  months: Month[];
  /** Declared country code → decimal monthly return; NaN where the sheet has none. Only the codes asked for. */
  columns: Map<string, Float64Array>;
};

const text = (c: Cell): string => (typeof c === "string" ? c.trim() : "");

const SERIAL_EPOCH = Date.UTC(1899, 11, 30);
const SERIAL_1926 = (Date.UTC(1926, 0, 1) - SERIAL_EPOCH) / 86_400_000;

function monthOfCell(c: Cell, where: string): Month {
  let y: number, m: number, d: number;
  if (typeof c === "number") {
    // A whole serial in the 1900 date system (readFactorBook refuses a 1904 workbook), from 1926-01-01 to today (review).
    if (!Number.isInteger(c) || c < SERIAL_1926 || c > (Date.now() - SERIAL_EPOCH) / 86_400_000) throw new Error(`aqr: ${where}: the date serial is not a whole day from 1926 to today`);
    const dt = new Date(SERIAL_EPOCH + c * 86_400_000);
    [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  } else {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text(c));
    if (!us) throw new Error(`aqr: ${where}: the date cell is not mm/dd/yyyy`);
    [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
  }
  if (!(m >= 1 && m <= 12) || d < MONTH_END_DAY_MIN || d > 31) throw new Error(`aqr: ${where}: the date is not a month end`);
  return `${y}-${String(m).padStart(2, "0")}`;
}

/**
 * One factor sheet's columns for the given country codes. Checks the layout
 * (the header row is exactly AQR_HEADER, its first cell "DATE"; the notes above
 * it say "self-financing"; the main sheet carries the workbook's copyright
 * line; dates are month ends in increasing order), keeps only the codes asked
 * for, and drops every other column at once (A25 R1). A blank cell stays
 * missing (A16); a text cell in a data column, or a value that is not a
 * decimal return, is refused with its position only.
 */
export function factorColumns(sheets: Map<string, Cell[][]>, sheet: string, codes: readonly string[], opts: { copyright?: string | null } = {}): FactorColumns {
  const rows = sheets.get(sheet);
  if (!rows) throw new Error(`aqr: no sheet "${sheet}"`);
  const at = rows.findIndex((r) => text(r?.[0] ?? null).toUpperCase() === "DATE");
  if (at < 0) throw new Error(`aqr: "${sheet}" has no DATE header row`);
  const header = (rows[at] ?? []).map(text);
  while (header.length && !header[header.length - 1]) header.pop();
  if (JSON.stringify(header) !== JSON.stringify(AQR_HEADER)) throw new Error(`aqr: "${sheet}" header row is not DATE, the 24 countries and the 5 aggregates in AQR's order`);
  const notes = rows.slice(0, at).flatMap((r) => (r ?? []).map(text)).join("\n");
  if (!/self-financing/i.test(notes)) throw new Error(`aqr: "${sheet}" notes do not describe self-financing returns`);
  if (opts.copyright && !notes.includes(opts.copyright)) throw new Error(`aqr: "${sheet}" does not carry the line "${opts.copyright}"`);
  const idx = codes.map((c) => {
    const j = header.indexOf(c);
    if (j < 1 || !(AQR_COUNTRIES as readonly string[]).includes(c)) throw new Error(`aqr: ${c} is not a country column`);
    return j;
  });

  const dated: [Month, number][] = [];
  for (let i = at + 1; i < rows.length; i++) {
    const r = rows[i];
    // Blank: every cell empty (a number, such as an Excel serial date, is never blank; review PAN-1).
    if (!r || r.every((c) => c === null || (typeof c === "string" && c.trim() === ""))) continue;
    dated.push([monthOfCell(r[0] ?? null, `"${sheet}" row ${i + 1}`), i]);
  }
  if (!dated.length) throw new Error(`aqr: "${sheet}" has no dated rows`);
  for (let k = 1; k < dated.length; k++) if (dated[k][0] <= dated[k - 1][0]) throw new Error(`aqr: "${sheet}" row ${dated[k][1] + 1}: months out of order or repeated`);
  const months = monthRange(dated[0][0], dated[dated.length - 1][0]);
  const columns = new Map<string, Float64Array>();
  codes.forEach((code, n) => {
    const v = new Float64Array(months.length).fill(NaN);
    for (const [month, i] of dated) {
      const c = rows[i][idx[n]] ?? null;
      if (c === null || (typeof c === "string" && c.trim() === "")) continue;
      if (typeof c !== "number") throw new Error(`aqr: "${sheet}" row ${i + 1}, column ${code}: a text cell in a data column`);
      if (!Number.isFinite(c) || Math.abs(c) > MAX_ABS_RETURN) throw new Error(`aqr: "${sheet}" row ${i + 1}, column ${code}: not a decimal monthly return`);
      v[monthDiff(months[0], month)] = c;
    }
    columns.set(code, v);
  });
  return { months, columns };
}

/** The P12 country codes, in AQR's order. */
export const P12_CODES: readonly string[] = AQR_COUNTRIES.filter((c) => Object.hasOwn(P12_COUNTRY, c));

/** Every P12 factor's columns, read from its declared workbook and sheet (A26). Only the 20 P12 countries are kept. */
export type AqrFactorData = Record<P12Factor, FactorColumns>;

export function parseP12Factors(books: Readonly<Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>>): AqrFactorData {
  const out = {} as AqrFactorData;
  for (const f of P12_FACTORS) {
    const { workbook, sheet } = P12_FACTOR_SHEET[f];
    // The main sheet of each workbook carries its copyright line; SMB and UMD are added sheets without one.
    const main = (workbook === "bab" && sheet === "BAB Factors") || (workbook === "qmj" && sheet === "QMJ Factors") || (workbook === "hmld" && sheet === "HML Devil");
    out[f] = factorColumns(books[workbook], sheet, P12_CODES, { copyright: main ? AQR_WORKBOOKS[workbook].copyright : null });
  }
  return out;
}

/**
 * A26: how many months the same-named SMB, UMD and HML Devil sheets of the
 * three workbooks agree, for the given (exploration) countries only: counts of
 * months both have, and of those where they differ by more than 1e-9. No value
 * is printed.
 */
export function crossWorkbookAgreement(books: Readonly<Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>>, codes: readonly string[]): string[] {
  const lines: string[] = [];
  for (const sheet of ["SMB", "UMD", "HML Devil"]) {
    const ref = factorColumns(books.hmld, sheet, codes);
    for (const other of ["bab", "qmj"] as const) {
      if (!books[other].has(sheet)) {
        lines.push(`${sheet}: not in the ${other} workbook`);
        continue;
      }
      const o = factorColumns(books[other], sheet, codes);
      let both = 0;
      let differ = 0;
      for (const code of codes) {
        const a = ref.columns.get(code)!;
        const b = o.columns.get(code)!;
        ref.months.forEach((m, k) => {
          const j = o.months.indexOf(m);
          if (j < 0 || !Number.isFinite(a[k]) || !Number.isFinite(b[j])) return;
          both++;
          if (Math.abs(a[k] - b[j]) > 1e-9) differ++;
        });
      }
      lines.push(`${sheet}: hmld vs ${other}, exploration countries: ${both} country-months in both, ${differ} differ`);
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Fetch and load
// ---------------------------------------------------------------------------

const FACTOR_BOOKS = ["bab", "qmj", "hmld"] as const;

/**
 * The only sheets decoded in each factor workbook (A30, review QUA-10): the
 * P12 factor sheets and the same-named SMB, UMD and HML Devil sheets used for
 * the agreement counts. MKT, HML FF, ME(t-1), RF and the text sheets are never
 * decoded; nor is any worksheet part of the Century workbook.
 */
export const AQR_READ_SHEETS: Readonly<Record<"bab" | "qmj" | "hmld", readonly string[]>> = {
  bab: ["BAB Factors", "SMB", "UMD", "HML Devil"],
  qmj: ["QMJ Factors", "SMB", "UMD", "HML Devil"],
  hmld: ["HML Devil", "SMB", "UMD"],
};

/** A factor workbook's declared sheets, and nothing else. */
export function readFactorBook(w: "bab" | "qmj" | "hmld", buf: Buffer): Map<string, Cell[][]> {
  if (xlsxDate1904(buf)) throw new Error(`aqr: ${AQR_WORKBOOKS[w].file} uses the 1904 date system; its date serials would be read four years early`);
  return readXlsx(buf, { sheets: AQR_READ_SHEETS[w] });
}

/**
 * The AQR fetcher (A30, review FET-5): a GET of the allow-listed URL with
 * redirects refused, so the bytes recorded under a URL are that URL's. Retries
 * 429 and 5xx up to three times; any other non-200 answer is refused.
 */
export function aqrFetcher(fetchImpl: typeof fetch = fetch, opts: { timeoutMs?: number; tries?: number; pauseMs?: number } = {}): (url: string) => Promise<Buffer> {
  return async (url: string) => {
    const want = new URL(url);
    if (refusedUrl({ source: AQR_SOURCE, url })) throw new Error(`aqr: ${want.pathname} is not one of A30's four paths`);
    let last = "request failed";
    const tries = opts.tries ?? 3;
    for (let i = 0; i < tries; i++) {
      let res: Response;
      try {
        res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(opts.timeoutMs ?? 180000), headers: { "user-agent": UA, accept: "*/*" } });
      } catch (error) {
        // undici reports a refused redirect as a TypeError whose cause is "unexpected redirect": refused at once, not retried (review).
        const cause = (error as { cause?: unknown }).cause;
        if (cause instanceof Error && /unexpected redirect/i.test(cause.message)) throw new Error(`aqr: ${want.pathname} answered with a redirect; refused (A30)`);
        last = `aqr: ${want.pathname}: ${error instanceof Error ? error.message : String(error)}${cause instanceof Error ? ` (${cause.message})` : ""}`;
        if (i < tries - 1) await sleep((opts.pauseMs ?? 1500) * (i + 1));
        continue;
      }
      if (res.status >= 300 && res.status < 400) throw new Error(`aqr: ${want.pathname} answered with a redirect (${res.status}); refused (A30)`);
      if (res.url && res.url !== url) throw new Error(`aqr: ${want.pathname} was answered from another URL; refused (A30)`);
      if (res.status === 200) return Buffer.from(await res.arrayBuffer());
      last = `aqr: ${want.pathname}: HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) break;
      if (i < tries - 1) await sleep((opts.pauseMs ?? 1500) * (i + 1));
    }
    throw new Error(last);
  };
}

/** Fetch the four workbooks, one after another, into .cache/v2/aqr/; the three factor workbooks' declared sheets are checked to parse; of the Century file only the sheet names are read (xl/workbook.xml), never a worksheet part. */
export async function fetchAqr(deps: FetchDeps = {}, pauseMs = 5000): Promise<{ data: AqrFactorData; books: Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>; notes: Record<AqrWorkbook, string>; sha256: Record<AqrWorkbook, string>; centurySheets: string[] }> {
  const books = {} as Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>;
  const notes = {} as Record<AqrWorkbook, string>;
  const sha256 = {} as Record<AqrWorkbook, string>;
  let centurySheets: string[] = [];
  const d: FetchDeps = { ...deps, fetcher: deps.fetcher ?? aqrFetcher() };
  for (const [i, w] of (["bab", "qmj", "hmld", "century"] as const).entries()) {
    if (i && pauseMs > 0) await sleep(pauseMs);
    const r = await fetchToCache(AQR_SPECS[w], d);
    notes[w] = fetchNote(r);
    sha256[w] = r.entry.sha256;
    if (w === "century") {
      centurySheets = xlsxSheetNames(r.buf);
      if (!centurySheets.length) throw new Error("aqr: the Century workbook has no sheets");
    } else books[w] = readFactorBook(w, r.buf);
  }
  return { data: parseP12Factors(books), books, notes, sha256, centurySheets };
}

type CacheOpts = { cacheDir?: string; manifestFile?: string };

/** The three factor workbooks P12 reads: the pinned versions (A25 R4) when pins are given, else the latest cached copies; with each file's manifest URL and licence. */
export function loadAqrFactors(pins: Readonly<Record<string, string>> | null, opts: CacheOpts = {}): { data: AqrFactorData; books: Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>; sources: { name: string; url: string; licence: string; sha256?: string }[] } {
  if (pins === undefined) throw new Error("aqr: loadAqrFactors needs the pins (A25 R4), or an explicit null outside the lab");
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const entries = readManifest(opts.manifestFile ?? MANIFEST_FILE).entries.filter((e) => e.source === AQR_SOURCE);
  const books = {} as Record<"bab" | "qmj" | "hmld", Map<string, Cell[][]>>;
  const sources: { name: string; url: string; licence: string; sha256?: string }[] = [];
  for (const w of FACTOR_BOOKS) {
    const name = AQR_WORKBOOKS[w].file;
    let buf: Buffer | null;
    if (pins) {
      const sha = pins[name];
      if (!sha) throw new Error(`aqr: no pin for ${name}`);
      buf = loadArchived(AQR_SOURCE, name, sha, cacheDir);
    } else {
      buf = cached(AQR_SOURCE, name, cacheDir);
      if (!buf) throw new Error(`no cached ${AQR_SOURCE}/${name}: run npm run v2:fetch:fred (A24's one fetch)`);
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const entry = entries.filter((e) => e.name === name && e.sha256 === sha256).pop();
    books[w] = readFactorBook(w, buf);
    // The terms the code states (A11: a difference from the recorded terms is reported by staleTerms); the pinned SHA-256 when pinned.
    sources.push({ name: `${AQR_SOURCE}/${name}`, url: entry?.url ?? aqrUrl(w), licence: aqrLicence(w), ...(pins ? { sha256 } : {}) });
  }
  return { data: parseP12Factors(books), books, sources };
}

/** Spans and counts of the parsed factors, for the fetch log: per factor, the sheet's span and how many of the 20 countries have any value. No values. */
export function describeAqr(data: AqrFactorData): string[] {
  return P12_FACTORS.map((f) => {
    const d = data[f];
    const withData = [...d.columns.values()].filter((v) => v.some(Number.isFinite)).length;
    return `${f.padEnd(5)} ${d.months[0]} .. ${d.months[d.months.length - 1]} (${d.months.length} months); ${withData}/${d.columns.size} P12 countries have data`;
  });
}
