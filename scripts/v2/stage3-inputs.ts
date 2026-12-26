// What Stage 3 reads (research/v2/PROTOCOL.md amendments A28, A33 (h) and A36):
// P8, P9 and P13 from the archived bytes their exploration runs recorded, by
// SHA-256, whatever later version the cache holds, and one column of AQR's
// Century of Factor Premia workbook before 1964-01. Nothing here fetches.
//
// The panels come back unquarantined: scripts/v2/stage3.ts puts each through
// explorePanel (to check that the entries reproduce) and then, once its run has
// started, through quarantine in confirm mode.

import { excelMonth, readXlsx, type Cell } from "../macro-common.ts";
import { addMonths, monthDiff } from "../../lib/regime/months.ts";
import { neweyWestT } from "../../lib/v2/lab/portfolio.ts";
import { buildAnomalyPanelFrom, osapSources } from "../../lib/v2/panels/anomalies.ts";
import { FRENCH_RF_SOURCE, singleCommodityPanelFrom, type PanelSource } from "../../lib/v2/panels/commodities.ts";
import { firstTable, monthlyColumn } from "../../lib/v2/panels/french.ts";
import { buildOecdBondPanel } from "../../lib/v2/panels/oecdbonds.ts";
import { TIME_HOLDOUT_BEFORE } from "../../lib/v2/quarantine.ts";
import type { Month, Panel } from "../../lib/v2/types.ts";
import { loadArchived, MANIFEST_FILE, readManifest, V2_CACHE } from "./fetch-common.ts";
import { CENTURY_NAME, type RecordedFile } from "./recorded.ts";
import { FRED_SOURCE } from "./sources/fred.ts";
import { FRENCH_FILES, FRENCH_SOURCE, frenchZipTexts, parseFrenchText } from "./sources/french.ts";
import { OSAP_DOC_NAME, OSAP_LS_NAME, OSAP_SOURCE, parseOsapLongShort, parseSignalDocLabels, parseSignalDocYears } from "./sources/osap.ts";
import { parseIndexWeightNames, parseMonthlyPrices, WB_LICENCE, WB_MONTHLY_NAME, WB_SOURCE } from "./sources/worldbank.ts";

export const STAGE3_PANELS = ["P8", "P9", "P13"] as const;
export type Stage3PanelId = (typeof STAGE3_PANELS)[number];

type Opts = { cacheDir?: string; manifestFile?: string };

/** The recorded SHA-256 of a file; throws unless exactly one version is recorded. */
function shaOf(files: readonly RecordedFile[], source: string, name: string): string {
  const hits = files.filter((f) => f.source === source && f.name === name);
  if (hits.length !== 1) throw new Error(`stage 3: ${source}/${name} is recorded ${hits.length} times`);
  return hits[0].sha256;
}

/** P8, P9 and P13, each from its recorded bytes; every source line carries its SHA-256, so manifestHashes checks the archived copy. */
export async function loadRecordedPanels(files: readonly RecordedFile[], o: Opts = {}): Promise<Record<Stage3PanelId, Panel>> {
  const cacheDir = o.cacheDir ?? V2_CACHE;
  const manifest = readManifest(o.manifestFile ?? MANIFEST_FILE).entries;
  const read = (source: string, name: string) => {
    const sha256 = shaOf(files, source, name);
    const entry = manifest.filter((e) => e.source === source && e.name === name && e.sha256 === sha256).pop();
    if (!entry) throw new Error(`stage 3: ${source}/${name} (${sha256.slice(0, 12)}) is not in the manifest`);
    return { buf: loadArchived(source, name, sha256, cacheDir), sha256, url: entry.url };
  };

  // P8: the Pink Sheet, less French's one-month T-bill.
  const wb = read(WB_SOURCE, WB_MONTHLY_NAME);
  const ff3 = read(FRENCH_SOURCE, FRENCH_FILES.ff3);
  const texts = [...frenchZipTexts(ff3.buf).values()];
  if (texts.length !== 1) throw new Error(`stage 3: ${FRENCH_FILES.ff3} holds ${texts.length} files`);
  const rf = monthlyColumn(firstTable(parseFrenchText(texts[0]), "monthly", "ff3"), "RF", "ff3");
  const book = readXlsx(wb.buf);
  const wbSource: PanelSource = { name: `${WB_SOURCE}/${WB_MONTHLY_NAME}`, url: wb.url, licence: WB_LICENCE, sha256: wb.sha256 };
  const P8 = singleCommodityPanelFrom({ ...parseMonthlyPrices(book), weightNames: parseIndexWeightNames(book) }, rf, [wbSource, { ...FRENCH_RF_SOURCE, sha256: ff3.sha256 }]);

  // P9: OSAP's long-short returns, with SignalDoc.csv's labels and years.
  const ls = read(OSAP_SOURCE, OSAP_LS_NAME);
  const doc = read(OSAP_SOURCE, OSAP_DOC_NAME);
  const text = doc.buf.toString("utf8");
  const [lsSource, docSource] = osapSources(ls, doc);
  const P9 = buildAnomalyPanelFrom(await parseOsapLongShort(ls.buf), [{ ...lsSource, sha256: ls.sha256 }, { ...docSource, sha256: doc.sha256 }], parseSignalDocLabels(text), parseSignalDocYears(text));

  // P13: the FRED files under R4's pins.
  const fred = Object.fromEntries(files.filter((f) => f.source === FRED_SOURCE).map((f) => [f.name, f.sha256]));
  const P13 = buildOecdBondPanel(fred, { cacheDir, manifestFile: o.manifestFile });
  return { P8, P9, P13 };
}

