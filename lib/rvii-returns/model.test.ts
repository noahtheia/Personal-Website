// Golden tests: the port against the original artifact's own outputs (golden.json; see its meta).
// Numbers must match to the last bit on the engine the goldens were made on (Node 22's V8). Another
// V8 rounds Math.pow and Math.exp differently in the last bit, so there the doubles are compared to
// 1e-12 relative instead, and the test says so.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARTIFACT_CLOSE,
  ARTIFACT_LAST_DATE,
  ARTIFACT_PX,
  BENCH,
  BENCHMARKS,
  CAA,
  CAE,
  CAP,
  CAV,
  DDF,
  DDF_IRR,
  DDF_TVPI,
  DPIA,
  DPIE,
  DPIP,
  F,
  NAMES,
  NAVPS,
  NCUR,
  NSIM,
  PRICE_PRESETS,
  PROF,
  PX_SOURCE_DIFF,
  RNG_SEED,
  SCN,
  SEEDM,
  SEEDR,
  SIG,
  TGT,
  VAL,
  VALG,
  benchAt,
  facts,
  pricePresets,
  salePresets,
  todayDiscount,
  type Pay,
  type ProfileKey,
} from "./data.ts";
import {
  curves,
  discCross,
  discCurve,
  feeDrag,
  irr,
  maxEntry,
  model,
  qtl,
  rng,
  scenPrices,
  simAt,
  simCurve,
  simDraws,
  ticks,
  ycLine,
  type ModelBucket,
  type ModelResult,
} from "./model.ts";

type Num = number | null;
type BuyerG = { m: number; i: Num; back: Num; dpi: number[] };
type GridRecord = { prof: ProfileKey; pay: Pay; xd: number; px: number; entry: number; kOver?: number; ipo: BuyerG; mkt: BuyerG } & Record<
  (typeof SCALARS)[number],
  Num
> &
  Record<(typeof ARRAYS)[number], number[]>;
type SimState = { e: number; pk: ProfileKey; pay: Pay; xd: number; px: number };
type Golden = {
  meta: { engine: { probe: Record<string, number> } };
  model: {
    grid: GridRecord[];
    kOver: GridRecord;
    buckets: { prof: ProfileKey; entry: number; b: ModelBucket[] }[];
  };
  simDraws: Record<ProfileKey, { count: number; first: unknown; last: unknown; sumS: number; sumF: number; sumF2: number }>;
  rngFirst10: number[];
  simAt: (SimState & {
    n: number;
    pIpo: number;
    pMkt: number;
    backIpo: number;
    backMkt: number;
    q: Record<"ipo" | "mkt" | "g", number[]>;
    sum: Record<"ipo" | "mkt" | "mi" | "mm" | "g" | "pv", number>;
    nullIpo: number;
    nullMkt: number;
    full?: Record<"ipo" | "mkt" | "mi" | "mm" | "g" | "pv", number[]>;
  })[];
  simCurve: { pk: ProfileKey; pay: Pay; xd: number; px: number; xs: number[]; ipo: number[]; mkt: number[] }[];
  curves: {
    pay: Pay;
    xd: number;
    px: number;
    xs: number[];
    yi: Num[];
    ym: Num[];
    si: Num[];
    sm: Num[];
    maxEntry: { t: number; yi: string; si: string; ym: string; sm: string }[];
  }[];
  discCurve: { pay: Pay; xd: number; px: number; xs: number[]; pi: number[]; pm: number[] }[];
  scenPrices: { pk: ProfileKey; pay: Pay; xd: number; px: number; rows: { e: number; p: number; px: number }[] }[];
  ycLine: number[];
  static: Record<string, unknown> & {
    F: Record<string, number>;
    SCN: [number, number, string, string][];
    BSTY: Record<"med" | "q" | "d", { c: string; d: string; l: string }>;
    benchAt: { t: number; med: number; q: number; d: number }[];
  };
};

const SCALARS = ["H", "D", "keep", "nav0", "navps0", "ipoCost", "term", "ycGross", "n", "grossM", "grossI", "totFee", "totInc", "uniShare"] as const;
const ARRAYS = ["inv", "proc", "fees", "inc", "dist", "nav", "cumPS", "perSh", "intr", "cashE", "reinvA"] as const;

const G = JSON.parse(readFileSync(join(import.meta.dirname, "golden.json"), "utf8")) as Golden;

/** Whether this engine's Math.pow and Math.exp round as the goldens' engine did. */
const SAME_LIBM = Object.entries(G.meta.engine.probe).every(([expr, v]) =>
  expr === "Math.pow(3.75, 1 / 6)" ? Math.pow(3.75, 1 / 6) === v : expr === "Math.exp(1.7)" ? Math.exp(1.7) === v : false,
);

