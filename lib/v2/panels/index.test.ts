// Synthetic tests of the panel assembly (lib/v2/panels/index.ts): P3 and P4
// arithmetic, calendars, the US short-rate splice, the explore-mode loader's
// window cut and checks, the holdout record check and the manifest lookup. No
// real data is read.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../regime/months.ts";
import { isHeldOut, TIME_HOLDOUT_BEFORE } from "../quarantine.ts";
import type { Panel } from "../types.ts";
import {
  annualEffective,
  annuityFactor,
  assertExplorePanel,
  bondExcessReturn,
  buildBondPanelFrom,
  buildFxPanelFrom,
  CH_SHORT_NOTE,
  checkHoldoutRecord,
  EXPLORATION_FROM,
  explorePanel,
  finiteCalendar,
  FX_COUNTRY,
  fxExcessReturn,
  manifestHashes,
  onCalendar,
  P3_BASIS,
  P4_BASIS,
  P4_CONVENTIONS,
  P4_LABELS,
  recordA17Holdouts,
  p4Yield,
  parBondReturn,
  shortSource,
  spliceLine,
  splicesText,
  staleTerms,
  US_SHORT_SOURCES,
  usShortRate,
} from "./index.ts";
import { FX_CURRENCIES, type FxCurrency } from "../../../scripts/v2/sources/fed.ts";
import { P4_COUNTRIES, type Compounding, type Country, type SpliceGap } from "../../../scripts/v2/sources/rates.ts";

const close = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("FX excess return: spot change times the deposit-rate ratio", () => {
  close(fxExcessReturn(1, 1, 0.05, 0.05), 0);
  close(fxExcessReturn(1, 1.01, 0, 0), 0.01);
  close(fxExcessReturn(2, 2, 0.06, 0.03), (1 + 0.06 / 12) / (1 + 0.03 / 12) - 1);
  close(fxExcessReturn(0.8, 0.88, 0.12, 0), 0.1 * 1.01 + 0.01);
  assert.ok(Number.isNaN(fxExcessReturn(0, 1, 0, 0)));
  assert.ok(Number.isNaN(fxExcessReturn(1, NaN, 0, 0)));
  assert.ok(Number.isNaN(fxExcessReturn(1, 1, NaN, 0)));
});

test("par bond return: y/12 when the yield does not move, convex in the yield change", () => {
  for (const y of [0.05, 0.01, 0.0, -0.005, 0.15]) close(parBondReturn(y, y), y / 12, 1e-12);
  close(annuityFactor(0, 9.5), 9.5);
  close(annuityFactor(1e-9, 9.5), 9.5, 1e-6);
  close(annuityFactor(0.05, 2), 1 / 1.05 + 1 / 1.05 ** 2, 1e-12);
  assert.ok(Number.isNaN(annuityFactor(-1, 5)));
  // Rising yields lose, falling yields gain, roughly duration x change, with positive convexity.
  const y = 0.05;
  const up = parBondReturn(y, y + 0.01);
  const down = parBondReturn(y, y - 0.01);
  assert.ok(up < y / 12 && down > y / 12);
  assert.ok(up + down > (2 * y) / 12);
  const dur = (down - up) / 0.02; // modified duration of a 10y par bond at 5%, about 7.7
  assert.ok(dur > 7 && dur < 8.2, `duration ${dur}`);
  close(bondExcessReturn(y, y, 0.03), y / 12 - 0.03 / 12);
});

