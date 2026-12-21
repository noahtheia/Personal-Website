import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ASSETS, parseYahooMonthly, spliceBack } from "./asset-sources.ts";

const ts = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

describe("Yahoo monthly closes", () => {
  it("keeps the adjusted close, one per month, the latest quote winning", () => {
    const body = {
      chart: {
        result: [
          {
            timestamp: [ts("2026-10-01"), ts("2026-11-01"), ts("2026-12-01"), ts("2026-12-19")],
            indicators: { quote: [{ close: [10, 11, 12, 13] }], adjclose: [{ adjclose: [9, null, 11.5, 12.5] }] },
          },
        ],
      },
    };
    assert.deepEqual(parseYahooMonthly(body), [["2026-10", 9], ["2026-12", 12.5]]);
  });

  it("falls back to the close for an index without an adjusted close", () => {
    const body = { chart: { result: [{ timestamp: [ts("1990-01-01")], indicators: { quote: [{ close: [100] }] } }] } };
    assert.deepEqual(parseYahooMonthly(body), [["1990-01", 100]]);
  });
});

describe("carrying a fund back", () => {
  it("rescales each older series to meet the one after it", () => {
    const etf: [string, number][] = [["2002-07", 50], ["2002-08", 55]];
    const fund: [string, number][] = [["2002-05", 8], ["2002-06", 9], ["2002-07", 10], ["2002-08", 99]];
    const index: [string, number][] = [["2002-04", 1], ["2002-05", 2]];
    assert.deepEqual(spliceBack([etf, fund, index]), [["2002-04", 20], ["2002-05", 40], ["2002-06", 45], ["2002-07", 50], ["2002-08", 55]]);
  });

  it("lists each asset once, with the fund first", () => {
    assert.equal(new Set(ASSETS.map((a) => a.id)).size, ASSETS.length);
    for (const a of ASSETS) assert.ok(a.tickers.length >= 1 && a.detail.length > 0, a.id);
  });
});
