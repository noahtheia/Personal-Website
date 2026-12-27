// Parsers and assembly for scripts/v2/sources/rates.ts, on synthetic fixtures
// that mimic each publisher's format (scripts/fixtures/v2/rates/). No real data.

import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Cell } from "../../macro-common.ts";
import {
  assembleLongYields,
  assembleShortRates,
  CH_SHORT_FROM,
  COUNTRIES,
  dayMonthNameYear,
  excelDate,
  LICENCES,
  LONG_SPECS,
  lastWeekday,
  measureGap,
  monthEndFromDaily,
  P4_COUNTRIES,
  parseBojJson,
  parseBoeCsv,
  parseBundesbankCsv,
  parseGswColumn,
  parseMofCsv,
  parseOecdCsv,
  parseRbaCsv,
  parseRbaRows,
  parseSnbCsv,
  SHORT_SOURCE_NAMES,
  SHORT_SPECS,
  shortRatesCached,
  SNB_EG3M,
  snbEg3mFrom,
  spliceByPriority,
  spliceGaps,
  SPECS,
  tbillMoneyMarketYield,
  toCalendar,
  type DailyObs,
  type LongInputs,
  type ShortInputs,
  type SpecKey,
} from "./rates.ts";

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../fixtures/v2/rates");
const read = (name: string) => readFileSync(path.join(FIX, name), "utf8");
const rows = (name: string) => JSON.parse(read(name)) as Cell[][];

/** Compare decimal arrays, NaN equal to NaN, to 1e-12. */
function close(actual: Float64Array, expected: number[]) {
  assert.equal(actual.length, expected.length, `length ${actual.length} vs ${expected.length}`);
  expected.forEach((e, i) => {
    if (Number.isNaN(e)) assert.ok(Number.isNaN(actual[i]), `index ${i}: expected NaN, got ${actual[i]}`);
    else assert.ok(Math.abs(actual[i] - e) < 1e-12, `index ${i}: expected ${e}, got ${actual[i]}`);
  });
}

/** Equal to 1e-12 (values scaled from percent are not exact in binary). */
function approx(actual: number, expected: number, msg?: string) {
  assert.ok(Math.abs(actual - expected) < 1e-12, msg ?? `expected ${expected}, got ${actual}`);
}

const monthly = (obs: [string, number][]) => new Map(obs.filter(([, v]) => Number.isFinite(v)).map(([d, v]) => [d.slice(0, 7), v]));

function shortInputs(): ShortInputs {
  return {
    oecd: parseOecdCsv(read("oecd-finmark.csv")),
    boeTbill: monthly(parseBoeCsv(read("boe-tbill.csv"), "IUMAAJNB")),
    boeSonia: monthly(parseBoeCsv(read("boe-sonia.csv"), "IUMASOIA")),
    boj: parseBojJson(read("boj.json")),
    snbEg3m: snbEg3mFrom(read("snb-zimoma.csv")),
  };
}

function longInputs(): LongInputs {
  const boe = read("boe-gilt.csv");
  return {
    oecd: parseOecdCsv(read("oecd-finmark.csv")),
    gswPar10: parseGswColumn(read("gsw.csv")),
    bundesbankPar10: parseBundesbankCsv(read("bundesbank-monthly.csv"), "ZAR"),
    boeGilt: { par: parseBoeCsv(boe, "IUMMNPY"), zero: parseBoeCsv(boe, "IUMMNZC") },
    mof10: [...parseMofCsv(read("mof-all.csv")), ...parseMofCsv(read("mof-current.csv"))],
    rbaMonthly10: parseRbaRows(rows("rba-f02histhist-rows.json"), "FCMYGBAG10"),
    rbaDaily10: [...parseRbaRows(rows("rba-f02dhist-rows.json"), "FCMYGBAG10D"), ...parseRbaCsv(read("rba-f2.csv"), "FCMYGBAG10D")],
    snb10: monthly(parseSnbCsv(read("snb-rendoblim.csv")).get("10J") ?? []),
  };
}

// --- dates ---------------------------------------------------------------------

