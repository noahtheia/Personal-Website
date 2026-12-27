// The live forecasts and book of one Signals v2 entry on one set of members
// (research/v2/PROTOCOL.md amendments A33 (i), A35 (d) and A41 (c) and (d)).
// Pure; no I/O.
//
// liveBook starts from the exploration panel, scored by the lab's own forecast
// and tiltBook, and is then moved forward one run at a time. A run for
// formation month t brings the store's panel cut at t. In order, it
//   1. makes the trades of earlier months that had no run, with what was fixed;
//   2. fixes z and the asset volatilities of every month up to t not yet fixed;
//   3. fixes the outcomes of every formation s ≤ t − h − gap that at least two
//      members now have the h-month return of;
//   4. fits the map on the fixed outcomes (the arithmetic of forecast.ts's walk)
//      and gives each month from 2. its probabilities; those of t are issued
//      when t is a live month;
//   5. fixes the book return of every month up to t in which some member now has
//      a return: from the live sleeves once the live book runs, before that from
//      the exploration book's (every formation);
//   6. makes the trade of month t + issueLag, whose newest sleeve is formation
//      t + issueLag − gap.
// Nothing fixed is ever changed. With complete data and no publication lag the
// probabilities, unscaled returns and held weights equal those of forecast and
// tiltBook on the whole panel (engine.test.ts).

import { addMonths, monthDiff } from "../../regime/months.ts";
import { buildEvents, forecast, MIN_RESOLVED_MONTHS, P_CLIP, zScores } from "../lab/forecast.ts";
import { skill } from "../lab/metrics.ts";
import { BOOK, assetInverseVol, prepareBook, returnStats, tiltBook, trailingSd } from "../lab/portfolio.ts";
import { computeSignal } from "../lab/signals.ts";
import type { Month, Panel } from "../types.ts";
import type { LiveEntry } from "./rules.ts";

export type LiveSpec = Pick<LiveEntry, "signal" | "h" | "gap" | "scaleLag" | "costBp" | "issueLag"> & { firstLive: Month };

export type LiveRun = {
  /** Formation month t. */
  formation: Month;
  /** The store's panel, cut at t: the same members and first month as the exploration panel. */
  panel: Panel;
  /** Members left out of month t's scores (P8: no price for t in the run's workbook). */
  without?: ReadonlySet<string>;
};

export type LiveForecast = {
  formation: Month;
  /** The clipped climatology issued with the forecast. */
  clim: number;
  /** Member id → probability, for the members that have one, in panel order. */
  p: Record<string, number>;
};
export type LiveOutcome = { formation: Month; y: Record<string, 0 | 1> };

export type LiveRecord = {
  /** Live months: formation months with at least one issued forecast. */
  liveMonths: number;
  /** Live months whose outcome is fixed, and the forecasts scored in them. */
  scoredMonths: number;
  forecasts: number;
  brier: number | null;
  climBrier: number | null;
  /** Brier skill against the clipped climatology; null before the first scored forecast. */
  bss: number | null;
  /** Months of the live book with a return, and its annualised net Sharpe ratio (null under two months). */
  bookMonths: number;
  netSharpe: number | null;
};

export type LiveBook = {
  readonly members: readonly string[];
  /** Applies one run; formations must come in order. The forecast is null when t is not a live month or no member has one. */
  run: (r: LiveRun) => { forecast: LiveForecast | null; outcomes: LiveOutcome[] };
  record: () => LiveRecord;
  /** Every month's numbers so far, for checks and the combined book; never published (A41 (h)). */
  inspect: () => {
    start: Month;
    p: readonly (readonly number[])[];
    clim: readonly number[];
    unscaled: readonly number[];
    /** By trade month. */
    trades: ReadonlyMap<number, { k: number; tau: number; held: Float64Array }>;
    /** Net returns of the live book by month; and the first month it can have one, null before it starts. */
    net: ReadonlyMap<Month, number>;
    firstReturn: Month | null;
  };
};

const finite = (x: number): number | null => (Number.isFinite(x) ? x : null);

