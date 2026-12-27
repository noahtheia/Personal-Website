// Amendment A24 (research/v2/PROTOCOL.md section 11): the declared members,
// the holdout rule and its record, the P12 and P13 builders, the window rule,
// the pins and the shape report. Synthetic data only.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthDiff, monthRange } from "../../regime/months.ts";
import { A24_HOLDOUT_PANELS, A24_P13_CURRENCY, A24_P13_EXPLORE, a24Unit, HOLDOUT_KEY, isHeldOut, MEMBER_HOLDOUT_PANELS, quarantine, ruleDigest, ruleDigestFor } from "../quarantine.ts";
import type { Month, PanelId } from "../types.ts";
import { P12_COUNTRY, P12_FACTORS, P13_MEMBERS, p12Ids, p13Ids, p13SeriesIds, parseP12Id } from "./a24-members.ts";
import { a24DeclaredIds, a24RuleRecord, checkA24Holdouts, withA24Holdouts } from "./a24-holdouts.ts";
import { a24Shape, writeA24Pins } from "./a24-shapes.ts";
import { buildAqrFactorPanelFrom, P12_PUBLICATION_GAP } from "./aqrfactors.ts";
import * as bondMath from "./bond-math.ts";
import { A24_PANEL_IDS, bondExcessReturn, buildPanels, EXPLORATION_FROM, explorePanel, PRE_A24_PANEL_IDS, readA24Pins, windowStart } from "./index.ts";
import { panelGap } from "../../../scripts/v2/explore.ts";
import { buildOecdBondPanelFrom, P13_CALENDAR_FROM, P13_RATE_CAP, P13_WINDOW, p13CalendarTo } from "./oecdbonds.ts";
import type { HoldoutRecord } from "./french.ts";
import { AQR_WORKBOOKS } from "../../../scripts/v2/sources/aqr.ts";
import { FRED_V, fredSpecs } from "../../../scripts/v2/sources/fred.ts";

const HOLDOUT = path.join(process.cwd(), "research", "v2", "holdout.json");

/** A26's lists, as the amendment states them. */
const P12_HELD_OUT_COUNTRIES = ["austria", "belgium", "denmark", "germany", "ireland", "nethrlnd", "singapor", "spain", "sweden", "swtzrlnd", "uk"];
const P13_HELD_OUT = ["AT", "BE", "CL", "CO", "DK", "ES", "FI", "HU", "IE", "IL", "IN", "IS", "IT", "LT", "LU", "SE", "SI"];
const P13_EXPLORED = ["AU", "CH", "CR", "CZ", "DE", "FR", "GB", "GR", "JP", "KR", "LV", "MX", "NL", "NO", "NZ", "PL", "PT", "SK", "US", "ZA"];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

// ---------------------------------------------------------------- members and rule

test("A26: P12 declares 20 P1 countries × 5 factors (100 ids), P13 37 economies with 74 OECD series ids", () => {
  assert.equal(Object.keys(P12_COUNTRY).length, 20);
  assert.equal(new Set(Object.values(P12_COUNTRY)).size, 20);
  assert.deepEqual([...P12_FACTORS], ["BAB", "QMJ", "HMLD", "SMB", "UMD"]);
  const ids = p12Ids();
  assert.equal(ids.length, 100);
  assert.equal(new Set(ids).size, 100);
  for (const id of ids) {
    const { country, factor } = parseP12Id(id);
    assert.equal(`${country}.${factor}`, id);
  }
  assert.throws(() => parseP12Id("uk.HML"), /factor|P12/);
  assert.equal(P13_MEMBERS.length, 37);
  assert.deepEqual(p13Ids(), P13_MEMBERS.map((m) => m.cc));
  const series = p13SeriesIds();
  assert.equal(series.length, 74);
  assert.deepEqual(series, [...series].sort());
  for (const id of series) assert.match(id, /^(IRLTLT01[A-Z]{2}M156N|IR3TIB01[A-Z]{2}M156N|[A-Z]{3}IRLTLT01STM|[A-Z]{3}IR3TIB01STM)$/);
  const euro = Object.fromEntries(P13_MEMBERS.filter((m) => m.euroFrom).map((m) => [m.cc, m.euroFrom]));
  assert.deepEqual(euro, { AT: "1999-01", BE: "1999-01", ES: "1999-01", FI: "1999-01", FR: "1999-01", IE: "1999-01", IT: "1999-01", LU: "1999-01", NL: "1999-01", PT: "1999-01", GR: "2001-01", SI: "2007-01", SK: "2009-01", LV: "2014-01", LT: "2015-01" });
});

