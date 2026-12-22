// The page's state and simulation bundle: the default state from the latest close, and the stepwise
// rerun the browser uses, which must give the same results as computing everything at once.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ENTRY_DEFAULT } from "./data.ts";
import { scenPrices, simAt, simCurve } from "./model.ts";
import { cents, defaultState, simBundle, simBundleInSteps, simOpts, stateKey, validPx, type ModelState, type SimBundle } from "./view.ts";

const latest = { date: "2026-12-21", close: 12.69 };
const noPause = () => Promise.resolve();

describe("defaultState", () => {
  it("buys at the latest close and sells at its discount to NAV", () => {
    assert.deepEqual(defaultState(latest), { entry: ENTRY_DEFAULT, pk: "yc", px: 12.69, pay: "out", xd: 45.3 });
    assert.equal(defaultState({ date: "2026-12-15", close: 11.86 }).xd, 48.9);
  });
  it("rounds prices to the cent and accepts $1 to $100", () => {
    assert.equal(cents(12.694), 12.69);
    assert.equal(cents(12.695000001), 12.7);
    assert.ok(validPx(1) && validPx(100) && validPx(23.21));
    assert.ok(!validPx(0.99) && !validPx(100.01) && !validPx(Number.NaN));
  });
});

describe("simBundle", () => {
  const s0 = defaultState(latest);
  const b0 = simBundle(s0);
  it("holds the run at the entry valuation, the chance curve and the price-needed lines", () => {
    const o = simAt(s0.entry, s0.pk, simOpts(s0));
    assert.equal(b0.key, stateKey(s0));
    assert.equal(b0.at.pIpo, o.pIpo);
    assert.deepEqual(b0.at.mkt, o.mkt);
    assert.deepEqual(b0.curve, simCurve(s0.pk, simOpts(s0)));
    assert.deepEqual(b0.scen, scenPrices("yc", simOpts(s0)));
  });

  const same = (a: SimBundle, b: SimBundle) => {
    assert.equal(a.key, b.key);
    assert.deepEqual(a.at, b.at);
    assert.deepEqual(a.curve, b.curve);
    assert.deepEqual(a.scen, b.scen);
  };
  const changes: [string, Partial<ModelState>][] = [
    ["entry", { entry: 24 }],
    ["dataset", { pk: "seed" }],
    ["price", { px: 15.5 }],
    ["payout and sale price", { pay: "reinvest", xd: 0 }],
  ];
  for (const [name, patch] of changes) {
    it(`steps to the same results after a ${name} change, reusing what did not change`, async () => {
      const s = { ...s0, ...patch };
      const stepped = await simBundleInSteps(s, b0, noPause, () => false);
      assert.ok(stepped);
      same(stepped, simBundle(s));
      if (!("pay" in patch)) assert.equal(stepped.scen, b0.scen);
      if (name === "entry") assert.equal(stepped.curve, b0.curve);
    });
  }
  it("steps from nothing", async () => {
    const s = { ...s0, entry: 31 };
    same((await simBundleInSteps(s, null, noPause, () => false)) as SimBundle, simBundle(s));
  });
  it("stops when cancelled", async () => {
    let n = 0;
    const out = await simBundleInSteps({ ...s0, entry: 77 }, b0, noPause, () => ++n > 2);
    assert.equal(out, null);
  });
});