test("onCalendar and finiteCalendar align series on months", () => {
  const months = monthRange("2000-01", "2000-06");
  const v = onCalendar(months, { months: monthRange("2000-03", "2000-08"), values: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual([...v], [NaN, NaN, 1, 2, 3, 4]);
  const w = onCalendar(months, { months: monthRange("1999-11", "2000-02"), values: [9, 8, 7, 6] });
  assert.deepEqual([...w], [7, 6, NaN, NaN, NaN, NaN]);
  assert.deepEqual(
    finiteCalendar([
      { months: monthRange("2000-01", "2000-04"), values: [NaN, 1, 2, NaN] },
      { months: monthRange("2000-03", "2000-07"), values: [1, NaN, NaN, 3, NaN] },
    ]),
    monthRange("2000-02", "2000-06"),
  );
  assert.deepEqual(finiteCalendar([{ months: ["2000-01"], values: [NaN] }]), []);
});

test("the US 3-month rate is the OECD's, with GSW filling the months it lacks", () => {
  const oecd = { months: monthRange("2020-01", "2020-06"), rate: Float64Array.from([0.01, 0.01, 0.01, NaN, 0.002, 0.002]) };
  const gsw = { months: monthRange("2019-12", "2020-07"), y3m: Float64Array.from([0.02, 0.5, 0.5, 0.5, 0.001, 0.5, 0.5, 0.003]) };
  const us = usShortRate(oecd, gsw);
  assert.deepEqual(us.months, monthRange("2019-12", "2020-07"));
  assert.deepEqual([...us.rate], [0.02, 0.01, 0.01, 0.01, 0.001, 0.002, 0.002, 0.003]);
  assert.deepEqual(
    us.segments.map((s) => [s.from, s.to, s.source.startsWith("OECD") ? "oecd" : "gsw"]),
    [
      ["2019-12", "2019-12", "gsw"],
      ["2020-01", "2020-03", "oecd"],
      ["2020-04", "2020-04", "gsw"],
      ["2020-05", "2020-06", "oecd"],
      ["2020-07", "2020-07", "gsw"],
    ],
  );
  // the splice is measured on every month both publish (2020-01..03, 05, 06), in percentage points
  assert.equal(us.splices.length, 1);
  const g = us.splices[0];
  assert.deepEqual([g.before, g.after, g.at, g.switches, g.overlap, g.overlapFrom, g.overlapTo], [US_SHORT_SOURCES.gsw, US_SHORT_SOURCES.oecd, "2020-01", 4, 5, "2020-01", "2020-06"]);
  close(g.meanDiff, ((0.5 - 0.01) * 3 + (0.5 - 0.002) * 2) * 20, 1e-9);
  close(g.maxAbsDiff, 49.8, 1e-9);
  // GSW fills nothing: one source, no splice (a month neither has is a gap, not a switch)
  const alone = usShortRate(oecd, { months: oecd.months, y3m: Float64Array.from(oecd.months, () => NaN) });
  assert.deepEqual(alone.segments.map((s) => s.source), [US_SHORT_SOURCES.oecd, US_SHORT_SOURCES.oecd]);
  assert.deepEqual(alone.splices, []);
});

test("splice lines in the basis text name the switch, the sources and the measured gap in percentage points (amendment A8)", () => {
  const g: SpliceGap = { before: "BoE IUMAAJNB (3-month Treasury bill)", after: "OECD IR3TIB GBR", at: "1986-01", switches: 1, overlap: 120, overlapFrom: "1976-01", overlapTo: "1985-12", meanDiff: -0.123, meanAbsDiff: 0.2, maxAbsDiff: 1.456 };
  assert.equal(spliceLine("GB", g), "GB 1986-01: BoE IUMAAJNB → OECD IR3TIB GBR, 120 months in common 1976-01..1985-12: mean Δ -0.12, mean |Δ| 0.20, max |Δ| 1.46 pp");
  assert.equal(
    spliceLine("CH", { ...g, switches: 2, overlap: 0, overlapFrom: null, overlapTo: null, meanDiff: NaN, meanAbsDiff: NaN, maxAbsDiff: NaN }),
    "CH 1986-01: BoE IUMAAJNB → OECD IR3TIB GBR (2 switches), no month in common to measure",
  );
  assert.equal(splicesText([{ label: "US", splices: [] }]), "3-month rate splices: none.");
  assert.equal(shortSource("OECD IR3TIB (3-month rate, monthly average) GBR"), "OECD IR3TIB GBR");
  assert.equal(shortSource("BoE IUMAAJNB (3-month Treasury bill discount rate, as a money-market yield d/(1 − 91d/365))"), "BoE IUMAAJNB");
  const text = splicesText([
    { label: "US", splices: [] },
    { label: "GB", splices: [g, { ...g, at: "2026-03", meanDiff: 0.05 }] },
  ]);
  assert.match(text, /from 1964-01\): GB 1986-01: .*; GB 2026-03: .*mean Δ \+0\.05/);
});

test("P4 is US, DE, GB, JP, AU and CH: Canada left (amendment A6); the US yield is GSW's par yield (A7)", () => {
  assert.deepEqual([...P4_COUNTRIES], ["US", "DE", "GB", "JP", "AU", "CH"]);
  assert.deepEqual(Object.keys(P4_LABELS).sort(), [...P4_COUNTRIES].sort());
  assert.match(P4_BASIS, /SVENPY10/);
  assert.doesNotMatch(P4_BASIS, /zero \(continuously compounded\)|BoC|none converted/);
  assert.match(P3_BASIS, /money-market yield/);
});

test("A13: the P4 basis lists every member's yield convention; only GB's continuously compounded zero is converted, to expm1(y)", () => {
  assert.deepEqual(Object.keys(P4_CONVENTIONS).sort(), [...P4_COUNTRIES].sort());
  for (const c of P4_COUNTRIES) assert.ok(P4_BASIS.includes(P4_CONVENTIONS[c]), c);
  assert.match(P4_CONVENTIONS.US, /SVENPY10, coupon-equivalent \(semiannual compounding/);
  assert.match(P4_CONVENTIONS.DE, /par yield .*annual coupons, as published/);
  assert.match(P4_CONVENTIONS.GB, /IUMMNZC, continuously compounded .*converted to an annual-effective yield expm1\(y\)/);
  assert.match(P4_CONVENTIONS.CH, /spot \(zero-coupon\) rate, as published \(the SNB pages checked do not state its compounding\)/);
  for (const c of ["JP", "AU"]) assert.match(P4_CONVENTIONS[c], /as published \(its compounding is not recorded here\)/);
  assert.match(P4_BASIS, /amendment A13\): GB's yield, continuously compounded, is converted to an annual-effective yield, expm1\(y\), before the par-bond return and the carry and yield inputs; every other member's yield enters as published/);
  assert.match(P4_BASIS, /Treating the zero-coupon yields \(GB, CH\) as par yields is an approximation/);
  // Exact values: e^0.05 − 1 = 0.0512710963760240…, decimal in and out.
  assert.equal(annualEffective(0.05), 0.05127109637602404);
  close(annualEffective(0.05), 0.0512710963760240397, 1e-17);
  assert.equal(annualEffective(0), 0);
  close(annualEffective(-0.002), -0.001998001332666933, 1e-18);
  assert.equal(p4Yield(0.05, "continuous"), annualEffective(0.05));
  for (const c of ["annual", "semiannual", "unknown", undefined] as const) assert.equal(p4Yield(0.05, c), 0.05, String(c));
});

test("A14, A32: the P3 and P4 basis say CH's 3-month rate starts in 1992-01 with the SNB's EG3M, then the OECD rate, which is CHF LIBOR to March 2022, and that the SNB's CHF LIBOR column is not read", () => {
  assert.match(CH_SHORT_NOTE, /starts in 1992-01 with the SNB's 3-month Swiss government money-market rate \(EG3M\), then the OECD rate, which is 3-month CHF LIBOR to March 2022 and SAR3M from March 2022; the SNB's own CHF LIBOR column is not read \(amendments A14, A32\)/);
  assert.ok(P3_BASIS.includes(`${CH_SHORT_NOTE}, so CHF starts in 1992`));
  assert.ok(P4_BASIS.includes(`${CH_SHORT_NOTE}, so CH's returns and carry start in 1992`));
  for (const b of [P3_BASIS, P4_BASIS]) assert.doesNotMatch(b.replace(CH_SHORT_NOTE, ""), /LIBOR|3M0/);
});

test("A13: P4 converts a continuously compounded yield before the par-bond return, the carry and the yield input", () => {
  const m = monthRange("1990-01", "1990-03");
  const long = new Map<Country, { months: string[]; y10: Float64Array; averageOnly: boolean; compounding?: Compounding }>([
    ["GB", { months: m, y10: Float64Array.from([0.05, 0.05, 0.06]), averageOnly: false, compounding: "continuous" }],
    ["DE", { months: m, y10: Float64Array.from([0.05, 0.05, 0.06]), averageOnly: false, compounding: "annual" }],
  ]);
  const short = new Map<Country, { months: string[]; rate: Float64Array }>([
    ["GB", { months: m, rate: Float64Array.from(m, () => 0) }],
    ["DE", { months: m, rate: Float64Array.from(m, () => 0) }],
  ]);
  const p = buildBondPanelFrom(long, short, [], ["GB", "DE"]);
  const [gb, de] = p.members;
  // A flat 5% continuously compounded yield earns its annual-effective yield over 12: (e^0.05 − 1)/12 = 0.00427259136466867.
  close(gb.excess[1], 0.0042725913646686699, 1e-15);
  close(de.excess[1], 0.05 / 12, 1e-15);
  close(gb.excess[2], parBondReturn(Math.expm1(0.05), Math.expm1(0.06)), 1e-17);
  close(de.excess[2], parBondReturn(0.05, 0.06), 1e-17);
  close(gb.inputs.yield[2], Math.expm1(0.06), 0);
  close(gb.inputs.carry[0], Math.expm1(0.05), 0);
  close(de.inputs.yield[2], 0.06, 0);
});

function fxFixture(T = 6) {
  const months = monthRange("1971-01", `1971-${String(T).padStart(2, "0")}`);
  const spot = {} as Record<FxCurrency, Float64Array>;
  FX_CURRENCIES.forEach((c, j) => (spot[c] = Float64Array.from(months, (_, k) => 1 + 0.01 * j + 0.001 * k)));
  const short = new Map<Country, { months: string[]; rate: Float64Array }>();
  for (const c of FX_CURRENCIES) short.set(FX_COUNTRY[c], { months, rate: Float64Array.from(months, () => 0.06) });
  // CH starts two months late: CHF has no return or carry before it.
  short.set("CH", { months: months.slice(2), rate: Float64Array.from(months.slice(2), () => 0.01) });
  const us = { months, rate: Float64Array.from(months, (_, k) => 0.03 + 0.01 * k) };
  return { months, spot, short, us };
}

test("P3: excess uses the rates known at t − 1, carry the rates at t", () => {
  const f = fxFixture();
  const p = buildFxPanelFrom({ months: f.months, spot: f.spot }, f.short, f.us, []);
  assert.equal(p.id, "P3");
  assert.deepEqual(
    p.members.map((m) => m.id),
    [...FX_CURRENCIES],
  );
  const aud = p.members.find((m) => m.id === "AUD")!;
  assert.ok(Number.isNaN(aud.excess[0]));
  for (let k = 1; k < f.months.length; k++) close(aud.excess[k], fxExcessReturn(f.spot.AUD[k - 1], f.spot.AUD[k], 0.06, f.us.rate[k - 1]));
  for (let k = 0; k < f.months.length; k++) close(aud.inputs.carry[k], 0.06 - f.us.rate[k]);
  const chf = p.members.find((m) => m.id === "CHF")!;
  assert.ok(Number.isNaN(chf.excess[1]) && Number.isNaN(chf.excess[2]) && Number.isNaN(chf.inputs.carry[1]));
  close(chf.excess[3], fxExcessReturn(f.spot.CHF[2], f.spot.CHF[3], 0.01, f.us.rate[2]));
  close(chf.inputs.carry[2], 0.01 - f.us.rate[2]);
  // Changing a rate at t changes carry at t and the return of t + 1 only.
  const f2 = fxFixture();
  f2.us.rate[3] = 0.2;
  const q = buildFxPanelFrom({ months: f2.months, spot: f2.spot }, f2.short, f2.us, []);
  const a2 = q.members.find((m) => m.id === "AUD")!;
  for (let k = 0; k < f.months.length; k++) {
    if (k === 4) assert.notEqual(a2.excess[k], aud.excess[k]);
    else assert.ok(Object.is(a2.excess[k], aud.excess[k]), `excess ${k}`);
    if (k === 3) assert.notEqual(a2.inputs.carry[k], aud.inputs.carry[k]);
    else assert.ok(Object.is(a2.inputs.carry[k], aud.inputs.carry[k]), `carry ${k}`);
  }
});

test("P3 refuses a missing funding rate or a spot off the calendar", () => {
  const f = fxFixture();
  const short = new Map(f.short);
  short.delete("NO");
  assert.throws(() => buildFxPanelFrom({ months: f.months, spot: f.spot }, short, f.us, []), /NO/);
  const spot = { ...f.spot, SEK: new Float64Array(2) };
  assert.throws(() => buildFxPanelFrom({ months: f.months, spot }, f.short, f.us, []), /SEK/);
});

test("P4: average-only countries are left out; calendar, returns and carry", () => {
  const mA = monthRange("1990-01", "1990-06");
  const mB = monthRange("1990-03", "1990-09");
  const long = new Map<Country, { months: string[]; y10: Float64Array; averageOnly: boolean }>([
    ["US", { months: mA, y10: Float64Array.from([0.05, 0.051, 0.05, 0.049, 0.05, 0.05]), averageOnly: false }],
    ["DE", { months: mB, y10: Float64Array.from(mB, (_, k) => 0.04 + 0.001 * k), averageOnly: false }],
    ["NZ", { months: mA, y10: Float64Array.from(mA, () => 0.07), averageOnly: true }],
  ]);
  const short = new Map<Country, { months: string[]; rate: Float64Array }>([
    ["US", { months: mA, rate: Float64Array.from(mA, () => 0.03) }],
    ["DE", { months: monthRange("1990-01", "1990-12"), rate: Float64Array.from({ length: 12 }, (_, k) => 0.02 + 0.001 * k) }],
    ["NZ", { months: mA, rate: Float64Array.from(mA, () => 0.05) }],
  ]);
  const p = buildBondPanelFrom(long, short, [], ["US", "DE", "NZ"]);
  assert.deepEqual(
    p.members.map((m) => m.id),
    ["US", "DE"],
  );
  assert.deepEqual(p.months, monthRange("1990-01", "1990-09"));
  const us = p.members[0];
  const de = p.members[1];
  close(us.excess[1], bondExcessReturn(0.05, 0.051, 0.03));
  assert.ok(Number.isNaN(us.excess[6]) && Number.isNaN(us.excess[0]));
  close(us.inputs.carry[2], 0.05 - 0.03);
  close(us.inputs.yield[1], 0.051);
  // DE: first return 1990-04 (yields from 1990-03); short rate of 1990-03 funds it.
  assert.ok(Number.isNaN(de.excess[2]));
  close(de.excess[3], bondExcessReturn(0.04, 0.041, 0.022));
  close(de.inputs.carry[8], 0.046 - 0.028);
  assert.throws(() => buildBondPanelFrom(long, short, [], ["US", "CA"]), /CA/);
});

function panelOf(id: Panel["id"], ids: string[], start: string, n: number): Panel {
  const months = monthRange(start, monthRange(start, "2100-01")[n - 1]);
  return {
    id,
    label: id,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m, j) => ({ id: m, label: m, excess: Float64Array.from(months, (_, k) => 0.001 * (k + j)), inputs: { carry: Float64Array.from(months, () => 0.01) } })),
  };
}

