// Tests for the Fed sources (scripts/v2/sources/fed.ts) on synthetic fixtures
// only (scripts/fixtures/v2/fed/: made-up numbers in the publishers' layouts).

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import {
  DEM_PER_EUR,
  DEM_SPECS,
  FX_CURRENCIES,
  FX_START,
  GSW_SPEC,
  H10_DAILY,
  H10_SPEC,
  fxMonthEnd,
  fxMonthEndFrom,
  gswMonthEnd,
  h10Quote,
  lastCompleteMonth,
  lastInMonth,
  lastWeekday,
  loadGswMonthEnd,
  parseGswCsv,
  parseH10HistPage,
  readH10Zip,
  spliceEur,
  toUsdPerUnit,
} from "./fed.ts";

const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "fixtures", "v2", "fed");
const fixture = (name: string) => readFileSync(path.join(FIX, name));

/** A zip of stored (uncompressed) entries, enough for macro-common's unzip. */
function storedZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const h10Zip = () => storedZip({ "H10_H10.xsd": Buffer.from("<xsd/>"), "H10_data.xml": fixture("H10_data.xml") });
const demPages = () => DEM_SPECS.map((s) => fixture(s.name).toString("latin1"));

function sandboxCache(files: Record<string, Buffer>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "v2fed-"));
  mkdirSync(path.join(dir, "fed"), { recursive: true });
  for (const [name, buf] of Object.entries(files)) writeFileSync(path.join(dir, "fed", name), buf);
  return dir;
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

test("lastWeekday steps back over weekends; lastCompleteMonth drops a month still in progress", () => {
  assert.equal(lastWeekday("1971-01"), "1971-01-29"); // the 31st was a Sunday
  assert.equal(lastWeekday("2000-02"), "2000-02-29"); // leap year, a Tuesday
  assert.equal(lastWeekday("2026-11"), "2026-11-30");
  assert.equal(lastCompleteMonth("2026-12-18"), "2026-11");
  assert.equal(lastCompleteMonth("2026-11-30"), "2026-11");
  assert.equal(lastCompleteMonth("1999-01-29"), "1999-01");
  assert.equal(lastCompleteMonth("1999-01-28"), "1998-12");
});

test("lastInMonth keeps each month's last finite positive observation, in any input order", () => {
  const m = lastInMonth([
    ["1990-01-31", 2],
    ["1990-01-02", 1],
    ["1990-02-27", 3],
    ["1990-02-28", NaN],
    ["1990-03-30", 0],
  ]);
  assert.deepEqual([...m.entries()], [
    ["1990-01", { date: "1990-01-31", value: 2 }],
    ["1990-02", { date: "1990-02-27", value: 3 }],
  ]);
});

// ---------------------------------------------------------------------------
// H.10
// ---------------------------------------------------------------------------

test("quote direction comes from the series name; every rate is normalised to USD per unit", () => {
  assert.equal(h10Quote("RXI$US_N.B.EU"), "usd-per-unit");
  assert.equal(h10Quote("RXI_N.B.JA"), "units-per-usd");
  assert.throws(() => h10Quote("JRXWTFB_N.B"), /not an H.10 exchange-rate series/);
  assert.equal(toUsdPerUnit(1.25, "usd-per-unit"), 1.25);
  assert.equal(toUsdPerUnit(250, "units-per-usd"), 0.004);
  for (const c of FX_CURRENCIES) assert.match(H10_DAILY[c], /^RXI(\$US)?_N\.B\.[A-Z]{2}$/);
  for (const c of ["AUD", "EUR", "GBP", "NZD"] as const) assert.equal(h10Quote(H10_DAILY[c]), "usd-per-unit");
  for (const c of ["CAD", "CHF", "DKK", "JPY", "NOK", "SEK"] as const) assert.equal(h10Quote(H10_DAILY[c]), "units-per-usd");
});

test("readH10Zip reads the daily series out of the zip, drops ND, and ignores the monthly series of the same currency", async () => {
  const s = await readH10Zip(h10Zip(), ["RXI$US_N.B.AL", "RXI_N.B.JA", "RXI$US_N.B.EU"]);
  assert.equal(s.get("RXI$US_N.B.AL")!.length, 9);
  assert.deepEqual(s.get("RXI$US_N.B.AL")![0], ["1971-01-04", 0.5]);
  assert.equal(s.get("RXI_N.B.JA")!.length, 8);
  assert.ok(!s.get("RXI_N.B.JA")!.some(([d]) => d === "1971-02-26"));
  assert.equal(s.get("RXI$US_N.B.EU")![0][0], "1999-01-04");
  // chunk boundaries anywhere give the same result
  const small = await readH10Zip(h10Zip(), ["RXI$US_N.B.AL", "RXI_N.B.JA", "RXI$US_N.B.EU"], 37);
  assert.deepEqual([...small.entries()], [...s.entries()]);
  await assert.rejects(readH10Zip(h10Zip(), ["RXI_N.B.XX"]), /lacks RXI_N.B.XX/);
  await assert.rejects(readH10Zip(h10Zip(), ["RXI$US_N.M.AL"]), /frequency 129/);
});