/** Doubles within 1e-12 relative, everything else strictly equal: the comparison on an engine whose libm differs. */
function near(actual: unknown, expected: unknown, path: string): void {
  if (typeof actual === "number" && typeof expected === "number") {
    if (Object.is(actual, expected)) return;
    const d = Math.abs(actual - expected) / Math.max(Math.abs(actual), Math.abs(expected));
    assert.ok(d < 1e-12, `${path}: ${actual} vs ${expected}`);
    return;
  }
  if (actual === null || expected === null || typeof actual !== "object" || typeof expected !== "object") {
    assert.strictEqual(actual, expected, path);
    return;
  }
  assert.strictEqual(Array.isArray(actual), Array.isArray(expected), path);
  const a = actual as Record<string, unknown>,
    e = expected as Record<string, unknown>;
  assert.deepStrictEqual(Object.keys(a).sort(), Object.keys(e).sort(), path);
  for (const k of Object.keys(e)) near(a[k], e[k], `${path}.${k}`);
}

/** Bit-exact deep equality on the goldens' engine. */
function same(actual: unknown, expected: unknown, path = "value"): void {
  if (SAME_LIBM) assert.deepStrictEqual(actual, expected, path);
  else near(actual, expected, path);
}

const pick = (m: ModelResult) => {
  const o: Record<string, unknown> = {};
  for (const k of SCALARS) o[k] = m[k];
  for (const k of ARRAYS) o[k] = m[k];
  o.ipo = { m: m.ipo.m, i: m.ipo.i, back: m.ipo.back, dpi: m.ipo.dpi };
  o.mkt = { m: m.mkt.m, i: m.mkt.i, back: m.mkt.back, dpi: m.mkt.dpi };
  return o;
};

const strip = (r: GridRecord) => {
  const o: Record<string, unknown> = { ...r };
  for (const k of ["prof", "pay", "xd", "px", "entry", "kOver"]) delete o[k];
  return o;
};

describe("golden engine", () => {
  it("names the comparison in use", (t) => {
    t.diagnostic(
      SAME_LIBM
        ? "Math.pow and Math.exp round as on the goldens' engine: doubles compared bit for bit"
        : "this engine's Math.pow / Math.exp differ in the last bit from the goldens' engine: doubles compared to 1e-12 relative",
    );
    assert.ok(true);
  });
});

describe("data tables", () => {
  const S = G.static;
  it("copies the fund terms, with the artifact's purchase price split out", () => {
    assert.deepStrictEqual({ ...F, mktPx: ARTIFACT_PX }, S.F);
    assert.strictEqual(NAVPS, S.NAVPS);
  });
  it("copies the outcome datasets", () => {
    assert.deepStrictEqual(PROF, S.PROF);
    assert.deepStrictEqual(NAMES, S.NAMES);
  });
  it("copies the benchmark arrays and their envelopes", () => {
    assert.deepStrictEqual(DPIA, S.DPIA);
    assert.deepStrictEqual(DPIP, S.DPIP);
    assert.deepStrictEqual(DPIE, S.DPIE);
    assert.deepStrictEqual(CAA, S.CAA);
    assert.deepStrictEqual(CAV, S.CAV);
    assert.deepStrictEqual(CAP, S.CAP);
    assert.deepStrictEqual(CAE, S.CAE);
    for (const k of ["med", "q", "d"] as const) assert.deepStrictEqual(BENCH[k], { label: S.BSTY[k].l, dash: S.BSTY[k].d });
    for (const r of S.benchAt) for (const k of ["med", "q", "d"] as const) assert.strictEqual(benchAt(k, r.t), r[k], `benchAt(${k}, ${r.t})`);
    assert.strictEqual(benchAt("med", 9), null);
  });
  it("copies the valuation data and blends it the same way", () => {
    assert.deepStrictEqual(VAL, S.VAL);
    assert.deepStrictEqual(SEEDM, S.SEEDM);
    assert.deepStrictEqual(SEEDR, S.SEEDR);
    same(VALG, S.VALG, "VALG");
  });
  it("copies the tables", () => {
    assert.deepStrictEqual(DDF, S.DDF);
    assert.deepStrictEqual(BENCHMARKS, S.BENCHMARKS);
    assert.deepStrictEqual(facts(ARTIFACT_CLOSE), S.FACTS);
  });
  it("copies the simulation constants", () => {
    assert.deepStrictEqual(
      { TGT, NSIM, NCUR, SIG, DDF_IRR, DDF_TVPI, RNG_SEED },
      { TGT: S.TGT, NSIM: S.NSIM, NCUR: S.NCUR, SIG: S.SIG, DDF_IRR: S.DDF_IRR, DDF_TVPI: S.DDF_TVPI, RNG_SEED: S.RNG_SEED },
    );
    assert.deepStrictEqual(
      SCN,
      S.SCN.map((r) => r.slice(0, 3)),
    );
  });
});