test("explore mode: held-out members dropped, nothing readable before the time holdout or the window", () => {
  const p3 = explorePanel(panelOf("P3", [...FX_CURRENCIES], "1971-01", 60));
  assert.equal(p3.mode, "explore");
  assert.equal(p3.explorationFrom, EXPLORATION_FROM.P3);
  assert.deepEqual(p3.heldOut.sort(), ["CAD", "DKK", "EUR", "JPY", "SEK"]);
  const k = p3.months.indexOf("1972-01");
  for (const m of p3.members) {
    assert.ok(!isHeldOut("P3", m.id));
    for (const v of [m.excess, m.inputs.carry]) {
      for (let j = 0; j < k; j++) assert.ok(Number.isNaN(v[j]));
      assert.ok(Number.isFinite(v[k]));
    }
  }
  assertExplorePanel(p3);

  const p6 = explorePanel(panelOf("P6", ["energy", "agriculture"], "1960-02", 120));
  assert.equal(p6.explorationFrom, "1965-01");
  assert.ok(Number.isNaN(p6.members[0].excess[p6.months.indexOf("1964-12")]));
  assert.ok(Number.isFinite(p6.members[0].excess[p6.months.indexOf("1965-01")]));

  const p4 = explorePanel(panelOf("P4", ["US", "DE"], "1960-01", 120));
  assert.equal(p4.explorationFrom, TIME_HOLDOUT_BEFORE);
  const late = explorePanel(panelOf("P4", ["US"], "1990-01", 12));
  assert.equal(late.explorationFrom, "1990-01");
  assert.ok(late.members[0].excess.every(Number.isFinite));

  // A panel that skipped the window cut is refused.
  const raw = { ...p6, members: panelOf("P6", ["energy"], "1960-02", 120).members };
  assert.throws(() => assertExplorePanel(raw), /before 1965-01/);
  assert.throws(() => assertExplorePanel({ ...p3, members: [...p3.members, { id: "CAD", label: "x", excess: new Float64Array(60).fill(NaN), inputs: {} }] }), /held-out member CAD/);
});

