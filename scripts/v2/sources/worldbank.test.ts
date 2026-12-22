import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readXlsx, type Cell } from "../../macro-common.ts";
import { readManifest } from "../fetch-common.ts";
import {
  describeShape,
  fetchWorldBank,
  findMonthlyWorkbookUrl,
  loadWorldBankIndices,
  normaliseLabel,
  parseMonthlyIndices,
  WB_GROUP_KEYS,
  WB_LICENCE,
  WB_MONTHLY_NAME,
  WB_PAGE_URL,
  WB_SOURCE,
} from "./worldbank.ts";

// Synthetic workbook (scripts/fixtures/v2/worldbank/make-fixture.py): value(col, k) = 10 * col + k + 0.25
// in sheet column col for month k from 1960M01, energy blank ("…") in 1960M03, fertilizers empty in 1960M05.
const FIXTURE = readFileSync(path.join(import.meta.dirname, "..", "..", "fixtures", "v2", "worldbank", "monthly-indices.xlsx"));
const COLUMN = { energy: 2, non_energy: 3, agriculture: 4, beverages: 5, food: 6, raw_materials: 10, fertilizers: 13, metals_minerals: 14, base_metals: 15, precious_metals: 16 } as const;
const value = (col: number, k: number) => 10 * col + k + 0.25;

const WORKBOOK_URL = "https://thedocs.worldbank.org/en/doc/abc123-0050012026/related/CMO-Historical-Data-Monthly.xlsx";

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2wb-"));
  return { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
}

test("the Monthly Indices sheet of a synthetic workbook: every group by its header, months in order, blanks as NaN", () => {
  const wb = parseMonthlyIndices(readXlsx(FIXTURE));
  assert.equal(wb.months.length, 14);
  assert.equal(wb.months[0], "1960-01");
  assert.equal(wb.months[11], "1960-12");
  assert.equal(wb.months[13], "1961-02");
  assert.equal(wb.updated, "1961-03-04");
  assert.deepEqual(Object.keys(wb.index).sort(), [...WB_GROUP_KEYS].sort());
  for (const key of WB_GROUP_KEYS) {
    const col = COLUMN[key];
    assert.equal(wb.index[key].length, 14, key);
    for (let k = 0; k < 14; k++) {
      const missing = (key === "energy" && k === 2) || (key === "fertilizers" && k === 4);
      if (missing) assert.ok(Number.isNaN(wb.index[key][k]), `${key} ${k}`);
      else assert.equal(wb.index[key][k], value(col, k), `${key} ${k}`);
    }
  }
  assert.match(describeShape(wb)[0], /^energy\s+1960-01 \.\. 1961-02 {2}finite 13\/14$/);
});

test("header labels compare without footnote marks, doubled spaces or case", () => {
  assert.equal(normaliseLabel("Non-energy **"), "non-energy");
  assert.equal(normaliseLabel("Metals  & Minerals"), "metals & minerals");
  assert.equal(normaliseLabel("Fertilizers a/"), "fertilizers");
  assert.equal(normaliseLabel("Base Metals (ex. iron ore)"), "base metals (ex. iron ore)");
  assert.equal(normaliseLabel(" "), "");
  assert.equal(normaliseLabel(null), "");
});

/** A minimal Monthly Indices sheet in memory: one header row with the labels given, then the periods. */
function book(labels: string[], periods: string[], cell: (k: number, j: number) => Cell = (k, j) => 100 + k + j): Map<string, Cell[][]> {
  const rows: Cell[][] = [["title"], [null, ...labels]];
  periods.forEach((p, k) => rows.push([p, ...labels.map((_, j) => cell(k, j))]));
  return new Map([["Monthly Indices", rows]]);
}
const LABELS = ["Energy", "Non-energy", "Agriculture", "Beverages", "Food", "Raw Materials", "Fertilizers", "Metals & Minerals", "Base Metals (ex. iron ore)", "Precious Metals"];

