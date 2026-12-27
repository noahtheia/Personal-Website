// The live engine against the lab's own forecast and tiltBook, on synthetic
// panels (research/v2/PROTOCOL.md amendments A35 (d) and A41 (c) and (d)).

import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import { forecast } from "../lab/forecast.ts";
import { prepareBook, returnStats, tiltBook, trailingSd } from "../lab/portfolio.ts";
import { computeSignal } from "../lab/signals.ts";
import type { Month, Panel } from "../types.ts";
import { combinedLive, liveBook, type LiveBook, type LiveSpec } from "./engine.ts";
import { LIVE_ENTRIES } from "./rules.ts";

const START: Month = "1990-01";
const T0 = 320;
const T = 380;
const N = 12;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A panel of N members with a carry input that has a little forecasting power; members 0 and 1 start late. */
function panel(id: "P8" | "P13", seed: number): Panel {
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const months = monthRange(START, addMonths(START, T - 1));
  const members = Array.from({ length: N }, (_, i) => {
    const vol = 0.02 + 0.005 * i;
    const carry = new Float64Array(T);
    const excess = new Float64Array(T);
    let c = normal();
    for (let k = 0; k < T; k++) {
      excess[k] = Math.max(-0.5, vol * (0.1 * c + normal()));
      c = 0.95 * c + 0.3 * normal();
      carry[k] = c;
    }
    if (i < 2) {
      excess.fill(NaN, 0, 40);
      carry.fill(NaN, 0, 40);
    }
    const inputs: Record<string, Float64Array> = id === "P13" ? { carry } : {};
    return { id: `m${i}`, label: `m${i}`, excess, inputs };
  });
  return { id, label: id, months, members, basis: "", sources: [], averaged: true, ...(id === "P13" ? { publicationGap: 2 } : {}) };
}

const cut = (p: Panel, n: number, f: (v: Float64Array, i: number) => Float64Array = (v) => v): Panel => ({
  ...p,
  months: p.months.slice(0, n),
  members: p.members.map((m, i) => ({ ...m, excess: f(m.excess.slice(0, n), i), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, v.slice(0, n)])) })),
});
const specOf = (entry: 2 | 3, firstLive: Month): LiveSpec => ({ ...LIVE_ENTRIES[entry], firstLive });
const m = (k: number) => addMonths(START, k);

/** The whole panel, scored as exploration scores a trial. */
function lab(p: Panel, s: LiveSpec, scaleLag = s.scaleLag ?? 0) {
  const excess = p.members.map((x) => x.excess);
  const fc = forecast(computeSignal(p, s.signal), excess, { event: "relative", h: s.h, gap: s.gap }, p.months);
  return { fc, book: tiltBook(prepareBook(excess), { p: fc.p, centre: fc.clim }, { event: "relative", h: s.h, gap: s.gap, scaleLag, costBp: s.costBp, keepWeights: true }) };
}

const runAll = (b: LiveBook, p: Panel, from: number, to = T - 1, skip: readonly number[] = []) => {
  for (let t = from; t <= to; t++) if (!skip.includes(t)) b.run({ formation: m(t), panel: cut(p, t + 1) });
};

test("with complete data, probabilities, returns and weights are the lab's own", () => {
  for (const [entry, id, lag] of [
    [2, "P13", 2],
    // The price panel's run for t has returns through t and trades at the end of t + 1, so its scale is a month older (A35 (d)).
    [3, "P8", 1],
  ] as const) {
    const p = panel(id, 7 + entry);
    const s = specOf(entry, m(T0 + 1));
    const { fc, book } = lab(p, s, lag);
    const b = liveBook(cut(p, T0), s);
    runAll(b, p, T0 + 1);
    const got = b.inspect();
    assert.ok(fc.firstForecast > 0 && fc.firstForecast < T0);
    for (let t = 0; t < T; t++) {
      assert.ok(Object.is(got.clim[t], fc.clim[t]), `clim ${t}`);
      for (let i = 0; i < N; i++) assert.ok(Object.is(got.p[i][t], fc.p[i][t]), `p ${i} ${t}`);
      assert.ok(Object.is(got.unscaled[t], book.unscaled[t]), `unscaled ${t}`);
    }
    // The first trade adds the third live formation, from cash.
    const first = T0 + 3 + s.gap;
    assert.equal(got.firstReturn, m(first + 1));
    let n = 0;
    for (const [t, tr] of got.trades) {
      if (t < first) {
        assert.ok(tr.held.every((w) => w === 0) && tr.tau === 0);
        continue;
      }
      if (t >= T) continue;
      n++;
      assert.equal(tr.k, book.scale[t]);
      tr.held.forEach((w, i) => assert.equal(w, book.weights![i][t]));
      if (t === first) assert.equal(tr.tau, tr.held.reduce((a, w) => a + Math.abs(w), 0));
      else assert.equal(tr.tau, book.turnover[t]);
      if (t + 1 >= T || t === first) continue;
      assert.equal(got.net.get(m(t + 1)), book.net[t + 1]);
    }
    assert.ok(n > 40);
    assert.equal(got.net.get(m(first)), undefined);
    const r = b.record();
    assert.equal(r.liveMonths, T - T0 - 1);
    assert.equal(r.scoredMonths, T - T0 - 1 - s.h - s.gap);
    assert.equal(r.bookMonths, T - 1 - first);
    const returns = [...got.net.keys()].sort().map((k) => got.net.get(k)!);
    assert.equal(r.netSharpe, returnStats(returns, 5).sharpe);
  }
});