test("A26: the rule gives A26's lists exactly; P1–P11 keep their rule digests (A17's pinned by value)", () => {
  const p12Held = p12Ids().filter((id) => isHeldOut("P12", id));
  assert.equal(p12Held.length, 55);
  assert.deepEqual([...new Set(p12Held.map((id) => parseP12Id(id).country))].sort(), P12_HELD_OUT_COUNTRIES);
  // A P12 member takes P1's status for its country.
  for (const id of p12Ids()) assert.equal(isHeldOut("P12", id), isHeldOut("P1", parseP12Id(id).country), id);
  assert.deepEqual(p13Ids().filter((id) => isHeldOut("P13", id)).sort(), P13_HELD_OUT);
  assert.deepEqual(p13Ids().filter((id) => !isHeldOut("P13", id)).sort(), P13_EXPLORED);
  // Currency first, P4's six by rule, otherwise key P13.
  for (const cc of A24_P13_EXPLORE) assert.equal(a24Unit("P13", cc), "explore");
  for (const [cc, [panel, id]] of Object.entries(A24_P13_CURRENCY)) assert.equal(isHeldOut("P13", cc), isHeldOut(panel, id), cc);
  assert.deepEqual(a24Unit("P13", "LU"), ["P13", "LU"]);
  assert.throws(() => a24Unit("P12", "nodot"), /not <P1 country id>/);
  assert.throws(() => a24Unit("P1", "x"), /not an A24 panel/);
  // Digests: Stage 0 and A17 unchanged, A24 its own.
  assert.equal(ruleDigest(), "b2513c6b4daced5cd4e42a0d06dc53095a2d2318313a3a7eb18f43adf672e93e");
  for (const p of ["P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const) assert.equal(ruleDigestFor(p), ruleDigest(), p);
  for (const p of ["P8", "P9", "P10", "P11"] as const) assert.equal(ruleDigestFor(p), "a0106660d4a7aa021a69a537ade613be027c93fa401716e9d2c03e1b53589036", p);
  for (const p of A24_HOLDOUT_PANELS) assert.equal(ruleDigestFor(p), "92228219aafffcdaa5d719edb138af10e599f06f5108ee06b0a3ba9c3b32041d", p);
  assert.deepEqual({ ...HOLDOUT_KEY }, { P11: "P1" }, "A24 adds no key to rule.keys");
  assert.ok(MEMBER_HOLDOUT_PANELS.includes("P12") && MEMBER_HOLDOUT_PANELS.includes("P13"));
});

test("A25 R2: holdout.json records rule.a24 and P12's and P13's lists; the record is never edited", () => {
  const rec = JSON.parse(readFileSync(HOLDOUT, "utf8")) as HoldoutRecord;
  const lines = checkA24Holdouts(HOLDOUT);
  assert.deepEqual(lines, ["P12: 45 explore, 55 held out (recorded, agrees with the rule)", "P13: 20 explore, 17 held out (recorded, agrees with the rule)"]);
  assert.deepEqual((rec.rule as Record<string, unknown>).a24, a24RuleRecord());
  assert.deepEqual(withA24Holdouts(rec).added, [], "applying the rule again adds nothing");
  for (const p of ["P12", "P13"] as const) {
    assert.deepEqual([...rec.panels[p].explore, ...rec.panels[p].heldOut].sort(), [...a24DeclaredIds()[p]].sort());
  }
  // A different rule, or a different membership, is refused.
  assert.throws(() => withA24Holdouts({ ...rec, rule: { ...(rec.rule as Record<string, unknown>), a24: { ...a24RuleRecord(), amendment: "A99" } } } as HoldoutRecord), /never edited/);
  const dir = mkdtempSync(path.join(tmpdir(), "v2a24h-"));
  const file = path.join(dir, "holdout.json");
  const { P12: _a, P13: _b, ...older } = rec.panels;
  const { a24: _r, ...olderRule } = rec.rule as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...rec, rule: olderRule, panels: older }));
  assert.throws(() => checkA24Holdouts(file), /not recorded; run scripts\/v2\/record-a24-holdouts.ts/);
  const redo = withA24Holdouts(JSON.parse(readFileSync(file, "utf8")) as HoldoutRecord);
  assert.deepEqual(redo.added, ["P12", "P13"]);
  assert.deepEqual(redo.record.panels.P12, rec.panels.P12);
  assert.deepEqual(redo.record.panels.P13, rec.panels.P13);
});

