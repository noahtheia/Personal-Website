import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FIXED_GOLD,
  alignToDates,
  countAt,
  goldGrid,
  interpolate,
  marketCaps,
  ntm,
  runLength,
  shareScale,
  yearFraction,
  yieldHistory,
  type IndexCompany,
} from "./gold-miner-market.ts";

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

describe("calendar and share counts", () => {
  it("carries the last close over holidays, but not over long gaps", () => {
    const dates = ["2026-01-02", "2026-01-05", "2026-01-06", "2026-01-20"];
    const bars: [string, number][] = [
      ["2026-01-05", 11],
      ["2025-12-31", 10],
    ];
    assert.deepEqual(alignToDates(dates, bars), [10, 11, 11, null]);
    assert.deepEqual(alignToDates(["2025-12-30"], bars), [null]);
  });

  it("scales shares to the latest report, holding each report until the next", () => {
    const dates = ["2025-01-15", "2025-07-15", "2026-01-15"];
    const reports: [string, number][] = [
      ["2025-06-30", 150],
      ["2024-12-31", 100],
      ["2025-12-31", 200],
    ];
    assert.deepEqual(shareScale(dates, reports), [0.5, 0.75, 1]);
    assert.deepEqual(shareScale(["2024-06-30"], reports), [0.5]);
    assert.deepEqual(shareScale(dates, []), [1, 1, 1]);
  });

  it("drops past counts from before an unadjusted consolidation", () => {
    const reports: [string, number][] = [
      ["2024-06-30", 215],
      ["2025-06-30", 27],
      ["2026-06-30", 38],
    ];
    const [early, mid, late] = shareScale(["2024-12-31", "2025-12-31", "2026-12-31"], reports);
    assert.ok(close(early, 27 / 38) && close(mid, 27 / 38) && late === 1);
  });

  it("values the company only while it had at least half of today's shares", () => {
    assert.deepEqual(marketCaps([2, 2, null, 4], [0.4, 0.5, 1, 1], 100), [null, 100, null, 400]);
  });
});

describe("horizons", () => {
  it("measures the share of the year gone", () => {
    assert.ok(close(yearFraction("2026-12-31"), 1));
    assert.ok(close(yearFraction("2026-01-01"), 1 / 365));
    assert.ok(close(yearFraction("2028-07-01"), 183 / 366));
  });

  it("blends this year and next into the next twelve months", () => {
    const fcf = (y: number) => (y === 2026 ? 100 : y === 2027 ? 200 : null);
    const mid = ntm(fcf, "2026-07-02");
    assert.ok(mid != null && close(mid, 100 + 100 * (183 / 365)));
    assert.equal(ntm(fcf, "2027-03-01"), null);
  });

  it("interpolates on the gold grid and holds flat past its ends", () => {
    const xs = [3000, 3025, 3050];
    const ys = [10, 20, 40];
    assert.equal(interpolate(xs, ys, 3012.5), 15);
    assert.equal(interpolate(xs, ys, 3040), 32);
    assert.equal(interpolate(xs, ys, 2900), 10);
    assert.equal(interpolate(xs, ys, 3100), 40);
  });

  it("builds a round grid around the gold prices", () => {
    assert.deepEqual(goldGrid([3010, 3049]), [3000, 3025, 3050]);
  });
});

describe("the yield index", () => {
  it("encodes counts as runs", () => {
    const runs = runLength([3, 3, 4, 4, 4, 2]);
    assert.deepEqual(runs, [
      [0, 3],
      [2, 4],
      [5, 2],
    ]);
    assert.equal(countAt(runs, 1), 3);
    assert.equal(countAt(runs, 4), 4);
    assert.equal(countAt(runs, 5), 2);
  });

  // Cash flow is (gold - cost) x ounces, the same every year.
  const company = (slug: string, groups: string[], cost: number, koz: number, caps: (number | null)[]): IndexCompany => ({
    slug,
    groups,
    marketCap: caps,
    fcf: (gold) => ((gold - cost) * koz) / 1000,
  });

  it("takes the median yield per group and date, in basis points", () => {
    const dates = ["2026-06-30", "2026-07-01"];
    const gold = [3000, 4000];
    const h = yieldHistory(dates, gold, 3500, [
      company("a", ["All", "Junior"], 2000, 100, [1000, 1000]), // 100 then 200 of FCF
      company("b", ["All", "Junior"], 2500, 100, [500, null]), // 50 / 500; not trading on day 2
      company("c", ["All"], 1000, 50, [2000, 2000]), // 100 then 150
    ]);
    // Day 1 yields: a 10%, b 10%, c 5% -> median 10%. Day 2: a 20%, c 7.5% -> 13.75%.
    assert.deepEqual(h.groups.All.lines.NTM, [1000, 1375]);
    assert.deepEqual(h.groups.All.lines["2027"], [1000, 1375]);
    assert.deepEqual(h.groups.All.n, [
      [0, 3],
      [1, 2],
    ]);
    assert.deepEqual(h.groups.Junior.lines.NTM, [1000, 2000]);
    // At today's gold (3500): a 150/1000, b 100/500, c 125/2000 -> day 1 median 15%; day 2 a 15%, c 6.25%.
    assert.deepEqual(h.groups.All.lines[FIXED_GOLD], [1500, 1063]);
  });
});
