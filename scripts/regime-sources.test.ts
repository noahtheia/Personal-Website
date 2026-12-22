// Parsers and the cache loader in lib/regime/sources.ts, against the synthetic
// fixtures in scripts/fixtures/regime/sources/ (made by
// make-source-fixtures.py; no real data).

import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readXls, readXlsx, type Cell } from "./macro-common.ts";
import * as S from "../lib/regime/sources.ts";
import { at } from "../lib/regime/months.ts";
import type { MonthlySeries } from "../lib/regime/types.ts";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "regime", "sources");
const buf = (name: string) => readFileSync(path.join(DIR, name));
const json = (name: string) => JSON.parse(readFileSync(path.join(DIR, name), "utf8")) as unknown;

/** Values rounded to 1e-10, so 0.0482 + 0.0031 compares cleanly. */
const vals = (s: MonthlySeries) => s.values.map((v) => (Number.isFinite(v) ? Math.round(v * 1e10) / 1e10 : NaN));
const close = (a: number, b: number) => Math.abs(a - b) < 1e-12;
/** Equal up to float noise from dividing printed percents by 100. */
const near = (a: number, b: number) => assert.ok(close(a, b), `${a} is not ${b}`);

// ---------------------------------------------------------------------------
// FRED
// ---------------------------------------------------------------------------

test("FRED monthly: '.' is a missing month inside the span", () => {
  const s = S.fredMonthly(S.parseFredObservations(json("fred-monthly.json")));
  assert.equal(s.start, "2025-08");
  assert.deepEqual(vals(s), [3.1, 3.2, NaN, 3.05, 3.0]);
});

test("FRED daily: holidays dropped; month-end is the last valid observation; months in progress dropped", () => {
  const d = S.dailyFrom(S.parseFredObservations(json("fred-daily.json")));
  assert.deepEqual(d.dates, ["2025-12-29", "2025-12-30", "2026-01-02", "2026-01-30", "2026-02-02", "2026-03-02"]);
  assert.ok(d.values.every(Number.isFinite));
  const me = S.monthEnd(d);
  assert.equal(me.start, "2025-12");
  // Dec 31 and Feb 27 are "." (a later month's data proves those months over); March has data only to the 2nd.
  assert.deepEqual(vals(me), [4.12, 4.25, 4.3]);
  const complete = S.monthEnd(d, "2026-02");
  assert.deepEqual(vals(complete), [4.12, 4.25]);
  const round = S.fredFromCache(S.fredToCache("X", S.parseFredObservations(json("fred-daily.json"))));
  assert.ok(Number.isNaN(round[2].value));
  assert.equal(round[3].value, 4.2);
});

test("FRED month-end waits for the month's last weekday (H.15 posts a business day late)", () => {
  const series = (pairs: [string, number][]) => ({ dates: pairs.map((p) => p[0]), values: pairs.map((p) => p[1]) });
  // Run on 1 Jan: the 31 Dec yield is not on FRED yet, so December has no month-end.
  const jan1 = series([["2026-11-30", 4.0], ["2026-12-29", 4.1], ["2026-12-30", 4.2]]);
  assert.deepEqual(S.monthEnd(jan1, "2027-01"), { start: "2026-11", values: [4.0] });
  // Run on 2 Jan, once it has posted.
  const jan2 = series([...jan1.dates.map((d, i): [string, number] => [d, jan1.values[i]]), ["2026-12-31", 4.3]]);
  assert.deepEqual(S.monthEnd(jan2, "2027-01"), { start: "2026-11", values: [4.0, 4.3] });
  // Weekend month-end: 31 Oct 2026 is a Saturday, so Friday the 30th completes October.
  assert.equal(S.lastWeekday("2026-10"), "2026-10-30");
  assert.deepEqual(S.monthEnd(series([["2026-10-29", 3.9], ["2026-10-30", 3.95]]), "2026-11").values, [3.95]);
  // Holiday month-end: 31 May 2027 is Memorial Day; May waits for June's first observation.
  assert.equal(S.lastWeekday("2027-05"), "2027-05-31");
  const may = series([["2027-05-27", 4.4], ["2027-05-28", 4.5]]);
  assert.deepEqual(S.monthEnd(may, "2027-06").values, []);
  assert.deepEqual(S.monthEnd(series([["2027-05-28", 4.5], ["2027-06-01", 4.6]]), "2027-06"), { start: "2027-05", values: [4.5] });
  assert.deepEqual(S.monthEnd({ dates: [], values: [] }).values, []);
});

