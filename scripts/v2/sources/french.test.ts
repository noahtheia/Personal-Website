// Ken French source: the text parser on synthetic fixtures that copy the
// library's layouts (scripts/fixtures/v2/french/, made-up values), and the
// fetch, cache and assembly path on synthetic zips. No real data.

import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { P1_TABLE, P2_TABLE, pickTable } from "../../../lib/v2/panels/french.ts";
import { isHeldOut } from "../../../lib/v2/quarantine.ts";
import { readManifest } from "../fetch-common.ts";
import {
  assembleFrench,
  cachedFrench,
  countryTables,
  fetchFrench,
  FRENCH_FILES,
  FRENCH_LICENCE,
  frenchUrl,
  frenchVintage,
  frenchZipTexts,
  loadFrenchPanels,
  parseFrenchText,
  recordP1Holdout,
  type FrenchFileKey,
} from "./french.ts";

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "v2", "french");
const fixture = (name: string) => readFileSync(path.join(FIX, name), "latin1");
const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** A zip of text files (deflated), laid out as the library's zips are. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "latin1");
    const comp = deflateRawSync(data);
    const nm = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nm.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nm.length, 28);
    cen.writeUInt32LE(offset, 42);
    parts.push(local, nm, comp);
    central.push(cen, nm);
    offset += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** Every French file as a synthetic zip: three countries, one with two months of data (still a P1 member: amendment A2). */
