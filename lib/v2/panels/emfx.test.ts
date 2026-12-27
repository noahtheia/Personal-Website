// Panel P10 and the A18 FX value input (lib/v2/panels/emfx.ts), on synthetic
// data only: hand-made series, seeded random walks, and the synthetic BIS CSV
// files of scripts/fixtures/v2/bis/. No real data.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import { BIS_KEYS, BIS_SPECS, fetchBis, parseCbpolCsv, XRU_AREAS, type BisData, type MonthlyMap } from "../../../scripts/v2/sources/bis.ts";
import { CBPOL_AREAS, cbpolValue, EER_BROAD, EER_NARROW, FIXTURE_MONTHS, XRU_SERIES, xruValue } from "../../../scripts/fixtures/v2/bis/make-fixture.ts";
import { computeSignal } from "../lab/signals.ts";
import { isHeldOut, quarantine } from "../quarantine.ts";
import { manifestHashes, staleTerms } from "./index.ts";
import type { Month, Panel } from "../types.ts";
import {
  buildEmFxPanel,
  buildEmFxPanelFrom,
  chainLink,
  eerFor,
  eligibility,
  emfxExcessReturn,
  firstIncompleteMonth,
  fxValueAt,
  fxValueInputs,
  onMonths,
  P10_BASIS,
  P10_CURRENCIES,
  P10_EURO_EXIT,
  P10_EXCLUDED,
  P10_EXPECTED,
  P10_LABEL,
  P10_MIN_VOL,
  P10_RATE_CAP,
  P10_SEPARATE_MARKET,
  p10Areas,
  P3_VALUE_MEMBERS,
  P3_VALUE_NOTE,
  p3ValueInputs,
  trailingAnnualVol,
} from "./emfx.ts";

type Data = Pick<BisData, "xru" | "cbpol" | "eer">;

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../scripts/fixtures/v2/bis");
const EURO_MEMBERS = ["AT", "BE", "ES", "FR", "GR", "IT", "NL", "PT"];
const close = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const nan = (a: number, what = "") => assert.ok(Number.isNaN(a), `${what} expected NaN, got ${a}`);
/** Equal to 1e-12, or both NaN. */
const same = (a: number, b: number, what = "") => (Number.isNaN(b) ? nan(a, what) : close(a, b));

const series = (from: Month, values: number[]): MonthlyMap => {
  const m: MonthlyMap = new Map();
  values.forEach((v, k) => {
    if (Number.isFinite(v)) m.set(addMonths(from, k), v);
  });
  return m;
};

/** A small hand-made data set: rates in percent, XRU in local per USD, EER indices. */
function data(parts: { cbpol: Record<string, MonthlyMap>; xru: Record<string, MonthlyMap>; eerN?: Record<string, MonthlyMap>; eerB?: Record<string, MonthlyMap> }): Data {
  return {
    cbpol: new Map(Object.entries(parts.cbpol)),
    xru: new Map(Object.entries(parts.xru).map(([a, values]) => [a, { currency: P10_CURRENCIES[a]?.xru ?? "XXX", values }])),
    eer: { N: new Map(Object.entries(parts.eerN ?? {})), B: new Map(Object.entries(parts.eerB ?? {})) },
  };
}

const member = (p: Panel, id: string) => {
  const m = p.members.find((x) => x.id === id);
  assert.ok(m, `no member ${id}`);
  return m;
};
const at = (p: Panel, month: Month) => {
  const k = p.months.indexOf(month);
  assert.ok(k >= 0, `${month} not on the calendar`);
  return k;
};

/** Seeded uniform [0, 1) (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random walks for every fixture economy: policy rates 1–15% for all 49 CBPOL areas, XRU for P10's economies, EER in both baskets. */
function synth(from: Month, n: number, seed: number): Data {
  const r = rng(seed);
  const walk = (start: number, step: number) => {
    let x = Math.log(start);
    return Array.from({ length: n }, () => Math.exp((x += step * (r() + r() + r() - 1.5))));
  };
  const out: Data = { cbpol: new Map(), xru: new Map(), eer: { N: new Map(), B: new Map() } };
  for (const a of CBPOL_AREAS) out.cbpol.set(a, series(from, Array.from({ length: n }, () => 1 + 14 * r())));
  for (const [a, cur] of XRU_SERIES) out.xru.set(a, { currency: cur, values: series(from, walk(1 + 100 * r(), 0.05)) });
  for (const a of EER_NARROW) out.eer.N.set(a, series(from, walk(100, 0.03)));
  for (const a of EER_BROAD) out.eer.B.set(a, series(from, walk(100, 0.03)));
  return out;
}

function clone(d: Data): Data {
  const maps = (m: Map<string, MonthlyMap>) => new Map([...m].map(([a, v]) => [a, new Map(v)]));
  return { cbpol: maps(d.cbpol), xru: new Map([...d.xru].map(([a, s]) => [a, { currency: s.currency, values: new Map(s.values) }])), eer: { N: maps(d.eer.N), B: maps(d.eer.B) } };
}

/** Every observation of every series in months the predicate selects, scaled by a random factor in [0.7, 1.3). */
function perturb(d: Data, which: (m: Month) => boolean, seed: number, only?: "xru" | "cbpol" | "eer"): Data {
  const out = clone(d);
  const r = rng(seed);
  const all = [
    ...(only && only !== "cbpol" ? [] : [...out.cbpol.values()]),
    ...(only && only !== "xru" ? [] : [...out.xru.values()].map((s) => s.values)),
    ...(only && only !== "eer" ? [] : [...out.eer.N.values(), ...out.eer.B.values()]),
  ];
  for (const m of all) for (const [k, v] of m) if (which(k)) m.set(k, v * (0.7 + 0.6 * r()));
  return out;
}