// ---------------------------------------------------------------------------
// ALFRED
// ---------------------------------------------------------------------------

async function fullAlfred(): Promise<{ rows: S.AlfredRow[]; offsets: number[] }> {
  const offsets: number[] = [];
  const rows = await S.fetchAlfredPages(async (offset) => {
    offsets.push(offset);
    return json(`alfred-page${offset / 4}.json`);
  }, 4);
  return { rows, offsets };
}

test("ALFRED paging reads every page until a short one", async () => {
  const { rows, offsets } = await fullAlfred();
  assert.deepEqual(offsets, [0, 4, 8]);
  assert.equal(rows.length, 10);
  assert.deepEqual(S.checkAlfred(rows), []);
  assert.ok(Number.isNaN(rows.find((r) => r.obs === "1990-03" && r.rtStart === "1990-04-06")!.value));
  assert.deepEqual(S.alfredVintages(rows), ["1990-02-02", "1990-03-09", "1990-04-06", "1990-05-04", "1991-02-02", "1991-03-01"]);
});

test("ALFRED as-of: the vintage in force on a date, inclusive bounds, held-back values, before the first vintage", async () => {
  const { rows } = await fullAlfred();
  assert.deepEqual(S.asOf(rows, "1990-01-31").values, []);
  assert.deepEqual(S.asOf(rows, "1990-02-15"), { start: "1990-01", values: [100.0] });
  assert.deepEqual(S.asOf(rows, "1990-03-08"), { start: "1990-01", values: [100.0] }); // last day of the first period
  assert.deepEqual(S.asOf(rows, "1990-03-09"), { start: "1990-01", values: [100.4, 101.0] });
  // 1990-03 was "." in the vintage of 6 April: the series ends at the last value the vintage holds.
  assert.deepEqual(S.asOf(rows, "1990-04-10"), { start: "1990-01", values: [100.4, 101.0] });
  assert.deepEqual(S.asOf(rows, "1990-06-30"), { start: "1990-01", values: [100.4, 101.0, 101.7] });
  assert.deepEqual(S.asOf(rows, "1991-02-02"), { start: "1990-01", values: [61.2, 61.5, 61.9, 62.0] });
  assert.deepEqual(S.asOf(rows, S.RT_OPEN), { start: "1990-01", values: [61.2, 61.5, 61.9, 62.0, 62.3] });
  // The index is built once per row array and reused.
  const shuffled = [...rows].reverse();
  assert.deepEqual(S.asOf(shuffled, "1990-06-30"), S.asOf(rows, "1990-06-30"));
});

test("ALFRED incremental update replaces overlapping periods and equals a full download", async () => {
  const { rows } = await fullAlfred();
  const from = S.alfredIncrementalStart(rows);
  assert.equal(from, "1991-02-22"); // latest real-time start (1991-03-01) less 7 days
  const fresh = S.parseAlfredPage(json("alfred-incremental.json")).rows;
  const merged = S.mergeAlfred(rows, fresh, from);
  assert.deepEqual(S.checkAlfred(merged), []);
  const key = (r: S.AlfredRow) => `${r.obs} ${r.rtStart} ${r.rtEnd} ${r.value}`;
  assert.deepEqual(merged.map(key), [
    "1990-01 1990-02-02 1990-03-08 100",
    "1990-01 1990-03-09 1991-02-01 100.4",
    "1990-01 1991-02-02 9999-12-31 61.2", // the clipped continuation is joined back
    "1990-02 1990-03-09 1991-02-01 101",
    "1990-02 1991-02-02 1991-03-31 61.5", // closed by the new vintage
    "1990-02 1991-04-01 9999-12-31 61.6",
    "1990-03 1990-04-06 1990-05-03 NaN",
    "1990-03 1990-05-04 1991-02-01 101.7",
    "1990-03 1991-02-02 9999-12-31 61.9",
    "1990-04 1991-02-02 9999-12-31 62",
    "1990-05 1991-03-01 9999-12-31 62.3", // started after `from`: replaced by the fresh copy
    "1990-06 1991-04-01 9999-12-31 62.8",
  ]);
  assert.deepEqual(S.asOf(merged, "1991-03-15").values, [61.2, 61.5, 61.9, 62.0, 62.3]);
  assert.deepEqual(S.asOf(merged, "1991-04-01").values, [61.2, 61.6, 61.9, 62.0, 62.3, 62.8]);
  // Merging the same download again changes nothing.
  assert.deepEqual(S.mergeAlfred(merged, fresh, from).map(key), merged.map(key));
  // A row that starts before the request's real-time start is a broken response.
  assert.throws(() => S.mergeAlfred(rows, [{ obs: "1990-01", value: 1, rtStart: "1991-01-01", rtEnd: S.RT_OPEN }], from));
  // Cache round trip keeps NaN.
  const back = S.alfredFromCache(S.alfredToCache("T", merged));
  assert.deepEqual(back.map(key), merged.map(key));
});