// ---------------------------------------------------------------------------
// F's Century check (A28)
// ---------------------------------------------------------------------------

export const CENTURY_SHEET = "Century of Factor Premia";
export const CENTURY_COLUMN = "Fixed income Carry";
export const CENTURY_NW_LAG = 12;

const labelOf = (c: Cell | undefined) => String(c ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** A Century date cell's month: an Excel serial, M/D/YYYY or an ISO date; null for any other cell. */
function centuryMonth(c: Cell | undefined): Month | null {
  if (typeof c === "number") return Number.isFinite(c) && c > 0 ? excelMonth(c) : null;
  const s = String(c ?? "").trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}`;
  const iso = /^(\d{4})-(\d{2})-\d{2}/.exec(s);
  return iso ? `${iso[1]}-${iso[2]}` : null;
}

/**
 * The Fixed income Carry column's months before 1964-01, in date order. The
 * header row is the one whose first cell is "Date" and that names the column
 * exactly once (case and spacing aside). A row dated 1964-01 or later is dropped
 * before its cell is looked at, and no other column is read. A blank cell is a
 * missing month.
 */
export function parseCentury(rows: readonly (readonly Cell[])[]): { month: Month; value: number }[] {
  const want = CENTURY_COLUMN.toLowerCase();
  const heads = rows.flatMap((r, k) => (r && labelOf(r[0]) === "date" && r.some((c) => labelOf(c) === want) ? [k] : []));
  if (heads.length !== 1) throw new Error(`the Century sheet has ${heads.length} header rows with "Date" and "${CENTURY_COLUMN}"`);
  const cols = rows[heads[0]].flatMap((c, j) => (labelOf(c) === want ? [j] : []));
  if (cols.length !== 1) throw new Error(`the Century sheet names "${CENTURY_COLUMN}" ${cols.length} times`);
  const out: { month: Month; value: number }[] = [];
  for (const r of rows.slice(heads[0] + 1)) {
    const month = centuryMonth(r?.[0]);
    if (month === null || month >= TIME_HOLDOUT_BEFORE) continue;
    const c = r[cols[0]];
    const value = typeof c === "number" ? c : NaN;
    if (typeof c === "string" && c.trim() !== "") throw new Error(`the Century sheet's ${CENTURY_COLUMN} cell for ${month} is not a number`);
    if (out.length && month <= out[out.length - 1].month) throw new Error(`the Century sheet's dates are not increasing at ${month}`);
    out.push({ month, value });
  }
  return out;
}

export type CenturyCheck = {
  column: string;
  first: Month;
  last: Month;
  /** Months with a value, and months without one between the first and the last. */
  n: number;
  missing: number;
  /** Mean monthly return (decimal) and its Newey–West t at 12 lags, over the months with a value in date order. */
  mean: number;
  nwT: number;
  nwLag: number;
};

export function centuryCheck(series: readonly { month: Month; value: number }[]): CenturyCheck {
  const v = series.filter((r) => Number.isFinite(r.value));
  if (!v.length) throw new Error(`the Century sheet has no ${CENTURY_COLUMN} return before ${TIME_HOLDOUT_BEFORE}`);
  const first = v[0].month;
  const last = v[v.length - 1].month;
  if (last > addMonths(TIME_HOLDOUT_BEFORE, -1)) throw new Error(`the Century check read ${last}`);
  const values = v.map((r) => r.value);
  return { column: CENTURY_COLUMN, first, last, n: v.length, missing: monthDiff(first, last) + 1 - v.length, mean: values.reduce((a, b) => a + b, 0) / v.length, nwT: neweyWestT(values, CENTURY_NW_LAG), nwLag: CENTURY_NW_LAG };
}

/** The check from the pinned workbook; only its data sheet is decoded. */
export function readCenturyCheck(files: readonly RecordedFile[], o: Opts = {}): CenturyCheck {
  const buf = loadArchived("aqr", CENTURY_NAME, shaOf(files, "aqr", CENTURY_NAME), o.cacheDir ?? V2_CACHE);
  const rows = readXlsx(buf, { sheets: [CENTURY_SHEET] }).get(CENTURY_SHEET);
  if (!rows) throw new Error(`the Century workbook has no sheet "${CENTURY_SHEET}"`);
  return centuryCheck(parseCentury(rows));
}