test("date helpers: BoE and RBA day-month-year, Excel serials, last weekday", () => {
  assert.equal(dayMonthNameYear("31 Jan 1982"), "1982-01-31");
  assert.equal(dayMonthNameYear("1-May-2013"), "2013-05-01");
  assert.equal(dayMonthNameYear("31 Foo 1982"), null);
  assert.equal(dayMonthNameYear("Series ID"), null);
  assert.equal(excelDate(34730), "1995-01-31");
  assert.equal(excelDate(46023), "2026-01-01");
  assert.equal(lastWeekday("2026-01"), "2026-01-30"); // the 31st is a Saturday
  assert.equal(lastWeekday("2026-05"), "2026-05-29"); // the 31st is a Sunday
  assert.equal(lastWeekday("2016-03"), "2016-03-31");
});

// --- parsers -------------------------------------------------------------------

test("OECD csvfile: area → measure → month; quarterly rows and blank values are skipped", () => {
  const o = parseOecdCsv(read("oecd-finmark.csv"));
  assert.deepEqual([...o.get("USA")!.get("IR3TIB")!], [["2020-03", 1.1], ["2020-05", 0.2]]);
  assert.deepEqual([...o.get("USA")!.get("IRLT")!], [["2020-03", 0.9]]);
  assert.deepEqual([...o.get("NZL")!.get("IRLT")!.keys()], ["1979-08", "1979-10"]);
  assert.equal(o.get("EA20")!.get("IR3TIB")!.get("1999-01"), 3.2);
  assert.throws(() => parseOecdCsv("A,B\n1,2\n"), /missing REF_AREA/);
});

test("GSW csv: notes above the Date header are skipped, NA is NaN, a missing column throws", () => {
  const obs = parseGswColumn(read("gsw.csv"));
  assert.equal(obs.length, 6);
  assert.deepEqual(obs[1], ["1971-08-16", 6.5]);
  assert.ok(Number.isNaN(obs[0][1]));
  assert.deepEqual(parseGswColumn(read("gsw.csv"), "SVENY10")[2], ["1971-08-31", 6.65]);
  assert.throws(() => parseGswColumn(read("gsw.csv"), "SVENPY30"), /no SVENPY30 column/);
  assert.throws(() => parseGswColumn("a,b\n1,2\n"), /no Date header/);
});

test("Bundesbank SDMX-CSV: one item by period, '.' is no value, quoted titles with commas parse", () => {
  const zar = parseBundesbankCsv(read("bundesbank-monthly.csv"), "ZAR");
  assert.deepEqual([...zar], [["1972-09", 8.1], ["1972-10", 8.2], ["1972-12", 8.4]]);
  const zst = parseBundesbankCsv(read("bundesbank-monthly.csv"), "ZST");
  assert.deepEqual([...zst.keys()], ["1972-09", "1972-10"]);
});

test("BoE csv: dates by day-month-year, blank cells NaN, an HTML error page throws", () => {
  const boe = read("boe-gilt.csv");
  const par = parseBoeCsv(boe, "IUMMNPY");
  assert.equal(par.length, 4);
  assert.ok(Number.isNaN(par[0][1]));
  assert.deepEqual(par[2], ["1993-12-31", 6.25]);
  assert.deepEqual(parseBoeCsv(boe, "IUMMNZC")[1], ["1982-02-26", 13.75]);
  assert.throws(() => parseBoeCsv("<!DOCTYPE html><html>Error 'From' date cannot be before 1963.</html>", "IUMMNPY"), /no DATE header/);
  assert.throws(() => parseBoeCsv(boe, "XXXX"), /no XXXX column/);
});

test("MOF csv: y/m/d dates padded, '-' is NaN, CRLF lines, negative yields kept", () => {
  const obs = parseMofCsv(read("mof-all.csv"));
  assert.equal(obs.length, 5);
  assert.equal(obs[0][0], "1986-06-30");
  assert.ok(Number.isNaN(obs[0][1]));
  assert.deepEqual(obs[1], ["1986-07-05", 5.1]);
  assert.deepEqual(obs[4], ["2016-02-29", -0.05]);
  assert.deepEqual(parseMofCsv(read("mof-current.csv"))[1], ["2016-03-31", -0.04]);
});