test("checkAlfred flags overlapping and inverted periods", () => {
  const bad: S.AlfredRow[] = [
    { obs: "2000-01", value: 1, rtStart: "2000-02-01", rtEnd: "2000-03-01" },
    { obs: "2000-01", value: 2, rtStart: "2000-03-01", rtEnd: S.RT_OPEN },
    { obs: "2000-02", value: 1, rtStart: "2000-04-01", rtEnd: "2000-03-01" },
  ];
  assert.equal(S.checkAlfred(bad).length, 2);
});

// ---------------------------------------------------------------------------
// Ken French
// ---------------------------------------------------------------------------

test("French factors: the monthly section only, percent to decimals, −99.99 missing, Mkt = Mkt−RF + RF", () => {
  const text = S.frenchZipText(buf("F-F_Research_Data_Factors_CSV.zip"));
  const tables = S.parseFrenchText(text);
  assert.deepEqual(tables.map((t) => [t.freq, t.dates.length]), [["monthly", 15], ["annual", 1]]);
  assert.match(tables[1].title, /Annual Factors/);
  const f = S.parseFrenchFactors(text);
  assert.equal(f.mktRf.start, "2025-01");
  assert.equal(f.mktRf.values.length, 15); // 2025-01..2026-03; the annual 2025 row is not a month
  near(at(f.mktRf, "2025-02"), 0.0482);
  near(at(f.rf, "2025-02"), 0.0031);
  assert.ok(close(at(f.mkt, "2025-02"), 0.0513));
  assert.ok(Number.isNaN(at(f.smb, "2025-05")));
  near(at(f.smb, "2025-06"), 0.0188);
  assert.equal(S.frenchVintage(text), "2026-03 CRSP");
});

test("French daily factors: total market return per day", () => {
  const d = S.parseFrenchDaily(S.frenchZipText(buf("F-F_Research_Data_Factors_daily_CSV.zip")));
  assert.deepEqual(d.dates, ["2025-01-30", "2025-01-31", "2025-02-03", "2025-02-04", "2025-02-05"]);
  assert.ok(close(d.values[0], 0.0001));
  assert.ok(close(d.values[1], 0.0146));
});

test("French 12 industries: value-weighted monthly, not equal-weighted, annual or firm counts; −999 missing", () => {
  const text = S.frenchZipText(buf("12_Industry_Portfolios_CSV.zip"));
  const titles = S.parseFrenchText(text).map((t) => `${t.freq}: ${t.title}`);
  assert.equal(titles.length, 4);
  const ind = S.parseFrenchInd12(text);
  assert.deepEqual(Object.keys(ind), [...S.IND12]);
  assert.equal(ind.NoDur.start, "2025-01");
  assert.equal(ind.NoDur.values.length, 6);
  near(at(ind.NoDur, "2025-02"), 0.0385); // equal-weighted 2025-02 is 3.64
  near(at(ind.Other, "2025-06"), 0.0372);
  assert.ok(Number.isNaN(at(ind.Telcm, "2025-03")));
  near(at(ind.Telcm, "2025-04"), -0.0305);
});