describe("prices that move with the latest close", () => {
  it("rebuilds the artifact's 48.9% preset and NAV row from the Dec 15 close", () => {
    assert.strictEqual(todayDiscount(11.86), 48.9);
    assert.deepStrictEqual(salePresets(ARTIFACT_CLOSE), [
      { xd: 0, label: "NAV" },
      { xd: 25, label: "25% below NAV" },
      { xd: 48.9, label: "48.9% below NAV (today)", today: true },
    ]);
  });
  it("uses a later close for the preset, the NAV row and an extra price preset", () => {
    const latest = { date: "2026-12-21", close: 12.69 };
    assert.strictEqual(todayDiscount(12.69), 45.3);
    assert.strictEqual(salePresets(latest)[2].label, "45.3% below NAV (today)");
    const row = facts(latest).find((r) => r[0] === "NAV and price");
    assert.deepStrictEqual(row, ["NAV and price", "NAV $23.21, net assets $210.4M at Sep 30, 2026; Dec 21, 2026 close $12.69, 45.3% below NAV"]);
    assert.deepStrictEqual(pricePresets(latest), [{ px: 12.69, label: "Latest close: $12.69, Dec 21", latest: true }, ...PRICE_PRESETS]);
    assert.deepStrictEqual(pricePresets({ date: "2026-12-18", close: 12.7 }), [...PRICE_PRESETS]);
    assert.deepStrictEqual(
      PRICE_PRESETS.map((p) => p.label),
      ["$11.86 Dec 15 close", "$12.70 Dec 18 close", "$23.21 NAV", "$25 IPO"],
    );
  });
  it("says above NAV for a premium", () => {
    assert.strictEqual(salePresets({ date: "2027-01-04", close: 24.5 })[2].label, "5.6% above NAV (today)");
  });
  it("adds no chip that repeats a fixed one", () => {
    const fixedSale = [
      { xd: 0, label: "NAV" },
      { xd: 25, label: "25% below NAV" },
    ];
    assert.deepStrictEqual(salePresets({ date: "2027-01-05", close: 23.21 }), fixedSale);
    assert.deepStrictEqual(salePresets({ date: "2027-01-05", close: 17.4075 }), fixedSale);
    for (const p of PRICE_PRESETS) assert.deepStrictEqual(pricePresets({ date: "2026-12-22", close: p.px }), [...PRICE_PRESETS], `close ${p.px}`);
    assert.strictEqual(pricePresets({ date: "2026-12-22", close: 11.87 }).length, PRICE_PRESETS.length + 1);
  });
  it("names the one close where the artifact's own prices differ", () => {
    const art = G.static.PX_RVI as [string, number][];
    assert.deepStrictEqual(
      art.find(([d]) => `2026-${d}` === PX_SOURCE_DIFF.date),
      [PX_SOURCE_DIFF.date.slice(5), PX_SOURCE_DIFF.artifact],
    );
    assert.strictEqual(`2026-${art[art.length - 1][0]}`, ARTIFACT_LAST_DATE);
  });
});

describe("irr", () => {
  it("finds the root by bisection", () => {
    const r = irr([-100, 110]) as number;
    assert.ok(Math.abs(r - 0.1) < 1e-12);
  });
  it("is null when NPV doesn't change sign between -99% and 500%", () => {
    assert.strictEqual(irr([-1, -1]), null);
    assert.strictEqual(irr([1, 1]), null);
  });
});

