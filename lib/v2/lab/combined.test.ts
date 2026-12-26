// The combined book (lib/v2/lab/combined.ts; amendments A33 (f), A34 (c)),
// checked against hand-worked cases and against a second implementation written
// from the protocol's text (maps keyed by month and member, no shared code but
// the panels' books). Synthetic data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, monthRange } from "../../regime/months.ts";
import type { Month, PanelId } from "../types.ts";
import { combinedDsr, combinedLargestMonth, combinedStats, combineSleeves, COMBINED_NW_LAG, sleeveBook, sleeveCorrelations, sleeveStats, type EntryHoldings, type SleeveInput } from "./combined.ts";
import { driftTurnover } from "./diagnostics.ts";
import { CAP_MULTIPLE } from "./ledger.ts";
import { deflatedSharpe, neweyWestT, maxDrawdown, prepareBook, tiltBook, trialSharpeVariance } from "./portfolio.ts";

const close = (a: number, b: number, what = "", tol = 1e-12) => assert.ok((Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a)), `${what}: ${a} vs ${b}`);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Made = { months: Month[]; holdings: EntryHoldings; book: ReturnType<typeof tiltBook> };

/** A tilt book of random probabilities on the given returns, as an entry's holdings. */
function entry(ids: string[], excess: Float64Array[], months: Month[], o: { seed: number; h: number; from: number; gap?: number; costBp?: number; event?: "relative" | "directional"; wild?: boolean }): Made {
  const u = rng(o.seed);
  const p = ids.map((_, i) => Float64Array.from(months, (_m, t) => (t < o.from ? NaN : o.wild && i === 0 ? 0.95 : 0.45 + 0.1 * u())));
  const book = tiltBook(prepareBook(excess), { p, centre: 0.5 }, { event: o.event ?? "relative", h: o.h, gap: o.gap ?? 0, costBp: o.costBp ?? 10, keepWeights: true, months });
  return { months, book, holdings: { members: ids, excess, book } };
}

function returns(n: number, T: number, seed: number, sd = 0.04): Float64Array[] {
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return Array.from({ length: n }, () => Float64Array.from({ length: T }, () => 0.002 + sd * normal()));
}