test("RBA csv and workbook rows: series by ID or mnemonic, Excel-serial dates, blanks NaN", () => {
  const csv = parseRbaCsv(read("rba-f2.csv"), "FCMYGBAG10D");
  assert.deepEqual(csv[0], ["2013-05-20", 3.25]);
  assert.equal(csv.length, 4);
  const two = parseRbaCsv(read("rba-f2.csv"), "FCMYGBAG2D");
  assert.ok(Number.isNaN(two[2][1]));
  const hist = parseRbaRows(rows("rba-f02histhist-rows.json"), "FCMYGBAG10");
  assert.deepEqual(hist[0], ["1994-10-31", 9.1]);
  assert.equal(hist.length, 5);
  const twoYr = parseRbaRows(rows("rba-f02histhist-rows.json"), "FCMYGBAG2");
  assert.ok(Number.isNaN(twoYr[0][1]));
  assert.throws(() => parseRbaRows(rows("rba-f02histhist-rows.json"), "FCMYGBAG10D"), /no FCMYGBAG10D column/);
  assert.throws(() => parseRbaCsv("a,b\n", "X"), /no Series ID row/);
});

test("SNB csv: BOM, preamble and quoted semicolon cells; items split; blank values NaN", () => {
  const m = parseSnbCsv(read("snb-rendoblim.csv"));
  assert.deepEqual([...m.keys()], ["10J"]);
  const obs = m.get("10J")!;
  assert.equal(obs.length, 4);
  assert.ok(Number.isNaN(obs[2][1]));
  assert.deepEqual(obs[3], ["1988-04", -0.15]);
  const z = parseSnbCsv(read("snb-zimoma.csv"));
  assert.deepEqual([...z.keys()], ["EG3M"]);
  assert.equal(z.get("EG3M")!.length, 9);
  assert.ok(Number.isNaN(z.get("EG3M")![0][1]));
  assert.throws(() => parseSnbCsv('"CubeId";"x"\n'), /no "Date"/);
});

test("BoJ json: monthly series by code, nulls skipped; a non-200 status or a continuation page throws", () => {
  const b = parseBojJson(read("boj.json"));
  assert.deepEqual([...b.get("STRACLUC3M")!], [["1989-01", 4.5], ["2002-03", 0.05], ["2002-04", 0.06]]);
  assert.equal(b.get("STRACLCOON")!.get("1960-01"), 8.25);
  const j = JSON.parse(read("boj.json"));
  assert.throws(() => parseBojJson(JSON.stringify({ ...j, STATUS: 400, MESSAGE: "bad code" })), /status 400 bad code/);
  assert.throws(() => parseBojJson(JSON.stringify({ ...j, NEXTPOSITION: 251 })), /NEXTPOSITION/);
});

// --- month-end and calendars ------------------------------------------------------

test("monthEndFromDaily: last observation per month, gaps over the tolerance dropped, a month in progress left out", () => {
  const obs: DailyObs = [
    ["2020-01-15", 1.0],
    ["2020-01-31", 1.1],
    ["2020-02-10", 1.2], // last of February is 19 days before month-end: dropped
    ["2020-03-27", -0.3], // Friday; the 31st is a Tuesday: 4 days, kept; negative kept
    ["2020-03-30", NaN], // a blank day does not count as the last observation
    ["2020-04-30", 0.5],
    ["2020-05-20", 0.6], // latest date, before May's last weekday: May in progress
  ];
  const r = monthEndFromDaily(obs);
  assert.deepEqual([...r.values], [["2020-01", 1.1], ["2020-03", -0.3], ["2020-04", 0.5]]);
  assert.deepEqual(r.dropped, ["2020-02"]);
  // Once the source reaches the last weekday the month counts.
  assert.deepEqual([...monthEndFromDaily([...obs, ["2020-05-29", 0.7]]).values].at(-1), ["2020-05", 0.7]);
  assert.throws(() => monthEndFromDaily([["2020/01/31", 1]]), /bad date/);
});

test("toCalendar: consecutive months, NaN gaps, percent to decimal", () => {
  const c = toCalendar(new Map([["2020-03", 1.5], ["2020-01", 1], ["2020-04", NaN]]));
  assert.deepEqual(c.months, ["2020-01", "2020-02", "2020-03"]);
  close(c.values, [0.01, NaN, 0.015]);
  assert.deepEqual(toCalendar(new Map()).months, []);
});

test("spliceByPriority: the first layer with a value wins each month; runs become segments", () => {
  const r = spliceByPriority([
    { source: "a", values: new Map([["2000-02", 2], ["2000-03", 3]]) },
    { source: "b", values: new Map([["2000-01", 10], ["2000-02", 20], ["2000-05", 50]]) },
  ]);
  assert.deepEqual([...r.values], [["2000-01", 10], ["2000-02", 2], ["2000-03", 3], ["2000-05", 50]]);
  assert.deepEqual(r.segments, [
    { from: "2000-01", to: "2000-01", source: "b" },
    { from: "2000-02", to: "2000-03", source: "a" },
    { from: "2000-05", to: "2000-05", source: "b" },
  ]);
});

