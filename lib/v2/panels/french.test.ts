// French panels from synthetic tables only (no real data).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../regime/months.ts";
import { isHeldOut, quarantine } from "../quarantine.ts";
import type { Month, Panel } from "../types.ts";
import {
  buildDaily,
  buildP1,
  buildP2,
  buildP7,
  buildP11,
  buildRf,
  checkPanel,
  frenchDecimal,
  memberShapes,
  P1_LABELS,
  P2_INDUSTRIES,
  p1Id,
  pickTable,
  withHoldout,
  type FrenchTable,
  type HoldoutRecord,
} from "./french.ts";

/** A monthly table from columns of values (percent as printed) starting at `start`. */
function monthly(title: string, start: Month, cols: Record<string, number[]>): FrenchTable {
  const names = Object.keys(cols);
  const n = cols[names[0]].length;
  return { title, columns: names, freq: "monthly", periods: monthRange(start, monthRange(start, "2100-12")[n - 1]), values: names.map((c) => Float64Array.from(cols[c])) };
}
const annual = (title: string, cols: string[]): FrenchTable => ({ title, columns: cols, freq: "annual", periods: ["2001"], values: cols.map(() => Float64Array.of(9)) });
const close = (a: number, b: number) => Math.abs(a - b) < 1e-12;
const SRC = [{ name: "french/test.zip", url: "https://example.invalid/test.zip", licence: "test" }];

const ff3 = [monthly("ff3 notes", "2000-01", { "Mkt-RF": [1, 2, 3, 4, 5, 6], SMB: [0, 0, 0, 0, 0, 0], HML: [0, 0, 0, 0, 0, 0], RF: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6] }), annual("Annual Factors", ["Mkt-RF", "RF"])];
const ff5 = [
  monthly("ff5 notes", "2000-03", { "Mkt-RF": [3.01, 4, 5, 6], SMB: [1, 2, 3, 4], HML: [5, 6, 7, 8], RMW: [-1, -2, -3, -4], CMA: [0.5, 0.5, 0.5, 0.5], RF: [0.3, 0.4, 0.5, 0.6] }),
  annual("Annual Factors", ["Mkt-RF", "RF"]),
];
const mom = [monthly("mom", "1999-12", { Mom: [7, -99.99, 8, 9, 10, 11, 12] })];
const rf = buildRf(ff3, ff5);

test("French missing codes are NaN; everything else is percent to decimal", () => {
  assert.ok(Number.isNaN(frenchDecimal(-99.99)));
  assert.ok(Number.isNaN(frenchDecimal(-999)));
  assert.ok(Number.isNaN(frenchDecimal(NaN)));
  assert.equal(frenchDecimal(-99.98), -0.9998);
  assert.equal(frenchDecimal(2.5), 0.025);
});

test("pickTable wants exactly one match", () => {
  const t = [monthly("Value-Weight Dollar Returns x Not Reqd", "2000-01", { Mkt: [1] }), monthly("Value-Weight Dollar Returns x Not Reqd", "2000-01", { Mkt: [1] })];
  assert.throws(() => pickTable(t, "monthly", /Dollar/, "t"), /2 monthly tables match/);
  assert.throws(() => pickTable(t, "annual", null, "t"), /0 annual tables match/);
});

test("RF comes from the three-factor file and must agree with the five-factor file", () => {
  assert.deepEqual(rf.months, monthRange("2000-01", "2000-06"));
  assert.ok(close(rf.rf[0], 0.001));
  const bad = [monthly("ff5", "2000-03", { "Mkt-RF": [3, 4], RF: [0.3, 0.41] })];
  assert.throws(() => buildRf(ff3, bad), /disagree in 1 of 2 months/);
});