// ---------------------------------------------------------------- P12

function factorData(opts: { months?: number; missing?: { factor: string; code: string }; start?: string } = {}) {
  const r = rng(11);
  const T = opts.months ?? 240;
  const out = {} as Parameters<typeof buildAqrFactorPanelFrom>[0];
  P12_FACTORS.forEach((f, j) => {
    // The factors' sheets start on different months; the panel's calendar is their union.
    const months = monthRange(opts.start ?? "1970-01", monthRange(opts.start ?? "1970-01", "2100-01")[T - 1 + 12 * j]).slice(12 * j);
    const columns = new Map<string, Float64Array>();
    for (const code of Object.keys(P12_COUNTRY)) {
      if (opts.missing && opts.missing.factor === f && opts.missing.code === code) continue;
      columns.set(code, Float64Array.from(months, (_, k) => (k < 3 * (code.charCodeAt(0) % 5) ? NaN : 0.05 * (r() - 0.5))));
    }
    out[f] = { months, columns };
  });
  return out;
}

test("P12: every declared member on the union calendar, AQR's returns as published, an absent column all missing; publication gap 2", () => {
  const data = factorData({ missing: { factor: "QMJ", code: "NZL" } });
  const p = buildAqrFactorPanelFrom(data, [{ name: "aqr/x.xlsx", url: "https://example.invalid/x", licence: "t" }]);
  assert.equal(p.id, "P12");
  assert.deepEqual(p.members.map((m) => m.id), p12Ids());
  assert.equal(p.publicationGap, P12_PUBLICATION_GAP);
  assert.equal(p.publicationGap, 2);
  assert.ok(!p.averaged);
  assert.equal(p.months[0], "1970-01");
  for (let k = 1; k < p.months.length; k++) assert.equal(monthDiff(p.months[k - 1], p.months[k]), 1);
  // Values are AQR's, on the right month.
  const code = Object.entries(P12_COUNTRY).find(([, c]) => c === "japan")![0];
  for (const f of P12_FACTORS) {
    const m = p.members.find((x) => x.id === `japan.${f}`)!;
    const src = data[f];
    const off = monthDiff(p.months[0], src.months[0]);
    src.columns.get(code)!.forEach((v, k) => (Number.isNaN(v) ? assert.ok(Number.isNaN(m.excess[off + k])) : assert.equal(m.excess[off + k], v)));
    for (let k = 0; k < off; k++) assert.ok(Number.isNaN(m.excess[k]), "before the sheet starts: missing");
    assert.deepEqual(m.inputs, {});
  }
  const absent = p.members.find((m) => m.id === "newzland.QMJ")!;
  assert.ok(absent.excess.every((v) => Number.isNaN(v)), "a declared member with no column stays, with no data (A25 R2)");
});

test("A26 window rule: the first month from notBefore with ≥ minExplore exploration members, on the quarantined panel only", () => {
  assert.deepEqual(EXPLORATION_FROM.P12, { notBefore: "1975-01", minExplore: 3 });
  assert.deepEqual(EXPLORATION_FROM.P13, { notBefore: "1964-01", minExplore: 3 });
  const months = monthRange("1974-01", "1980-12");
  const mk = (id: string, from: Month) => ({ id, label: id, inputs: {}, excess: Float64Array.from(months, (m) => (m >= from ? 0.01 : NaN)) });
  // Held-out members (germany, uk) have data early; they must not count.
  const raw = {
    id: "P12" as const,
    label: "t",
    basis: "t",
    sources: [],
    months,
    members: [mk("germany.BAB", "1974-01"), mk("uk.BAB", "1974-01"), mk("austria.BAB", "1974-01"), mk("japan.BAB", "1976-03"), mk("canada.BAB", "1977-05"), mk("france.BAB", "1978-07"), mk("italy.BAB", "1975-02")],
    publicationGap: 2,
  };
  const q = quarantine(raw, "explore");
  assert.equal(windowStart(q, { notBefore: "1975-01", minExplore: 3 }), "1977-05");
  assert.equal(explorePanel(raw).explorationFrom, "1977-05");
  assert.throws(() => windowStart(q, { notBefore: "1975-01", minExplore: 5 }), /no month from 1975-01 has 5 exploration members/);
  // Every array is blank before the window (assertExplorePanel).
  const e = explorePanel(raw);
  const k = e.months.indexOf("1977-05");
  for (const m of e.members) for (let t = 0; t < k; t++) assert.ok(Number.isNaN(m.excess[t]));
});

