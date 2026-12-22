// RVII return model: per-share returns to a Robinhood Ventures Fund II (RVII) shareholder over 15
// years, ported from the "RVII return path" artifact. Every function gives bit-identical doubles to the
// artifact's for the same inputs: the operations run in the same order, and nothing is simplified.
// The artifact read three page globals (state.pay, state.xd and F.mktPx); here they are explicit
// options. Golden tests in model.test.ts hold the port to the artifact's own outputs.
//
// Pure and deterministic: no DOM, no React, no app imports. The only module state is two memo caches
// keyed by every input (the seeded simulation draws, and simulation results).

import { AFFE, DDF_IRR, DDF_TVPI, F, NAMES, NAVPS, NCUR, NSIM, PROF, RNG_SEED, SCN, SIG, TGT, type Pay, type ProfileKey } from "./data.ts";

// ---------------------------------------------------------------------------
// IRR
// ---------------------------------------------------------------------------

/** Yearly IRR of cash flows cf[0], cf[1], … by bisection between −99% and 500%; null if NPV doesn't change sign there. */
export function irr(cf: readonly number[]): number | null {
  const n = cf.length,
    npv = (r: number) => {
      const d = 1 / (1 + r);
      let a = 0,
        f = 1;
      for (let i = 0; i < n; i++) {
        a += cf[i] * f;
        f *= d;
      }
      return a;
    };
  let lo = -0.99,
    hi = 5,
    flo = npv(lo);
  const fhi = npv(hi);
  if (!(flo * fhi < 0)) return null;
  for (let k = 0; k < 56; k++) {
    const m = (lo + hi) / 2,
      fm = npv(m);
    if (fm * flo > 0) {
      lo = m;
      flo = fm;
    } else hi = m;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Fund model
// ---------------------------------------------------------------------------

/**
 * One simulated portfolio: s[c][k] is the share of cohort c's companies in outcome group k, and
 * f[c][k] that group's average exit value relative to the group's expected exit value.
 */
export type Draw = { s: readonly (readonly number[])[]; f: readonly (readonly number[])[] };

export type ModelOpts = {
  /** What RVII does with exit proceeds: pay them out, or reinvest them in new Demo Day rounds. */
  pay: Pay;
  /** The year-15 sale price, % below NAV (the artifact's state.xd): 0, 25 or today's discount. */
  xd: number;
  /** The second buyer's purchase price per share, $ (the artifact's F.mktPx). */
  px: number;
  /** Share of every exit multiple kept, overriding min(1, ref ÷ entry); the curves pass ref ÷ entry uncapped. */
  kOver?: number | null;
  /** A simulated portfolio, in place of the expected outcome. */
  draw?: Draw | null;
};

export type ModelBucket = {
  name: string;
  /** Share of companies, 0–1. */
  share: number;
  /** Exit value, $M. */
  ev: number;
  /** Seed stake kept to exit, 0–1. */
  ret: number;
  /** Years from the round to exit. */
  yrs: number;
  /** Multiple at the profile's reference price. */
  ycMult: number;
  /** Multiple at RVII's entry valuation. */
  mult: number;
};

export type Buyer = {
  /** MOIC: total cash back per share ÷ price. */
  m: number;
  /** IRR over the 15 years, buying on the IPO date; null when it has no root in (−99%, 500%). */
  i: number | null;
  /** Cumulative cash back ÷ price, by year (index 0 = the IPO). */
  dpi: number[];
  /** First year cash back covers the price; null if never. */
  back: number | null;
};

export type ModelResult = {
  b: ModelBucket[];
  /** Years modeled: 15. */
  H: number;
  /** Years of deployment. */
  D: number;
  // Whole-fund flows by year, $M; index 0 is the IPO and holds 0.
  inv: number[];
  proc: number[];
  fees: number[];
  inc: number[];
  dist: number[];
  nav: number[];
  intr: number[];
  cashE: number[];
  reinvA: number[];
  /** Cumulative cash to a share, $, by year (payouts plus the year-15 sale). */
  cumPS: number[];
  /** Cash to a share each year, $. */
  perSh: number[];
  keep: number;
  /** Day-1 NAV, $M, and per share, $. */
  nav0: number;
  navps0: number;
  /** Going-public costs, $M. */
  ipoCost: number;
  entry: number;
  /** Year-15 sale proceeds, whole fund, $M. */
  term: number;
  /** Gross multiple at the profile's reference price. */
  ycGross: number;
  /** Companies in the portfolio. */
  n: number;
  grossM: number;
  grossI: number | null;
  /** The IPO buyer at $25, and the buyer at opts.px. */
  ipo: Buyer;
  mkt: Buyer;
  totFee: number;
  totInc: number;
  /** Share of gross proceeds from unicorns and $10B+ exits. */
  uniShare: number;
};

type Lot = { c: number; cost: number; mult: number; yrs: number; init: number; v: number; g: number };

// Fund model. Fees: base fee + other expenses on the prior year-end NAV, with each holding marked from cost
// toward its exit value (geometric for exits, straight-line to zero for failures). Incentive fee: 20% of
// cumulative realized gains net of realized losses and unrealized depreciation, paid in the year earned.
// Payout policy: 'out' pays net exit proceeds to shareholders each year; 'reinvest' recycles them into new
// Demo Day rounds on the same terms. Either way the buyer sells in year H at NAV less the exit discount.
// draw (optional, for simulations): draw.s[c][k] share of cohort c in bucket k, draw.f[c][k] that group's
// average exit value relative to the bucket's exit value.
export function model(entry: number, pk: ProfileKey, opts: ModelOpts): ModelResult {
  const { kOver, draw } = opts;
  const P = PROF[pk],
    keep = kOver != null ? kOver : Math.min(1, P.ref / entry);
  const b: ModelBucket[] = P.b.map((r, k) => {
    const x = { name: NAMES[k], share: r[0] / 100, ev: r[1], ret: r[2] / 100, yrs: r[3], ycMult: 0, mult: 0 };
    x.ycMult = (x.ev * x.ret) / P.ref;
    x.mult = x.ycMult * keep;
    return x;
  });
  const D = F.D,
    per = F.inv / D,
    rate = (F.fee + F.opx) / 100,
    carry = F.carry / 100,
    y = F.y / 100,
    reinv = opts.pay === "reinvest",
    xd = opts.xd / 100;
  const ipoCost = (F.ipo * F.load) / 100 + F.cost,
    nav0 = F.seed + F.ipo - ipoCost,
    navps0 = nav0 / F.sh;
  const H = Math.max(15, D + Math.max(...b.map((x) => x.yrs)));
  const z = () => new Array<number>(H + 1).fill(0);
  const inv = z(),
    proc = z(),
    fees = z(),
    inc = z(),
    dist = z(),
    nav = z(),
    cumPS = z(),
    intr = z(),
    cashE = z(),
    reinvA = z(),
    procInit = z();
  const lots: Lot[] = [];
  const lot = (c: number, cost: number, mult: number, yrs: number, init: number): Lot => ({
    c,
    cost,
    mult,
    yrs,
    init,
    v: cost,
    g: mult > 0 ? Math.pow(mult, 1 / yrs) : 0,
  });
  for (let c = 1; c <= D; c++)
    b.forEach((x, k) => {
      const sh = draw ? draw.s[c - 1][k] : x.share,
        f = draw ? draw.f[c - 1][k] : 1;
      if (sh > 0) lots.push(lot(c, per * sh, x.mult * f, x.yrs, 1));
    });
  let cash = nav0,
    cumNet = 0,
    paid = 0,
    cum = 0,
    navPrev = nav0,
    term = 0;
  for (let t = 1; t <= H; t++) {
    fees[t] = rate * navPrev;
    intr[t] = cash * y;
    inv[t] = t <= D ? per : 0;
    for (const L of lots) if (L.c < t && t < L.c + L.yrs) L.v = L.mult > 0 ? L.v * L.g : L.v - L.cost / L.yrs;
    let costEx = 0;
    for (const L of lots)
      if (L.c + L.yrs === t) {
        proc[t] += L.cost * L.mult;
        costEx += L.cost;
        if (L.init) procInit[t] += L.cost * L.mult;
      }
    cash += intr[t] - fees[t] - inv[t] + proc[t];
    cumNet += proc[t] - costEx;
    let ud = 0;
    for (const L of lots) if (L.c <= t && t < L.c + L.yrs && L.v < L.cost) ud += L.cost - L.v;
    inc[t] = Math.max(0, carry * Math.max(0, cumNet - ud) - paid);
    paid += inc[t];
    cash -= inc[t];
    let still = 0;
    for (let u = t + 1; u <= D; u++) still += per;
    const avail = Math.max(0, Math.min(proc[t] - inc[t], cash - still - rate * navPrev));
    if (reinv) {
      if (t < H && avail > 0) {
        reinvA[t] = avail;
        cash -= avail;
        b.forEach((x) => {
          if (x.share > 0) lots.push(lot(t, avail * x.share, x.mult, x.yrs, 0));
        });
      }
    } else {
      dist[t] = avail;
      cash -= avail;
    }
    let hv = 0;
    for (const L of lots) if (L.c <= t && t < L.c + L.yrs) hv += L.v;
    nav[t] = cash + hv;
    cashE[t] = cash;
    navPrev = nav[t];
    if (t === H) term = nav[t] * (1 - xd);
    cum += dist[t] + (t === H ? term : 0);
    cumPS[t] = cum / F.sh;
  }
  const perSh = dist.map((v, t) => (v + (t === H ? term : 0)) / F.sh),
    totPS = cum / F.sh;
  const buyer = (p: number): Buyer => {
    const dpi = cumPS.map((v) => v / p);
    let back: number | null = null;
    for (let t = 1; t <= H; t++)
      if (dpi[t] >= 1) {
        back = t;
        break;
      }
    return { m: totPS / p, i: irr([-p, ...perSh.slice(1)]), dpi, back };
  };
  const gcf = z();
  for (let t = 1; t <= H; t++) gcf[t] = procInit[t] - inv[t];
  const totProc = procInit.reduce((a, v) => a + v, 0),
    totFee = fees.reduce((a, v) => a + v, 0),
    totInc = inc.reduce((a, v) => a + v, 0);
  const totC = b.reduce((a, x) => a + x.share * x.mult, 0);
  return {
    b,
    H,
    D,
    inv,
    proc,
    fees,
    inc,
    dist,
    nav,
    cumPS,
    perSh,
    keep,
    nav0,
    navps0,
    ipoCost,
    entry,
    intr,
    cashE,
    reinvA,
    term,
    ycGross: b.reduce((a, x) => a + x.share * x.ycMult, 0),
    n: F.inv / F.chk,
    grossM: totProc / F.inv,
    grossI: irr(gcf.slice(1)),
    ipo: buyer(F.ipoPx),
    mkt: buyer(opts.px),
    totFee,
    totInc,
    uniShare: (b[3].share * b[3].mult + b[4].share * b[4].mult) / (totC || 1),
  };
}

// ---------------------------------------------------------------------------
// Cash back by fund age: an average YC batch as a Demo Day fund
// ---------------------------------------------------------------------------

// Average YC Demo Day batch as a fund: YC outcome profile at 2015-18 Demo Day pricing, one batch invested at Demo Day,
// net DPI after standard fees (2% a year for 10 years, so 80% invested) and 20% carry once capital is returned
export function ycLine(): number[] {
  const P = PROF.yc,
    out: number[] = [];
  for (let t = 0; t <= 15; t++) {
    let G = 0;
    for (const [sh, ev, ret, yrs] of P.b) if (yrs <= t) G += (((sh / 100) * ev * ret) / 100) / P.ref;
    out.push(0.8 * G > 1 ? 0.64 * G + 0.2 : 0.8 * G);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Portfolio simulation
// ---------------------------------------------------------------------------

// ---- Portfolio simulation: RVII's ~544 companies drawn one by one from the selected outcome data.
// Each company lands in an outcome group with that group's probability; exit values within a group vary
// lognormally (sigma 0.7, or 0.9 for the $10B+ group) with the group's mean preserved, so the average
// across simulations matches the expected-value model.
// (The draws take round(185.1 / 0.34 / 3) = 181 companies per cohort, so 543 a portfolio.)

/** mulberry32: a seeded generator of uniform numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DRAWS = new Map<ProfileKey, readonly Draw[]>();

/** The NSIM simulated portfolios for an outcome dataset, always from seed 20261222. Memoized; treat as read-only. */
export function simDraws(pk: ProfileKey): readonly Draw[] {
  const hit = DRAWS.get(pk);
  if (hit) return hit;
  const P = PROF[pk],
    pr = P.b.map((r) => r[0] / 100),
    nc = Math.round(F.inv / F.chk / F.D),
    r = rng(RNG_SEED),
    out: Draw[] = [];
  for (let i = 0; i < NSIM; i++) {
    const d = { s: [] as number[][], f: [] as number[][] };
    for (let c = 0; c < F.D; c++) {
      const cnt = [0, 0, 0, 0, 0],
        sum = [0, 0, 0, 0, 0];
      for (let j = 0; j < nc; j++) {
        const u = r();
        let k = 0,
          acc = pr[0];
        while (u >= acc && k < 4) {
          k++;
          acc += pr[k];
        }
        cnt[k]++;
        if (k) {
          const z = Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
          sum[k] += Math.exp(SIG[k] * z - (SIG[k] * SIG[k]) / 2);
        }
      }
      d.s.push(cnt.map((v) => v / nc));
      d.f.push(cnt.map((v, k) => (k && v ? sum[k] / v : 1)));
    }
    out.push(d);
  }
  DRAWS.set(pk, out);
  return out;
}

/** The value at rank round(p × (n − 1)) of the sorted values. */
export const qtl = (a: readonly number[], p: number): number => {
  const b = [...a].sort((x, y) => x - y),
    k = Math.min(b.length - 1, Math.max(0, Math.round(p * (b.length - 1))));
  return b[k];
};

/** Present value at rate r of yearly cash flows ps[1..]; ps[0] is ignored. */
export const pvAt = (ps: readonly number[], r: number): number => ps.reduce((a, v, t) => (t ? a + v / Math.pow(1 + r, t) : a), 0);

/** The options every simulation depends on. */
export type SimOpts = { pay: Pay; xd: number; px: number };

export type SimResult = {
  /** Per simulated portfolio: the IPO buyer's and the buyer at px's IRR (−1 where it has no root). */
  ipo: number[];
  mkt: number[];
  /** Per portfolio: each buyer's MOIC, the gross multiple, and the present value at 15% of a share's cash. */
  mi: number[];
  mm: number[];
  g: number[];
  pv: number[];
  /** Share of portfolios with at least a 15% IRR, and with at least the money back, for each buyer. */
  pIpo: number;
  pMkt: number;
  backIpo: number;
  backMkt: number;
};

const SIMC = new Map<string, SimResult>();
const SIMC_MAX = 400;

/** Runs the first n simulated portfolios (default NSIM) through the fund model at entry e. Memoized; treat as read-only. */
export function simAt(e: number, pk: ProfileKey, opts: SimOpts, n: number = NSIM): SimResult {
  const key = ["at", e, pk, n || NSIM, opts.px, opts.pay, opts.xd].join("|");
  const hit = SIMC.get(key);
  if (hit) return hit;
  const D = simDraws(pk).slice(0, n || NSIM),
    o: Pick<SimResult, "ipo" | "mkt" | "mi" | "mm" | "g" | "pv"> = { ipo: [], mkt: [], mi: [], mm: [], g: [], pv: [] };
  for (const d of D) {
    const m = model(e, pk, { pay: opts.pay, xd: opts.xd, px: opts.px, kOver: null, draw: d });
    o.ipo.push(m.ipo.i ?? -1);
    o.mkt.push(m.mkt.i ?? -1);
    o.mi.push(m.ipo.m);
    o.mm.push(m.mkt.m);
    o.g.push(m.grossM);
    o.pv.push(pvAt(m.perSh, TGT));
  }
  const pr = (a: number[]) => a.filter((v) => v >= TGT).length / a.length;
  const res: SimResult = {
    ...o,
    pIpo: pr(o.ipo),
    pMkt: pr(o.mkt),
    backIpo: o.mi.filter((v) => v >= 1).length / o.mi.length,
    backMkt: o.mm.filter((v) => v >= 1).length / o.mm.length,
  };
  if (SIMC.size >= SIMC_MAX) SIMC.delete(SIMC.keys().next().value as string);
  SIMC.set(key, res);
  return res;
}

export type SimCurve = { xs: number[]; ipo: number[]; mkt: number[] };

/** Chance of a 15% IRR for each buyer, every $4M from $12M to $100M, from NCUR portfolios a point. */
export function simCurve(pk: ProfileKey, opts: SimOpts): SimCurve {
  const c: SimCurve = { xs: [], ipo: [], mkt: [] };
  for (let e = 12; e <= 100; e += 4) {
    const o = simAt(e, pk, opts, NCUR);
    c.xs.push(e);
    c.ipo.push(o.pIpo);
    c.mkt.push(o.pMkt);
  }
  return c;
}

/** A simCurve series at entry e, read linearly between its $4M points (as the chart's tooltip reads it). */
export const curveAt = (C: SimCurve, a: readonly number[], e: number): number => {
  const i = Math.min(C.xs.length - 2, Math.max(0, Math.floor((e - 12) / 4))),
    f = (e - C.xs[i]) / 4;
  return a[i] + (a[i + 1] - a[i]) * Math.min(1, Math.max(0, f));
};

/** Share of the values at or above v: the share of simulations reaching an IRR. */
export const shareAtLeast = (a: readonly number[], v: number): number => a.filter((x) => x >= v).length / a.length;

// ---------------------------------------------------------------------------
// Net IRR by entry valuation, and the highest entry that earns a target
// ---------------------------------------------------------------------------

export type Curves = {
  xs: number[];
  /** YC data: IPO buyer, buyer at px. */
  yi: (number | null)[];
  ym: (number | null)[];
  /** Seed-average data: IPO buyer, buyer at px. */
  si: (number | null)[];
  sm: (number | null)[];
};

/**
 * Net IRR at each entry valuation from $10M to $100M, both datasets and both buyers. As in the
 * artifact, the share of each multiple kept is ref ÷ entry uncapped, so entries below the reference
 * price ($10–11M on YC data) keep more than 100%.
 */
export function curves(opts: SimOpts): Curves {
  const c: Curves = { xs: [], yi: [], ym: [], si: [], sm: [] };
  for (let e = 10; e <= 100; e++) {
    const a = model(e, "yc", { ...opts, kOver: PROF.yc.ref / e }),
      b = model(e, "seed", { ...opts, kOver: PROF.seed.ref / e });
    c.xs.push(e);
    c.yi.push(a.ipo.i);
    c.ym.push(a.mkt.i);
    c.si.push(b.ipo.i);
    c.sm.push(b.mkt.i);
  }
  return c;
}

/** The highest entry valuation whose IRR (arr, on xs from curves()) still meets the target: "Up to $26M", "Under $10M", "Over $100M". */
export function maxEntry(arr: readonly (number | null)[], target: number, xs: readonly number[]): string {
  const a0 = arr[0];
  if (a0 == null || a0 < target) return "Under $10M";
  let k = 0;
  while (k + 1 < arr.length && arr[k + 1] != null && (arr[k + 1] as number) >= target) k++;
  if (k === arr.length - 1) return "Over $100M";
  // Where arr[k + 1] is null the artifact's arithmetic read it as 0; `?? 0` keeps that.
  const ak = arr[k] as number,
    e = xs[k] + (ak - target) / (ak - (arr[k + 1] ?? 0));
  return "Up to $" + Math.round(e) + "M";
}

// ---------------------------------------------------------------------------
// Discount to NAV needed for a 15% IRR
// ---------------------------------------------------------------------------

export type DiscCurve = {
  xs: number[];
  /** Price per share at which the distributions return 15% a year. */
  pi: number[];
  /** Price per share at which they return 5.54x. */
  pm: number[];
};

/**
 * For each entry from $10M to $100M on YC data: the price at which a share's cash over 15 years
 * (RVII's distributions plus the year-15 sale at the chosen discount, `perSh`, the same flows the
 * simulation prices) returns 15% a year, and the price at which it returns 5.54x.
 * The artifact priced the distributions alone, so with proceeds reinvested, where there are none,
 * both prices were $0 and the chart went blank; with proceeds paid out the sale adds little.
 * `withSale = false` gives the artifact's curve, which the parity tests check.
 */
export function discCurve(opts: SimOpts, withSale = true): DiscCurve {
  const d: DiscCurve = { xs: [], pi: [], pm: [] };
  for (let e = 10; e <= 100; e++) {
    const m = model(e, "yc", { ...opts, kOver: PROF.yc.ref / e }),
      ps = withSale ? m.perSh : m.dist.map((v) => v / F.sh);
    d.xs.push(e);
    d.pi.push(ps.reduce((a, v, t) => (t ? a + v / Math.pow(1 + DDF_IRR, t) : a), 0));
    d.pm.push(ps.reduce((a, v) => a + v, 0) / DDF_TVPI);
  }
  return d;
}

/** A price's discount to the Sep 30 NAV, %; negative for a premium. */
export const discAt = (p: number): number => (1 - p / NAVPS) * 100;

/** The entry valuation (fractional, $M) above which a buyer at px stops earning 15%, read off discCurve's pi; null if none. */
export function discCross(pi: readonly number[], px: number): number | null {
  const today = discAt(px);
  for (let e = 11; e <= 100; e++) {
    const a = discAt(pi[e - 11]),
      b = discAt(pi[e - 10]);
    if (a <= today && b > today) return e - 1 + (today - a) / (b - a);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Price needed for a 15% IRR at the median simulated outcome
// ---------------------------------------------------------------------------

export type ScenPrice = { e: number; p: number; px: number };

const SCNC = new Map<string, ScenPrice[]>();

/**
 * For each SCN entry valuation: the most a buyer could pay on the IPO date for 15% a year at the
 * median simulated portfolio. The present values don't depend on the purchase price, so, as in the
 * artifact, the result is memoized without it. Treat as read-only.
 */
export function scenPrices(pk: ProfileKey, opts: SimOpts): ScenPrice[] {
  const key = [pk, opts.pay, opts.xd].join("|");
  const hit = SCNC.get(key);
  if (hit) return hit;
  const res = SCN.map(([e, p]) => {
    const o = simAt(e, pk, opts);
    return { e, p, px: qtl(o.pv, 1 - p) };
  });
  if (SCNC.size >= 64) SCNC.delete(SCNC.keys().next().value as string);
  SCNC.set(key, res);
  return res;
}

// ---------------------------------------------------------------------------
// Fee drag on its own
// ---------------------------------------------------------------------------

export type FeeDrag = {
  H: number;
  /** Day-1 NAV, $M, and per share, $. */
  nav0: number;
  p0: number;
  /** Yearly cost: base fee, other expenses and the money-market fund's AFFE, as a fraction of NAV. */
  rate: number;
  /** NAV per share at each year end, t = 0…H. */
  nav: number[];
  /** NAV per share as % of the $25 IPO price, t = 0…H. */
  pct: number[];
  /** The price as % of $25. */
  mk: number;
  /** Years until NAV falls to the price; ≤ 0 when the price is above Day-1 NAV. */
  cross: number;
};

/**
 * NAV per share with a 0% portfolio return, no interest, exits or markups: the load and IPO costs,
 * then the yearly fees on declining NAV. As in the artifact's chart, this charges the 0.11% AFFE too
 * (3.28% a year), though the model does not (3.17%).
 */
export function feeDrag(px: number): FeeDrag {
  const H = 15,
    sh = F.sh;
  const nav0 = F.seed + F.ipo * (1 - F.load / 100) - F.cost,
    rate = (F.fee + F.opx + AFFE) / 100,
    p0 = nav0 / sh;
  const navAt = (t: number) => p0 * Math.pow(1 - rate, t),
    pct = (t: number) => (navAt(t) / F.ipoPx) * 100;
  const ts = [...Array(H + 1).keys()];
  return {
    H,
    nav0,
    p0,
    rate,
    nav: ts.map(navAt),
    pct: ts.map(pct),
    mk: (px / F.ipoPx) * 100,
    cross: Math.log(px / p0) / Math.log(1 - rate),
  };
}

// ---------------------------------------------------------------------------
// Chart axes
// ---------------------------------------------------------------------------

/** Round axis ticks from min to max. */
export function ticks(max: number, min = 0): number[] {
  const span = max - min,
    step = span <= 1.5 ? 0.25 : span <= 3 ? 0.5 : span <= 8 ? 1 : span <= 20 ? 5 : span <= 60 ? 10 : span <= 150 ? 25 : span <= 400 ? 50 : 100;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(4));
  return out;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** A multiple: "1.42x"; "n/a" when missing. */
export const fx = (v: number | null | undefined): string => (v == null || !isFinite(v) ? "n/a" : v.toFixed(2) + "x");
/** A fraction as a percent to one decimal: "3.2%"; "n/a" when missing. */
export const fp = (v: number | null | undefined): string => (v == null || !isFinite(v) ? "n/a" : (v * 100).toFixed(1) + "%");
/** A table cell in $M: "7.8", "(6.7)" for an outflow, "–" for under 0.05. */
export const f1 = (v: number): string => (Math.abs(v) < 0.05 ? "–" : v < 0 ? "(" + (-v).toFixed(1) + ")" : v.toFixed(1));
/** $M to one decimal: "$185.1M". */
export const usd = (v: number): string => "$" + v.toFixed(1) + "M";
/** A probability: "under 1%", "2.2%" below 10%, "93%" from 10%. */
export const pc0 = (p: number): string => (p < 0.005 ? "under 1%" : p < 0.1 ? (p * 100).toFixed(1) + "%" : Math.round(p * 100) + "%");