test("French international indices: Ind_all member, dollar returns, monthly, column Mkt", () => {
  const zip = buf("F-F_International_Indices.zip");
  assert.throws(() => S.frenchZipText(zip)); // several members: one must be named
  const all = S.parseFrenchIntl(S.frenchZipText(zip, /^Ind_all\.Dat$/i));
  assert.equal(all.start, "1975-01");
  assert.deepEqual(vals(all), [0, 0.0578, 0.0309, -0.0413, -0.053, 0.0129]);
  const uk = S.parseFrenchIntl(S.frenchZipText(zip, /^Ind_UK\.Dat$/i));
  near(at(uk, "1975-01"), 0.0085);
  const tables = S.parseFrenchText(S.frenchZipText(zip, /^Ind_all\.Dat$/i));
  assert.deepEqual(tables.map((t) => t.freq), ["monthly", "monthly", "monthly", "annual"]);
  assert.equal(tables[0].columns[0], "Mkt");
});

test("French Developed ex US: Mkt−RF + RF, padded CSV cells", () => {
  const s = S.parseFrenchDevExUs(S.frenchZipText(buf("Developed_ex_US_3_Factors_CSV.zip")));
  assert.equal(s.start, "1990-07");
  assert.deepEqual(vals(s), [0.0106, -0.0315, -0.0201, 0.0284]);
});

test("frenchDecimal treats the missing-data codes as NaN", () => {
  assert.ok(Number.isNaN(S.frenchDecimal(-99.99)));
  assert.ok(Number.isNaN(S.frenchDecimal(-999)));
  assert.equal(S.frenchDecimal(-99.98), -0.9998);
  assert.equal(S.frenchDecimal(2.5), 0.025);
});

// ---------------------------------------------------------------------------
// Goyal, AQR, Shiller, BoE
// ---------------------------------------------------------------------------

test("Goyal Monthly sheet: ltr and corpr from 1926, earlier blank rows trimmed", () => {
  const g = S.parseGoyal(readXlsx(buf("goyal.xlsx")));
  assert.equal(g.ltr.start, "1926-01");
  assert.deepEqual(vals(g.ltr), [0.004, 0.005, 0.006, 0.007, 0.008, 0.009]);
  assert.deepEqual(vals(g.corpr), [0.005, 0.003, 0.001, -0.001, -0.003, -0.005]);
  const html =
    '<a href="https://docs.google.com/spreadsheets/d/DECOYdecoyDECOYdecoy0001/edit">Original data</a> ... ' +
    "All data up to 2025 ( includes data from GW (2008) and GWZ (2024) in one file) in " +
    '<a href="https://docs.google.com/spreadsheets/d/1abcDEF_ghiJKLmnoPQRstu-VWxyz/edit?usp=sharing&amp;ouid=1">excel</a>' +
    '<a href="https://docs.google.com/spreadsheets/d/DECOYdecoyDECOYdecoy0002/edit">Updated data</a>';
  assert.equal(S.goyalSheetId(html), "1abcDEF_ghiJKLmnoPQRstu-VWxyz");
  assert.equal(S.goyalSheetId("<p>nothing here</p>"), null);
  assert.equal(S.goyalExportUrl("abc"), "https://docs.google.com/spreadsheets/d/abc/export?format=xlsx");
});

test("AQR Century of Factor Premia: the Commodities Market column by header, blank cells missing", () => {
  const c = S.parseAqr(readXlsx(buf("aqr.xlsx")));
  assert.equal(c.start, "1926-07");
  assert.deepEqual(vals(c), [0.01, -0.02, NaN, -0.04, 0.05]);
  assert.throws(() => S.parseAqr(readXlsx(buf("aqr.xlsx")), "Nonexistent Market"));
});