test("the record scores each issued probability against the clipped climatology issued with it", () => {
  const p = panel("P13", 3);
  const s = specOf(2, m(T0));
  const b = liveBook(cut(p, T0), s);
  let sp = 0;
  let sc = 0;
  let n = 0;
  const issued = new Map<Month, { clim: number; p: Record<string, number> }>();
  for (let t = T0; t < T; t++) {
    const r = b.run({ formation: m(t), panel: cut(p, t + 1) });
    issued.set(m(t), r.forecast!);
    for (const o of r.outcomes) {
      const f = issued.get(o.formation)!;
      for (const [id, y] of Object.entries(o.y)) {
        sp += (f.p[id] - y) ** 2;
        sc += (f.clim - y) ** 2;
        n++;
      }
    }
  }
  const r = b.record();
  assert.equal(r.forecasts, n);
  assert.ok(Math.abs(r.brier! - sp / n) < 1e-12 && Math.abs(r.climBrier! - sc / n) < 1e-12);
  assert.ok(Math.abs(r.bss! - (1 - sp / sc)) < 1e-9);
});

test("returns that arrive later delay outcomes and the scale, and never count as zero", () => {
  const p = panel("P8", 11);
  const s = specOf(3, m(T0 + 2));
  const full = lab(p, s);
  const b = liveBook(cut(p, T0), s);
  // No T-bill rate for the last two months of each run's panel.
  const late = (t: number) => cut(p, t + 1, (v) => v.map((x, k) => (k > t - 2 ? NaN : x)));
  const when = new Map<Month, number>();
  for (let t = T0 + 2; t < T; t++) for (const o of b.run({ formation: m(t), panel: late(t) }).outcomes) when.set(o.formation, t);
  for (const [f, t] of when) assert.equal(t, monthDiff(START, f) + s.gap + s.h + 2);
  const got = b.inspect();
  // The map for t knows the outcomes the lab's map knew two months earlier.
  for (let t = T0 + 2; t < T; t++) for (let i = 0; i < N; i++) assert.equal(got.p[i][t], Math.min(0.95, Math.max(0.05, full.fc.clim[t - 2] + full.fc.b[t - 2] * full.fc.z[i][t])));
  for (let k = 200; k < T; k++) assert.equal(Number.isNaN(got.unscaled[k]), k > T - 3);
  assert.ok(got.unscaled.slice(200, T - 2).every((v) => v !== 0));
  // The trade at the end of t + 1 is scaled on the 60 months of returns to t − 2.
  const t = T - 1;
  assert.equal(got.trades.get(t + 1)!.k, 0.1 / Math.sqrt(12) / trailingSd(got.unscaled, t - 2 - 59, t - 2, 36));
});

test("a missed month leaves its sleeve in cash, still trades, feeds the map and is never scored", () => {
  const p = panel("P13", 5);
  const s = specOf(2, m(T0));
  const { fc } = lab(p, s);
  const b = liveBook(cut(p, T0), s);
  const missed = [T0 + 1, T0 + 20];
  const seen: Month[] = [];
  for (let t = T0; t < T; t++) {
    if (missed.includes(t)) continue;
    seen.push(...b.run({ formation: m(t), panel: cut(p, t + 1) }).outcomes.map((o) => o.formation));
  }
  const got = b.inspect();
  for (const t of missed) assert.ok(!seen.includes(m(t)));
  for (let t = T0; t < T; t++) for (let i = 0; i < N; i++) assert.ok(Object.is(got.p[i][t], fc.p[i][t]));
  assert.equal(b.record().liveMonths, T - T0 - 2);
  // The third live formation is T0 + 3, since T0 + 1 was missed.
  assert.equal(got.firstReturn, m(T0 + 3 + s.gap + 1));
  // The trade that should have added the missed formation holds the other two sleeves only.
  const at = T0 + 20 + s.gap;
  const x = p.members.map((v) => v.excess);
  const inv = prepareBook(x).invVol;
  const w = (f: number) => {
    const d = fc.p.map((v) => v[f] - fc.clim[f]);
    const mu = d.reduce((a, v) => a + v, 0) / N;
    return d.map((v, i) => (v - mu) * inv[i][f]);
  };
  const tr = got.trades.get(at)!;
  const two = [w(at - s.gap - 1), w(at - s.gap - 2)];
  tr.held.forEach((h, i) => assert.ok(Math.abs(h - (tr.k * (two[0][i] + two[1][i])) / 3) < 1e-12));
  // The trade month of a run that never came was made at the next run, with returns to the run before it.
  const skipped = got.trades.get(T0 + 20 + s.issueLag)!;
  assert.equal(skipped.k, 0.1 / Math.sqrt(12) / trailingSd(got.unscaled.map((v, k) => (k > T0 + 19 ? NaN : v)), T0 + 20 - 59, T0 + 20, 36));
});

