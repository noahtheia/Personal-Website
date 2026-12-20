import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DRIVERS,
  correlation,
  fitLevels,
  fitReturns,
  monthlyChanges,
  ols,
  rolling12,
  rollingCorrelations,
  yearSplits,
  type DriverInputs,
  type MonthChange,
} from "./gold-drivers.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≉ ${b}`);

/** A deterministic wiggle, so regressors are not collinear. */
const wiggle = (i: number, k: number) => Math.sin(i * (0.7 + k * 0.37)) + 0.3 * Math.cos(i * (1.3 + k * 0.11));

function months(from: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addMonths(from, i));
}

describe("least squares", () => {
  it("recovers the coefficients of an exact linear relationship", () => {
    const n = 40;
    const x1 = Array.from({ length: n }, (_, i) => wiggle(i, 0));
    const x2 = Array.from({ length: n }, (_, i) => wiggle(i, 1));
    const y = x1.map((v, i) => 0.5 - 2 * v + 3 * x2[i]);
    const { coef, r2 } = ols(y, [x1, x2]);
    close(coef[0], 0.5);
    close(coef[1], -2);
    close(coef[2], 3);
    close(r2, 1);
  });

  it("refuses a regressor that is a copy of another", () => {
    const x = [1, 2, 3, 4];
    assert.throws(() => ols([1, 2, 3, 4], [x, x]), /singular/);
  });
});

describe("correlation", () => {
  it("is ±1 for exact linear relationships and 0 for a constant", () => {
    close(correlation([1, 2, 3], [2, 4, 6]), 1);
    close(correlation([1, 2, 3], [3, 2, 1]), -1);
    assert.equal(correlation([1, 2, 3], [5, 5, 5]), 0);
  });
});

/** Inputs where gold's monthly log return (×100) is exactly 0.2 − 8 Δreal yield − 0.5 Δlog dollar (×100) + 1 Δbreakeven. */
function synthetic(from = "2005-12", n = 200): DriverInputs {
  const ms = months(from, n);
  const ry: Monthly = new Map();
  const dollar: Monthly = new Map();
  const be: Monthly = new Map();
  const gold: Monthly = new Map();
  let r = 1;
  let d = 100;
  let b = 2;
  let g = 1000;
  ms.forEach((m, i) => {
    if (i > 0) {
      const dr = 0.2 * wiggle(i, 0);
      const dd = 0.01 * wiggle(i, 1);
      const db = 0.1 * wiggle(i, 2);
      r += dr;
      d *= Math.exp(dd);
      b += db;
      g *= Math.exp((0.2 - 8 * dr - 0.5 * 100 * dd + 1 * db) / 100);
    }
    ry.set(m, r);
    dollar.set(m, d);
    be.set(m, b);
    gold.set(m, g);
  });
  return { gold, realGold: gold, realYield: ry, dollar, breakeven: be };
}

describe("return model", () => {
  const changes = monthlyChanges(synthetic());

  it("measures gold and the dollar in log percent and yields in points", () => {
    assert.equal(changes[0].month, "2006-01");
    const c = changes[5];
    close(c.gold, 0.2 - 8 * c.realYield - 0.5 * c.dollar + c.breakeven, 1e-9);
  });

  it("recovers the sensitivities over the fit years", () => {
    const m = fitReturns(changes);
    close(m.beta.realYield, -8, 1e-6);
    close(m.beta.dollar, -0.5, 1e-6);
    close(m.beta.breakeven, 1, 1e-6);
    close(m.alpha, 0.2, 1e-6);
    close(m.r2, 1, 1e-9);
    // February 2006 to December 2021.
    assert.equal(m.months, 191);
  });

  it("skips a month with a missing input", () => {
    const inp = synthetic();
    inp.dollar.delete("2010-06");
    const got = monthlyChanges(inp).map((c) => c.month);
    assert.ok(!got.includes("2010-06"));
    assert.ok(!got.includes("2010-07"));
  });
});

describe("yearly split", () => {
  const changes = monthlyChanges(synthetic());
  const model = fitReturns(changes);
  const years = yearSplits(changes, model);

  it("adds up to each year's simple percent change", () => {
    for (const y of years) {
      const sum = DRIVERS.reduce((s, d) => s + y.parts[d.key], 0) + y.trend + y.other;
      close(sum, y.actual, 1e-9);
    }
  });

  it("leaves nothing unexplained when the fit is exact", () => {
    for (const y of years) close(y.other, 0, 1e-6);
  });

  it("marks the year in progress", () => {
    const last = years[years.length - 1];
    assert.equal(years[0].year, "2007");
    assert.equal(last.partial, last.to.slice(5) !== "12");
    assert.equal(years[1].partial, false);
  });

  it("matches gold's change from one December to the next", () => {
    const inp = synthetic();
    const y2010 = years.find((y) => y.year === "2010")!;
    close(y2010.actual, 100 * (inp.gold.get("2010-12")! / inp.gold.get("2009-12")! - 1), 1e-9);
  });
});

describe("level model", () => {
  it("implies the price from the real yield and measures the premium", () => {
    const ms = months("2006-01", 240);
    const ry: Monthly = new Map(ms.map((m, i) => [m, 2 * wiggle(i, 0)]));
    // Exactly ln(gold) = 7 − 0.25 × real yield until 2021; doubled afterwards.
    const gold: Monthly = new Map(ms.map((m) => [m, Math.exp(7 - 0.25 * ry.get(m)!) * (m > "2021-12" ? 2 : 1)]));
    const fit = fitLevels({ gold, realGold: gold, realYield: ry, dollar: new Map(), breakeven: new Map() });
    close(fit.a, 7);
    close(fit.b, -0.25);
    close(fit.r2, 1);
    assert.equal(fit.actual[0][0], "2006-02");
    close(fit.gap.find(([d]) => d === "2015-06")![1], 0, 1e-6);
    close(fit.gap[fit.gap.length - 1][1], 100, 1e-6);
  });
});

describe("rolling windows", () => {
  it("correlate over full windows only", () => {
    const changes: MonthChange[] = months("2010-01", 40).map((m, i) => ({ month: m, gold: wiggle(i, 0), realYield: -wiggle(i, 0), dollar: wiggle(i, 0), breakeven: wiggle(i, 3) }));
    const out = rollingCorrelations(changes, 12);
    assert.equal(out.realYield.length, 29);
    assert.equal(out.realYield[0][0], "2010-12");
    close(out.realYield[0][1], -1);
    close(out.dollar[0][1], 1);
    // A gap in the months breaks every window across it.
    const holed = changes.filter((c) => c.month !== "2011-06");
    assert.ok(rollingCorrelations(holed, 12).realYield.every(([d]) => d < "2011-06" || d >= "2012-06"));
  });

  it("sum 12 months of purchases", () => {
    const monthly: [string, number][] = months("2018-01", 14).map((m, i) => [m, i + 1]);
    assert.deepEqual(rolling12(monthly), [
      ["2018-12", 78],
      ["2019-01", 90],
      ["2019-02", 102],
    ]);
  });
});