test("the holdout record must agree with the rule and the loaded members", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-panels-"));
  const file = path.join(dir, "holdout.json");
  const p3 = explorePanel(panelOf("P3", [...FX_CURRENCIES], "1971-01", 60));
  const good = { panels: { P3: { heldOut: ["CAD", "DKK", "EUR", "JPY", "SEK"], explore: ["AUD", "CHF", "GBP", "NOK", "NZD"] } } };
  writeFileSync(file, JSON.stringify(good));
  assert.match(checkHoldoutRecord({ P3: p3 }, file)[0], /P3: 5 explore, 5 held out/);
  writeFileSync(file, JSON.stringify({ panels: { P3: { heldOut: ["CAD", "DKK", "EUR", "JPY"], explore: ["AUD", "CHF", "GBP", "NOK", "NZD", "SEK"] } } }));
  assert.throws(() => checkHoldoutRecord({ P3: p3 }, file), /SEK/);
  writeFileSync(file, JSON.stringify({ panels: {} }));
  assert.throws(() => checkHoldoutRecord({ P3: p3 }, file), /not recorded/);
  writeFileSync(file, JSON.stringify({ panels: { P3: { heldOut: good.panels.P3.heldOut, explore: ["AUD", "CHF", "GBP", "NOK"] } } }));
  assert.throws(() => checkHoldoutRecord({ P3: p3 }, file), /explore list/);
});