export function liveBook(base: Panel, spec: LiveSpec): LiveBook {
  const { h, gap } = spec;
  const lag = h + gap;
  const [lo, hi] = P_CLIP;
  const clip = (x: number) => (x < lo ? lo : x > hi ? hi : x);
  const start = base.months[0];
  const T0 = base.months.length;
  const members = base.members.map((m) => m.id);
  const N = members.length;
  const at = (m: Month) => monthDiff(start, m);
  const monthAt = (k: number) => addMonths(start, k);
  const firstLive = at(spec.firstLive);
  if (firstLive < T0) throw new Error("live: the first live month is inside the exploration calendar");

  // The exploration history, by the lab's own code.
  const excess0 = base.members.map((m) => m.excess);
  const fc = forecast(computeSignal(base, spec.signal), excess0, { event: "relative", h, gap, crossSectional: true }, base.months);
  const prep = prepareBook(excess0);
  const book0 = tiltBook(prep, { p: fc.p, centre: fc.clim }, { event: "relative", h, gap, costBp: spec.costBp });

  const z = fc.z.map((v) => Array.from(v));
  const inv = prep.invVol.map((v) => Array.from(v));
  const p = fc.p.map((v) => Array.from(v));
  const clim = Array.from(fc.clim);
  // Inside the exploration calendar an outcome that is missing stays missing (A35 (a)).
  const y = fc.y.map((v) => Array.from(v));
  const fixed = Array.from({ length: T0 }, (_, s) => s + lag < T0);
  /** The returns the scale reads: the exploration book's, then the live book's own (A41 (d)). */
  const unscaled = Array.from(book0.unscaled);
  const live: boolean[] = new Array<boolean>(T0).fill(false);

  const trades = new Map<number, { k: number; tau: number; held: Float64Array }>();
  const net = new Map<Month, number>();
  let held = new Float64Array(N);
  let nextTrade = firstLive + spec.issueLag;
  let lastRun = T0 - 1;
  /** The trade that adds the third live formation (A41 (d)). */
  let liveStart = Infinity;

  /** tiltBook's step 1 and 2 for formation f. */
  const formationWeights = (f: number): Float64Array => {
    const w = new Float64Array(N);
    let n = 0;
    let sum = 0;
    const d = members.map((_, i) => {
      const di = f >= 0 && f < clim.length ? p[i][f] - clim[f] : NaN;
      if (!Number.isFinite(di) || !Number.isFinite(inv[i][f])) return NaN;
      n++;
      sum += di;
      return di;
    });
    const mu = n ? sum / n : 0;
    d.forEach((di, i) => {
      if (!Number.isNaN(di)) w[i] = (di - mu) * inv[i][f];
    });
    return w;
  };
  /** Step 3 for the trade at the end of m: the h newest formations, or the live ones among them; summed in tiltBook's slot order. */
  const sleeves = (m: number, liveOnly: boolean): Float64Array => {
    const slots = new Array<Float64Array | null>(h).fill(null);
    for (let j = 0; j < h; j++) {
      const f = m - gap - j;
      if (!liveOnly || live[f]) slots[(f + gap) % h] = formationWeights(f);
    }
    return Float64Array.from(members, (_, i) => slots.reduce((s, w) => s + (w ? w[i] : 0), 0) / h);
  };
  const trade = (m: number) => {
    let now = new Float64Array(N);
    let k = NaN;
    if (m >= liveStart) {
      const to = spec.scaleLag === null ? unscaled.findLastIndex((u) => Number.isFinite(u)) : m - spec.scaleLag;
      const sd = trailingSd(unscaled, to - BOOK.bookVolWindow + 1, to, BOOK.bookVolMin);
      k = sd > 0 ? BOOK.targetVol / Math.sqrt(BOOK.periodsPerYear) / sd : NaN;
      if (Number.isFinite(k)) now = sleeves(m, true).map((w) => k * w);
    }
    let tau = 0;
    for (let i = 0; i < N; i++) tau += Math.abs(now[i] - held[i]);
    held = now;
    trades.set(m, { k, tau, held: now });
  };
  /** forecast.ts's map for month t, over the fixed outcomes. */
  const mapAt = (t: number): { c: number; b: number } | null => {
    let nY = 0;
    let sY = 0;
    let sz = 0;
    let szz = 0;
    let szy = 0;
    let resolved = 0;
    for (let s = 0; s <= t - lag; s++) {
      if (!fixed[s]) continue;
      let used = false;
      for (let i = 0; i < N; i++) {
        const yi = y[i][s];
        if (Number.isNaN(yi)) continue;
        nY++;
        sY += yi;
        const zi = z[i][s];
        if (Number.isNaN(zi)) continue;
        sz += zi;
        szz += zi * zi;
        szy += zi * yi;
        used = true;
      }
      if (used) resolved++;
    }
    if (resolved < MIN_RESOLVED_MONTHS) return null;
    const c = sY / nY;
    return { c, b: szz > 0 ? (szy - c * sz) / szz : 0 };
  };

  return {
    members,
    run: ({ formation, panel, without }) => {
      const t = at(formation);
      const T = t + 1;
      if (t <= lastRun) throw new Error(`live: the run for ${formation} does not come after the last one`);
      if (t < firstLive) throw new Error(`live: ${formation} is before the first live month`);
      if (panel.months.length !== T || panel.months[0] !== start) throw new Error(`live: the panel is not on the calendar ${start}..${formation}`);
      if (panel.members.length !== N || panel.members.some((m, i) => m.id !== members[i])) throw new Error("live: the panel's members changed");
      const x = panel.members.map((m) => m.excess);

      while (nextTrade < t + spec.issueLag) trade(nextTrade++);

      const scores = computeSignal(panel, spec.signal).map((v, i) => {
        if (!without?.has(members[i])) return v;
        const out = Float64Array.from(v);
        out[t] = NaN;
        return out;
      });
      const zs = zScores(scores, { crossSectional: true });
      const vols = x.map(assetInverseVol);
      for (let f = lastRun + 1; f <= t; f++) {
        for (let i = 0; i < N; i++) {
          z[i][f] = zs[i][f];
          inv[i][f] = vols[i][f];
          y[i][f] = NaN;
        }
        fixed[f] = false;
        live[f] = false;
      }

      const ev = buildEvents(x, "relative", h, undefined, gap);
      const outcomes: LiveOutcome[] = [];
      for (let s = 0; s <= t - lag; s++) {
        if (fixed[s] || !ev.y.some((v) => !Number.isNaN(v[s]))) continue;
        fixed[s] = true;
        const o: LiveOutcome = { formation: monthAt(s), y: {} };
        for (let i = 0; i < N; i++) {
          y[i][s] = ev.y[i][s];
          if (!Number.isNaN(y[i][s]) && !Number.isNaN(p[i][s])) o.y[members[i]] = y[i][s] as 0 | 1;
        }
        if (live[s]) outcomes.push(o);
      }

      for (let f = lastRun + 1; f <= t; f++) {
        const map = mapAt(f);
        clim[f] = map ? map.c : NaN;
        for (let i = 0; i < N; i++) p[i][f] = map && !Number.isNaN(z[i][f]) ? clip(map.c + map.b * z[i][f]) : NaN;
      }
      live[t] = p.some((v) => !Number.isNaN(v[t]));
      if (liveStart === Infinity && live[t]) {
        let n = 0;
        for (let f = firstLive; f <= t; f++) if (live[f]) n++;
        if (n === h) liveStart = t + gap;
      }
      lastRun = t;

      for (let s = T0; s <= t; s++) {
        if (unscaled[s] === undefined) unscaled[s] = NaN;
        if (!Number.isNaN(unscaled[s]) || !x.some((v) => Number.isFinite(v[s]))) continue;
        const own = s - 1 >= liveStart;
        const w = sleeves(s - 1, own);
        let u = 0;
        for (let i = 0; i < N; i++) if (w[i] !== 0 && Number.isFinite(x[i][s])) u += w[i] * x[i][s];
        unscaled[s] = u;
        const tr = own ? trades.get(s - 1) : undefined;
        if (tr && Number.isFinite(tr.k)) net.set(monthAt(s), tr.k * u - (spec.costBp / 1e4) * tr.tau);
      }

      trade(nextTrade++);

      if (!live[t]) return { forecast: null, outcomes };
      return { forecast: { formation, clim: clip(clim[t]), p: Object.fromEntries(members.flatMap((id, i) => (Number.isNaN(p[i][t]) ? [] : [[id, p[i][t]]]))) }, outcomes };
    },
    record: () => {
      let liveMonths = 0;
      let scoredMonths = 0;
      let n = 0;
      let sp = 0;
      let sc = 0;
      for (let f = firstLive; f <= lastRun; f++) {
        if (!live[f]) continue;
        liveMonths++;
        if (!fixed[f]) continue;
        const c = clip(clim[f]);
        let any = false;
        for (let i = 0; i < N; i++) {
          const yi = y[i][f];
          if (Number.isNaN(yi) || Number.isNaN(p[i][f])) continue;
          any = true;
          n++;
          sp += (p[i][f] - yi) ** 2;
          sc += (c - yi) ** 2;
        }
        if (any) scoredMonths++;
      }
      const returns = [...net.keys()].sort().map((m) => net.get(m)!);
      return {
        liveMonths,
        scoredMonths,
        forecasts: n,
        brier: n ? sp / n : null,
        climBrier: n ? sc / n : null,
        bss: n ? finite(skill(sp / n, sc / n)) : null,
        bookMonths: returns.length,
        netSharpe: returns.length > 1 ? finite(returnStats(returns, h - 1 + BOOK.nwExtraLag).sharpe) : null,
      };
    },
    inspect: () => ({ start, p, clim, unscaled, trades, net, firstReturn: liveStart === Infinity ? null : monthAt(liveStart + 1) }),
  };
}

/**
 * The live combined book (A41 (f)): each entry's net return at a third, the P9
 * sleeve in cash. A month counts once every live book that was running in it has
 * its return.
 */
export function combinedLive(books: readonly LiveBook[]): { bookMonths: number; netSharpe: number | null } {
  const views = books.map((b) => b.inspect()).filter((v) => v.firstReturn !== null);
  const months = [...new Set(views.flatMap((v) => [...v.net.keys()]))].sort();
  const returns = months.flatMap((m) => {
    const running = views.filter((v) => v.firstReturn! <= m);
    return running.every((v) => v.net.has(m)) ? [running.reduce((s, v) => s + v.net.get(m)! / 3, 0)] : [];
  });
  return { bookMonths: returns.length, netSharpe: returns.length > 1 ? finite(returnStats(returns, 5).sharpe) : null };
}