// --- short rates -----------------------------------------------------------------------

test("short rates: DE is the German rate before 1999-01 and the euro area's from it", () => {
  const de = assembleShortRates(shortInputs()).get("DE")!;
  assert.deepEqual(de.months, ["1998-11", "1998-12", "1999-01", "1999-02"]);
  close(de.rate, [0.035, 0.036, 0.032, 0.0325]);
  assert.deepEqual(
    de.segments.map((s) => [s.from, s.to]),
    [["1998-11", "1998-12"], ["1999-01", "1999-02"]],
  );
  assert.equal(de.segments[1].source, SHORT_SOURCE_NAMES.oecdEa);
});

test("short rates: central-bank fillers only where the OECD has no value, each month tagged", () => {
  const all = assembleShortRates(shortInputs());
  const gb = all.get("GB")!;
  assert.equal(gb.months[0], "1975-01");
  assert.equal(gb.months.at(-1), "2026-04");
  assert.deepEqual(
    gb.segments.map((s) => [s.from, s.to, s.source]),
    [
      ["1975-01", "1975-02", SHORT_SOURCE_NAMES.boeTbill],
      ["1985-12", "1985-12", SHORT_SOURCE_NAMES.boeTbill],
      ["1986-01", "1986-02", `${SHORT_SOURCE_NAMES.oecd} GBR`],
      ["1997-01", "1997-01", SHORT_SOURCE_NAMES.boeSonia],
      ["2026-03", "2026-04", SHORT_SOURCE_NAMES.boeSonia],
    ],
  );
  // 1975-85: the T-bill discount rate as a money-market yield, d/(1 − 91d/365)
  approx(gb.rate[0], 10.5 / (1 - (0.105 * 91) / 365) / 100);
  approx(gb.rate[gb.months.indexOf("1985-12")], 11.25 / (1 - (0.1125 * 91) / 365) / 100);
  // 1986-01: the OECD's 12.5, not the T-bill's 12.0; 1986-02: the OECD's, not SONIA's.
  approx(gb.rate[gb.months.indexOf("1986-01")], 0.125);
  approx(gb.rate[gb.months.indexOf("1986-02")], 0.1225);
  assert.ok(Number.isNaN(gb.rate[gb.months.indexOf("1990-01")]));

  const jp = all.get("JP")!;
  assert.deepEqual(
    jp.segments.map((s) => [s.from, s.to, s.source]),
    [
      ["1960-01", "1960-01", SHORT_SOURCE_NAMES.bojOn],
      ["1988-12", "1988-12", SHORT_SOURCE_NAMES.bojOn],
      ["1989-01", "1989-01", SHORT_SOURCE_NAMES.boj3m],
      ["1989-02", "1989-02", SHORT_SOURCE_NAMES.bojOn],
      ["2002-03", "2002-03", SHORT_SOURCE_NAMES.boj3m],
      ["2002-04", "2002-04", `${SHORT_SOURCE_NAMES.oecd} JPN`],
    ],
  );
  approx(jp.rate[jp.months.indexOf("2002-04")], 0.0008);

  // CH (amendment A14): the SNB's EG3M from 1992-01 (its synthetic 1991-12 value is not used), the OECD rate where it has one, EG3M filling later gaps; a month EG3M lacks (1992-03) stays missing.
  const ch = all.get("CH")!;
  assert.equal(ch.months[0], "1992-01");
  assert.equal(ch.months.at(-1), "2021-12");
  assert.deepEqual(
    ch.segments.map((s) => [s.from, s.to, s.source]),
    [
      ["1992-01", "1992-02", SHORT_SOURCE_NAMES.snbEg3m],
      ["1992-04", "1992-04", SHORT_SOURCE_NAMES.snbEg3m],
      ["1999-06", "1999-06", SHORT_SOURCE_NAMES.snbEg3m],
      ["1999-07", "1999-07", `${SHORT_SOURCE_NAMES.oecd} CHE`],
      ["2021-12", "2021-12", SHORT_SOURCE_NAMES.snbEg3m],
    ],
  );
  approx(ch.rate[0], 0.075);
  assert.ok(Number.isNaN(ch.rate[ch.months.indexOf("1992-03")]));
  approx(ch.rate[ch.months.indexOf("1999-06")], 0.01);
  approx(ch.rate[ch.months.indexOf("1999-07")], 0.0125);
  approx(ch.rate[ch.months.indexOf("2021-12")], -0.0075);

  const us = all.get("US")!;
  assert.deepEqual(us.months, ["2020-03", "2020-04", "2020-05"]);
  close(us.rate, [0.011, NaN, 0.002]);
  assert.deepEqual(all.get("NO")!.months, []);
  assert.deepEqual([...all.keys()], [...COUNTRIES]);
});

