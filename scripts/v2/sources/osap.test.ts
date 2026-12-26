import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { readManifest } from "../fetch-common.ts";
import {
  describeShape,
  fetchOsap,
  loadOsapCached,
  loadOsapLabelsCached,
  OSAP_DOC_NAME,
  OSAP_DOC_SPEC,
  OSAP_DOC_URL,
  OSAP_LICENCE,
  OSAP_LS_NAME,
  OSAP_LS_URL,
  OSAP_RELEASE,
  OSAP_SOURCE,
  OSAP_SPEC,
  parseOsapLongShort,
  parseSignalDocLabels,
  zstdCompressors,
} from "./osap.ts";

// Synthetic parquet files (written with hyparquet-writer outside the repository; numbers made up):
//
// ls-wide-zstd.parquet, the real file's layout (ZSTD column chunks, `date` as an OPTIONAL INT32 DATE, then
//   OPTIONAL DOUBLE columns): rows dated 1963-10-31, 1963-11-29, 1963-12-31, 1964-02-28, 1964-03-31 (no 1964-01
//   row); predictors Accruals, BM, Mom12m, betaVIX, zerotrade12M; value(j, i) = (j + 1) + i / 4 − 2 percent for
//   predictor j in row i, except BM null in row 0, Accruals NaN in row 3, betaVIX null in rows 0–2,
//   zerotrade12M null in row 4.
// bad-*.parquet, uncompressed, two rows each: dates on the 1st of the month; two dates in one month; a first
//   column "yyyymm" (plain INT32) instead of a DATE; a text column.
const FIXTURES = path.join(import.meta.dirname, "..", "..", "fixtures", "v2", "osap");
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name));
const LS = fixture("ls-wide-zstd.parquet");
const PREDICTORS = ["Accruals", "BM", "Mom12m", "betaVIX", "zerotrade12M"];
const value = (j: number, i: number) => j + 1 + i / 4 - 2;
const ROW_MONTH_INDEX = [0, 1, 2, 4, 5]; // rows on the consecutive calendar 1963-10 .. 1964-03
const MISSING: Record<string, number[]> = { BM: [0], Accruals: [3], betaVIX: [0, 1, 2], zerotrade12M: [4] };

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2osap-"));
  return { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
}

// A SignalDoc.csv in the real header's shape; the statistic columns hold made-up numbers that the parser must not need.
const SIGNAL_DOC = [
  "\uFEFFAcronym,Cat.Signal,Authors,Year,LongDescription,Journal,Sign,Return,T-Stat,Stock Weight,LS Quantile",
  'Accruals,Predictor,Sloan,1996,Accruals,AR,-1,0.5,4.1,EW,0.1',
  'BM,Predictor,Stattman,1980,"Book to market, original (Stattman 1980)",MBR,1,0.7,2.2,EW,0.1',
  "Mom12m,Predictor,Jegadeesh and Titman,1993,Momentum   (12 month),JF,1,1.1,3.5,EW,0.1",
  "betaVIX,Predictor,Ang et al.,2006,Systematic volatility,JF,-1,0.3,2.0,VW,0.2",
  ",,,,,,,,,,",
].join("\r\n");

test("the long-short file: every predictor by name, months from the dates, percent to decimal, missing rows and null or NaN cells as NaN", async () => {
  const ls = await parseOsapLongShort(LS);
  assert.deepEqual(ls.months, ["1963-10", "1963-11", "1963-12", "1964-01", "1964-02", "1964-03"]);
  assert.deepEqual([...ls.columns.keys()], PREDICTORS);
  PREDICTORS.forEach((name, j) => {
    const v = ls.columns.get(name)!;
    assert.equal(v.length, 6, name);
    assert.ok(Number.isNaN(v[3]), `${name}: 1964-01 has no row, so it is NaN`);
    ROW_MONTH_INDEX.forEach((k, i) => {
      if (MISSING[name]?.includes(i)) assert.ok(Number.isNaN(v[k]), `${name} row ${i} is missing`);
      else assert.equal(v[k], value(j, i) / 100, `${name} row ${i}: percent / 100`);
    });
  });
  // A return dated 1964-02-28 (earned over February, known at its end) is February's: no shift to the next month.
  assert.equal(ls.columns.get("Mom12m")![ls.months.indexOf("1964-02")], value(2, 3) / 100);
  const shape = describeShape(ls);
  assert.equal(shape[0], "5 predictors, 6 months 1963-10 .. 1964-03; 4 with data before 1964-01; 0 with none");
  assert.match(shape[4], /^betaVIX\s+1964-02 \.\. 1964-03 {2}finite 2\/6$/);
  assert.match(shape[5], /^zerotrade12M\s+1963-10 \.\. 1964-02 {2}finite 4\/6$/);
});