test("A17: the new panels' memberships are recorded once by the rule, P11 under P1's key, and never edited", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-panels-"));
  const file = path.join(dir, "holdout.json");
  const stage0 = { about: "kept", panels: { P1: { heldOut: ["uk"], explore: ["japan"] } } };
  writeFileSync(file, JSON.stringify(stage0));
  const ids = (xs: string[]) => ({ members: xs.map((id) => ({ id })) }) as unknown as Pick<Panel, "members">;
  const p8 = ["gold", "copper", "maize", "coffee", "crude_oil", "urea"];
  const p11 = ["austria", "japan", "uk", "italy"];
  const lines = recordA17Holdouts({ P8: ids(p8), P11: ids(p11) }, file);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^P8: \d+ explore, \d+ held out \(recorded now\)$/);
  const rec = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(rec.about, "kept");
  assert.deepEqual(Object.keys(rec.panels), ["P1", "P11", "P8"]);
  assert.deepEqual(rec.panels.P1, stage0.panels.P1, "the Stage 0 entries are untouched");
  assert.deepEqual(rec.panels.P8.heldOut, p8.filter((m) => isHeldOut("P8", m)).sort());
  assert.deepEqual(rec.panels.P11.heldOut, p11.filter((m) => isHeldOut("P1", m)).sort(), "P11 holds out what P1 holds out");
  const again = recordA17Holdouts({ P8: ids(p8), P11: ids(p11) }, file);
  assert.match(again[0], /already recorded, agrees/);
  assert.throws(() => recordA17Holdouts({ P8: ids([...p8, "tin"]) }, file), /already recorded with a different membership/);
  assert.deepEqual(recordA17Holdouts({ P1: ids(["x"]) } as never, file), [], "only the A17 panels are recorded here");
});