test("P1: dollar Mkt minus RF, ids as printed in lower case, every country from its first month (none dropped for a short history)", () => {
  const country = (mkt: number[], start: Month) => [
    monthly("Value-Weight Dollar Returns All 4 Data Items Not Reqd -- BE/ME --", start, { Mkt: mkt, High: mkt.map(() => 50) }),
    monthly("Value-Weight Local Returns All 4 Data Items Not Reqd", start, { Mkt: mkt.map(() => 60) }),
    monthly("Value-Weight Dollar Returns All 4 Data Items Required", start, { Mkt: mkt.map(() => 70) }),
    annual("Value-Weight Dollar Returns All 4 Data Items Not Reqd", ["Mkt"]),
  ];
  const panel = buildP1(
    [
      { name: " UK ", tables: country([1, 2, 3, 4], "2000-02") },
      { name: "Austrlia", tables: country([5, -99.99, 7, 8], "2000-01") },
      { name: "Shortlnd", tables: country([1, 1], "2000-05") },
    ],
    rf,
    SRC,
  );
  checkPanel(panel);
  assert.deepEqual(
    panel.members.map((m) => [m.id, m.label]),
    [
      ["austrlia", "Australia"],
      ["shortlnd", "Shortlnd"],
      ["uk", "United Kingdom"],
    ],
  );
  assert.deepEqual(panel.months, monthRange("2000-01", "2000-06"));
  const [au, short, uk] = panel.members;
  assert.ok(close(au.excess[0], 0.05 - 0.001));
  assert.ok(Number.isNaN(au.excess[1]), "a missing code stays missing");
  assert.ok(Number.isNaN(au.excess[4]) && Number.isNaN(uk.excess[0]), "NaN outside a member's span");
  assert.deepEqual(
    memberShapes(panel).map((s) => [s.id, s.first, s.last, s.obs, s.nanInside]),
    [
      ["austrlia", "2000-01", "2000-04", 3, 1],
      ["shortlnd", "2000-05", "2000-06", 2, 0],
      ["uk", "2000-02", "2000-05", 4, 0],
    ],
  );
  assert.ok(close(short.excess[4], 0.01 - 0.005), "a two-month country is a member from its first month");
  assert.ok(close(uk.excess[4], 0.04 - 0.005));
  assert.equal(panel.sources, SRC);
  // a month with no RF gives no excess return
  const late = buildP1([{ name: "X", tables: country([1, 1, 1, 1], "2000-05") }], rf, SRC);
  assert.deepEqual(memberShapes(late), [{ id: "x", first: "2000-05", last: "2000-06", obs: 2, nanInside: 0 }]);
  assert.throws(() => buildP1([{ name: "UK", tables: country([1], "2000-01") }, { name: "uk", tables: country([1], "2000-01") }], rf, SRC), /appears twice/);
  assert.throws(() => buildP1([{ name: "Empty", tables: country([-99.99, -99.99], "2000-01") }], rf, SRC), /empty has no monthly return/);
  assert.throws(() => buildP1([], rf, SRC), /holds no country/);
});

test("P1 ids are trimmed and lower case; display names cover the library's abbreviated file names", () => {
  assert.equal(p1Id("  Swtzrlnd "), "swtzrlnd");
  for (const id of Object.keys(P1_LABELS)) assert.equal(id, p1Id(id));
});

test("P2: the value-weighted monthly table minus RF, the 49 recorded ids, missing codes NaN", () => {
  const ids = P2_INDUSTRIES.map(([id]) => id);
  const vw = monthly(
    "notes Average Value Weighted Returns -- Monthly",
    "2000-01",
    Object.fromEntries(ids.map((id, j) => [id, [j / 10, id === "Food" ? -99.99 : 1, id === "Soda" ? -999 : 2]])),
  );
  const ew = { ...vw, title: "Average Equal Weighted Returns -- Monthly", values: vw.values.map((v) => v.map(() => 40)) };
  const p = buildP2([vw, ew, annual("Average Value Weighted Returns -- Annual", ids)], rf, SRC);
  checkPanel(p);
  assert.equal(p.members.length, 49);
  assert.deepEqual(
    p.members.map((m) => m.id),
    ids,
  );
  assert.equal(p.members.find((m) => m.id === "Fin")!.label, "Trading");
  assert.ok(close(p.members[1].excess[0], 0.001 - 0.001));
  assert.ok(Number.isNaN(p.members.find((m) => m.id === "Food")!.excess[1]));
  assert.ok(Number.isNaN(p.members.find((m) => m.id === "Soda")!.excess[2]));
  assert.throws(() => buildP2([{ ...vw, columns: vw.columns.slice(1), values: vw.values.slice(1) }], rf, SRC), /not the 49 industries/);
});