test("Shiller ie_data.xls: P, E, CPI by month; 1871.1 is October; partial and estimated months left out", () => {
  const sh = S.parseShiller(readXls(buf("shiller.xls")));
  assert.equal(sh.p.start, "1871-01");
  assert.deepEqual(sh.notes, ["Dec price is Dec 3rd close", "Nov/Dec CPI estimated"]);
  // "Dec price is Dec 3rd close": December's P is one day's close, not a monthly average.
  assert.deepEqual(sh.excluded, { p: ["1871-12"], cpi: ["1871-11", "1871-12"] });
  assert.equal(sh.p.values.length, 11);
  assert.equal(at(sh.p, "1871-10"), 4.9);
  assert.equal(at(sh.p, "1871-11"), 4.95);
  assert.ok(Number.isNaN(at(sh.p, "1871-12")));
  assert.equal(at(sh.e, "1871-10"), 0.5);
  assert.equal(sh.e.values.length, 10); // "NA" for Nov and Dec
  assert.equal(at(sh.cpi, "1871-01"), 12.1);
  assert.equal(sh.cpi.values.length, 10); // "Nov/Dec CPI estimated"
  assert.equal(S.shillerMonth(1871.1), "1871-10");
  assert.equal(S.shillerMonth(1871.01), "1871-01");
  assert.equal(S.shillerMonth(2026.12), "2026-12");
  assert.equal(S.shillerMonth(1871.13), null);
  const html =
    '<a href="http://www.econ.yale.edu/~shiller/data/ie_data.xls">old</a>' +
    '<a href="//img1.wsimg.com/blobby/go/abc/downloads/def/ie_data.xls?ver=1796408277969">U.S. Stock Markets 1871-Present and CAPE Ratio</a>';
  assert.equal(S.shillerLink(html), "https://img1.wsimg.com/blobby/go/abc/downloads/def/ie_data.xls?ver=1796408277969");
  assert.equal(S.shillerLink('<a href="http://www.econ.yale.edu/~shiller/data/ie_data.xls">old</a>'), null);
});

test("Shiller footnotes exclude only the trailing months they name", () => {
  const sheet = (notes: string[]) =>
    new Map<string, Cell[][]>([
      ["Data", [["Date", "P", "D", "E", "CPI"], [2026.1, 7726.7, 81.3, 290.1, 337.5], [2026.11, 7390.2, null, null, 337.8], [2026.12, 7405.98, null, null, 337.9], ...notes.map((n): Cell[] => [null, n])]],
    ]);
  const live = S.parseShiller(sheet(["Dec price is Dec 3rd close", "Nov/Dec CPI estimated", "Dec GS10 is Dec 3rd value"]));
  assert.deepEqual(live.excluded, { p: ["2026-12"], cpi: ["2026-11", "2026-12"] });
  assert.equal(S.seriesSpan(live.p).last, "2026-11");
  assert.equal(S.seriesSpan(live.cpi).last, "2026-10");
  assert.equal(at(live.p, "2026-10"), 7726.7); // 2026.1 is October
  // Spelled out, with "and".
  assert.deepEqual(S.parseShiller(sheet(["December price is December 3rd close", "November and December CPI estimated"])).excluded, live.excluded);
  // Stale notes that name months other than the last ones mark nothing.
  assert.deepEqual(S.parseShiller(sheet(["Nov price is Nov 5th close", "Sep/Oct CPI estimated"])).excluded, { p: [], cpi: [] });
  assert.deepEqual(S.parseShiller(sheet([])).excluded, { p: [], cpi: [] });
});

test("Bank of England CSV: month-end gold fix by month", () => {
  const g = S.parseBoe(readFileSync(path.join(DIR, "boe-XUMLGPD.csv"), "utf8"));
  assert.deepEqual(g, { start: "1979-01", values: [200.5, 210.25, 205, 212.75] });
  assert.throws(() => S.parseBoe("<html>error</html>"));
});

// ---------------------------------------------------------------------------
// Yahoo
// ---------------------------------------------------------------------------

