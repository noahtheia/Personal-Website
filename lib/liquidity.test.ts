import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCentralBankView, buildMoneyView, buildNetLiquidity } from "./liquidity.ts";
import { addMonths, type SeriesSnapshot, type StoredSeries } from "./macro-series.ts";
import { quarterlyYoy } from "./quarterly-heatmap.ts";

function stored(freq: StoredSeries["freq"], points: [string, number][]): StoredSeries {
  return { name: "", source: "", sourceUrl: "", detail: "", unit: "", freq, retrievedAt: "", points };
}

function months(start: string, n: number, f: (i: number) => number): [string, number][] {
  return Array.from({ length: n }, (_, i) => [addMonths(start, i), f(i)]);
}

describe("liquidity: central bank assets", () => {
  const snap: SeriesSnapshot = {
    generatedAt: "",
    series: {
      "cb_usd.US": stored("M", months("2024-01", 24, () => 7000)),
      "cb_usd.XM": stored("M", months("2024-01", 24, () => 6000)),
      "cb_usd.JP": stored("M", months("2024-01", 24, () => 4000)),
      "cb_usd.CN": stored("M", months("2024-01", 23, () => 6000)),
      "cb_usd.KR": stored("M", months("2024-01", 22, (i) => (i >= 12 ? 330 : 300))),
    },
  };

  it("ends at the last month the four largest have all reported and carries laggards", () => {
    const view = buildCentralBankView(snap, ["US", "XM", "JP", "CN", "KR"], "2025-01")!;
    assert.equal(view.end, "2025-11");
    assert.deepEqual(view.carried, ["KR"]);
    const total = view.total.find(([m]) => m === "2025-11")![1];
    assert.equal(total, 23.33);
    const other = view.groups.find((g) => g.key === "other")!;
    assert.deepEqual(other.points.at(-1), ["2025-11", 0.33]);
  });

  it("measures growth on a like-for-like panel", () => {
    const view = buildCentralBankView(snap, ["US", "XM", "JP", "CN", "KR"], "2025-01")!;
    const jan = view.yoy.find(([m]) => m === "2025-01")![1];
    assert.equal(jan, Number(((23330 / 23300 - 1) * 100).toFixed(2)));
  });

  it("needs all four core reporters", () => {
    const partial = { ...snap, series: { ...snap.series } };
    delete partial.series["cb_usd.CN"];
    assert.equal(buildCentralBankView(partial, ["US", "XM", "JP", "KR"]), null);
  });
});

describe("liquidity: G4 broad money", () => {
  it("converts at each month's rate and at a fixed rate", () => {
    const snap: SeriesSnapshot = {
      generatedAt: "",
      series: {
        m2_us: stored("M", months("2024-01", 13, () => 100)),
        m2_ea: stored("M", months("2024-01", 13, () => 100)),
        m2_jp: stored("M", months("2024-01", 13, () => 15000)),
        m4_uk: stored("M", months("2024-01", 13, () => 100)),
        // euro goes from 1.0 to 1.2 dollars; yen and sterling per euro stay fixed
        fx_usd: stored("M", months("2024-01", 13, (i) => (i === 12 ? 1.2 : 1))),
        fx_jpy: stored("M", months("2024-01", 13, (i) => (i === 12 ? 180 : 150))),
        fx_gbp: stored("M", months("2024-01", 13, (i) => (i === 12 ? 1.2 : 1))),
      },
    };
    const view = buildMoneyView(snap, "2025-01")!;
    assert.equal(view.end, "2025-01");
    // US$: 100 + 120 + 15000×(1.2/180) + 100×(1.2/1.2) = 420 vs 100 + 100 + 100 + 100 = 400
    assert.deepEqual(view.yoyUsd, [["2025-01", 5]]);
    assert.deepEqual(view.yoyConstant, [["2025-01", 0]]);
  });
});

describe("liquidity: Fed net liquidity", () => {
  it("subtracts the TGA and reverse repos on shared weeks", () => {
    const snap: SeriesSnapshot = {
      generatedAt: "",
      series: {
        fed_assets: stored("W", [["2026-12-09", 6700], ["2026-12-16", 6750]]),
        fed_tga: stored("W", [["2026-12-09", 900], ["2026-12-16", 920]]),
        fed_rrp: stored("W", [["2026-12-16", 330]]),
      },
    };
    const view = buildNetLiquidity(snap, "2026-01-01")!;
    assert.deepEqual(view.net, [["2026-12-16", 5.5]]);
    assert.equal(view.latest!.net, 5500);
  });
});

describe("quarterly heatmap: growth", () => {
  it("computes year-over-year growth four quarters back", () => {
    assert.deepEqual(quarterlyYoy([["2025-Q1", 100], ["2025-Q2", 50], ["2026-Q1", 110]]), [["2026-Q1", 10]]);
  });
});