test("P2's ids are exactly the members research/v2/holdout.json recorded at Stage 0", () => {
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as HoldoutRecord;
  const recorded = [...rec.panels.P2.heldOut, ...rec.panels.P2.explore].sort();
  assert.deepEqual(P2_INDUSTRIES.map(([id]) => id).sort(), recorded);
});

test("research/v2/holdout.json's P1 entry agrees with the rule and uses lower-case trimmed ids", () => {
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as HoldoutRecord;
  const p1 = rec.panels.P1;
  assert.ok(p1, "P1 is recorded once the country file is read");
  for (const id of [...p1.heldOut, ...p1.explore]) assert.equal(id, p1Id(id));
  for (const id of p1.heldOut) assert.ok(isHeldOut("P1", id));
  for (const id of p1.explore) assert.ok(!isHeldOut("P1", id));
});

/**
 * The 21 country files of F-F_International_Countries.zip, named as printed
 * (file names only, as read when P1 was recorded; amendment A2), and the split
 * the rule makes of their ids. Pinned so a reader of PROTOCOL.md can reproduce
 * it, and so a change of case, trimming or membership cannot slip in.
 */
const P1_PRINTED = ["Austria", "Austrlia", "Belgium", "Canada", "Denmark", "Finland", "France", "Germany", "HongKong", "Ireland", "Italy", "Japan", "Malaysia", "Nethrlnd", "NewZland", "Norway", "Singapor", "Spain", "Sweden", "Swtzrlnd", "UK"];
const P1_EXPLORE = ["austrlia", "canada", "finland", "france", "hongkong", "italy", "japan", "malaysia", "newzland", "norway"];
const P1_HELD_OUT = ["austria", "belgium", "denmark", "germany", "ireland", "nethrlnd", "singapor", "spain", "sweden", "swtzrlnd", "uk"];

test("P1 ids and membership are pinned: 21 countries, malaysia included (10 explore, 11 held out); holdout.json matches exactly", () => {
  const ids = P1_PRINTED.map(p1Id);
  assert.equal(ids.length, 21);
  assert.ok(ids.includes("malaysia"));
  assert.deepEqual(ids.filter((id) => !isHeldOut("P1", id)), P1_EXPLORE);
  assert.deepEqual(ids.filter((id) => isHeldOut("P1", id)), P1_HELD_OUT);
  // every printed country becomes a member, whatever the length of its data
  const tables = (start: Month, n: number) => [monthly("Value-Weight Dollar Returns Not Reqd", start, { Mkt: Array.from({ length: n }, () => 1) })];
  const panel = buildP1(
    P1_PRINTED.map((name, j) => ({ name, tables: tables(j % 2 ? "2000-01" : "2000-04", j === 12 ? 1 : 3) })),
    rf,
    SRC,
  );
  assert.deepEqual(
    panel.members.map((m) => m.id),
    [...ids].sort(),
  );
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as HoldoutRecord;
  assert.deepEqual(rec.panels.P1, { heldOut: P1_HELD_OUT, explore: P1_EXPLORE });
});