test("manifest hashes: the cached bytes must be a recorded version", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-panels-"));
  const cacheDir = path.join(dir, "cache");
  mkdirSync(path.join(cacheDir, "src"), { recursive: true });
  const bytes = Buffer.from("synthetic,file\n1,2\n");
  writeFileSync(path.join(cacheDir, "src", "a.csv"), bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const manifestFile = path.join(dir, "manifest.json");
  const entry = { source: "src", name: "a.csv", url: "https://example.org/a.csv", licence: "test", sha256: sha, bytes: bytes.length, retrievedAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z" };
  writeFileSync(manifestFile, JSON.stringify({ about: "t", entries: [{ ...entry, sha256: "0".repeat(64) }, entry] }));
  const panels = [{ sources: [{ name: "src/a.csv", url: "", licence: "" }] }, { sources: [{ name: "src/a.csv", url: "", licence: "" }] }];
  const h = manifestHashes(panels, { cacheDir, manifestFile });
  assert.equal(h.length, 1);
  assert.equal(h[0].sha256, sha);
  assert.equal(h[0].retrievedAt, entry.retrievedAt);
  writeFileSync(manifestFile, JSON.stringify({ about: "t", entries: [{ ...entry, sha256: "1".repeat(64) }] }));
  assert.throws(() => manifestHashes(panels, { cacheDir, manifestFile }), /not recorded/);
  assert.throws(() => manifestHashes([{ sources: [{ name: "src/b.csv", url: "", licence: "" }] }], { cacheDir, manifestFile }), /not cached/);
});

test("A11: the recorded terms are the newest entry for the cached bytes, and terms that differ from the code's are listed", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-panels-"));
  const cacheDir = path.join(dir, "cache");
  mkdirSync(path.join(cacheDir, "src"), { recursive: true });
  const bytes = Buffer.from("synthetic,file\n1,2\n");
  writeFileSync(path.join(cacheDir, "src", "a.csv"), bytes);
  writeFileSync(path.join(cacheDir, "src", "b.csv"), bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const manifestFile = path.join(dir, "manifest.json");
  const entry = { source: "src", name: "a.csv", url: "https://example.org/a.csv", licence: "OLD", sha256: sha, bytes: bytes.length, retrievedAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-01T00:00:00.000Z" };
  const b = { ...entry, name: "b.csv", licence: "B terms" };
  writeFileSync(manifestFile, JSON.stringify({ about: "t", entries: [entry, b] }));
  const src = (name: string, licence: string) => ({ name, url: "", licence });
  const panels = [
    { id: "P1" as const, sources: [src("src/a.csv", "NEW"), src("src/b.csv", "B terms")] },
    { id: "P2" as const, sources: [src("src/a.csv", "NEW")] },
  ];
  let used = manifestHashes(panels, { cacheDir, manifestFile });
  assert.deepEqual(staleTerms(panels, used), ['src/a.csv (P1, P2): the manifest records "OLD", the code states "NEW"']);
  // A refetch under the new terms appends an entry for the same bytes (fetchToCache); the newest one is the record.
  writeFileSync(manifestFile, JSON.stringify({ about: "t", entries: [entry, b, { ...entry, licence: "NEW", retrievedAt: "2026-02-01T00:00:00.000Z", lastSeenAt: "2026-02-01T00:00:00.000Z" }] }));
  used = manifestHashes(panels, { cacheDir, manifestFile });
  assert.deepEqual(
    used.map((u) => [u.key, u.licence, u.retrievedAt]),
    [
      ["src/a.csv", "NEW", "2026-02-01T00:00:00.000Z"],
      ["src/b.csv", "B terms", "2026-01-01T00:00:00.000Z"],
    ],
  );
  assert.deepEqual(staleTerms(panels, used), []);
});