test("short rates: every switch of source is measured over the months both sources publish (amendment A8)", () => {
  const all = assembleShortRates(shortInputs());
  const row = (g: { before: string; after: string; at: string; switches: number; overlap: number }) => [g.before, g.after, g.at, g.switches, g.overlap];
  // GB: the converted T-bill against the OECD rate (1986-01 only), then the OECD rate against SONIA (1986-02 only)
  const gb = all.get("GB")!.splices;
  assert.deepEqual(gb.map(row), [
    [SHORT_SOURCE_NAMES.boeTbill, `${SHORT_SOURCE_NAMES.oecd} GBR`, "1986-01", 1, 1],
    [`${SHORT_SOURCE_NAMES.oecd} GBR`, SHORT_SOURCE_NAMES.boeSonia, "1997-01", 1, 1],
  ]);
  approx(gb[0].meanDiff, tbillMoneyMarketYield(12) - 12.5);
  approx(gb[0].maxAbsDiff, 12.5 - tbillMoneyMarketYield(12));
  approx(gb[1].meanDiff, 12.0);
  // JP: overnight ↔ 3-month call rate switches three times; one month in common (1989-01)
  const jp = all.get("JP")!.splices;
  assert.deepEqual(jp.map(row), [
    [SHORT_SOURCE_NAMES.bojOn, SHORT_SOURCE_NAMES.boj3m, "1989-01", 3, 1],
    [SHORT_SOURCE_NAMES.boj3m, `${SHORT_SOURCE_NAMES.oecd} JPN`, "2002-04", 1, 1],
  ]);
  approx(jp[0].meanDiff, 4.1 - 4.5);
  approx(jp[1].meanDiff, 0.06 - 0.08);
  // CH (amendment A14): one splice, EG3M → OECD CHE, switching twice (the OECD's 1999-07, then EG3M filling 2021-12); one month in common (1999-07)
  const ch = all.get("CH")!.splices;
  assert.deepEqual(ch.map(row), [[SHORT_SOURCE_NAMES.snbEg3m, `${SHORT_SOURCE_NAMES.oecd} CHE`, "1999-07", 2, 1]]);
  assert.deepEqual([ch[0].overlapFrom, ch[0].overlapTo], ["1999-07", "1999-07"]);
  approx(ch[0].meanDiff, 1.1 - 1.25);
  approx(ch[0].maxAbsDiff, 0.15);
  // DE: the German and euro-area OECD series compared wherever both publish, not only around the switch
  const de = all.get("DE")!.splices;
  assert.deepEqual(de.map(row), [[`${SHORT_SOURCE_NAMES.oecd} DEU`, SHORT_SOURCE_NAMES.oecdEa, "1999-01", 1, 3]]);
  assert.deepEqual([de[0].overlapFrom, de[0].overlapTo], ["1998-12", "1999-02"]);
  approx(de[0].meanDiff, (0.2 - 0.15 - 0.19) / 3);
  approx(de[0].meanAbsDiff, (0.2 + 0.15 + 0.19) / 3);
  approx(de[0].maxAbsDiff, 0.2);
  // one source throughout (a gap is not a splice): nothing to list
  for (const c of ["US", "CA", "AU", "NZ", "NO", "SE", "DK"] as const) assert.deepEqual(all.get(c)!.splices, [], c);
  for (const s of assembleShortRates(shortInputs(), { oecdOnly: true }).values()) assert.ok(s.splices.every((g) => g.before.startsWith("OECD") && g.after.startsWith("OECD")));
});