function fixtureZips(): Record<FrenchFileKey, Buffer> {
  return {
    countries: zip({ "Nethrlnd.Dat": crlf(fixture("country.Dat")), "UK.Dat": crlf(fixture("country.Dat")), "Shortlnd.Dat": crlf(fixture("country-short.Dat")) }),
    industries49: zip({ "49_Industry_Portfolios.csv": crlf(fixture("ind49.csv")) }),
    ff5: zip({ "F-F_Research_Data_5_Factors_2x3.csv": crlf(fixture("ff5.csv")) }),
    ff3: zip({ "F-F_Research_Data_Factors.csv": crlf(fixture("ff3.csv")) }),
    mom: zip({ "F-F_Momentum_Factor.csv": crlf(fixture("mom.csv")) }),
    ff3daily: zip({ "F-F_Research_Data_Factors_daily.csv": crlf(fixture("daily.csv")) }),
  };
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-12;

for (const [eol, conv] of [
  ["LF", (s: string) => s],
  ["CRLF", crlf],
] as const) {
  test(`factor files (${eol}): a monthly table, then the annual one; description and copyright lines are not data`, () => {
    const tables = parseFrenchText(conv(fixture("ff5.csv")));
    assert.equal(tables.length, 2);
    const [m, a] = tables;
    assert.equal(m.freq, "monthly");
    assert.deepEqual(m.columns, ["Mkt-RF", "SMB", "HML", "RMW", "CMA", "RF"]);
    assert.deepEqual(m.periods, ["2001-03", "2001-04", "2001-05", "2001-06", "2001-07", "2001-08"]);
    assert.match(m.title, /^This file was created using the 200108 CRSP database\./);
    assert.equal(m.values[1][0], 1.0);
    assert.equal(m.values[5][5], 0.17);
    assert.equal(a.freq, "annual");
    assert.equal(a.title, "Annual Factors: January-December");
    assert.deepEqual(a.periods, ["2001"]);
    assert.equal(a.columns.length, 6);
  });
}

test("momentum file: a multi-line description with commas, a padded header, a two-line annual title, -99.99 as NaN", () => {
  const [m, a] = parseFrenchText(fixture("mom.csv"));
  assert.deepEqual(m.columns, ["Mom"]);
  assert.equal(m.periods[0], "2000-12");
  assert.equal(m.periods.length, 9);
  assert.ok(Number.isNaN(m.values[0][m.periods.indexOf("2001-02")]));
  assert.equal(m.values[0][m.periods.indexOf("2001-03")], 2.1);
  assert.match(m.title, /Missing data are indicated by -99\.99 or -999\.$/);
  assert.equal(a.title, "Annual Factors: January-December");
  assert.equal(a.freq, "annual");
});

test("49 industries: several sections, names trimmed, -99.99 and -999 as NaN, the value-weighted monthly table picked alone", () => {
  const tables = parseFrenchText(fixture("ind49.csv"));
  assert.deepEqual(
    tables.map((t) => [t.freq, t.title.replace(/^This file .* -99\.99 or -999\. /, "")]),
    [
      ["monthly", "Average Value Weighted Returns -- Monthly"],
      ["monthly", "Average Equal Weighted Returns -- Monthly"],
      ["annual", "Average Value Weighted Returns -- Annual"],
      ["monthly", "Number of Firms in Portfolios"],
      ["annual", "Value-Weighted Average of BE/ME"],
    ],
  );
  const vw = pickTable(tables, "monthly", P2_TABLE, "test");
  assert.equal(vw, tables[0]);
  assert.equal(vw.columns.length, 49);
  assert.deepEqual(vw.columns.slice(0, 4), ["Agric", "Food", "Soda", "Beer"]);
  assert.ok(vw.columns.every((c) => c === c.trim()));
  const at = (col: string, p: string) => vw.values[vw.columns.indexOf(col)][vw.periods.indexOf(p)];
  assert.ok(Number.isNaN(at("Food", "2001-02")));
  assert.ok(Number.isNaN(at("Soda", "2001-03")));
  assert.ok(Number.isFinite(at("Food", "2001-03")));
  assert.equal(at("Agric", "2001-01"), -1.5);
});

test("country .Dat: whitespace columns under a group line, four monthly tables, annual tables and a ratio table", () => {
  const tables = parseFrenchText(crlf(fixture("country.Dat")));
  assert.deepEqual(
    tables.map((t) => t.freq),
    ["monthly", "monthly", "monthly", "monthly", "annual", "annual", "annual"],
  );
  const t = pickTable(tables, "monthly", P1_TABLE, "test");
  assert.equal(t, tables[0]);
  assert.match(t.title, /^Value-Weight Dollar Returns All 4 Data Items Not Reqd -- BE\/ME --/);
  assert.deepEqual(t.columns, ["Mkt", "High", "Low", "High", "Low", "High", "Low", "High", "Low", "Zero"]);
  assert.deepEqual(Array.from(t.values[0]), [1.1, -0.5, 2.0, -1.0]);
  assert.ok(Number.isNaN(t.values[9][3]), "-99.99 in a .Dat file is NaN");
  const ratios = tables[6];
  assert.deepEqual(ratios.columns, ["Firms", "B/M", "E/P", "CE/P", "Yld"]);
  assert.match(ratios.title, /Ratios x 100/);
});

test("daily file: YYYYMMDD rows become YYYY-MM-DD", () => {
  const [d] = parseFrenchText(fixture("daily.csv"));
  assert.equal(d.freq, "daily");
  assert.deepEqual(d.periods, ["2001-01-02", "2001-01-03", "2001-01-04", "2001-01-05"]);
  assert.deepEqual(d.columns, ["Mkt-RF", "SMB", "HML", "RF"]);
  assert.ok(Number.isNaN(d.values[0][3]));
});

test("layouts the parser does not understand are refused, not guessed", () => {
  assert.throws(() => parseFrenchText("200101, 1.0, 2.0\n"), /data before any header/);
  assert.throws(() => parseFrenchText(",A,B\n200101, 1.0\n"), /1 values for 2 columns/);
  assert.throws(() => parseFrenchText(",A,B\n200101, 1.0, 2.0, 3.0\n"), /3 values for 2 columns/);
  assert.throws(() => parseFrenchText(",A\n200101, 1.0\n2001, 2.0\n"), /annual row inside a monthly table/);
  assert.throws(() => parseFrenchText(",A\n200102, 1.0\n200101, 2.0\n"), /does not follow/);
  assert.throws(() => parseFrenchText(",A\n200113, 1.0\n"), /bad month/);
});

test("tolerated variations: a trailing comma, an empty cell, blank lines inside a table, a byte-order mark", () => {
  const [t] = parseFrenchText("\uFEFFnotes\n,A,B,\n200101, 1.0, 2.0,\n\n200102, , 3.0\n");
  assert.deepEqual(t.columns, ["A", "B"]);
  assert.deepEqual(t.periods, ["2001-01", "2001-02"]);
  assert.ok(Number.isNaN(t.values[0][1]));
  assert.equal(t.values[1][1], 3);
  assert.equal(t.title, "notes");
});

test("the CRSP vintage is read from the first line", () => {
  assert.equal(frenchVintage(fixture("ff3.csv")), "2001-08");
  assert.equal(frenchVintage(fixture("country.Dat")), null);
});

test("zips: text members only, country names as printed in the member names", () => {
  const z = zip({ "dir/": "", "UK.Dat": fixture("country.Dat"), "readme.pdf": "x" });
  assert.deepEqual([...frenchZipTexts(z).keys()], ["UK.Dat"]);
  assert.deepEqual(
    countryTables(fixtureZips().countries).map((c) => c.name),
    ["Nethrlnd", "UK", "Shortlnd"],
  );
});

test("assembly from synthetic zips: P1, P2, P7, RF and daily on their calendars", () => {
  const fp = assembleFrench(fixtureZips());
  // RF: three-factor file, 2001-01 .. 2001-08, decimal
  assert.equal(fp.rf.months[0], "2001-01");
  assert.equal(fp.rf.months.length, 8);
  assert.ok(close(fp.rf.rf[0], 0.001));
  // P1: ids lower case as printed, sorted; the two-month country is a member from its first month
  assert.deepEqual(
    fp.P1.members.map((m) => [m.id, m.label]),
    [
      ["nethrlnd", "Netherlands"],
      ["shortlnd", "Shortlnd"],
      ["uk", "United Kingdom"],
    ],
  );
  assert.deepEqual(fp.P1.months, ["2001-01", "2001-02", "2001-03", "2001-04"]);
  const short = fp.P1.members[1].excess;
  assert.ok(Number.isNaN(short[1]) && Number.isFinite(short[2]) && Number.isFinite(short[3]));
  assert.equal("p1Dropped" in fp, false, "no country is dropped, so there is no dropped list");
  // excess = dollar Mkt (not local, not "required") − RF
  assert.ok(close(fp.P1.members[0].excess[0], 0.011 - 0.001));
  assert.ok(close(fp.P1.members[2].excess[3], -0.01 - 0.0013));
  // P2: 49 members, missing codes NaN, excess over RF
  assert.equal(fp.P2.members.length, 49);
  const food = fp.P2.members.find((m) => m.id === "Food")!;
  assert.ok(Number.isNaN(food.excess[1]));
  assert.ok(Number.isNaN(fp.P2.members.find((m) => m.id === "Soda")!.excess[2]));
  assert.ok(close(fp.P2.members[0].excess[0], -0.015 - 0.001));
  // P7: mom starts 2000-12, mkt (three-factor file) 2001-01, the five-factor members 2001-03
  assert.equal(fp.P7.months[0], "2000-12");
  const p7 = Object.fromEntries(fp.P7.members.map((m) => [m.id, m.excess]));
  assert.deepEqual(Object.keys(p7), ["mkt", "smb", "hml", "rmw", "cma", "mom"]);
  assert.ok(Number.isNaN(p7.mkt[0]) && close(p7.mkt[1], 0.01));
  assert.ok(Number.isNaN(p7.smb[2]) && close(p7.smb[3], 0.01));
  assert.ok(close(p7.mom[0], 0.015) && Number.isNaN(p7.mom[2]) && close(p7.mom[3], 0.021));
  // the three-factor Mkt-RF (3.25) is used, not the five-factor one (3.26)
  assert.ok(close(p7.mkt[fp.P7.months.indexOf("2001-04")], 0.0325));
  assert.ok(close(assembleFrench(fixtureZips(), { mktFrom: "ff5" }).P7.members[0].excess[4], 0.0326));
  // daily
  assert.equal(fp.daily.dates.length, 4);
  assert.ok(close(fp.daily.rf[0], 0.00004));
  assert.ok(Number.isNaN(fp.daily.mkt[3]));
  // sources and vintages
  assert.ok(fp.P1.sources.every((s) => s.licence === FRENCH_LICENCE && s.url.startsWith("https://mba.tuck.dartmouth.edu/")));
  assert.equal(fp.vintages.ff5, "2001-08");
});

test("P1 has no minimum length (amendment A2): a country with a single month is a member; one with none is refused", () => {
  const one = fixture("country-short.Dat").replace(/^200104 .*\n/m, "");
  const zips = { ...fixtureZips(), countries: zip({ "UK.Dat": crlf(fixture("country.Dat")), "Onemonth.Dat": crlf(one) }) };
  assert.deepEqual(
    assembleFrench(zips).P1.members.map((m) => m.id),
    ["onemonth", "uk"],
  );
});

test("the cached loader never fetches: it names missing files and builds from the cache", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2french-"));
  assert.throws(() => cachedFrench(dir), /not cached: F-F_International_Countries\.zip, 49_Industry_Portfolios_CSV\.zip/);
  mkdirSync(path.join(dir, "french"), { recursive: true });
  for (const [k, buf] of Object.entries(fixtureZips())) writeFileSync(path.join(dir, "french", FRENCH_FILES[k as FrenchFileKey]), buf);
  assert.equal(loadFrenchPanels(dir).P1.members.length, 3);
});