// ---------------------------------------------------------------- P13

/** P13 built on the test data's own span (the default calendar is P13's fixed one). */
function p13Of(d: ReturnType<typeof fredData>) {
  return buildOecdBondPanelFrom(d.series, [], [d.months[0], d.months[d.months.length - 1]]);
}

function fredData(opts: { from?: string; to?: string; spike?: { id: string; month: string; value: number }; gap?: { id: string; month: string } } = {}) {
  const months = monthRange(opts.from ?? "1960-01", opts.to ?? "2016-12");
  const r = rng(5);
  const out = new Map<string, { obs: [Month, number | null][] }>();
  for (const m of P13_MEMBERS) {
    for (const [id, base] of [
      [m.y10, 6],
      [m.s3, 4],
    ] as const) {
      const obs: [Month, number | null][] = months.map((mo) => [mo, Number((base + 2 * (r() - 0.5)).toFixed(2))]);
      if (opts.spike?.id === id) obs[months.indexOf(opts.spike.month)][1] = opts.spike.value;
      if (opts.gap?.id === id) obs[months.indexOf(opts.gap.month)][1] = null;
      out.set(id, { obs });
    }
  }
  return { months, series: out };
}

test("P13: P4's formula on the averages, carry of month t, averaged (A1 gap) and published by t + 2 (A27: trial gap 3), every declared member", () => {
  const d = fredData();
  const { series } = d;
  const p = p13Of(d);
  assert.equal(p.id, "P13");
  assert.equal(p.averaged, true);
  assert.equal(p.publicationGap, 2);
  assert.equal(panelGap(p), 3);
  assert.deepEqual(p.members.map((m) => m.id), p13Ids());
  const au = p.members.find((m) => m.id === "AU")!;
  const y = series.get(P13_MEMBERS.find((m) => m.cc === "AU")!.y10)!.obs;
  const s = series.get(P13_MEMBERS.find((m) => m.cc === "AU")!.s3)!.obs;
  assert.ok(Number.isNaN(au.excess[0]), "month 0 has no t − 1, so no return");
  assert.equal(au.inputs.carry[0], y[0][1]! / 100 - s[0][1]! / 100, "month 0's carry uses month 0's rates");
  assert.equal(au.inputs.eligible[0], 1);
  assert.equal(au.inputs.termcarry, undefined);
  for (const k of [1, 2, 100, 500]) {
    assert.equal(au.excess[k], bondExcessReturn(y[k - 1][1]! / 100, y[k][1]! / 100, s[k - 1][1]! / 100));
    assert.equal(au.inputs.carry[k], y[k][1]! / 100 - s[k][1]! / 100);
    assert.equal(au.inputs.eligible[k], 1);
  }
  assert.equal(bondExcessReturn, bondMath.bondExcessReturn, "P4 and P13 share one formula");
});

