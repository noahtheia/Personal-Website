// SignalDoc.csv's Year column (amendments A17 and A33 (g)): the publication year
// of each predictor's paper, the only column read for A17's publication-year
// variant. Synthetic files only, in temporary directories; nothing here reads the
// raw data cache.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchOsap, loadOsapLabelsCached, OSAP_DOC_URL, OSAP_LS_URL, OSAP_YEAR_MIN, parseSignalDocLabels, parseSignalDocYears, signalDocYearProblem } from "./osap.ts";

// A SignalDoc.csv in the real header's shape (osap.test.ts's fixture); the statistic columns hold made-up numbers.
const SIGNAL_DOC = [
  "\uFEFFAcronym,Cat.Signal,Authors,Year,LongDescription,Journal,Sign,Return,T-Stat,Stock Weight,LS Quantile",
  "Accruals,Predictor,Sloan,1996,Accruals,AR,-1,0.5,4.1,EW,0.1",
  'BM,Predictor,Stattman,1980,"Book to market, original (Stattman 1980)",MBR,1,0.7,2.2,EW,0.1',
  "Mom12m,Predictor,Jegadeesh and Titman,1993,Momentum   (12 month),JF,1,1.1,3.5,EW,0.1",
  "betaVIX,Predictor,Ang et al.,2006,Systematic volatility,JF,-1,0.3,2.0,VW,0.2",
  ",,,,,,,,,,",
].join("\r\n");

test("SignalDoc.csv's Year column: an integer year per acronym, read by header name; the labels are read as before", () => {
  assert.deepEqual(
    [...parseSignalDocYears(SIGNAL_DOC).entries()],
    [
      ["Accruals", 1996],
      ["BM", 1980],
      ["Mom12m", 1993],
      ["betaVIX", 2006],
    ],
  );
  // Only Acronym and Year are read: without the other columns, or in another order, the years are the same.
  assert.deepEqual(parseSignalDocYears("Year,Acronym\n1996,Accruals\n1980,BM\n"), new Map([["Accruals", 1996], ["BM", 1980]]));
  assert.deepEqual(parseSignalDocYears("ACRONYM,year\nBM,1980\n"), new Map([["BM", 1980]]));
  // The labels parser is unchanged by the Year column.
  assert.deepEqual(parseSignalDocLabels(SIGNAL_DOC).get("Mom12m"), "Momentum (12 month)");
  assert.equal(parseSignalDocLabels(SIGNAL_DOC).size, 4);
});

test("Year cells: an integer (with an optional zero fraction) is kept whatever its range, any other text is NaN, a blank cell gives no entry, and a file without the column gives none", () => {
  const doc = ["Acronym,Year", "A1, 2001 ", "A2,1996.0", 'A3,"1975"', "A4,", "A5,n/a", "A6,1996.5", "A7,-1980", "A8,17", "A9,3000", "A10,1e3"].join("\n");
  const y = parseSignalDocYears(doc);
  assert.equal(y.get("A1"), 2001);
  assert.equal(y.get("A2"), 1996);
  assert.equal(y.get("A3"), 1975);
  assert.equal(y.has("A4"), false);
  for (const id of ["A5", "A6", "A7", "A10"]) assert.ok(Number.isNaN(y.get(id)), id);
  assert.equal(y.get("A8"), 17);
  assert.equal(y.get("A9"), 3000);
  assert.equal(parseSignalDocYears("Acronym,LongDescription\nBM,Book to market\n").size, 0);
  // The layout checks of the labels parser apply.
  assert.throws(() => parseSignalDocYears("Signal,Year\nBM,1980\n"), /no Acronym column/);
  assert.throws(() => parseSignalDocYears("Acronym,Year\nBM,1980\nBM,1981\n"), /lists BM twice/);
});

test("a year dates the variant only when it is an integer from 1900 to the current year (A33 (g))", () => {
  assert.equal(OSAP_YEAR_MIN, 1900);
  assert.equal(signalDocYearProblem(undefined, 2026), "missing");
  assert.equal(signalDocYearProblem(NaN, 2026), "not an integer");
  assert.equal(signalDocYearProblem(1996.5, 2026), "not an integer");
  assert.equal(signalDocYearProblem(1899, 2026), "1899 is outside 1900 to 2026");
  assert.equal(signalDocYearProblem(2027, 2026), "2027 is outside 1900 to 2026");
  assert.equal(signalDocYearProblem(17, 2026), "17 is outside 1900 to 2026");
  for (const y of [1900, 1973, 2026]) assert.equal(signalDocYearProblem(y, 2026), null, String(y));
});

test("the cached SignalDoc.csv gives the years with the labels and its manifest entry", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2osap-years-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
  const LS = readFileSync(path.join(import.meta.dirname, "..", "..", "fixtures", "v2", "osap", "ls-wide-zstd.parquet"));
  const fetcher = async (url: string) => {
    if (url === OSAP_LS_URL) return LS;
    if (url === OSAP_DOC_URL) return Buffer.from(SIGNAL_DOC, "utf8");
    throw new Error(`unexpected ${url}`);
  };
  await fetchOsap({ ...sb, fetcher, now: () => new Date("2026-12-23T00:00:00Z") }, 0);
  const doc = loadOsapLabelsCached(sb);
  assert.equal(doc.url, OSAP_DOC_URL);
  assert.equal(doc.labels.size, 4);
  assert.deepEqual(doc.years, new Map([["Accruals", 1996], ["BM", 1980], ["Mom12m", 1993], ["betaVIX", 2006]]));
});