const arrays = (p: Panel) => p.members.flatMap((m) => [[`${m.id} excess`, m.excess] as const, ...Object.entries(m.inputs).map(([k, v]) => [`${m.id} ${k}`, v] as const)]);

// ---------------------------------------------------------------------------
// Membership (A17)
// ---------------------------------------------------------------------------

test("P10's members are WS_CBPOL's economies less the A17 exclusions; the rule gives the expected list on the fixture, and it is the XRU request", () => {
  const cb = parseCbpolCsv(readFileSync(path.join(FIX, BIS_SPECS.cbpol.name), "utf8"));
  assert.deepEqual(p10Areas(cb.keys()), [...P10_EXPECTED]);
  assert.deepEqual([...P10_EXPECTED], [...XRU_AREAS]);
  assert.equal(P10_EXPECTED.length, 27);
  assert.deepEqual(Object.keys(P10_EXCLUDED).sort(), ["AR", "AU", "CA", "CH", "CN", "DE", "DK", "GB", "HK", "HR", "JP", "KW", "MA", "MK", "NO", "NZ", "RS", "RU", "SA", "SE", "US", "XM"]);
  for (const a of Object.keys(P10_EXCLUDED)) assert.ok(CBPOL_AREAS.includes(a), `${a} is in WS_CBPOL`);
  // Ids: unique ISO-style codes; the legacy code for a pre-euro member, whose BIS series is in euro.
  const ids = P10_EXPECTED.map((a) => P10_CURRENCIES[a].id);
  assert.equal(new Set(ids).size, ids.length);
  for (const a of P10_EXPECTED) {
    const c = P10_CURRENCIES[a];
    assert.match(c.id, /^[A-Z]{3}$/);
    if (EURO_MEMBERS.includes(a)) {
      assert.equal(c.xru, "EUR", a);
      assert.equal(P10_EURO_EXIT[a], a === "GR" ? "2001-01" : "1999-01", a);
    } else {
      assert.equal(c.xru, c.id, a);
      assert.equal(P10_EURO_EXIT[a], undefined, a);
    }
  }
  assert.deepEqual(
    EURO_MEMBERS.map((a) => P10_CURRENCIES[a].id),
    ["ATS", "BEF", "ESP", "FRF", "GRD", "ITL", "NLG", "PTE"],
  );
  // The rule, not the list, decides: a new economy in the file is a member, and the build refuses it until it has a currency and an XRU request.
  assert.ok(p10Areas([...CBPOL_AREAS, "SG"]).includes("SG"));
  const d = synth("2000-01", 6, 1);
  d.cbpol.set("SG", series("2000-01", [1, 1, 1, 1, 1, 1]));
  assert.throws(() => buildEmFxPanelFrom(d, []), /WS_CBPOL economy SG is a member by the A17 rule but has no currency/);
});