describe("model", () => {
  it(`matches all ${G.model.grid.length} grid states (2 datasets × 2 payout policies × 3 sale prices × 5 prices × 7 entries)`, () => {
    for (const r of G.model.grid) {
      const m = model(r.entry, r.prof, { pay: r.pay, xd: r.xd, px: r.px });
      same(pick(m), strip(r), `model(${r.entry}, ${r.prof}, ${r.pay}, ${r.xd}, ${r.px})`);
    }
  });
  it("matches with a share kept passed in (as the curves pass it)", () => {
    const r = G.model.kOver;
    same(pick(model(r.entry, r.prof, { pay: r.pay, xd: r.xd, px: r.px, kOver: r.kOver })), strip(r), "kOver");
  });
  it("matches the outcome buckets' multiples", () => {
    for (const r of G.model.buckets) same(model(r.entry, r.prof, { pay: "out", xd: 0, px: 25 }).b, r.b, `buckets ${r.prof} ${r.entry}`);
  });
  it("keeps no state between calls", () => {
    const a = model(40, "yc", { pay: "out", xd: 48.9, px: 11.86 });
    model(20, "seed", { pay: "reinvest", xd: 0, px: 25 });
    assert.deepStrictEqual(model(40, "yc", { pay: "out", xd: 48.9, px: 11.86 }), a);
  });
  it("moves only the second buyer with the price", () => {
    const a = model(30, "yc", { pay: "out", xd: 25, px: 11.86 }),
      b = model(30, "yc", { pay: "out", xd: 25, px: 18 });
    assert.deepStrictEqual(a.ipo, b.ipo);
    assert.deepStrictEqual(a.nav, b.nav);
    assert.notDeepStrictEqual(a.mkt, b.mkt);
  });
});

describe("ycLine", () => {
  it("matches the average YC batch's DPI path", () => same(ycLine(), G.ycLine, "ycLine"));
});

describe("simulation", () => {
  it("seeds mulberry32 the same way", () => {
    const r = rng(RNG_SEED);
    same(
      Array.from({ length: 10 }, () => r()),
      G.rngFirst10,
      "rng",
    );
  });
  for (const pk of ["yc", "seed"] as const) {
    it(`draws the same ${pk} portfolios`, () => {
      const D = simDraws(pk),
        g = G.simDraws[pk];
      let ss = 0,
        sf = 0,
        sf2 = 0;
      for (const d of D)
        for (let c = 0; c < d.s.length; c++)
          for (let k = 0; k < 5; k++) {
            ss += d.s[c][k];
            sf += d.f[c][k];
            sf2 += d.f[c][k] * d.f[c][k];
          }
      assert.strictEqual(D.length, g.count);
      same(D.slice(0, 2), g.first, "first draws");
      same(D[D.length - 1], g.last, "last draw");
      same({ sumS: ss, sumF: sf, sumF2: sf2 }, { sumS: g.sumS, sumF: g.sumF, sumF2: g.sumF2 }, "draw sums");
    });
  }
  it(`matches simAt in ${G.simAt.length} states`, () => {
    const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);
    for (const g of G.simAt) {
      const o = simAt(g.e, g.pk, { pay: g.pay, xd: g.xd, px: g.px });
      const at = `simAt(${g.e}, ${g.pk}, ${g.pay}, ${g.xd}, ${g.px})`;
      assert.strictEqual(o.ipo.length, g.n, at);
      assert.deepStrictEqual([o.pIpo, o.pMkt, o.backIpo, o.backMkt], [g.pIpo, g.pMkt, g.backIpo, g.backMkt], at);
      assert.deepStrictEqual([o.ipo.filter((v) => v === -1).length, o.mkt.filter((v) => v === -1).length], [g.nullIpo, g.nullMkt], at);
      same(
        { ipo: [0.1, 0.5, 0.9].map((p) => qtl(o.ipo, p)), mkt: [0.1, 0.5, 0.9].map((p) => qtl(o.mkt, p)), g: [0.1, 0.5, 0.9].map((p) => qtl(o.g, p)) },
        g.q,
        `${at} quantiles`,
      );
      same({ ipo: sum(o.ipo), mkt: sum(o.mkt), mi: sum(o.mi), mm: sum(o.mm), g: sum(o.g), pv: sum(o.pv) }, g.sum, `${at} sums`);
      if (g.full) same({ ipo: o.ipo, mkt: o.mkt, mi: o.mi, mm: o.mm, g: o.g, pv: o.pv }, g.full, `${at} arrays`);
    }
  });
  it("memoizes by every input", () => {
    const a = simAt(40, "yc", { pay: "out", xd: 48.9, px: 11.86 });
    assert.strictEqual(simAt(40, "yc", { pay: "out", xd: 48.9, px: 11.86 }), a);
    assert.notStrictEqual(simAt(40, "yc", { pay: "out", xd: 48.9, px: 11.87 }), a);
  });
  it("matches the chance-of-15% curves", () => {
    for (const g of G.simCurve) same(simCurve(g.pk, { pay: g.pay, xd: g.xd, px: g.px }), { xs: g.xs, ipo: g.ipo, mkt: g.mkt }, `simCurve ${g.pk} ${g.pay}`);
  });
  it("matches the prices needed for 15% at the median outcome", () => {
    for (const g of G.scenPrices) same(scenPrices(g.pk, { pay: g.pay, xd: g.xd, px: g.px }), g.rows, `scenPrices ${g.pay}`);
  });
});