test("parseH10HistPage reads the historical table's title and dated rows, two-digit years and ND included", () => {
  const p = parseH10HistPage(fixture("h10-hist-dat89_ge.htm").toString("latin1"));
  assert.equal(p.title, "GERMANY -- SPOT EXCHANGE RATE, DM/US$");
  assert.deepEqual(p.obs, [
    ["1971-01-04", 2],
    ["1971-01-29", 2.5],
    ["1971-02-25", 4],
  ]);
  const q = parseH10HistPage(fixture("h10-hist-dat96_ge.htm").toString("latin1"));
  assert.deepEqual(q.obs.map(([d]) => d), ["1998-11-30", "1998-12-30", "1998-12-31"]);
  const row = (d: string, v: string) => `<tr><th>&nbsp;${d}&nbsp;</th><td>&nbsp;${v}&nbsp;</td></tr>`;
  assert.deepEqual(parseH10HistPage(row("1-Jan-01", "1.5") + row("31-Dec-99", "2")).obs, [
    ["1999-12-31", 2],
    ["2001-01-01", 1.5],
  ]);
  assert.throws(() => parseH10HistPage(row("1-Jan-01", "1.5") + row("1-Jan-01", "1.6")), /twice/);
});

test("spliceEur: DEM × 1.95583 before 1999-01, the euro rate from 1999-01, nothing else", () => {
  const dem = new Map([
    ["1998-11", 0.5],
    ["1998-12", 0.625],
    ["1999-01", 0.6], // a stray DEM value after the euro's start is ignored
  ]);
  const eur = new Map([
    ["1998-12", 9], // a stray euro value before 1999-01 is ignored
    ["1999-01", 1.18],
    ["1999-02", 1.12],
  ]);
  const s = spliceEur(eur, dem);
  assert.deepEqual([...s.entries()].sort(), [
    ["1998-11", 0.5 * DEM_PER_EUR],
    ["1998-12", 0.625 * DEM_PER_EUR],
    ["1999-01", 1.18],
    ["1999-02", 1.12],
  ]);
  assert.equal(DEM_PER_EUR, 1.95583);
});

test("fxMonthEndFrom: month-end spot in USD per unit from 1971-01 to the last complete month, EUR spliced from DEM", async () => {
  const fx = await fxMonthEndFrom(h10Zip(), demPages());
  assert.equal(fx.months[0], FX_START);
  assert.equal(fx.months[fx.months.length - 1], "1999-02"); // the fixture's last date, 1999-03-12, leaves March incomplete
  assert.equal(fx.months.length, 338);
  const k = (m: string) => fx.months.indexOf(m);
  // USD-per-unit series pass through; units-per-USD series are inverted
  assert.equal(fx.spot.AUD[k("1971-01")], 1.0);
  assert.equal(fx.asOf.AUD[k("1971-01")], "1971-01-29");
  assert.equal(fx.spot.JPY[k("1971-01")], 1 / 500);
  // the last available business day: JPY has ND on 1971-02-26, so its February month-end is the 25th
  assert.equal(fx.asOf.JPY[k("1971-02")], "1971-02-25");
  assert.equal(fx.spot.JPY[k("1971-02")], 1 / 400);
  assert.equal(fx.asOf.CHF[k("1971-02")], "1971-02-26");
  assert.equal(fx.spot.CHF[k("1971-02")], 1 / 1.6);
  // months without observations are NaN
  assert.ok(Number.isNaN(fx.spot.GBP[k("1985-06")]));
  assert.equal(fx.asOf.GBP[k("1985-06")], "");
  // EUR: DEM (DM per USD on the page) × 1.95583 before 1999-01
  assert.equal(fx.spot.EUR[k("1971-01")], (1 / 2.5) * DEM_PER_EUR);
  assert.equal(fx.asOf.EUR[k("1971-01")], "1971-01-29");
  assert.equal(fx.spot.EUR[k("1971-02")], (1 / 4) * DEM_PER_EUR);
  assert.equal(fx.spot.EUR[k("1998-11")], (1 / 2) * DEM_PER_EUR);
  assert.equal(fx.spot.EUR[k("1998-12")], (1 / 1.6) * DEM_PER_EUR);
  assert.equal(fx.asOf.EUR[k("1998-12")], "1998-12-31");
  // and the euro series itself from 1999-01
  assert.equal(fx.spot.EUR[k("1999-01")], 4.8);
  assert.equal(fx.asOf.EUR[k("1999-01")], "1999-01-29");
  assert.equal(fx.spot.EUR[k("1999-02")], 3.0);
  for (const c of FX_CURRENCIES) assert.equal(fx.spot[c].length, fx.months.length);
  assert.ok(fx.sources.every((s) => s.licence === "Federal Reserve Board: public domain"));
});