test("the parser fails loudly on a missing, ambiguous or misplaced layout", () => {
  assert.doesNotThrow(() => parseMonthlyIndices(book(LABELS, ["2000M01", "2000M02"])));
  assert.throws(() => parseMonthlyIndices(new Map([["Monthly Prices", []]])), /no "Monthly Indices" sheet/);
  assert.throws(() => parseMonthlyIndices(book(LABELS.filter((l) => l !== "Fertilizers"), ["2000M01"])), /no column for fertilizers/);
  assert.throws(() => parseMonthlyIndices(book([...LABELS, "Energy **"], ["2000M01"])), /several columns for energy/);
  assert.throws(() => parseMonthlyIndices(book(LABELS, [])), /no monthly rows/);
  assert.throws(() => parseMonthlyIndices(book(LABELS, ["2000M01", "2000M03"])), /2000-03 follows 2000-01/);
  assert.throws(() => parseMonthlyIndices(book(LABELS, ["2000M02", "2000M01"])), /follows/);
  assert.throws(() => parseMonthlyIndices(book(LABELS, ["2000M01", "2000M02"], (k, j) => (k === 1 && j === 0 ? 0 : 100))), /energy 2000-02 is not a positive index level/);
  // Text in a data cell is a blank, not an error; rows without a period (notes, empty rows) are skipped.
  const wb = parseMonthlyIndices(book(LABELS, ["1999M12", "note", "2000M01"], (k, j) => (k === 0 && j === 0 ? "…" : 100)));
  assert.deepEqual(wb.months, ["1999-12", "2000-01"]);
  assert.ok(Number.isNaN(wb.index.energy[0]));
  assert.equal(wb.index.energy[1], 100);
  assert.equal(wb.updated, null);
});

test("the workbook's address is read off the Commodity Markets page", () => {
  const html = `<a href="https://thedocs.worldbank.org/en/doc/x/related/CMO-Pink-Sheet-December-2026.pdf">PDF</a>
    <a class="btn" href="${WORKBOOK_URL}">Monthly prices</a>
    <a href="https://thedocs.worldbank.org/en/doc/x/related/CMO-Historical-Data-Annual.xlsx">Annual</a>`;
  assert.equal(findMonthlyWorkbookUrl(html), WORKBOOK_URL);
  assert.equal(findMonthlyWorkbookUrl(`href='${WORKBOOK_URL.replace("https:", "http:")}'`), WORKBOOK_URL);
  assert.throws(() => findMonthlyWorkbookUrl(`<a href="https://example.com/CMO-Historical-Data-Monthly.xlsx">x</a>`), /no CMO-Historical-Data-Monthly\.xlsx link/);
});

test("a fetch records the page and the workbook it links in the manifest, and the loader finds the workbook's entry by hash", async () => {
  const sb = sandbox();
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    if (url === WB_PAGE_URL) return Buffer.from(`<html><a href="${WORKBOOK_URL}">Monthly prices</a></html>`);
    if (url === WORKBOOK_URL) return FIXTURE;
    throw new Error(`unexpected ${url}`);
  };
  const r = await fetchWorldBank({ ...sb, fetcher, now: () => new Date("2026-12-22T00:00:00Z") }, 0);
  assert.deepEqual(asked, [WB_PAGE_URL, WORKBOOK_URL]);
  assert.equal(r.url, WORKBOOK_URL);
  assert.equal(r.changed, true);
  const m = readManifest(sb.manifestFile);
  assert.deepEqual(
    m.entries.map((e) => [e.source, e.name, e.url]),
    [
      [WB_SOURCE, "commodity-markets.html", WB_PAGE_URL],
      [WB_SOURCE, WB_MONTHLY_NAME, WORKBOOK_URL],
    ],
  );
  assert.equal(m.entries[1].licence, WB_LICENCE);
  assert.match(WB_LICENCE, /^CC BY 4\.0/);

  const wb = loadWorldBankIndices(sb);
  assert.equal(wb.url, WORKBOOK_URL);
  assert.equal(wb.sha256, m.entries[1].sha256);
  assert.equal(wb.months.length, 14);
  assert.equal(wb.index.precious_metals[13], value(16, 13));
});

test("a fetch whose workbook does not parse fails, and loading with nothing cached says how to fetch", async () => {
  const sb = sandbox();
  const fetcher = async (url: string) => (url === WB_PAGE_URL ? Buffer.from(`"${WORKBOOK_URL}"`) : FIXTURE.subarray(0, 0));
  await assert.rejects(fetchWorldBank({ ...sb, fetcher }, 0), /not a zip file/);
  assert.throws(() => loadWorldBankIndices(sandbox()), /no cached worldbank\/CMO-Historical-Data-Monthly\.xlsx: run/);
});