describe("curves", () => {
  it("matches net IRR by entry valuation and the target table", () => {
    for (const g of G.curves) {
      const C = curves({ pay: g.pay, xd: g.xd, px: g.px });
      same(C, { xs: g.xs, yi: g.yi, ym: g.ym, si: g.si, sm: g.sm }, `curves ${g.pay}`);
      assert.deepStrictEqual(
        [0, 0.1, 0.15, 0.2].map((t) => ({ t, yi: maxEntry(C.yi, t, C.xs), si: maxEntry(C.si, t, C.xs), ym: maxEntry(C.ym, t, C.xs), sm: maxEntry(C.sm, t, C.xs) })),
        g.maxEntry,
      );
    }
  });
  // The artifact priced distributions alone (its curve is blank with proceeds reinvested); the port
  // adds the year-15 sale. So: the artifact's distributions-only curve, rebuilt from model(), must
  // match the goldens bit for bit, and the port's curve must be exactly that plus the sale.
  const distOnly = (pay: Pay, xd: number, px: number) => {
    const d = { xs: [] as number[], pi: [] as number[], pm: [] as number[] };
    for (let e = 10; e <= 100; e++) {
      const ps = model(e, "yc", { pay, xd, px, kOver: PROF.yc.ref / e }).dist.map((v) => v / F.sh);
      d.xs.push(e);
      d.pi.push(ps.reduce((a, v, t) => (t ? a + v / Math.pow(1 + DDF_IRR, t) : a), 0));
      d.pm.push(ps.reduce((a, v) => a + v, 0) / DDF_TVPI);
    }
    return d;
  };
  it("rebuilds the artifact's distributions-only discount curve exactly", () => {
    for (const g of G.discCurve) {
      same(distOnly(g.pay, g.xd, g.px), { xs: g.xs, pi: g.pi, pm: g.pm }, `discCurve ${g.pay}`);
      same(discCurve({ pay: g.pay, xd: g.xd, px: g.px }, false), { xs: g.xs, pi: g.pi, pm: g.pm }, `discCurve ${g.pay}, no sale`);
    }
  });
  it("adds the year-15 sale to the discount curve, so it is not blank with proceeds reinvested", () => {
    for (const g of G.discCurve) {
      const D = discCurve({ pay: g.pay, xd: g.xd, px: g.px });
      D.xs.forEach((e, k) => {
        const m = model(e, "yc", { pay: g.pay, xd: g.xd, px: g.px, kOver: PROF.yc.ref / e }),
          sale = (m.perSh[m.H] * F.sh - m.dist[m.H]) / F.sh;
        assert.ok(sale >= 0);
        assert.ok(Math.abs(D.pi[k] - (g.pi[k] + sale / Math.pow(1 + DDF_IRR, m.H))) < 1e-9, `pi ${g.pay} ${e}`);
        assert.ok(Math.abs(D.pm[k] - (g.pm[k] + sale / DDF_TVPI)) < 1e-9, `pm ${g.pay} ${e}`);
      });
    }
    const R = discCurve({ pay: "reinvest", xd: 25, px: 18 });
    assert.ok(R.pi.every((v) => v > 0) && R.pm.every((v) => v > 0));
    // Cheaper entries leave more to sell, so the price you can pay falls as the entry rises.
    assert.ok(R.pi.every((v, k) => k === 0 || v <= R.pi[k - 1]));
  });
  it("finds where a price stops earning 15%", () => {
    const D = discCurve({ pay: "out", xd: 48.9, px: 11.86 });
    assert.strictEqual(Math.round(discCross(D.pi, 11.86) as number), 26);
  });
});

describe("chart helpers", () => {
  it("charges the AFFE in the fee-drag path, as the artifact's chart does", () => {
    const f = feeDrag(11.86);
    assert.strictEqual((f.rate * 100).toFixed(2), "3.28");
    assert.strictEqual(f.cross.toFixed(1), "20.2");
  });
  it("makes the artifact's axis ticks", () => {
    assert.deepStrictEqual(ticks(Math.max(2, ...ycLine()) * 1.08), [0, 1, 2, 3, 4]);
    assert.deepStrictEqual(ticks(1.2), [0, 0.25, 0.5, 0.75, 1]);
    assert.deepStrictEqual(ticks(95.2, -7.5), [0, 25, 50, 75]);
  });
});