test("T-bill discount rate to money-market yield: y = d / (1 − d·91/365), percent in and out", () => {
  approx(tbillMoneyMarketYield(10), 10 / (1 - 0.1 * (91 / 365)));
  assert.equal(tbillMoneyMarketYield(0), 0);
  assert.ok(tbillMoneyMarketYield(5) > 5, "a yield on the price paid exceeds the discount on face");
  // the yield reproduces the bill's price: 100 / (1 + y·91/365) = 100·(1 − d·91/365)
  const d = 0.0725;
  approx(100 / (1 + (tbillMoneyMarketYield(d * 100) / 100) * (91 / 365)), 100 * (1 - (d * 91) / 365));
  assert.ok(Number.isNaN(tbillMoneyMarketYield(500)));
});

test("measureGap and spliceGaps: overlap from 1964-01, signed and absolute differences, one entry per pair of sources", () => {
  const a = new Map([["1963-12", 9], ["1964-01", 5], ["1964-02", 6], ["1964-03", NaN], ["1964-04", 4]]);
  const b = new Map([["1963-12", 1], ["1964-01", 5.5], ["1964-02", 5], ["1964-03", 3], ["1964-05", 1]]);
  const g = measureGap(a, b);
  assert.deepEqual([g.overlap, g.overlapFrom, g.overlapTo], [2, "1964-01", "1964-02"]);
  approx(g.meanDiff, 0.25);
  approx(g.meanAbsDiff, 0.75);
  approx(g.maxAbsDiff, 1);
  assert.equal(measureGap(a, b, "1963-01").overlap, 3, "an earlier start includes 1963-12");
  assert.ok(Number.isNaN(measureGap(a, new Map()).meanDiff));
  const segs = [
    { from: "1964-01", to: "1964-02", source: "a" },
    { from: "1964-03", to: "1964-03", source: "b" },
    { from: "1964-04", to: "1964-04", source: "a" },
    { from: "1964-06", to: "1964-06", source: "a" },
  ];
  const out = spliceGaps(segs, new Map([["a", a], ["b", b]]));
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].before, out[0].after, out[0].at, out[0].switches], ["a", "b", "1964-03", 2]);
  assert.throws(() => spliceGaps(segs, new Map([["a", a]])), /no series for b/);
});

test("short rates: oecdOnly drops every central-bank filler", () => {
  const all = assembleShortRates(shortInputs(), { oecdOnly: true });
  assert.deepEqual(all.get("GB")!.months, ["1986-01", "1986-02"]);
  assert.deepEqual(all.get("JP")!.months, ["2002-04"]);
  assert.deepEqual(all.get("CH")!.months, ["1999-07"]);
  for (const s of all.values()) for (const g of s.segments) assert.ok(g.source.startsWith("OECD"), g.source);
});

test("shortRatesCached reads the publisher files from a cache directory", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2rates-"));
  const put = (key: SpecKey, fixture: string) => {
    mkdirSync(path.join(dir, SPECS[key].source), { recursive: true });
    copyFileSync(path.join(FIX, fixture), path.join(dir, SPECS[key].source, SPECS[key].name));
  };
  assert.throws(() => shortRatesCached({ cacheDir: dir }), /is not in .*run node --experimental-strip-types scripts\/v2\/sources\/rates\.ts/);
  put("oecd", "oecd-finmark.csv");
  put("boeTbill", "boe-tbill.csv");
  put("boeSonia", "boe-sonia.csv");
  put("boj", "boj.json");
  put("snbMoney", "snb-zimoma.csv");
  const fromCache = shortRatesCached({ cacheDir: dir });
  const direct = assembleShortRates(shortInputs());
  for (const c of COUNTRIES) {
    assert.deepEqual(fromCache.get(c)!.months, direct.get(c)!.months, c);
    assert.deepEqual(fromCache.get(c)!.segments, direct.get(c)!.segments, c);
    close(fromCache.get(c)!.rate, [...direct.get(c)!.rate]);
  }
  // Amendment A14: an older cached zimoma copy that still carries CHF LIBOR (3M0) rows gives the same CH rate: they are never read.
  const withLibor = `${read("snb-zimoma.csv")}"1989-01";"3M0";"5.00"\n"1992-03";"3M0";"9.00"\n"1999-06";"3M0";"1.10"\n`;
  writeFileSync(path.join(dir, SPECS.snbMoney.source, SPECS.snbMoney.name), withLibor);
  const old = shortRatesCached({ cacheDir: dir }).get("CH")!;
  assert.deepEqual(old.months, direct.get("CH")!.months);
  assert.deepEqual(old.segments, direct.get("CH")!.segments);
  assert.deepEqual(old.splices, direct.get("CH")!.splices);
  close(old.rate, [...direct.get("CH")!.rate]);
});

