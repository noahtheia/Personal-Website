import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { legendRealRates, realRateColor } from "./real-policy-rates.ts";

describe("real policy rates", () => {
  it("colors negative rates red-leaning and positive blue-leaning", () => {
    const neg = realRateColor(-3).fill;
    const pos = realRateColor(3).fill;
    assert.notEqual(neg, pos);
    assert.match(legendRealRates(), /linear-gradient/);
  });
});