test("fxMonthEndFrom refuses a German mark page with another title", async () => {
  const wrong = demPages().map((p) => p.replaceAll("GERMANY -- SPOT EXCHANGE RATE, DM/US$", "FRANCE -- SPOT EXCHANGE RATE, FF/US$"));
  await assert.rejects(fxMonthEndFrom(h10Zip(), wrong), /unexpected title/);
});

test("fxMonthEnd reads only the cache: it fails without the files and matches fxMonthEndFrom with them", async () => {
  await assert.rejects(fxMonthEnd({ cacheDir: sandboxCache({}) }), /not in .*run node --experimental-strip-types scripts\/v2\/sources\/fed\.ts/);
  const files: Record<string, Buffer> = { [H10_SPEC.name]: h10Zip() };
  for (const s of DEM_SPECS) files[s.name] = fixture(s.name);
  const fx = await fxMonthEnd({ cacheDir: sandboxCache(files) });
  const direct = await fxMonthEndFrom(h10Zip(), demPages());
  assert.deepEqual(fx.months, direct.months);
  for (const c of FX_CURRENCIES) assert.deepEqual([...fx.spot[c]], [...direct.spot[c]]);
});

// ---------------------------------------------------------------------------
// GSW
// ---------------------------------------------------------------------------

test("parseGswCsv skips the notes and unpublished days, reads Nelson-Siegel days as beta3 = 0, and records coverage", () => {
  const { days, latest } = parseGswCsv(fixture("feds200628.csv").toString("utf8"));
  assert.equal(latest, "2000-03-10");
  assert.deepEqual(
    days.map((d) => d.date),
    ["1961-06-14", "1961-06-30", "1961-07-31", "1961-09-29", "1999-12-30", "1999-12-31", "2000-01-31", "2000-02-29", "2000-03-10"],
  );
  const ns = days[0];
  assert.deepEqual(ns.params, { beta0: 5, beta1: 0, beta2: 0, beta3: 0, tau1: 1.5, tau2: NaN });
  assert.equal(ns.maxMaturity, 7);
  assert.deepEqual(ns.sveny, [5, 5, 5, 5, 5, 5, 5]);
  const sv = days[4];
  assert.deepEqual(sv.params, { beta0: 6, beta1: 0, beta2: 2, beta3: -2, tau1: 3, tau2: 3 });
  assert.equal(sv.maxMaturity, 30);
  assert.equal(days[5].maxMaturity, 0); // parameters but no published yields
});

test("parseGswCsv rejects a nonzero BETA3 without a valid TAU2 and a missing column", () => {
  const head = `Date,BETA0,BETA1,BETA2,BETA3,${Array.from({ length: 30 }, (_, k) => `SVENY${String(k + 1).padStart(2, "0")}`).join(",")},TAU1,TAU2`;
  const row = (b3: string, t2: string) => `1990-01-31,5,0,0,${b3},${Array(30).fill("5").join(",")},1.5,${t2}`;
  assert.throws(() => parseGswCsv(`${head}\n${row("1", "-999.99")}\n`), /BETA3 1 without a valid TAU2/);
  assert.equal(parseGswCsv(`${head}\n${row("0", "-999.99")}\n`).days.length, 1);
  assert.throws(() => parseGswCsv(head.replace(",TAU2", "") + "\n"), /no TAU2 column/);
  assert.throws(() => parseGswCsv("a,b\n1,2\n"), /no Date header/);
});

test("gswMonthEnd takes each month's last published day, leaves empty months null and drops the month in progress", () => {
  const me = gswMonthEnd(parseGswCsv(fixture("feds200628.csv").toString("utf8")));
  assert.equal(me.months[0], "1961-06");
  assert.equal(me.months[me.months.length - 1], "2000-02");
  assert.equal(me.months.length, me.days.length);
  const day = (m: string) => me.days[me.months.indexOf(m)];
  assert.equal(day("1961-06")!.date, "1961-06-30");
  assert.equal(day("1961-07")!.date, "1961-07-31"); // the NA holiday row of 1961-07-04 is not a curve
  assert.equal(day("1961-08"), null);
  assert.equal(day("1999-12")!.date, "1999-12-30"); // 1999-12-31 has parameters but no published yields
  assert.equal(day("1985-06"), null);
});

test("loadGswMonthEnd reads only the cache", () => {
  assert.throws(() => loadGswMonthEnd({ cacheDir: sandboxCache({}) }), /feds200628\.csv is not in/);
  const me = loadGswMonthEnd({ cacheDir: sandboxCache({ [GSW_SPEC.name]: fixture("feds200628.csv") }) });
  assert.equal(me.months.length, 465);
});