const names = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag}${i}`);

/** Three panels with different calendars: P8 (one entry, gap 1), P9 (two entries over overlapping member sets), P13 (one entry, starting later and ending later). */
function world() {
  const T8 = 240;
  const m8 = monthRange("1980-02", addMonths("1980-02", T8 - 1));
  const x8 = returns(6, T8, 1, 0.06);
  x8[2][200] = NaN;
  const m9 = monthRange("1979-01", addMonths("1979-01", 219));
  const x9 = returns(8, 220, 2);
  const m13 = monthRange("1982-05", addMonths("1982-05", 229));
  const x13 = returns(5, 230, 3, 0.02);
  const p8 = entry(names(6, "c"), x8, m8, { seed: 11, h: 3, from: 30, gap: 1, costBp: 20, wild: true });
  // Entry A holds members 0..5, entry B members 3..7 (other rows), as entry 1's held-out set and B's broad set overlap.
  const a = entry(names(6, "a"), x9.slice(0, 6), m9, { seed: 12, h: 3, from: 30 });
  const b = entry(["a5", "a3", "a4", "a6", "a7"], [x9[5], x9[3], x9[4], x9[6], x9[7]], m9, { seed: 13, h: 1, from: 50, event: "directional" });
  const p13 = entry(names(5, "b"), x13, m13, { seed: 14, h: 3, from: 40, gap: 3, costBp: 20 });
  const inputs = (capMultiple: SleeveInput["capMultiple"]): SleeveInput[] => [
    { panel: "P8", months: m8, costBp: 20, entries: [p8.holdings], capMultiple },
    { panel: "P9", months: m9, costBp: 10, entries: [a.holdings, b.holdings], capMultiple },
    { panel: "P13", months: m13, costBp: 20, entries: [p13.holdings], capMultiple },
  ];
  return { inputs, p8, a, b, p13 };
}

// ---------------------------------------------------------------- a second implementation, from the protocol's words

type Ref = { gross: Map<Month, number>; net: Map<Month, number>; tau: Map<Month, number>; held: Map<Month, Map<string, number>>; x: Map<string, Map<Month, number>> };

/** A34 (c)'s sleeve: held(m) after the trade at the end of month m; gross(m) = Σ held(m − 1)·x(m). */
function refSleeve(s: SleeveInput): Ref {
  const x = new Map<string, Map<Month, number>>();
  for (const e of s.entries) e.members.forEach((id, i) => s.months.forEach((m, k) => {
    if (!x.has(id)) x.set(id, new Map());
    if (Number.isFinite(e.excess[i][k])) x.get(id)!.set(m, e.excess[i][k]);
  }));
  const base = new Map<Month, Map<string, number>>();
  let start: number | null = null;
  s.months.forEach((m, k) => {
    const w = new Map<string, number>();
    for (const e of s.entries) {
      if (!Number.isFinite(e.book.turnover[k])) continue;
      if (start === null) start = k;
      e.members.forEach((id, i) => w.set(id, (w.get(id) ?? 0) + e.book.weights![i][k] / s.entries.length));
    }
    if (s.capMultiple !== null) {
      const sizes = [...w.values()].map(Math.abs).filter((v) => v > 0);
      const cap = (s.capMultiple * sizes.reduce((p, q) => p + q, 0)) / sizes.length;
      for (const [id, v] of w) if (Math.abs(v) > cap) w.set(id, v > 0 ? cap : -cap);
    }
    base.set(m, w);
  });
  const earn = (w: Map<string, number>, m: Month) => [...w].reduce((sum, [id, v]) => sum + v * (x.get(id)!.get(m) ?? 0), 0);
  const held = new Map<Month, Map<string, number>>();
  const live = new Set<Month>();
  if (s.entries.length === 1) {
    s.months.forEach((m, k) => {
      if (!Number.isFinite(s.entries[0].book.turnover[k])) return;
      live.add(m);
      held.set(m, base.get(m)!);
    });
  } else {
    const u: { k: number; v: number }[] = [];
    s.months.forEach((m, k) => {
      if (start !== null && k - 1 >= start) u.push({ k, v: earn(base.get(s.months[k - 1])!, m) });
      const last = u.filter((r) => r.k > k - 60 && r.k <= k).map((r) => r.v);
      if (last.length < 36) return;
      const mu = last.reduce((p, q) => p + q, 0) / last.length;
      const sd = Math.sqrt(last.reduce((p, q) => p + (q - mu) ** 2, 0) / (last.length - 1));
      live.add(m);
      held.set(m, new Map([...base.get(m)!].map(([id, v]) => [id, (v * 0.1) / Math.sqrt(12) / sd])));
    });
  }
  const gross = new Map<Month, number>();
  const net = new Map<Month, number>();
  const tau = new Map<Month, number>();
  s.months.forEach((m, k) => {
    if (k === 0) return;
    const before = s.months[k - 1];
    if (!live.has(before)) return;
    const now = held.get(before)!;
    const old = k >= 2 ? (held.get(s.months[k - 2]) ?? new Map<string, number>()) : new Map<string, number>();
    const t = [...new Set([...now.keys(), ...old.keys()])].reduce((sum, id) => sum + Math.abs((now.get(id) ?? 0) - (old.get(id) ?? 0)), 0);
    gross.set(m, earn(now, m));
    tau.set(m, t);
    net.set(m, earn(now, m) - (s.costBp / 10000) * t);
  });
  return { gross, net, tau, held, x };
}

function refSharpe(v: number[]): number {
  const mu = v.reduce((p, q) => p + q, 0) / v.length;
  return (mu / Math.sqrt(v.reduce((p, q) => p + (q - mu) ** 2, 0) / (v.length - 1))) * Math.sqrt(12);
}

for (const cap of [null, CAP_MULTIPLE] as const) {
  test(`the book and every reported line agree with a second implementation written from the protocol (${cap === null ? "the book" : "the capped variant"})`, () => {
    const inputs = world().inputs(cap);
    const refs = inputs.map(refSleeve);
    const built = inputs.map(sleeveBook);
    built.forEach((b, j) => {
      b.months.forEach((m, k) => {
        const what = `${b.panel} ${m}`;
        assert.equal(Number.isFinite(b.gross[k]), refs[j].gross.has(m), what);
        if (!refs[j].gross.has(m)) return;
        close(b.gross[k], refs[j].gross.get(m)!, `${what} gross`);
        close(b.net[k], refs[j].net.get(m)!, `${what} net`);
        close(b.turnover[k - 1], refs[j].tau.get(m)!, `${what} turnover`);
      });
    });
    const book = combineSleeves(built);
    const all = refs.flatMap((r) => [...r.gross.keys()]).sort();
    assert.deepEqual(book.months, monthRange(all[0], all[all.length - 1]));
    const sum = (k: "gross" | "net" | "tau", m: Month) => refs.reduce((p, r) => p + (r[k].get(m) ?? 0) / 3, 0);
    book.months.forEach((m, k) => {
      close(book.gross[k], sum("gross", m), `${m} gross`);
      close(book.net[k], sum("net", m), `${m} net`);
      close(book.turnover[k], sum("tau", m), `${m} turnover`);
      assert.equal(book.liveSleeves[k], refs.filter((r) => r.gross.has(m)).length);
    });
    // The statistics.
    const st = combinedStats(book);
    const g = book.months.map((m) => sum("gross", m));
    const n = book.months.map((m) => sum("net", m));
    assert.deepEqual([st.n, st.first, st.last], [g.length, all[0], all[all.length - 1]]);
    close(st.gross.sharpe, refSharpe(g), "gross Sharpe", 1e-10);
    close(st.net.sharpe, refSharpe(n), "net Sharpe", 1e-10);
    close(st.gross.nwT, neweyWestT(g, 5), "gross t", 1e-10);
    close(st.net.nwT, neweyWestT(n, 5), "net t", 1e-10);
    close(st.net.maxDrawdown, maxDrawdown(n), "drawdown", 1e-10);
    close(st.meanTurnover, book.months.reduce((p, m) => p + sum("tau", m), 0) / g.length, "turnover", 1e-10);
    const threeOf = (k: "gross" | "net") => book.months.filter((m) => refs.every((r) => r.gross.has(m))).map((m) => sum(k, m));
    assert.equal(st.allSleeves.n, threeOf("gross").length);
    close(st.allSleeves.sharpe, refSharpe(threeOf("gross")), "all-sleeve gross Sharpe", 1e-10);
    close(st.allSleeves.netSharpe, refSharpe(threeOf("net")), "all-sleeve net Sharpe", 1e-10);
    // (d)6: twice the cost, and drift trades from each sleeve's own weights and gross return.
    close(st.netSharpeTwiceCost, refSharpe(book.months.map((m) => refs.reduce((p, r) => p + (2 * (r.net.get(m) ?? 0) - (r.gross.get(m) ?? 0)) / 3, 0))), "twice the cost", 1e-10);
    const drift = (r: Ref, s: SleeveInput, m: Month) => {
      if (!r.gross.has(m)) return 0;
      const t = addMonths(m, -1);
      const now = r.held.get(t)!;
      const old = r.held.get(addMonths(t, -1)) ?? new Map<string, number>();
      const growth = 1 + (r.gross.get(t) ?? 0);
      const tau = [...new Set([...now.keys(), ...old.keys()])].reduce((p, id) => p + Math.abs((now.get(id) ?? 0) - ((old.get(id) ?? 0) * (1 + (r.x.get(id)!.get(t) ?? 0))) / growth), 0);
      return (r.gross.get(m)! - (s.costBp / 10000) * tau) / 3;
    };
    close(st.netSharpeWithDrift, refSharpe(book.months.map((m) => refs.reduce((p, r, j) => p + drift(r, inputs[j], m), 0))), "drift trades", 1e-10);
    assert.equal(st.driftNote, null);
    // (d)7: the largest month and its largest member contribution over all sleeves.
    const top = combinedLargestMonth(book)!;
    const big = book.months.reduce((p, m) => (Math.abs(sum("gross", m)) > Math.abs(sum("gross", p)) ? m : p));
    assert.equal(top.month, big);
    const parts = refs.flatMap((r, j) => (r.gross.has(big) ? [...r.held.get(addMonths(big, -1))!].map(([id, w]) => ({ panel: inputs[j].panel, id, c: (w * (r.x.get(id)!.get(big) ?? 0)) / 3 })) : []));
    const best = parts.reduce((p, q) => (Math.abs(q.c) > Math.abs(p.c) ? q : p));
    assert.deepEqual([top.top!.panel, top.top!.id], [best.panel, best.id]);
    close(top.top!.contribution, best.c, "contribution");
    close(top.netSharpeWithoutMonth, refSharpe(book.months.filter((m) => m !== big).map((m) => sum("net", m))), "without the month", 1e-10);
    // The capped variant cuts something here, and the book never does.
    assert.equal(built.some((b) => b.cut > 0), cap !== null);
    assert.ok(built.every((b) => b.cut <= b.held && b.held > 0));
  });
}

test("a sleeve of one entry is the entry's own book: held weights, turnover, gross and net returns", () => {
  const w = world();
  for (const [i, own] of [[0, w.p8], [2, w.p13]] as const) {
    const b = sleeveBook(w.inputs(null)[i]);
    assert.equal(b.scale, null);
    own.months.forEach((m, s) => {
      close(b.gross[s], own.book.gross[s], `${m} gross`);
      close(b.net[s], own.book.net[s], `${m} net`);
      close(b.turnover[s], own.book.turnover[s], `${m} turnover`);
      b.members.forEach((_, k) => assert.equal(b.weights[k][s], own.book.weights![k][s]));
    });
    const st = sleeveStats(b);
    close(st.net.sharpe, own.book.stats.netSharpe, "net Sharpe", 1e-10);
    close(st.meanTurnover, own.book.stats.meanTurnover, "turnover", 1e-10);
    assert.deepEqual([st.n, st.first, st.last], [own.book.stats.n, own.book.stats.firstMonth, own.book.stats.lastMonth]);
    assert.equal(own.book.stats.nwLag, COMBINED_NW_LAG);
    close(st.net.nwT, own.book.stats.netNwT, "net t", 1e-10);
  }
});

test("trades in one member net across a sleeve's entries, and a member absent from an entry's set counts 0", () => {
  const w = world();
  const b = sleeveBook(w.inputs(null)[1]);
  assert.deepEqual(b.members, ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7"]);
  const T = b.months.length;
  const t = T - 2;
  const k = b.scale![t];
  const at = (e: Made, id: string) => (e.holdings.members.includes(id) ? e.book.weights![e.holdings.members.indexOf(id)][t] : 0);
  for (const [i, id] of b.members.entries()) close(b.weights[i][t], (k * (at(w.a, id) + at(w.b, id))) / 2, id);
  assert.ok(at(w.a, "a0") !== 0 && at(w.b, "a7") !== 0);
  // Its volatility is near the 10% target, though the average of two books at 10% need not be.
  assert.ok(Math.abs(sleeveStats(b).annVol - 0.1) < 0.02);
  // An entry held twice is the entry's own book rescaled: half the sum of two equal books.
  const twice = sleeveBook({ panel: "P9", months: w.a.months, costBp: 10, entries: [w.a.holdings, w.a.holdings], capMultiple: null });
  const s = twice.gross.findIndex(Number.isFinite) + 5;
  close(twice.gross[s] / twice.scale![s - 1], w.a.book.gross[s], "rescaled");
});

/** A fake book of given weights (live from month 0), on a calendar of its own. */
function fixed(panel: PanelId, months: Month[], weights: number[][], x: number[][], costBp: number, capMultiple: SleeveInput["capMultiple"] = null, dead: number[] = []): SleeveInput {
  const T = months.length;
  return { panel, months, costBp, capMultiple, entries: [{ members: weights.map((_, i) => `${panel}-${i}`), excess: x.map((r) => Float64Array.from(r)), book: { weights: weights.map((r) => Float64Array.from(r)), turnover: Float64Array.from({ length: T }, (_, t) => (dead.includes(t) ? NaN : 1)) } }] };
}

test("by hand: the cap is 3 × the mean |weight| over nonzero weights, taken once; the excess is dropped and turnover and cost use the capped weights", () => {
  // |w| = 10, 1, 1, 0: mean over the three nonzero weights 4, cap 12: nothing cut. With ten 1s: mean 20/11, cap 60/11.
  const m = monthRange("2000-01", "2000-03");
  const few = sleeveBook(fixed("P8", m, [[-10, -10, 0], [1, 1, 0], [1, 1, 0], [0, 0, 0]], [[0, 0.1, 0.1], [0, 0, 0], [0, 0, 0], [0, 0, 0]], 20, 3));
  assert.deepEqual([few.cut, few.held], [0, 6]);
  const ones = Array.from({ length: 10 }, () => [1, 1, 0]);
  const x = [[0, 0.1, 0.1], ...ones.map(() => [0, 0, 0])];
  const many = sleeveBook(fixed("P8", m, [[-10, -10, 0], ...ones], x, 20, 3));
  assert.deepEqual([many.cut, many.held], [2, 22]);
  close(many.weights[0][0], -60 / 11);
  assert.equal(many.weights[1][0], 1);
  close(many.turnover[0], 60 / 11 + 10);
  close(many.turnover[1], 0);
  close(many.gross[1], (-60 / 11) * 0.1);
  close(many.net[1], (-60 / 11) * 0.1 - 0.002 * (60 / 11 + 10));
  close(many.net[2], (-60 / 11) * 0.1);
});

test("by hand: shares are fixed; a sleeve without a return is in cash and its share is not reallocated; the months run from the first to the last sleeve return; closing a sleeve where its data end costs nothing", () => {
  const a = sleeveBook(fixed("P8", monthRange("2000-01", "2000-04"), [[1, 1, 1, 1]], [[0, 0.03, 0.06, 0.09]], 100));
  const b = sleeveBook(fixed("P9", monthRange("2000-03", "2000-07"), [[2, 2, 0, -2, -2]], [[0, 0.05, 0.05, 0.05, 0.05]], 0, null, [2]));
  const c = combineSleeves([a, b]);
  assert.deepEqual(c.months, ["2000-02", "2000-03", "2000-04", "2000-05", "2000-06", "2000-07"]);
  assert.deepEqual([...c.liveSleeves], [1, 1, 2, 1, 0, 1]);
  [0.015, 0.03, 0.095, 0.05, 0, -0.05].forEach((v, k) => close(c.gross[k], v, c.months[k]));
  // P8 buys one unit for month 2000-02 at 1%, and pays nothing afterwards.
  [0.01, 0.03, 0.095, 0.05, 0, -0.05].forEach((v, k) => close(c.net[k], v, c.months[k]));
  [0.5, 0, 1, 0, 0, 1].forEach((v, k) => close(c.turnover[k], v, c.months[k]));
  const st = combinedStats(c);
  assert.deepEqual([st.n, st.allSleeves.n, st.allSleeves.first, st.allSleeves.last], [6, 1, "2000-04", "2000-04"]);
  const r = sleeveCorrelations([a, b]);
  assert.deepEqual([r.length, r[0].panels, r[0].n], [1, ["P8", "P9"], 1]);
});

test("by hand: drift turnover (A33 (d)6), its first month, a missing return, and a book that lost everything", () => {
  const nan = NaN;
  const w = [[0, 0.5, 0.5, 0], [0, -0.5, -0.5, 0]];
  const x = [[0, 0, 0.2, nan], [0, 0, -0.1, 0.1]];
  // Live from t = 1: the first trade buys from cash.
  const tau = [nan, 1, 0, 1];
  const gross = [nan, nan, 0.15, -0.05];
  const d = driftTurnover(w, x, gross, tau);
  assert.ok(Number.isNaN(d.tau[0]));
  close(d.tau[1], 1);
  close(d.tau[2], Math.abs(0.5 - (0.5 * 1.2) / 1.15) + Math.abs(-0.5 + (0.5 * 0.9) / 1.15));
  // The missing return counts 0; both positions are closed.
  close(d.tau[3], 0.5 / 0.95 + (0.5 * 1.1) / 0.95);
  assert.equal(d.undefinedAt, -1);
  const lost = driftTurnover(w, x, [nan, nan, -1, 0], tau);
  assert.equal(lost.undefinedAt, 2);
  assert.ok(Number.isNaN(lost.tau[2]));
  // In the book: the line is not defined, with the reason.
  const m = monthRange("2000-01", "2000-05");
  const s = combinedStats(combineSleeves([sleeveBook(fixed("P8", m, [[1, 1, 1, 1, 1]], [[0, 0.01, -1.2, 0.02, 0.03]], 10))]));
  assert.ok(Number.isNaN(s.netSharpeWithDrift));
  assert.equal(s.driftNote, "P8's sleeve lost its whole value in 2000-03 (1 + g(t) <= 0)");
  assert.ok(Number.isFinite(s.netSharpeTwiceCost));
});

test("the DSR is over the family's two books, with the ledger's formula", () => {
  const st = [null, CAP_MULTIPLE].map((c) => combinedStats(combineSleeves(world().inputs(c as SleeveInput["capMultiple"]).map(sleeveBook))));
  const V = trialSharpeVariance(st.map((s) => s.gross.sharpe));
  const want = st.map((s) => deflatedSharpe({ sharpe: s.gross.sharpe / Math.sqrt(12), n: s.n, skew: s.skew, kurtosis: s.kurtosis, trials: 2, sharpeVariance: V / 12 }));
  assert.ok(want.every(Number.isFinite));
  assert.deepEqual(combinedDsr(st), want);
});

test("inputs that cannot be one sleeve or one book are refused", () => {
  const w = world();
  const p9 = w.inputs(null)[1];
  const other = { ...w.b.holdings, excess: w.b.holdings.excess.map((r) => Float64Array.from(r, (v) => v + 0.001)) };
  assert.throws(() => sleeveBook({ ...p9, entries: [w.a.holdings, other] }), /has two returns for/);
  assert.throws(() => sleeveBook({ ...p9, entries: [] }), /has no entry/);
  assert.throws(() => sleeveBook({ ...p9, entries: [{ ...w.a.holdings, book: { ...w.a.book, weights: null } }] }), /no held weights/);
  assert.throws(() => sleeveBook({ ...p9, months: p9.months.slice(1) }), /not on the panel's calendar/);
  assert.throws(() => sleeveBook({ ...p9, entries: [{ ...w.a.holdings, members: w.a.holdings.members.map(() => "x") }] }), /names a member twice/);
  const b = sleeveBook(p9);
  assert.throws(() => combineSleeves([]), /no sleeve/);
  assert.throws(() => combineSleeves([b, b]), /two sleeves/);
  assert.throws(() => combineSleeves([{ ...b, months: b.months.map((m, k) => (k > 5 ? addMonths(m, 1) : m)) }]), /calendar has a gap/);
});