test("P7: mkt from the three-factor file (unspliced, earlier start), the rest from the five-factor and momentum files", () => {
  const p = buildP7(ff3, ff5, mom, SRC);
  checkPanel(p);
  assert.deepEqual(
    p.members.map((m) => m.id),
    ["mkt", "smb", "hml", "rmw", "cma", "mom"],
  );
  assert.deepEqual(p.months, monthRange("1999-12", "2000-06"));
  const by = Object.fromEntries(p.members.map((m) => [m.id, m.excess]));
  assert.ok(Number.isNaN(by.mkt[0]) && close(by.mkt[1], 0.01));
  assert.ok(close(by.mkt[3], 0.03), "the three-factor value, not the five-factor 3.01");
  assert.ok(Number.isNaN(by.smb[2]) && close(by.smb[3], 0.01));
  assert.ok(close(by.mom[0], 0.07) && Number.isNaN(by.mom[1]));
  assert.ok(close(buildP7(ff3, ff5, mom, SRC, "ff5").members[0].excess[3], 0.0301));
  assert.ok(Number.isNaN(buildP7(ff3, ff5, mom, SRC, "ff5").members[0].excess[1]));
  // a wrong column or misaligned dates (a difference of a whole percent) is refused
  const shifted = [monthly("ff5", "2000-03", { "Mkt-RF": [4, 5, 6, 7], SMB: [1, 2, 3, 4], HML: [1, 1, 1, 1], RMW: [1, 1, 1, 1], CMA: [1, 1, 1, 1], RF: [0.3, 0.4, 0.5, 0.6] })];
  assert.throws(() => buildP7(ff3, shifted, mom, SRC), /differ by more than/);
});

test("daily: decimals by date, mkt = Mkt-RF", () => {
  const t: FrenchTable = {
    title: "daily",
    columns: ["Mkt-RF", "SMB", "HML", "RF"],
    freq: "daily",
    periods: ["2000-01-03", "2000-01-04"],
    values: [Float64Array.of(1, -99.99), Float64Array.of(0.5, 0.5), Float64Array.of(-0.5, 0), Float64Array.of(0.01, 0.01)],
  };
  const d = buildDaily([monthly("m", "2000-01", { A: [1] }), t]);
  assert.deepEqual(d.dates, ["2000-01-03", "2000-01-04"]);
  assert.ok(close(d.mkt[0], 0.01) && Number.isNaN(d.mkt[1]));
  assert.ok(close(d.rf[1], 0.0001));
});

test("checkPanel catches calendar gaps and arrays of the wrong length", () => {
  const p: Panel = { id: "P7", label: "", months: ["2000-01", "2000-03"], members: [], basis: "", sources: [] };
  assert.throws(() => checkPanel(p), /gap at 2000-03/);
  const q: Panel = { ...p, months: ["2000-01", "2000-02"], members: [{ id: "a", label: "a", excess: new Float64Array(1), inputs: {} }] };
  assert.throws(() => checkPanel(q), /1 values for 2 months/);
});

test("withHoldout adds a panel by the rule once, sorts panels, keeps other content, and refuses a different membership", () => {
  const rule = (_p: string, id: string) => id.startsWith("h");
  const rec: HoldoutRecord = { about: "a", panels: { P2: { heldOut: ["x"], explore: ["y"] } } };
  const { record, added } = withHoldout(rec, "P1", ["h1", "e1", "h2"], rule);
  assert.equal(added, true);
  assert.deepEqual(Object.keys(record.panels), ["P1", "P2"]);
  assert.deepEqual(record.panels.P1, { heldOut: ["h1", "h2"], explore: ["e1"] });
  assert.equal(record.about, "a");
  assert.equal(rec.panels.P1, undefined, "the input is not mutated");
  assert.equal(withHoldout(record, "P1", ["h2", "e1", "h1"], rule).added, false);
  assert.throws(() => withHoldout(record, "P1", ["h1", "e1"], rule), /never edited/);
});