test("fetchFrench goes through fetchToCache: six library URLs in turn, each recorded with the licence", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2french-"));
  const seen: string[] = [];
  const zips = fixtureZips();
  const byUrl = new Map((Object.keys(FRENCH_FILES) as FrenchFileKey[]).map((k) => [frenchUrl(k), zips[k]]));
  const deps = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json"), fetcher: async (u: string) => (seen.push(u), byUrl.get(u)!) };
  await fetchFrench(deps, 0);
  assert.deepEqual(seen, [...byUrl.keys()]);
  assert.ok(seen.every((u) => new URL(u).hostname === "mba.tuck.dartmouth.edu"));
  const m = readManifest(deps.manifestFile);
  assert.equal(m.entries.length, 6);
  assert.ok(m.entries.every((e) => e.source === "french" && e.licence === FRENCH_LICENCE));
  assert.equal(loadFrenchPanels(deps.cacheDir).P2.members.length, 49);
});

test("recordP1Holdout adds P1 by the rule once, keeps the rest of the file, and never edits a recorded entry", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2french-"));
  const file = path.join(dir, "holdout.json");
  const base = { about: "x", rule: { salt: "signals-v2-holdout" }, panels: { P2: { heldOut: ["Food"], explore: ["Agric"] } } };
  writeFileSync(file, JSON.stringify(base));
  const p1 = assembleFrench(fixtureZips()).P1;
  const r = recordP1Holdout(p1, file);
  assert.equal(r.added, true);
  const rec = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(rec.panels), ["P1", "P2"]);
  assert.deepEqual(rec.panels.P2, base.panels.P2);
  assert.deepEqual(rec.about, "x");
  assert.deepEqual([...rec.panels.P1.heldOut, ...rec.panels.P1.explore].sort(), ["nethrlnd", "shortlnd", "uk"]);
  for (const id of rec.panels.P1.heldOut) assert.ok(isHeldOut("P1", id));
  for (const id of rec.panels.P1.explore) assert.ok(!isHeldOut("P1", id));
  assert.equal(recordP1Holdout(p1, file).added, false);
  const other = path.join(dir, "other.json");
  copyFileSync(file, other);
  writeFileSync(other, JSON.stringify({ ...rec, panels: { ...rec.panels, P1: { heldOut: [], explore: ["nethrlnd", "shortlnd", "uk", "x"] } } }));
  assert.throws(() => recordP1Holdout(p1, other), /never edited/);
});