test("A27 gate: a rate above 50% for month t makes t ineligible and t + 1 without a return; a missing rate likewise; the euro exit blanks everything from adoption", () => {
  const is = P13_MEMBERS.find((m) => m.cc === "IS")!;
  const tr = P13_MEMBERS.find((m) => m.cc === "MX")!;
  const d = fredData({ spike: { id: is.s3, month: "1985-06", value: 51 }, gap: { id: tr.y10, month: "1990-03" } });
  const { months, series } = d;
  const p = p13Of(d);
  const k = months.indexOf("1985-06");
  const isl = p.members.find((m) => m.id === "IS")!;
  assert.equal(isl.inputs.eligible[k], 0, "month t's own rates gate month t's score");
  assert.ok(Number.isFinite(isl.inputs.carry[k]), "the spread is still defined; the gate removes the score");
  assert.ok(Number.isFinite(isl.excess[k]), "the month of the spike has a return (its t − 1 rates are normal)");
  assert.ok(Number.isNaN(isl.excess[k + 1]), "the month after has none (its t − 1 rate is above 50%)");
  assert.equal(isl.inputs.eligible[k + 1], 1);
  assert.equal(isl.inputs.eligible[k - 1], 1);
  // Exactly at the cap is eligible.
  const at = p13Of(fredData({ spike: { id: is.s3, month: "1985-06", value: P13_RATE_CAP * 100 } }));
  assert.equal(at.members.find((m) => m.id === "IS")!.inputs.eligible[k], 1);
  assert.ok(Number.isFinite(at.members.find((m) => m.id === "IS")!.excess[k + 1]));
  const mx = p.members.find((m) => m.id === "MX")!;
  const g = months.indexOf("1990-03");
  assert.ok(Number.isNaN(mx.excess[g]) && Number.isNaN(mx.excess[g + 1]) && mx.inputs.eligible[g] === 0 && Number.isNaN(mx.inputs.carry[g]));
  assert.equal(mx.inputs.eligible[g + 1], 1);
  for (const m of P13_MEMBERS.filter((x) => x.euroFrom)) {
    const mm = p.members.find((x) => x.id === m.cc)!;
    const e = months.indexOf(m.euroFrom!);
    if (e < 0) continue;
    for (let t = e; t < months.length; t++) assert.ok(Number.isNaN(mm.excess[t]) && Number.isNaN(mm.inputs.carry[t]) && mm.inputs.eligible[t] === 0, `${m.cc} ${months[t]}`);
    assert.equal(mm.inputs.eligible[e - 1], 1);
    assert.ok(Number.isFinite(mm.excess[e - 1]), `${m.cc}'s last month before the euro has a return`);
  }
  assert.equal(p.members.find((m) => m.id === "DE")!.inputs.eligible[months.indexOf("2010-01")], 1, "Germany stays as the euro benchmark");
  assert.throws(() => buildOecdBondPanelFrom(new Map([...series].slice(1)), []), /no series/);
});

test("FEA-08: FRED's percent values become decimals (4.25 → 0.0425); the 50% cap is in decimals", () => {
  const d = fredData({ from: "2000-01", to: "2000-03" });
  const { months, series } = d;
  const au = P13_MEMBERS.find((m) => m.cc === "AU")!;
  series.set(au.y10, { obs: months.map((m) => [m, 4.25]) });
  series.set(au.s3, { obs: months.map((m) => [m, 3.1]) });
  const p = p13Of(d).members.find((m) => m.id === "AU")!;
  assert.ok(Math.abs(p.inputs.carry[0] - 0.0115) < 1e-12);
  assert.equal(p.excess[1], bondExcessReturn(0.0425, 0.0425, 0.031));
  assert.ok(Math.abs(p.excess[1] - (0.0425 / 12 - 0.031 / 12)) < 1e-9, "unchanged yield: about the coupon less the bill");
  assert.equal(P13_RATE_CAP, 0.5);
});

test("P13's window: with every series starting 1964-06, the first month with a return (it needs t − 1) is 1964-07, A26's expected start", () => {
  assert.equal(P13_WINDOW.expected, "1964-07");
  const d = fredData({ from: "1964-06" });
  const p = explorePanel(p13Of(d));
  assert.equal(p.explorationFrom, "1964-07");
});

// ---------------------------------------------------------------- pins and shapes