test("A14: CH's short rate never uses CHF LIBOR: only EG3M is requested and read, from 1992-01", () => {
  assert.equal(CH_SHORT_FROM, "1992-01");
  assert.equal(SNB_EG3M, "EG3M");
  assert.match(SPECS.snbMoney.url, /\/cube\/zimoma\/data\/csv\/en\?dimSel=D0\(EG3M\)&/);
  assert.doesNotMatch(SPECS.snbMoney.url, /3M0/);
  assert.ok(Object.values(SHORT_SOURCE_NAMES).every((n) => !/LIBOR|3M0/.test(n)));
  assert.throws(() => snbEg3mFrom('"Date";"D0";"Value"\n"1989-01";"3M0";"5.00"\n'), /no EG3M series/);
  // A 3M0 row in the file is not read, even where EG3M has no value.
  const eg3m = snbEg3mFrom('"Date";"D0";"Value"\n"1992-01";"EG3M";"7.5"\n"1992-02";"3M0";"9"\n"1992-02";"EG3M";""\n');
  assert.deepEqual([...eg3m], [["1992-01", 7.5]]);
  // No code path asks for the LIBOR series by name.
  const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "rates.ts"), "utf8");
  assert.doesNotMatch(src, /["'`]3M0["'`]|D0\([^)]*3M0/);
  // Nothing before 1992-01, even when EG3M has a value: CHF in P3 and CH in P4 start in 1992.
  const inp = { ...shortInputs(), snbEg3m: new Map([["1991-11", 8], ["1991-12", 8], ["1992-01", 7.5]]) };
  const ch = assembleShortRates(inp).get("CH")!;
  assert.equal(ch.months[0], "1992-01");
  assert.ok(ch.segments.every((s) => s.from >= CH_SHORT_FROM));
});

// --- 10-year yields ------------------------------------------------------------------

test("long yields: month-end from daily sources, monthly month-end series as published", () => {
  const all = assembleLongYields(longInputs());
  const us = all.get("US")!;
  assert.deepEqual(us.months, ["1971-08", "1971-09", "1971-10"]);
  close(us.y10, [0.066, NaN, 0.064]); // September's last day is mid-month: dropped; November is in progress
  assert.deepEqual(us.dropped, ["1971-09"]);
  assert.equal(us.kind, "par");

  const de = all.get("DE")!;
  assert.deepEqual(de.months, ["1972-09", "1972-10", "1972-11", "1972-12"]);
  close(de.y10, [0.081, 0.082, NaN, 0.084]);

  const gb = all.get("GB")!;
  assert.equal(gb.kind, "zero");
  assert.equal(gb.months[0], "1982-01");
  assert.equal(gb.months.at(-1), "1994-01");
  // As published (continuously compounded): P4, not this module, converts it (amendment A13).
  approx(gb.y10[gb.months.indexOf("1993-12")], 0.064);
  assert.equal(gb.compounding, "continuous");
  assert.deepEqual(
    [...all].map(([c, l]) => [c, l.compounding]),
    [["US", "semiannual"], ["DE", "annual"], ["GB", "continuous"], ["JP", "unknown"], ["AU", "unknown"], ["CH", "unknown"], ["CA", "unknown"], ["NZ", "unknown"], ["NO", "unknown"], ["SE", "unknown"], ["DK", "unknown"]],
  );


  const jp = all.get("JP")!;
  assert.equal(jp.months[0], "1986-07");
  assert.equal(jp.months.at(-1), "2016-03");
  approx(jp.y10[0], 0.052);
  approx(jp.y10[1], 0.053);
  approx(jp.y10[jp.months.indexOf("2016-02")], -0.0005);
  approx(jp.y10[jp.months.indexOf("2016-03")], -0.0004);

  const ch = all.get("CH")!;
  close(ch.y10, [0.0425, 0.041, NaN, -0.0015]);
  for (const c of P4_COUNTRIES) assert.equal(all.get(c)!.averageOnly, false, c);
});