test("nothing fixed changes when a later panel fills in or alters a month", () => {
  const p = panel("P13", 9);
  const s = specOf(2, m(T0));
  const hole = T0 + 5;
  const holed = (t: number) => cut(p, t + 1, (v, i) => (i === 4 && t < hole + 9 ? v.map((x, k) => (k === hole ? NaN : x)) : v));
  const b = liveBook(cut(p, T0), s);
  const out = new Map<Month, Record<string, 0 | 1>>();
  let before: number | undefined;
  for (let t = T0; t < T; t++) {
    for (const o of b.run({ formation: m(t), panel: holed(t) }).outcomes) {
      assert.ok(!out.has(o.formation));
      out.set(o.formation, o.y);
    }
    if (t === hole) before = b.inspect().unscaled[hole];
  }
  // The three formations whose window holds the missing month were fixed without m4.
  for (let f = hole - s.gap - s.h; f <= hole - s.gap - 1; f++) if (f >= T0) assert.ok(!("m4" in out.get(m(f))!));
  assert.ok("m4" in out.get(m(hole))!);
  assert.equal(b.inspect().unscaled[hole], before);
});

test("a member without a price gets no forecast, and the others are standardised without it", () => {
  const p = panel("P8", 13);
  const s = specOf(3, m(T0));
  const b = liveBook(cut(p, T0), s);
  const { forecast: f } = b.run({ formation: m(T0), panel: cut(p, T0 + 1), without: new Set(["m3"]) });
  assert.ok(!("m3" in f!.p) && Object.keys(f!.p).length === N - 1);
  const rest = { ...cut(p, T0 + 1), members: cut(p, T0 + 1).members.filter((x) => x.id !== "m3") };
  const score = computeSignal(rest, s.signal).map((v) => v[T0]);
  const mean = score.reduce((a, v) => a + v, 0) / score.length;
  const sd = Math.sqrt(score.reduce((a, v) => a + (v - mean) ** 2, 0) / score.length);
  const all = lab(cut(p, T0 + 1), s).fc;
  rest.members.forEach((x, i) => assert.ok(Math.abs(f!.p[x.id] - (all.clim[T0] + (all.b[T0] * (score[i] - mean)) / sd)) < 1e-12));
});

test("runs must come in order, from the first live month, on the same members and calendar", () => {
  const p = panel("P8", 1);
  const b = liveBook(cut(p, T0), specOf(3, m(T0 + 1)));
  assert.throws(() => b.run({ formation: m(T0), panel: cut(p, T0 + 1) }), /before the first live month/);
  b.run({ formation: m(T0 + 1), panel: cut(p, T0 + 2) });
  assert.throws(() => b.run({ formation: m(T0 + 1), panel: cut(p, T0 + 2) }), /does not come after/);
  assert.throws(() => b.run({ formation: m(T0 + 2), panel: cut(p, T0 + 2) }), /calendar/);
  const other = cut(p, T0 + 3);
  assert.throws(() => b.run({ formation: m(T0 + 2), panel: { ...other, members: [...other.members].reverse() } }), /members changed/);
  assert.throws(() => liveBook(cut(p, T0), specOf(3, m(T0 - 1))), /inside the exploration calendar/);
});

test("the combined book holds each running entry at a third and waits for a running book's return", () => {
  const a = panel("P13", 21);
  const c = panel("P8", 22);
  const f2 = liveBook(cut(a, T0), specOf(2, m(T0)));
  const f3 = liveBook(cut(c, T0), specOf(3, m(T0)));
  assert.deepEqual(combinedLive([f2, f3]), { bookMonths: 0, netSharpe: null });
  runAll(f3, c, T0, T0 + 20);
  runAll(f2, a, T0, T0 + 15);
  const n3 = f3.inspect().net;
  const n2 = f2.inspect().net;
  // Entry 3's book starts two months before entry 2's.
  assert.equal(monthDiff(f3.inspect().firstReturn!, f2.inspect().firstReturn!), 2);
  const months = [...n3.keys()].sort().filter((k) => k < f2.inspect().firstReturn! || n2.has(k));
  const want = months.map((k) => n3.get(k)! / 3 + (n2.has(k) ? n2.get(k)! / 3 : 0));
  assert.ok(months.length < n3.size);
  const got = combinedLive([f2, f3]);
  assert.equal(got.bookMonths, months.length);
  assert.ok(Math.abs(got.netSharpe! - returnStats(want, 5).sharpe) < 1e-9);
});