test("A25 R4: the pins are written once and never changed; a pins file must pin exactly the declared files at V (FET-6)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2a24p-"));
  const file = path.join(dir, "a24-pins.json");
  assert.equal(readA24Pins(file), null);
  const aqr = Object.fromEntries(Object.values(AQR_WORKBOOKS).map((w, i) => [w.file, String(i).repeat(64)]));
  const fred = Object.fromEntries(fredSpecs().map((s) => [s.name, "b".repeat(64)]));
  const pins = { fredVintage: FRED_V, holdoutCommit: "c".repeat(40), changedSinceEarlierAttempt: [] as string[], aqr, fred };
  assert.equal(writeA24Pins(file, pins, () => new Date("2026-12-23T00:00:00Z")), true);
  assert.equal(writeA24Pins(file, { ...pins, holdoutCommit: "d".repeat(40), changedSinceEarlierAttempt: ["aqr/x"] }), false, "the same bytes: left as the first run wrote it");
  assert.throws(() => writeA24Pins(file, { ...pins, fred: { ...fred, [fredSpecs()[0].name]: "c".repeat(64) } }), /never changed/);
  const back = readA24Pins(file)!;
  assert.equal(back.pinnedAt, "2026-12-23T00:00:00.000Z");
  assert.equal(back.holdoutCommit, "c".repeat(40));
  assert.deepEqual(back.changedSinceEarlierAttempt, []);
  assert.deepEqual(back.aqr, aqr);
  const bad = (edit: (p: Record<string, unknown>) => void, re: RegExp) => {
    const p = JSON.parse(JSON.stringify(back)) as Record<string, unknown>;
    edit(p);
    writeFileSync(file, JSON.stringify(p));
    assert.throws(() => readA24Pins(file), re);
  };
  bad((p) => ((p.aqr as Record<string, string>)[AQR_WORKBOOKS.bab.file] = "short"), /not pinned to a SHA-256/);
  bad((p) => delete p.aqr, /has no aqr pins/);
  bad((p) => (p.fred = null), /has no fred pins/);
  bad((p) => delete (p.fred as Record<string, string>)[fredSpecs()[3].name], /exactly the 74 declared fred files/);
  bad((p) => ((p.aqr as Record<string, string>)["extra.xlsx"] = "e".repeat(64)), /exactly the 4 declared aqr files/);
  bad((p) => (p.fredVintage = "1999-01-01"), /pins vintage/);
  bad((p) => delete p.holdoutCommit, /no holdout commit/);
  bad((p) => (p.changedSinceEarlierAttempt = "x"), /changedSinceEarlierAttempt/);
});

test("A30 shape report: declared ids with status, exploration members' spans, count runs and the window; no value and no held-out member", () => {
  const p = explorePanel(buildAqrFactorPanelFrom(factorData(), []));
  const shape = a24Shape(p);
  assert.equal(shape.declared.length, 100);
  assert.equal(shape.declared.filter((d) => d.heldOut).length, 55);
  assert.equal(shape.explore.length, 45);
  assert.equal(shape.explorationFrom, p.explorationFrom);
  const text = JSON.stringify(shape);
  for (const m of p.members) for (const v of m.excess) if (Number.isFinite(v)) assert.ok(!text.includes(String(v)), "no return value is written");
  for (const [, , n] of shape.exploreCounts) assert.ok(Number.isInteger(n) && n >= 0 && n <= 45);
  // The runs cover exactly the span in which some exploration member has a return, and the calendar is that span.
  const firsts = shape.explore.map((e) => e.first).filter((m): m is string => m !== null).sort();
  const lasts = shape.explore.map((e) => e.last).filter((m): m is string => m !== null).sort();
  assert.deepEqual(shape.exploreSpan, [firsts[0], lasts[lasts.length - 1]]);
  assert.equal(shape.exploreCounts[0][0], shape.exploreSpan[0]);
  assert.equal(shape.exploreCounts[shape.exploreCounts.length - 1][1], shape.exploreSpan[1]);
  assert.ok(shape.exploreCounts[0][2] > 0 && shape.exploreCounts[shape.exploreCounts.length - 1][2] > 0);
  assert.equal(shape.exploreCounts.reduce((s, [a, b]) => s + monthDiff(a, b) + 1, 0), monthDiff(shape.exploreSpan[0], shape.exploreSpan[1]) + 1);
  assert.throws(() => a24Shape({ ...p, mode: "confirm" as never }), /not in explore mode/);
  assert.throws(() => a24Shape({ ...p, members: [...p.members, { id: "uk.BAB", label: "", excess: new Float64Array(p.months.length), inputs: {} }] }), /held out/);
});