test("the build refuses a member without its WS_XRU series, a series in another currency, or no US rate", () => {
  const months = ["2000-01", "2000-02"];
  const cb = { US: series(months[0], [5, 5]), TR: series(months[0], [40, 40]) };
  assert.throws(() => buildEmFxPanelFrom(data({ cbpol: cb, xru: {} }), []), /member TR has no WS_XRU series/);
  const wrong = data({ cbpol: cb, xru: { TR: series(months[0], [1, 2]) } });
  wrong.xru.get("TR")!.currency = "TRL";
  assert.throws(() => buildEmFxPanelFrom(wrong, []), /TR's WS_XRU series is in TRL, not TRY/);
  assert.throws(() => buildEmFxPanelFrom(data({ cbpol: { TR: cb.TR }, xru: { TR: series(months[0], [1, 2]) } }), []), /no US policy rate/);
});

// ---------------------------------------------------------------------------
// Returns and carry (A17)
// ---------------------------------------------------------------------------

test("excess return and carry against a hand computation; S is the inverse of XRU; a missing month stays missing", () => {
  const from = "2010-01";
  const d = data({
    cbpol: { US: series(from, [0.25, 0.5, 0.5, 0.75]), TR: series(from, [8, 9, 10, 11]), KR: series(from, [2, 2, 2.25, NaN]) },
    xru: { TR: series(from, [1.5, 1.6, NaN, 1.55]), KR: series(from, [1100, 1150, 1120, 1130]) },
    eerB: { TR: new Map() },
    eerN: { KR: new Map() },
  });
  const p = buildEmFxPanelFrom(d, [{ name: "bis/x.csv", url: "https://example.org", licence: "test" }]);
  assert.equal(p.id, "P10");
  assert.equal(p.label, P10_LABEL);
  assert.equal(p.basis, P10_BASIS);
  assert.equal(p.averaged, false);
  assert.deepEqual(p.sources, [{ name: "bis/x.csv", url: "https://example.org", licence: "test" }]);
  assert.deepEqual(p.months, ["2010-02", "2010-03", "2010-04"]);
  assert.deepEqual(p.members.map((m) => [m.id, m.label]), [
    ["KRW", "Korean won"],
    ["TRY", "Turkish lira"],
  ]);
  const tr = member(p, "TRY");
  close(tr.excess[0], ((1 / 1.6 / (1 / 1.5)) * (1 + 0.08 / 12)) / (1 + 0.0025 / 12) - 1);
  close(tr.excess[0], emfxExcessReturn(1 / 1.5, 1 / 1.6, 0.08, 0.0025));
  nan(tr.excess[1], "TRY 2010-03 (no spot)");
  nan(tr.excess[2], "TRY 2010-04 (no spot at t − 1)");
  [0.09 - 0.005, 0.1 - 0.005, 0.11 - 0.0075].forEach((c, k) => close(tr.inputs.carry[k], c));
  const kr = member(p, "KRW");
  close(kr.excess[0], ((1100 / 1150) * (1 + 0.02 / 12)) / (1 + 0.0025 / 12) - 1);
  close(kr.excess[1], ((1150 / 1120) * (1 + 0.02 / 12)) / (1 + 0.005 / 12) - 1);
  close(kr.excess[2], ((1120 / 1130) * (1 + 0.0225 / 12)) / (1 + 0.005 / 12) - 1);
  close(kr.inputs.carry[1], 0.0225 - 0.005);
  nan(kr.inputs.carry[2], "KRW carry with no policy rate");
  // KR's rate is missing in the last month, so a month after it would have no excess either: the calendar ends with the last excess.
  const shorter = buildEmFxPanelFrom(data({ cbpol: { US: series(from, [1, 1, 1, 1]), KR: series(from, [2, 2, NaN, 2]) }, xru: { KR: series(from, [1, 2, 3, 4]) }, eerN: { KR: new Map() } }), []);
  assert.deepEqual(shorter.months, ["2010-02", "2010-03"]);
  // Neither economy has 24 months of spot changes, nor a real effective rate with 67 months of history.
  for (const m of p.members) {
    assert.deepEqual([...m.inputs.eligible], [0, 0, 0]);
    for (const v of m.inputs.value) nan(v, `${m.id} value`);
  }
  assert.deepEqual(Object.keys(tr.inputs).sort(), ["carry", "eligible", "value"]);
  // The formula is P3's: a spot that does not move earns the rate differential.
  close(emfxExcessReturn(0.5, 0.5, 0.12, 0.06), (1 + 0.01) / (1 + 0.005) - 1);
  nan(emfxExcessReturn(0, 0.5, 0.1, 0.05));
});

test("a pre-euro member has no values from its euro adoption on (GR from 2001-01), and a member with no real effective rate has no value input", () => {
  const from = "1998-06";
  const n = monthDiff(from, "2001-06") + 1;
  const flat = (v: number) => series(from, Array.from({ length: n }, () => v));
  const d = data({
    cbpol: { US: flat(5), FR: flat(3), GR: flat(10), ZA: flat(12) },
    xru: { FR: series(from, Array.from({ length: n }, (_, k) => 1 + 0.01 * k)), GR: series(from, Array.from({ length: n }, (_, k) => 2 + 0.01 * k)), ZA: series(from, Array.from({ length: n }, (_, k) => 5 + 0.1 * k)) },
  });
  const p = buildEmFxPanelFrom(d, []);
  const fr = member(p, "FRF");
  const gr = member(p, "GRD");
  assert.ok(Number.isFinite(fr.excess[at(p, "1998-12")]));
  assert.equal(fr.inputs.eligible[at(p, "1998-12")], 0);
  for (let k = at(p, "1999-01"); k < p.months.length; k++) {
    for (const [name, v] of [["excess", fr.excess], ...Object.entries(fr.inputs)] as const) nan(v[k], `FRF ${name} ${p.months[k]}`);
  }
  assert.ok(Number.isFinite(gr.excess[at(p, "2000-12")]));
  assert.ok(Number.isFinite(gr.inputs.carry[at(p, "2000-12")]));
  for (let k = at(p, "2001-01"); k < p.months.length; k++) for (const [name, v] of [["excess", gr.excess], ...Object.entries(gr.inputs)] as const) nan(v[k], `GRD ${name} ${p.months[k]}`);
  // ZA is not a euro member: its values run to the end; it has no EER in this data, so no value input.
  assert.ok(Number.isFinite(member(p, "ZAR").excess[p.months.length - 1]));
  for (const v of member(p, "ZAR").inputs.value) nan(v, "ZAR value");
  assert.equal(p.months[p.months.length - 1], "2001-06");
});

// ---------------------------------------------------------------------------
// Eligibility (A19)
// ---------------------------------------------------------------------------

test("the trailing annualised volatility is the sample sd of the finite changes in the window, times √12, with at least 24 of them", () => {
  const r = rng(7);
  const x = Array.from({ length: 50 }, () => r() - 0.5);
  x[30] = NaN;
  const v = trailingAnnualVol(x);
  for (let t = 0; t < 50; t++) {
    const w = x.slice(Math.max(0, t - 35), t + 1).filter(Number.isFinite);
    if (w.length < 24) {
      nan(v[t], `t = ${t}`);
      continue;
    }
    const mean = w.reduce((s, y) => s + y, 0) / w.length;
    close(v[t], Math.sqrt(w.reduce((s, y) => s + (y - mean) ** 2, 0) / (w.length - 1)) * Math.sqrt(12), 1e-12);
  }
  assert.ok(Number.isFinite(v[23]) && Number.isNaN(v[22]), "24 values from index 0 reach index 23");
});

test("eligibility: 1 only with a finite rate at most 50% and at least 3% annualised spot volatility over 36 months (24 changes or more)", () => {
  const n = 60;
  // A floating spot: log changes of ±4% alternate (annualised sd ≈ 0.14).
  const floating = Array.from({ length: n }, (_, k) => Math.exp(0.04 * (k % 2)));
  const rate = Array.from({ length: n }, () => 0.05);
  const e = eligibility(floating, rate);
  assert.deepEqual([...e.slice(0, 24)], Array(24).fill(0), "fewer than 24 changes before index 24");
  assert.deepEqual([...e.slice(24)], Array(n - 24).fill(1));
  // A peg: no spot change in the window gives 0 (sd 0).
  assert.deepEqual([...eligibility(Array(n).fill(3.75), rate)], Array(n).fill(0));
  // A float that pegs from index 30: eligible while the window still holds enough float, 0 once the 36-month window is all peg.
  const pegged = Array.from({ length: 80 }, (_, k) => (k < 30 ? floating[k] : floating[29]));
  const ep = eligibility(pegged, Array(80).fill(0.05));
  assert.equal(ep[30], 1);
  assert.equal(ep[65], 0, "the window 30 .. 65 is all peg");
  assert.equal(ep[79], 0);
  // A rate above 50% (60%) gives 0; exactly 50% is allowed; a missing rate gives 0.
  const hot = rate.map((x, k) => (k === 40 ? 0.6 : k === 41 ? P10_RATE_CAP : k === 42 ? NaN : x));
  const eh = eligibility(floating, hot);
  assert.deepEqual([eh[39], eh[40], eh[41], eh[42], eh[43]], [1, 0, 1, 0, 1]);
  // Too few changes: a spot missing every other month has no consecutive pair, so no change at all.
  const gappy = floating.map((s, k) => (k % 2 ? NaN : s));
  assert.deepEqual([...eligibility(gappy, rate)], Array(n).fill(0));
  // Just below the 3% floor: log changes of ±0.8% alternating (annualised sd about 0.028).
  const quiet = Array.from({ length: n }, (_, k) => Math.exp(0.008 * (k % 2)));
  const vq = trailingAnnualVol(Array.from({ length: n }, (_, k) => (k ? Math.log(quiet[k]) - Math.log(quiet[k - 1]) : NaN)));
  assert.ok(vq[n - 1] < P10_MIN_VOL, `${vq[n - 1]}`);
  assert.deepEqual([...eligibility(quiet, rate)], Array(n).fill(0));
});

test("in the panel, eligible reads the member's own policy rate and spot: a peg and a 60% rate are ineligible", () => {
  const from = "2000-01";
  const n = 48;
  const d = data({
    cbpol: { US: series(from, Array(n).fill(2)), TR: series(from, Array.from({ length: n }, (_, k) => (k === 40 ? 60 : 20))), TH: series(from, Array(n).fill(3)) },
    xru: { TR: series(from, Array.from({ length: n }, (_, k) => 1 + 0.05 * (k % 2))), TH: series(from, Array(n).fill(40)) },
  });
  const p = buildEmFxPanelFrom(d, []);
  const tr = member(p, "TRY").inputs.eligible;
  const th = member(p, "THB").inputs.eligible;
  assert.equal(tr[at(p, addMonths(from, 39))], 1);
  assert.equal(tr[at(p, addMonths(from, 40))], 0, "60% a year");
  assert.equal(tr[at(p, addMonths(from, 41))], 1);
  assert.ok([...th].every((x) => x === 0), "a pegged spot");
});

test("A19 (c): a month after a policy rate above 50% has no excess return; the cap itself and a high rate at t do not blank it", () => {
  const from = "2000-01";
  const n = 12;
  const rate = [20, 60, 20, 50, 20, 20, 20, 20, 20, 20, 20, 20];
  const d = data({
    cbpol: { US: series(from, Array(n).fill(2)), TR: series(from, rate), TH: series(from, Array(n).fill(3)) },
    xru: { TR: series(from, Array.from({ length: n }, (_, k) => 1 + 0.1 * k)), TH: series(from, Array.from({ length: n }, (_, k) => 30 + k)) },
  });
  const p = buildEmFxPanelFrom(d, []);
  const tr = member(p, "TRY");
  assert.ok(Number.isFinite(tr.excess[at(p, "2000-02")]), "the rate at t (60%) does not blank t's return, which accrues t − 1's 20%");
  nan(tr.excess[at(p, "2000-03")], "after a 60% month");
  close(tr.excess[at(p, "2000-05")], ((1 / 1.4 / (1 / 1.3)) * (1 + 0.5 / 12)) / (1 + 0.02 / 12) - 1);
  assert.equal(tr.inputs.eligible[at(p, "2000-02")], 0, "A19 (a) still gates the score at the 60% month");
  assert.ok(Number.isFinite(tr.inputs.carry[at(p, "2000-02")]), "carry is the rate gap, kept");
  assert.ok(Number.isFinite(member(p, "THB").excess[at(p, "2000-03")]), "only the member's own rate counts");
});

test("A19 (d): the separate-market table names P10 economies only, in order, with documentation, and is the verified research's", () => {
  const table = Object.entries(P10_SEPARATE_MARKET).map(([a, ps]) => [a, ps.map((p) => `${p.from}..${p.to}`)]);
  assert.deepEqual(table, [
    ["BE", ["1972-01..1990-03"]],
    ["FR", ["1972-01..1974-03"]],
    ["IT", ["1973-01..1974-03"]],
    ["NL", ["1972-01..1974-01"]],
    ["IS", ["2008-10..2019-03"]],
    ["BR", ["1989-01..1999-01"]],
    ["ZA", ["1981-01..1983-02", "1985-09..1995-03"]],
    ["IN", ["1992-03..1993-02"]],
    ["TH", ["2006-12..2008-03"]],
  ]);
  for (const [a, ps] of Object.entries(P10_SEPARATE_MARKET)) {
    assert.ok(P10_EXPECTED.includes(a), `${a} is a P10 economy`);
    ps.forEach((p, i) => {
      assert.match(p.from, /^\d{4}-(0[1-9]|1[0-2])$/);
      assert.match(p.to, /^\d{4}-(0[1-9]|1[0-2])$/);
      assert.ok(p.from <= p.to && p.from >= "1972-01", `${a} ${p.from}..${p.to}`);
      if (i > 0) assert.ok(ps[i - 1].to < p.from, `${a}: periods in order, not overlapping`);
      assert.match(p.source, /https:\/\//, `${a}: a source URL`);
      assert.ok(p.market.length > 20);
    });
  }
  const record = readFileSync(path.join(process.cwd(), "research", "v2", "p10-separate-markets.md"), "utf8");
  for (const [a, ps] of Object.entries(P10_SEPARATE_MARKET)) {
    const row = record.split("\n").find((l) => l.startsWith(`| ${a} |`));
    assert.ok(row, `${a} is in the research record`);
    assert.ok(row.includes(ps.map((p) => `${p.from} to ${p.to}`).join("; ")), `${a}: the record's months are the table's`);
  }
  assert.equal(record.split("\n").filter((l) => /^\| [A-Z]{2} \|/.test(l)).length, P10_EXPECTED.length, "the record covers every P10 economy");
});

test("A19 (d): in a separate-market month a member has no score, inputs or excess return, nor a return in the month after", () => {
  // 84 months, long enough for the eligibility gate (36 months) and the value input (67) to be live in the period.
  const from = "2000-01";
  const n = 84;
  const d = data({
    cbpol: { US: series(from, Array(n).fill(2)), ZA: series(from, Array(n).fill(10)), TH: series(from, Array(n).fill(3)) },
    xru: { ZA: series(from, Array.from({ length: n }, (_, k) => 1 + 0.05 * (k % 2) + 0.002 * k)), TH: series(from, Array.from({ length: n }, (_, k) => 30 + 2 * (k % 3))) },
    eerN: { ZA: series(from, Array.from({ length: n }, (_, k) => 100 + (k % 7))), TH: series(from, Array.from({ length: n }, (_, k) => 90 + (k % 5))) },
  });
  const period = ["2006-04", "2006-05"];
  const separateMarket = { ZA: [{ from: "2006-04", to: "2006-05", market: "financial rand", source: "test" }] };
  const plain = buildEmFxPanelFrom(d, [], { separateMarket: {} });
  const p = buildEmFxPanelFrom(d, [], { separateMarket });
  assert.deepEqual(p.months, plain.months);
  const j = p.members.findIndex((m) => m.id === "ZAR");
  const za0 = plain.members[j];
  const za = p.members[j];
  // Without the rule every input is live in the period, so each assertion below tests the blanking itself.
  for (const m of [...period, "2006-06"]) {
    const k = at(p, m);
    assert.ok(Number.isFinite(za0.excess[k]) && Number.isFinite(za0.inputs.carry[k]) && Number.isFinite(za0.inputs.value[k]), m);
    assert.equal(za0.inputs.eligible[k], 1, m);
  }
  const scores0 = ["carry", "value", "mom_0_3"].map((id) => computeSignal(plain, id)[j]);
  const scores = ["carry", "value", "mom_0_3"].map((id) => computeSignal(p, id)[j]);
  for (const m of period) {
    const k = at(p, m);
    nan(za.excess[k], m);
    nan(za.inputs.carry[k], m);
    nan(za.inputs.value[k], m);
    assert.notEqual(za.inputs.eligible[k], 1, m);
    scores0.forEach((s, i) => assert.ok(Number.isFinite(s[k]), `score ${i} live without the rule, ${m}`));
    scores.forEach((s, i) => nan(s[k], `score ${i}, ${m}`));
  }
  const k6 = at(p, "2006-06");
  nan(za.excess[k6], "the return from the last separate-market month");
  assert.equal(za.inputs.carry[k6], za0.inputs.carry[k6], "inputs after the period are untouched");
  assert.equal(za.inputs.eligible[k6], 1);
  assert.equal(za.excess[at(p, "2006-07")], za0.excess[at(p, "2006-07")]);
  assert.equal(za.excess[at(p, "2006-03")], za0.excess[at(p, "2006-03")]);
  const th = p.members.findIndex((m) => m.id === "THB");
  assert.deepEqual([...p.members[th].excess], [...plain.members[th].excess], "only the member's own periods count");
  assert.throws(() => buildEmFxPanelFrom(d, [], { separateMarket: { ZA: [{ from: "2000-05", to: "2000-04", market: "x", source: "x" }] } }), /runs from 2000-05 to 2000-04/);
});

// ---------------------------------------------------------------------------
// Value (A18)
// ---------------------------------------------------------------------------

test("value at t: minus the log of R at t − 1 less the mean log of R over t − 67 .. t − 55; R at t is not read", () => {
  const from = "1990-01";
  const r = rng(3);
  const R = series(from, Array.from({ length: 120 }, () => 80 + 40 * r()));
  const t = addMonths(from, 100);
  let s = 0;
  for (let k = 67; k >= 55; k--) s += Math.log(R.get(addMonths(t, -k))!);
  const want = -(Math.log(R.get(addMonths(t, -1))!) - s / 13);
  close(fxValueAt(R, t), want);
  // Month t itself is not read (published after t ends), nor anything after it, nor t − 54 .. t − 2, nor before t − 67.
  const R2 = new Map(R);
  for (const k of [0, 1, 5, -2, -30, -54, -68, -90]) R2.set(addMonths(t, k), 1);
  close(fxValueAt(R2, t), want);
  // Every base month and t − 1 must be present (and positive).
  for (const k of [1, 55, 61, 67]) {
    const R3 = new Map(R);
    R3.delete(addMonths(t, -k));
    nan(fxValueAt(R3, t), `without t − ${k}`);
  }
  // The earliest month with a value is 67 months after the first R.
  nan(fxValueAt(R, addMonths(from, 66)));
  assert.ok(Number.isFinite(fxValueAt(R, addMonths(from, 67))));
  // A cheap currency (R fell) has a positive value.
  const falling = series(from, Array.from({ length: 80 }, (_, k) => 100 * 0.99 ** k));
  assert.ok(fxValueAt(falling, addMonths(from, 70)) > 0);
});

test("the value input takes the narrow basket where the economy is in it, else the broad one, on any calendar", () => {
  const from = "1990-01";
  const nar = series(from, Array.from({ length: 100 }, (_, k) => 100 + k));
  const brd = series(from, Array.from({ length: 100 }, (_, k) => 200 - k));
  const eer = { N: new Map([["KR", nar]]), B: new Map([["KR", brd], ["TR", brd]]) };
  assert.equal(eerFor(eer, "KR")!.basket, "N");
  assert.equal(eerFor(eer, "TR")!.basket, "B");
  assert.equal(eerFor(eer, "ZZ"), null);
  const months = monthRange("1995-06", "1998-03");
  const v = fxValueInputs(eer, months, [
    { id: "KRW", area: "KR" },
    { id: "TRY", area: "TR" },
  ]);
  months.forEach((m, k) => {
    same(v.get("KRW")![k], fxValueAt(nar, m), `KRW ${m}`);
    same(v.get("TRY")![k], fxValueAt(brd, m), `TRY ${m}`);
  });
  assert.ok(Number.isFinite(v.get("KRW")![months.indexOf("1995-08")]) && Number.isNaN(v.get("KRW")![months.indexOf("1995-07")]), "the first value is 67 months after the first R");
  assert.notEqual(v.get("KRW")![months.length - 1], v.get("TRY")![months.length - 1]);
  assert.throws(() => fxValueInputs(eer, months, [{ id: "X", area: "ZZ" }]), /no real effective exchange rate for ZZ/);
  // completeBefore: a month not over at fetch time is not read.
  const cut = fxValueInputs(eer, months, [{ id: "KRW", area: "KR" }], { completeBefore: "1997-01" }).get("KRW")!;
  assert.ok(Number.isFinite(cut[months.indexOf("1997-01")]), "reads 1996-12 only");
  nan(cut[months.indexOf("1997-02")], "would read 1997-01");
});

test("P3's EUR value chain-links Germany's narrow rate before 1999-01 to the euro area's from 1999-01; the other nine read their own narrow rate", () => {
  const from = "1990-01";
  const n = 160;
  const r = rng(11);
  const mk = () => series(from, Array.from({ length: n }, () => 70 + 60 * r()));
  const N = new Map(["AU", "CA", "CH", "DK", "GB", "JP", "NO", "NZ", "SE", "DE", "XM"].map((a) => [a, mk()]));
  const eer = { N, B: new Map<string, MonthlyMap>() };
  const months = monthRange("1996-01", "2002-12");
  const v = p3ValueInputs(eer, months);
  assert.deepEqual([...v.keys()], ["AUD", "CAD", "CHF", "DKK", "EUR", "GBP", "JPY", "NOK", "NZD", "SEK"]);
  assert.deepEqual(P3_VALUE_MEMBERS.map((m) => m.id), [...v.keys()]);
  assert.match(P3_VALUE_NOTE, /chain-linked at 1999-01/);
  months.forEach((m, k) => same(v.get("JPY")![k], fxValueAt(N.get("JP")!, m), `JPY ${m}`));
  // By hand: the linked series is DE before 1999-01 and XM · DE(1999-01)/XM(1999-01) from it.
  const de = N.get("DE")!;
  const xm = N.get("XM")!;
  const scale = de.get("1999-01")! / xm.get("1999-01")!;
  const linked = (m: Month) => (m < "1999-01" ? de.get(m)! : xm.get(m)! * scale);
  for (const t of ["1998-12", "1999-01", "1999-02", "2000-06", "2002-12"]) {
    let s = 0;
    for (let k = 67; k >= 55; k--) s += Math.log(linked(addMonths(t, -k)));
    close(v.get("EUR")![months.indexOf(t)], -(Math.log(linked(addMonths(t, -1))) - s / 13), 1e-12);
  }
  // 1998-12 and 1999-01 read Germany only; 2000-06 reads the euro area at t − 1 and Germany in the base.
  close(v.get("EUR")![months.indexOf("1999-01")], fxValueAt(de, "1999-01"));
  assert.notEqual(v.get("EUR")![months.indexOf("2000-06")], fxValueAt(de, "2000-06"));
  // The link needs both rates at 1999-01.
  const noLink = new Map(N);
  const xmGap = new Map(xm);
  xmGap.delete("1999-01");
  noLink.set("XM", xmGap);
  assert.throws(() => p3ValueInputs({ N: noLink, B: new Map() }, months), /chainLink: both series need a positive value at 1999-01/);
  assert.deepEqual([...chainLink(series("1998-11", [1, 2, 4]), series("1998-11", [10, 20, 30, 40]), "1999-01")], [
    ["1998-11", 1],
    ["1998-12", 2],
    ["1999-01", 4],
    ["1999-02", (40 * 4) / 30],
  ]);
});

// ---------------------------------------------------------------------------
// No look-ahead, missing months, months not over
// ---------------------------------------------------------------------------

test("no look-ahead: changing any data after month t never changes the excess return or an input at t or before", () => {
  const d = synth("1990-01", 156, 5);
  const base = buildEmFxPanelFrom(d, []);
  for (const t of ["1996-06", "1998-12", "2000-01", "2001-07"]) {
    const k = at(base, t);
    const changed = buildEmFxPanelFrom(perturb(d, (m) => m > t, monthDiff("1990-01", t)), []);
    assert.deepEqual(changed.months, base.months);
    const a = arrays(base);
    const b = arrays(changed);
    a.forEach(([name, v], i) => {
      for (let j = 0; j <= k; j++) assert.ok(Object.is(v[j], b[i][1][j]), `${name} at ${base.months[j]} changed by data after ${t}`);
    });
    // Not vacuous: the same change does move something after t.
    assert.ok(a.some(([, v], i) => v.some((x, j) => j > k && Number.isFinite(x) && !Object.is(x, b[i][1][j]))));
  }
  // The real effective rate of month t itself is not read at t (A18's one-month lag); month t's spot is (the excess return).
  const t = "2000-01";
  const k = at(base, t);
  const eerAtT = buildEmFxPanelFrom(perturb(d, (m) => m >= t, 9, "eer"), []);
  base.members.forEach((m, i) => assert.ok(Object.is(m.inputs.value[k], eerAtT.members[i].inputs.value[k]), m.id));
  const spotAtT = buildEmFxPanelFrom(perturb(d, (m) => m === t, 10, "xru"), []);
  assert.ok(base.members.some((m, i) => Number.isFinite(m.excess[k]) && m.excess[k] !== spotAtT.members[i].excess[k]));
  // Every input array is on the calendar, and every euro-area member is blank from its exit.
  for (const m of base.members) for (const v of [m.excess, ...Object.values(m.inputs)]) assert.equal(v.length, base.months.length);
  const fr = member(base, "FRF");
  for (let j = at(base, "1999-01"); j < base.months.length; j++) nan(fr.excess[j]);
});

test("no look-ahead, as vintages: a build from data through month t only gives every value at t and before exactly as the full build", () => {
  const d = synth("1990-01", 156, 13);
  // Make eligibility switch inside the sample, so a rule that peeked one month ahead would differ at the switch:
  // TH pegs from 1995-01 to 1998-12 (its volatility falls below 3%, then recovers); ZA's rate is 60% in 1997-04 .. 1997-07.
  const th = d.xru.get("TH")!.values;
  for (const m of monthRange("1995-01", "1998-12")) th.set(m, th.get("1994-12")!);
  for (const m of monthRange("1997-04", "1997-07")) d.cbpol.get("ZA")!.set(m, 60);
  const full = buildEmFxPanelFrom(d, []);
  const thE = member(full, "THB").inputs.eligible;
  const zaE = member(full, "ZAR").inputs.eligible;
  assert.ok(thE.some((x) => x === 1) && thE.slice(at(full, "1995-01")).some((x) => x === 0), "THB switches");
  assert.deepEqual([at(full, "1997-03"), at(full, "1997-04"), at(full, "1997-07"), at(full, "1997-08")].map((k) => zaE[k]), [1, 0, 0, 1]);
  const a = arrays(full);
  // Every month t: the vintage's last month equals the full build's month t.
  for (const t of monthRange("1990-02", "2002-12")) {
    const vintage = buildEmFxPanelFrom(d, [], { completeBefore: addMonths(t, 1) });
    assert.equal(vintage.months[0], full.months[0]);
    assert.equal(vintage.months[vintage.months.length - 1], t);
    const b = arrays(vintage);
    assert.deepEqual(b.map(([name]) => name), a.map(([name]) => name));
    const j = vintage.months.length - 1;
    b.forEach(([name, v], i) => assert.ok(Object.is(v[j], a[i][1][j]), `${name} at ${t}, data through ${t}`));
    // At a few vintages, every earlier month as well.
    if (["1995-08", "1998-12", "1999-01", "2000-12"].includes(t)) b.forEach(([name, v], i) => v.forEach((x, k) => assert.ok(Object.is(x, a[i][1][k]), `${name} at ${vintage.months[k]}, data through ${t}`)));
  }
  // P3's value, EUR splice included: the real effective rates from month t on are not read at t.
  const months = monthRange("1999-02", "2002-12");
  const p3 = p3ValueInputs(d.eer, months);
  for (const t of ["1999-02", "2000-07", "2002-12"]) {
    const v = p3ValueInputs(d.eer, months, { completeBefore: t });
    const k = months.indexOf(t);
    for (const [id, x] of p3) {
      assert.ok(Number.isFinite(x[k]), `${id} ${t}`);
      for (let j = 0; j <= k; j++) assert.ok(Object.is(v.get(id)![j], x[j]), `${id} ${months[j]} without the rates from ${t}`);
      for (let j = k + 1; j < months.length; j++) nan(v.get(id)![j], `${id} ${months[j]} reads a rate from ${t} or later`);
    }
  }
});

test("onMonths and p10Areas: values on a calendar, NaN where missing, no fill; the exclusions are the table's own keys", () => {
  const m = new Map([
    ["2000-01", 5],
    ["2000-03", Number.NaN],
    ["2000-04", 2.5],
  ]);
  const v = onMonths(["1999-12", "2000-01", "2000-02", "2000-03", "2000-04"], m, 0.01);
  nan(v[0]);
  close(v[1], 0.05);
  nan(v[2], "a missing month is not filled");
  nan(v[3]);
  close(v[4], 0.025);
  assert.deepEqual([...onMonths(["2000-01"], undefined)].map(Number.isNaN), [true]);
  assert.deepEqual(p10Areas(["ZA", "US", "constructor", "toString", "BR", "ZA"]), ["BR", "ZA", "constructor", "toString"]);
});

test("missing months stay missing: a gap in a spot, a member's rate or the US rate blanks only what reads it", () => {
  const d = synth("1995-01", 60, 21);
  const gapXru = "1998-03";
  const gapRate = "1998-07";
  const gapUs = "1998-10";
  const e = clone(d);
  e.xru.get("ZA")!.values.delete(gapXru);
  e.cbpol.get("ZA")!.delete(gapRate);
  e.cbpol.get("US")!.delete(gapUs);
  const p = buildEmFxPanelFrom(e, []);
  const q = buildEmFxPanelFrom(d, []);
  const za = member(p, "ZAR");
  const za0 = member(q, "ZAR");
  nan(za.excess[at(p, gapXru)]);
  nan(za.excess[at(p, addMonths(gapXru, 1))]);
  assert.ok(Number.isFinite(za.inputs.carry[at(p, gapXru)]));
  nan(za.inputs.carry[at(p, gapRate)]);
  assert.equal(za.inputs.eligible[at(p, gapRate)], 0);
  nan(za.excess[at(p, addMonths(gapRate, 1))], "reads the member's rate at t − 1");
  assert.ok(Number.isFinite(za.excess[at(p, gapRate)]));
  for (const m of p.members) {
    nan(m.inputs.carry[at(p, gapUs)], `${m.id} carry without a US rate`);
    nan(m.excess[at(p, addMonths(gapUs, 1))], `${m.id} excess without a US rate at t − 1`);
  }
  // Elsewhere nothing is filled or moved.
  for (const k of [at(p, "1997-01"), at(p, "1999-06")]) close(za.excess[k], za0.excess[k]);
});

test("months not over when the files were fetched are not read", () => {
  const d = synth("1995-01", 40, 4);
  const full = buildEmFxPanelFrom(d, []);
  const last = full.months[full.months.length - 1];
  const cut = buildEmFxPanelFrom(d, [], { completeBefore: last });
  assert.deepEqual(cut.months, full.months.slice(0, -1));
  arrays(cut).forEach(([name, v], i) => {
    for (let j = 0; j < v.length; j++) assert.ok(Object.is(v[j], arrays(full)[i][1][j]), `${name} ${cut.months[j]}`);
  });
  assert.equal(firstIncompleteMonth([null, "2026-12-22T20:09:49.831Z", "2027-01-02T00:00:00.000Z"]), "2026-12");
  assert.equal(firstIncompleteMonth([null]), null);
});

// ---------------------------------------------------------------------------
// From the cache, and the holdout
// ---------------------------------------------------------------------------

test("buildEmFxPanel reads the cached fixture files and names the four BIS files with the manifest's URLs and licences", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2p10-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const byUrl = new Map(BIS_KEYS.map((k) => [BIS_SPECS[k].url, readFileSync(path.join(FIX, BIS_SPECS[k].name))]));
  await fetchBis({ ...sb, fetcher: async (u) => byUrl.get(u)!, now: () => new Date("2026-12-22T00:00:00Z") }, 0);
  const p = buildEmFxPanel(sb);
  assert.deepEqual(
    p.sources,
    BIS_KEYS.map((k) => ({ name: `bis/${BIS_SPECS[k].name}`, url: BIS_SPECS[k].url, licence: BIS_SPECS[k].licence })),
  );
  assert.deepEqual(p.members.map((m) => m.id), P10_EXPECTED.map((a) => P10_CURRENCIES[a].id));
  assert.deepEqual(p.months, FIXTURE_MONTHS.slice(1));
  // CLP, 1998-11, from the fixture's formulas.
  const j = XRU_SERIES.findIndex(([a]) => a === "CL");
  const iCl = cbpolValue(CBPOL_AREAS.indexOf("CL"), 0) / 100;
  const iUs = cbpolValue(CBPOL_AREAS.indexOf("US"), 0) / 100;
  close(member(p, "CLP").excess[0], ((xruValue(j, 0) / xruValue(j, 1)) * (1 + iCl / 12)) / (1 + iUs / 12) - 1, 1e-12);
  close(member(p, "CLP").inputs.carry[0], cbpolValue(CBPOL_AREAS.indexOf("CL"), 1) / 100 - cbpolValue(CBPOL_AREAS.indexOf("US"), 1) / 100, 1e-12);
  // A19 (d) applies by default: Brazil's floating-rate market ran to 1999-01, so BRL has no return to 1999-02 (from 1999-01) and none of its inputs to 1999-01.
  const br = member(p, "BRL");
  for (const m of ["1998-11", "1998-12", "1999-01", "1999-02"]) nan(br.excess[at(p, m)], `BRL ${m}`);
  for (const m of ["1998-11", "1999-01"]) nan(br.inputs.carry[at(p, m)], `BRL carry ${m}`);
  assert.ok(Number.isFinite(br.excess[at(p, "1999-03")]) && Number.isFinite(br.inputs.carry[at(p, "1999-02")]));
  // The euro cut: FRF to 1998-12; GRD on.
  const fr = member(p, "FRF");
  assert.ok(Number.isFinite(fr.excess[at(p, "1998-12")]));
  for (const m of ["1999-01", "1999-02", "1999-03"]) nan(fr.excess[at(p, m)], `FRF ${m}`);
  assert.ok(Number.isFinite(member(p, "GRD").excess[at(p, "1999-03")]));
  // The fixture's missing cells: PH spot 1999-02, KR spot 1998-11 (OBS_STATUS L), TR rate 1998-12.
  nan(member(p, "PHP").excess[at(p, "1999-02")]);
  nan(member(p, "PHP").excess[at(p, "1999-03")]);
  nan(member(p, "KRW").excess[at(p, "1998-11")]);
  nan(member(p, "KRW").excess[at(p, "1998-12")]);
  nan(member(p, "TRY").inputs.carry[at(p, "1998-12")]);
  nan(member(p, "TRY").excess[at(p, "1999-01")]);
});

test("amendment A11's check sees the BIS files: a manifest recording other terms makes staleTerms list each of them", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2p10-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const byUrl = new Map(BIS_KEYS.map((k) => [BIS_SPECS[k].url, readFileSync(path.join(FIX, BIS_SPECS[k].name))]));
  await fetchBis({ ...sb, fetcher: async (u) => byUrl.get(u)!, now: () => new Date("2026-12-22T00:00:00Z") }, 0);
  const m = JSON.parse(readFileSync(sb.manifestFile, "utf8"));
  writeFileSync(sb.manifestFile, JSON.stringify({ ...m, entries: m.entries.map((e: { licence: string }) => ({ ...e, licence: "OLD TERMS" })) }));
  const p = buildEmFxPanel(sb);
  assert.ok(p.sources.every((x) => x.licence !== "OLD TERMS"), "a source line states the code's terms");
  const stale = staleTerms([p], manifestHashes([p], sb));
  assert.equal(stale.length, BIS_KEYS.length, stale.join("\n"));
});

test("the quarantine holds out P10 members by currency id under the section 3 rule", () => {
  const p = buildEmFxPanelFrom(synth("1960-01", 60, 8), []);
  const q = quarantine(p);
  assert.deepEqual(q.heldOut.sort(), p.members.map((m) => m.id).filter((id) => isHeldOut("P10", id)).sort());
  assert.ok(q.heldOut.length > 0 && q.members.length > 0);
  for (const m of q.members) for (let k = 0; k < q.months.indexOf("1964-01"); k++) nan(m.excess[k]);
});