test("the quarantine applies to a built P1: held-out countries removed in explore mode", () => {
  const tables = (v: number) => [monthly("Value-Weight Dollar Returns Not Reqd", "2000-01", { Mkt: [v, v, v] })];
  const names = ["UK", "Austrlia", "Japan", "Germany", "France", "Canada"];
  const panel = buildP1(
    names.map((name) => ({ name, tables: tables(1) })),
    rf,
    SRC,
  );
  const q = quarantine(panel);
  assert.deepEqual(q.heldOut.sort(), panel.members.map((m) => m.id).filter((id) => isHeldOut("P1", id)).sort());
  assert.ok(q.members.every((m) => !isHeldOut("P1", m.id)));
});

test("P11: BE/ME High minus Low from P1's dollar table, no T-bill subtracted, a missing portfolio leaves the month missing (amendment A17)", () => {
  const head = "Value-Weight Dollar Returns All 4 Data Items Not Reqd -- BE/ME -- --- E/P --- --- CE/P -- ------ Yld -----";
  const country = (hi: number[], lo: number[], start: Month, title = head) => [
    { ...monthly(title, start, { Mkt: hi.map(() => 1) }), columns: ["Mkt", "High", "Low", "High", "Low"], values: [Float64Array.from(hi, () => 1), Float64Array.from(hi), Float64Array.from(lo), Float64Array.from(hi, () => 99), Float64Array.from(lo, () => -99)] },
    monthly("Value-Weight Local Returns All 4 Data Items Not Reqd", start, { Mkt: hi.map(() => 60) }),
    annual("Value-Weight Dollar Returns All 4 Data Items Not Reqd", ["Mkt"]),
  ];
  const panel = buildP11(
    [
      { name: "UK", tables: country([3, 2, 1], [1, 2, -99.99], "2000-02") },
      { name: "Austrlia", tables: country([5, 4, 3, 2], [1, 1, 1, 1], "2000-01") },
      { name: "Nodata", tables: country([-99.99], [-99.99], "2000-01") },
    ],
    SRC,
  );
  checkPanel(panel);
  assert.equal(panel.id, "P11");
  assert.deepEqual(
    panel.members.map((m) => m.id),
    ["austrlia", "uk"],
    "a country with no month holding both portfolios is not a member",
  );
  assert.deepEqual(panel.months, monthRange("2000-01", "2000-04"));
  const [au, uk] = panel.members;
  assert.ok(close(au.excess[0], 0.04) && close(au.excess[3], 0.01), "High − Low, decimal, the first High/Low pair only, no RF");
  assert.ok(Number.isNaN(uk.excess[0]), "NaN before the country's first month");
  assert.ok(close(uk.excess[1], 0.02) && close(uk.excess[2], 0));
  assert.ok(Number.isNaN(uk.excess[3]), "a missing Low portfolio (−99.99) leaves the month missing");
  assert.throws(() => buildP11([{ name: "UK", tables: country([1], [1], "2000-01", "Value-Weight Dollar Returns All 4 Data Items Not Reqd --- E/P --- -- BE/ME --") }], SRC), /BE\/ME first/);
  const swapped = country([1], [1], "2000-01");
  swapped[0] = { ...swapped[0], columns: ["Mkt", "Low", "High", "High", "Low"] };
  assert.throws(() => buildP11([{ name: "UK", tables: swapped }], SRC), /expected Mkt, High, Low/);
  assert.throws(() => buildP11([{ name: "UK", tables: country([1], [1], "2000-01") }, { name: "uk", tables: country([1], [1], "2000-01") }], SRC), /appears twice/);
});

test("P11 takes P1's member holdout: a country is held out in both panels or in neither", () => {
  const rec = JSON.parse(readFileSync(path.join(process.cwd(), "research", "v2", "holdout.json"), "utf8")) as HoldoutRecord;
  for (const id of rec.panels.P1.heldOut) assert.ok(isHeldOut("P11", id), id);
  for (const id of rec.panels.P1.explore) assert.ok(!isHeldOut("P11", id), id);
});