test("PAN-2/QRT-1: a held-out member that starts earlier and ends later than every exploration member leaves no trace in the calendars or the shape report", () => {
  // P12: the calendar is the sheets' span; a held-out country (uk = GBR) with data far outside the exploration members' spans.
  const data = factorData({ start: "1960-01", months: 480 });
  const ex = (code: string) => !isHeldOut("P1", P12_COUNTRY[code]);
  for (const f of P12_FACTORS) {
    const d = data[f];
    for (const [code, col] of d.columns) {
      for (let k = 0; k < col.length; k++) {
        const inner = d.months[k] >= "1985-01" && d.months[k] <= "1995-12";
        if (ex(code)) col[k] = inner ? 0.01 : NaN;
        else col[k] = code === "GBR" ? 0.02 : inner ? 0.01 : NaN;
      }
    }
  }
  const blanked = structuredClone(data) as typeof data;
  for (const f of P12_FACTORS) blanked[f].columns.get("GBR")!.fill(NaN);
  const a = buildAqrFactorPanelFrom(data, []);
  const b = buildAqrFactorPanelFrom(blanked, []);
  assert.deepEqual(a.months, b.months, "the P12 calendar does not depend on member data");
  assert.equal(a.months[0], "1960-01");
  const sa = a24Shape(explorePanel(a));
  assert.deepEqual(sa, a24Shape(explorePanel(b)));
  const text = JSON.stringify(sa);
  for (const m of ["1960-01", "1984-12", "1996-01"]) assert.ok(!text.includes(m), m);
  assert.deepEqual(sa.exploreSpan, ["1985-01", "1995-12"]);

  // P13: the default calendar is fixed (1950-01 to the month before V) whatever the series hold; an observation outside it is refused.
  const d13 = fredData({ from: "1970-01", to: "1990-12" });
  const p13 = buildOecdBondPanelFrom(d13.series, []);
  assert.equal(p13.months[0], P13_CALENDAR_FROM);
  assert.equal(p13.months[p13.months.length - 1], p13CalendarTo());
  assert.equal(p13CalendarTo("2026-12-22"), "2026-11");
  assert.equal(p13CalendarTo("2027-01-05"), "2026-12");
  const late = new Map(d13.series);
  const us = P13_MEMBERS.find((m) => m.cc === "US")!;
  late.set(us.y10, { obs: [...d13.series.get(us.y10)!.obs, ["2099-01", 5]] });
  assert.throws(() => buildOecdBondPanelFrom(late, []), /outside the calendar/);
  // A held-out economy (SE) with data beyond every explored one's: the shape report is unchanged by it.
  const wide = fredData({ from: "1960-01", to: "2000-12" });
  for (const m of P13_MEMBERS) for (const id of [m.y10, m.s3]) {
    const obs = wide.series.get(id)!.obs;
    for (const o of obs) if (m.cc !== "SE" && (o[0] < "1970-01" || o[0] > "1990-12")) o[1] = null;
  }
  const noSE = new Map(wide.series);
  const se = P13_MEMBERS.find((m) => m.cc === "SE")!;
  for (const id of [se.y10, se.s3]) noSE.set(id, { obs: wide.series.get(id)!.obs.map(([m]) => [m, null] as [Month, number | null]) });
  const s1 = a24Shape(explorePanel(buildOecdBondPanelFrom(wide.series, [])));
  const s2 = a24Shape(explorePanel(buildOecdBondPanelFrom(noSE, [])));
  assert.deepEqual(s1, s2);
  assert.ok(!JSON.stringify(s1).includes("1960-") && !JSON.stringify(s1).includes("1999-"));
});

test("FET-3: only a build that asks for P12 or P13 reads the pins; P1–P11 build without them, and a pins file that pins other files is refused", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2a24b-"));
  const missing = path.join(dir, "none.json");
  await assert.rejects(buildPanels({ fetch: false, cacheDir: dir, pinsFile: missing, panels: ["P13"] }), /a24-pins|does not exist/);
  await assert.rejects(buildPanels({ fetch: false, cacheDir: dir, pinsFile: missing }), /does not exist; the A24 fetch/, "all thirteen need the pins");
  // P1 alone, from an empty cache, fails on its own data and never on the pins.
  await assert.rejects(buildPanels({ fetch: false, cacheDir: dir, pinsFile: missing, panels: ["P1"] }), (e: Error) => !/a24-pins|pinned bytes/.test(e.message));
  assert.deepEqual(await buildPanels({ fetch: false, cacheDir: dir, pinsFile: missing, panels: [] }), {});
  await assert.rejects(buildPanels({ fetch: false, cacheDir: dir, pinsFile: missing, panels: ["P99" as PanelId] }), /unknown panel P99/);
  const wrong = path.join(dir, "wrong.json");
  writeFileSync(wrong, JSON.stringify({ fredVintage: FRED_V, aqr: { "a.xlsx": "a".repeat(64) }, fred: {}, holdoutCommit: "c".repeat(40), changedSinceEarlierAttempt: [] }));
  await assert.rejects(buildPanels({ fetch: false, cacheDir: dir, pinsFile: wrong, panels: ["P12"] }), /exactly the 4 declared aqr files/);
  assert.deepEqual([...A24_PANEL_IDS], ["P12", "P13"]);
  assert.equal(PRE_A24_PANEL_IDS.length, 11);
});