test("Yahoo monthly: the fetch month (and the latest-quote bar in it) is dropped; adjusted close at month-end", () => {
  const fetchedAt = new Date("2025-05-14T21:00:00Z");
  const { bars, dropped, timezone } = S.parseYahooChart(json("yahoo-monthly.json"), "1mo", fetchedAt);
  assert.equal(timezone, "America/New_York");
  assert.equal(dropped, 2);
  assert.deepEqual(bars, [
    ["2024-12-01", 100, 90],
    ["2025-01-01", 102, 92],
    ["2025-03-01", 104, 95],
    ["2025-04-01", 103, 94.5],
  ]);
  assert.deepEqual(S.yahooMonthly(bars), { start: "2024-12", values: [90, 92, NaN, 95, 94.5] });
  const parsed = S.parseYahooChart(json("yahoo-monthly.json"), "1mo", fetchedAt);
  assert.deepEqual(parsed.dividends, [["2025-03-21", 1.25]]);
  assert.deepEqual(parsed.splits, [["2025-04-04", "2:1"]]);
  // Adjusted closes jitter between requests; the digest the fetcher records ignores them.
  const jittered = { ...parsed, bars: parsed.bars.map((b): S.YahooBar => [b[0], b[1], b[2] == null ? null : b[2] * (1 + 2e-7)]) };
  assert.equal(S.yahooStableKey(jittered), S.yahooStableKey(parsed));
  assert.notEqual(S.yahooStableKey({ ...parsed, dividends: [["2025-03-21", 1.26]] }), S.yahooStableKey(parsed));
  assert.deepEqual(S.yahooMonthly(bars, "close").values, [100, 102, NaN, 104, 103]);
  // A month later, May is complete and kept (the latest-quote bar wins within the month).
  const later = S.parseYahooChart(json("yahoo-monthly.json"), "1mo", new Date("2025-06-02T15:00:00Z"));
  assert.equal(later.dropped, 0);
  assert.deepEqual(later.bars[later.bars.length - 1], ["2025-05-01", 107.5, 107.5]);
});

test("Yahoo daily: dated in the exchange time zone; nulls and the fetch day dropped; index has no adjusted close", () => {
  const { bars, dropped } = S.parseYahooChart(json("yahoo-daily.json"), "1d", new Date("2025-05-12T15:00:00Z"));
  assert.equal(dropped, 1);
  assert.deepEqual(bars.map((b) => b[0]), ["2025-05-05", "2025-05-06", "2025-05-08", "2025-05-09"]);
  assert.ok(bars.every((b) => b[2] === null));
  assert.deepEqual(S.yahooDaily(bars, "close").values, [5000, 5010, 5030, 5040]);
  assert.deepEqual(S.yahooDaily(bars, "adjclose").values, [5000, 5010, 5030, 5040]);
  assert.equal(S.zonedDate(Date.parse("2025-05-12T03:30:00Z")), "2025-05-11");
  assert.throws(() => S.parseYahooChart({ chart: { result: null, error: { description: "No data found" } } }, "1d", new Date()), /No data found/);
});

// ---------------------------------------------------------------------------
// loadRegimeInputs
// ---------------------------------------------------------------------------

/** A complete cache built from the fixtures (every FRED/Yahoo id shares one fixture series). */
function fixtureCache(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "regime-cache-"));
  const fetchedAt = "2026-03-10T12:00:00.000Z";
  const put = (source: S.SourceId, id: string, data: Buffer | string) => {
    mkdirSync(path.join(dir, source), { recursive: true });
    writeFileSync(path.join(dir, source, S.cacheFile(source, id)), data);
  };
  const monthly = S.parseFredObservations(json("fred-monthly.json"));
  const daily = S.parseFredObservations(json("fred-daily.json"));
  for (const id of S.FRED_MONTHLY) put("fred", id, JSON.stringify(S.fredToCache(id, monthly)));
  for (const id of S.FRED_DAILY) put("fred", id, JSON.stringify(S.fredToCache(id, daily)));
  const alfred = S.ALFRED_IDS.map((id) => S.alfredToCache(id, [0, 1, 2].flatMap((k) => S.parseAlfredPage(json(`alfred-page${k}.json`)).rows)));
  S.ALFRED_IDS.forEach((id, i) => put("alfred", id, JSON.stringify(alfred[i])));
  for (const [id, file] of Object.entries(S.FRENCH_FILES)) put("french", id, buf(file));
  put("goyal", "monthly", buf("goyal.xlsx"));
  put("aqr", "monthly", buf("aqr.xlsx"));
  put("shiller", "monthly", buf("shiller.xls"));
  put("boe", S.BOE_CODE, buf("boe-XUMLGPD.csv"));
  const m = S.parseYahooChart(json("yahoo-monthly.json"), "1mo", new Date("2025-05-14T21:00:00Z"));
  const d = S.parseYahooChart(json("yahoo-daily.json"), "1d", new Date("2025-05-12T15:00:00Z"));
  for (const t of S.YAHOO_MONTHLY) put("yahoo", t, JSON.stringify({ ticker: t, interval: "1mo", field: "adjclose", timezone: m.timezone, bars: m.bars }));
  for (const t of Object.keys(S.YAHOO_DAILY)) put("yahoo", t, JSON.stringify({ ticker: t, interval: "1d", field: "close", timezone: d.timezone, bars: d.bars }));
  for (const source of S.SOURCES) {
    const items = Object.fromEntries(
      S.sourceItems(source).map((id) => [id, { file: S.cacheFile(source, id), fetchedAt, firstObs: "", lastObs: "2026-03", rows: 1, sha256: `sha-${source}-${id}`, url: `https://example.test/${id}` }]),
    );
    const m: S.SourceManifest = { source, fetchedAt, lastObs: "2026-03", sha256: "x", ttlHours: S.TTL_HOURS[source], url: S.SOURCE_URL[source], items };
    writeFileSync(path.join(dir, source, "manifest.json"), JSON.stringify(m));
  }
  return dir;
}