test("long yields: AU takes last-business-day monthly figures before 1995-01 and daily month-ends from it", () => {
  const au = assembleLongYields(longInputs()).get("AU")!;
  assert.equal(au.months[0], "1994-10");
  assert.equal(au.months.at(-1), "2013-06"); // July 2013 is in progress
  const at = (m: string) => au.y10[au.months.indexOf(m)];
  approx(at("1994-12"), 0.097);
  approx(at("1995-01"), 0.0985); // the daily 31 January, not the monthly average 9.90
  approx(at("1995-02"), 0.094);
  approx(at("2013-05"), 0.033); // the CSV's 31 May follows the workbook's 17 May
  approx(at("2013-06"), 0.037);
  assert.deepEqual(
    au.segments.map((s) => [s.from, s.to]),
    [["1994-10", "1994-12"], ["1995-01", "1995-03"], ["2013-05", "2013-06"]],
  );
});

test("long yields: CA, NZ, NO, SE and DK are OECD monthly averages, flagged averageOnly; Canada is not in P4 (amendment A6)", () => {
  const all = assembleLongYields(longInputs());
  assert.deepEqual([...P4_COUNTRIES], ["US", "DE", "GB", "JP", "AU", "CH"]);
  assert.deepEqual(all.get("CA")!.months, ["2001-01"]);
  close(all.get("CA")!.y10, [0.0555]);
  for (const c of ["CA", "NZ", "NO", "SE", "DK"] as const) {
    assert.equal(all.get(c)!.averageOnly, true, c);
    assert.equal(all.get(c)!.kind, "average", c);
    assert.ok(!P4_COUNTRIES.includes(c));
  }
  close(all.get("NZ")!.y10, [0.105, NaN, 0.1125]);
  assert.deepEqual(all.get("SE")!.months, ["1986-12"]);
});

// --- specs ---------------------------------------------------------------------------

test("the Bank of Canada's CanDeal series is neither fetched nor read (amendment A6)", () => {
  for (const s of Object.values(SPECS)) assert.ok(!/bankofcanada\.ca|CanDeal/i.test(`${s.url} ${s.licence}`), s.name);
  assert.ok(!("boc" in SPECS) && !("boc" in LICENCES));
  assert.ok(!("boc10" in longInputs()));
});

test("licences state the terms found: SNB and BoJ non-commercial, the Bundesbank's ESCB statistics reuse terms (A15), CHF LIBOR not used (A14)", () => {
  assert.match(SPECS.snbLong.licence, /non-commercial/);
  assert.match(SPECS.snbMoney.licence, /non-commercial.*only the EG3M series \(3-month Swiss government money-market rate\) is requested and used/);
  assert.match(SPECS.snbMoney.licence, /CHF LIBOR \(3M0 in the same table, outside-source data .*whose reuse rights the SNB terms leave to the user\) is not used \(amendment A14\)$/);
  assert.match(SPECS.boj.licence, /commercial use needs permission/);
  // The Bundesbank's Terms of Use page gives an explicit reuse policy for ESCB statistics (the imprint alone does not).
  assert.match(SPECS.bundesbank.licence, /reuse of ESCB statistics/);
  assert.match(SPECS.bundesbank.licence, /source is quoted and the statistics \(including metadata\) are not modified/);
  assert.match(SPECS.bundesbank.licence, /third-party data/);
  assert.doesNotMatch(SPECS.bundesbank.licence, /no explicit licence|reuse with source attribution/);
  // Amendment A15: used on that basis, credited "Source: Deutsche Bundesbank", derived statistics only; the series itself is not republished.
  assert.match(SPECS.bundesbank.licence, /commercial or non-commercial use/);
  assert.match(SPECS.bundesbank.licence, /used for derived statistics only \(the series is not republished\), credited 'Source: Deutsche Bundesbank'$/);
  assert.match(SPECS.boeSonia.licence, /SONIA data licensed under the Open Government Licence v3\.0 and copyright the Governor and Company of the Bank of England/);
});

test("every spec is a primary publisher over https with a cache-safe name and a licence", () => {
  for (const key of new Set<SpecKey>([...SHORT_SPECS, ...LONG_SPECS])) {
    const s = SPECS[key];
    const host = new URL(s.url).hostname;
    assert.equal(new URL(s.url).protocol, "https:", key);
    assert.ok(!/stlouisfed\.org$|aqr\.com$/i.test(host), `${key}: ${host}`);
    assert.match(s.source, /^[\w.-]+$/);
    assert.match(s.name, /^[\w.-]+$/);
    assert.ok(s.licence.length > 10, key);
  }
  // The OECD key has one part per dimension of DSD_STES (nine).
  const key = new URL(SPECS.oecd.url).pathname.split("/").at(-1)!;
  assert.equal(key.split(".").length, 9);
});