test("the parser checks the layout: month-end DATE first, DOUBLE predictor columns, one row per month in order", async () => {
  await assert.rejects(parseOsapLongShort(fixture("bad-first-of-month.parquet")), /date 1964-01-01 is not a month-end date/);
  await assert.rejects(parseOsapLongShort(fixture("bad-duplicate-month.parquet")), /1964-01 follows 1964-01/);
  await assert.rejects(parseOsapLongShort(fixture("bad-yyyymm-first.parquet")), /first column is yyyymm \(INT32\), not a DATE column "date"/);
  await assert.rejects(parseOsapLongShort(fixture("bad-text-column.parquet")), /column BM is BYTE_ARRAY, not DOUBLE/);
  await assert.rejects(parseOsapLongShort(Buffer.from("not a parquet file")));
});

test("ZSTD comes from node:zlib: the fixture needs it, a Node without it fails clearly, and the wrapper checks the page length", async () => {
  await assert.rejects(parseOsapLongShort(LS, {}), /unsupported compression codec: ZSTD/);
  assert.throws(() => zstdCompressors({}), /no zstdDecompressSync .* need Node 22\.15 or later/);
  const page = new Uint8Array(Array.from({ length: 300 }, (_, k) => (k * 7) % 13));
  const packed = new Uint8Array(zlib.zstdCompressSync(page));
  const { ZSTD } = zstdCompressors();
  assert.ok(ZSTD);
  assert.deepEqual(ZSTD(packed, page.length), page);
  assert.throws(() => ZSTD(packed, page.length + 1), /decompressed to 300 bytes, its header says 301/);
  // The real Node build has it (Node 22.15 and later).
  assert.equal(typeof zlib.zstdDecompressSync, "function");
});

test("SignalDoc.csv: only Acronym and LongDescription are read, by header name", () => {
  const labels = parseSignalDocLabels(SIGNAL_DOC);
  assert.deepEqual(
    [...labels.entries()],
    [
      ["Accruals", "Accruals"],
      ["BM", "Book to market, original (Stattman 1980)"],
      ["Mom12m", "Momentum (12 month)"],
      ["betaVIX", "Systematic volatility"],
    ],
  );
  // Without the statistic columns the result is the same: nothing else is used.
  assert.deepEqual(parseSignalDocLabels("LongDescription,Acronym\nAccruals,Accruals\n"), new Map([["Accruals", "Accruals"]]));
  // Quoted cells elsewhere in a row (the real file's Notes and Detailed Definition hold commas and escaped quotes) do not shift the columns.
  const quoted = ["Acronym,Notes,LongDescription,Detailed Definition", 'AM,"uses ""at"", not ""lt""",Total assets to market,"line one,\nline two"', 'AOP,,"Analyst ""optimism""",x'].join("\n");
  assert.deepEqual(
    [...parseSignalDocLabels(quoted).entries()],
    [
      ["AM", "Total assets to market"],
      ["AOP", 'Analyst "optimism"'],
    ],
  );
  assert.throws(() => parseSignalDocLabels("Acronym,Return\nBM,0.7\n"), /no LongDescription column/);
  assert.throws(() => parseSignalDocLabels("Signal,LongDescription\nBM,x\n"), /no Acronym column/);
  assert.throws(() => parseSignalDocLabels("Acronym,LongDescription\nBM,a\nBM,b\n"), /lists BM twice/);
});