test("loadRegimeInputs reads every source from the cache, in normalised units", () => {
  const dir = fixtureCache();
  try {
    const x = S.loadRegimeInputs(dir);
    assert.deepEqual(x.missing, []);
    assert.equal(Object.keys(x.manifest).length, 45);
    assert.equal(x.manifest["fred/DGS10"].sha256, "sha-fred-DGS10");
    assert.ok(close(at(x.french.mkt, "2025-02"), 0.0513));
    near(at(x.french.ind12.NoDur, "2025-02"), 0.0385);
    near(at(x.french.intlIndAll, "1975-02"), 0.0578);
    assert.ok(close(at(x.french.devExUsMkt, "1990-07"), 0.0106));
    assert.equal(x.french.dailyMkt.dates.length, 5);
    assert.equal(at(x.goyal.corpr, "1926-02"), 0.003);
    assert.equal(at(x.aqr.commodities, "1926-08"), -0.02);
    assert.equal(at(x.shiller.p, "1871-10"), 4.9);
    assert.equal(at(x.boe.goldUsdMonthEnd, "1979-02"), 210.25);
    assert.equal(at(x.yahoo.monthly.SPY, "2025-03"), 95);
    assert.deepEqual(x.yahoo.daily["^GSPC"].values, [5000, 5010, 5030, 5040]);
    assert.ok(Number.isNaN(at(x.fred.monthly.CPIAUCNS, "2025-10")));
    // Fetched in March 2026: March's month-end is still in progress and left out; the daily copy keeps it.
    assert.deepEqual(vals(x.fred.monthEnd.DGS10), [4.12, 4.25, 4.3]);
    assert.equal(x.fred.daily.DGS10.dates.at(-1), "2026-03-02");
    assert.deepEqual(S.asOf(x.alfred.UNRATE, "1990-06-30").values, [100.4, 101.0, 101.7]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadRegimeInputs names every missing source, or lists them with allowMissing", () => {
  const dir = fixtureCache();
  try {
    rmSync(path.join(dir, "goyal"), { recursive: true });
    rmSync(path.join(dir, "yahoo", S.cacheFile("yahoo", "XLV")));
    copyFileSync(path.join(DIR, "boe-XUMLGPD.csv"), path.join(dir, "boe", "unrelated.csv"));
    assert.throws(() => S.loadRegimeInputs(dir), (e: Error) => /goyal \(all\)/.test(e.message) && /yahoo: XLV/.test(e.message));
    const x = S.loadRegimeInputs(dir, { allowMissing: true });
    assert.deepEqual(x.missing, ["goyal/monthly", "yahoo/XLV"]);
    assert.deepEqual(x.goyal.ltr.values, []);
    assert.ok(x.manifest["yahoo/SPY"]);
    rmSync(path.join(dir, "fred"), { recursive: true });
    assert.throws(() => S.loadRegimeInputs(dir), /fred \(all\).*FRED_API_KEY/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