test("the sources are pinned to release 2026.10 on Hugging Face, under CC BY 4.0 with the paper cited", () => {
  assert.equal(OSAP_RELEASE, "Data-Release-2026.10");
  assert.equal(OSAP_LS_URL, "https://huggingface.co/datasets/OpenSourceAP/CrossSection/resolve/Data-Release-2026.10/Portfolios/Full%20Sets%20OP/PredictorLSretWide.parquet");
  assert.equal(OSAP_DOC_URL, "https://huggingface.co/datasets/OpenSourceAP/CrossSection/resolve/Data-Release-2026.10/SignalDoc.csv");
  assert.deepEqual(OSAP_SPEC, { source: "osap", name: "PredictorLSretWide.parquet", url: OSAP_LS_URL, licence: OSAP_LICENCE });
  assert.deepEqual(OSAP_DOC_SPEC, { source: "osap", name: "SignalDoc.csv", url: OSAP_DOC_URL, licence: OSAP_LICENCE });
  assert.match(OSAP_LICENCE, /^CC BY 4\.0 /);
  assert.match(OSAP_LICENCE, /"The data are licensed under CC BY 4\.0\. Please cite the paper below\."/);
  assert.match(OSAP_LICENCE, /Chen and Zimmermann, "Open Source Cross-Sectional Asset Pricing", Critical Finance Review 11\(2\), 2022/);
});

test("a fetch records both files in the manifest, and the loaders find each file's entry by hash", async () => {
  const sb = sandbox();
  await assert.rejects(loadOsapCached(sb), /no cached osap\/PredictorLSretWide\.parquet: run node --experimental-strip-types scripts\/v2\/sources\/osap\.ts/);
  assert.throws(() => loadOsapLabelsCached(sb), /no cached osap\/SignalDoc\.csv/);
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    if (url === OSAP_LS_URL) return LS;
    if (url === OSAP_DOC_URL) return Buffer.from(SIGNAL_DOC, "utf8");
    throw new Error(`unexpected ${url}`);
  };
  const r = await fetchOsap({ ...sb, fetcher, now: () => new Date("2026-12-22T00:00:00Z") }, 0);
  assert.deepEqual(asked, [OSAP_LS_URL, OSAP_DOC_URL]);
  assert.equal(r.changed, true);
  assert.equal(r.note, "new version");
  assert.equal(r.docNote, "new version");
  assert.deepEqual([...r.parsed.columns.keys()], PREDICTORS);
  assert.equal(r.labels.get("BM"), "Book to market, original (Stattman 1980)");
  const m = readManifest(sb.manifestFile);
  assert.deepEqual(
    m.entries.map((e) => [e.source, e.name, e.url, e.licence]),
    [
      [OSAP_SOURCE, OSAP_LS_NAME, OSAP_LS_URL, OSAP_LICENCE],
      [OSAP_SOURCE, OSAP_DOC_NAME, OSAP_DOC_URL, OSAP_LICENCE],
    ],
  );

  const ls = await loadOsapCached(sb);
  assert.equal(ls.url, OSAP_LS_URL);
  assert.equal(ls.licence, OSAP_LICENCE);
  assert.equal(ls.sha256, m.entries[0].sha256);
  assert.deepEqual(ls.months, r.parsed.months);
  const doc = loadOsapLabelsCached(sb);
  assert.equal(doc.url, OSAP_DOC_URL);
  assert.equal(doc.sha256, m.entries[1].sha256);
  assert.equal(doc.labels.size, 4);

  // Bytes the manifest does not record: no URL, and the code's licence.
  const other = sandbox();
  await fetchOsap({ cacheDir: other.cacheDir, manifestFile: other.manifestFile, fetcher }, 0);
  const stranger = await loadOsapCached({ cacheDir: other.cacheDir, manifestFile: sb.manifestFile.replace("manifest.json", "none.json") });
  assert.equal(stranger.url, null);
  assert.equal(stranger.licence, OSAP_LICENCE);
});

test("a fetch that does not parse fails after caching, before the second file is asked for", async () => {
  const sb = sandbox();
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    return url === OSAP_LS_URL ? fixture("bad-first-of-month.parquet") : Buffer.from(SIGNAL_DOC);
  };
  await assert.rejects(fetchOsap({ ...sb, fetcher }, 0), /not a month-end date/);
  assert.deepEqual(asked, [OSAP_LS_URL]);
});
