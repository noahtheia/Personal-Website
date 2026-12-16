import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  asOfLabel,
  calendarReturns,
  cashReturned,
  effectiveTax,
  pooledRoic,
  pooledRoicMedian,
  findCeo,
  fiscalLabel,
  rebaseAt,
  returnSince,
  roicByYear,
  roicMedianByYear,
  shiftMonth,
  tenureRecord,
  tenureStart,
  trailingReturns,
  valueAt,
  type Benchmark,
  type CompanyHistory,
  type FundamentalYear,
  type MonthlySeries,
  type RoicYear,
} from "./gold-miner-history.ts";

const fy = (date: string, over: Partial<FundamentalYear>): FundamentalYear => ({
  fy: date,
  revenue: null,
  ebit: null,
  pretax: null,
  tax: null,
  netIncome: null,
  investedCapital: null,
  equity: null,
  debt: null,
  cash: null,
  dividends: null,
  buybacks: null,
  fcf: null,
  ...over,
});

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe("return on invested capital", () => {
  it("taxes EBIT at the effective rate, held between 0% and 60%", () => {
    assert.equal(effectiveTax({ pretax: 100, tax: 25 }), 0.25);
    assert.equal(effectiveTax({ pretax: 100, tax: 90 }), 0.6);
    assert.equal(effectiveTax({ pretax: 100, tax: -5 }), 0);
    assert.equal(effectiveTax({ pretax: -50, tax: 10 }), 0);
    assert.equal(effectiveTax({ pretax: null, tax: 10 }), 0);
  });

  it("divides after-tax EBIT by the average of opening and closing invested capital", () => {
    const rows = roicByYear([
      fy("2024-12-31", { ebit: 100, pretax: 100, tax: 20, investedCapital: 800 }),
      fy("2025-12-31", { ebit: 200, pretax: 200, tax: 50, investedCapital: 1200 }),
    ]);
    // First year: closing capital only. 100 x 0.8 / 800.
    assert.ok(close(rows[0].roic ?? NaN, 0.1));
    // Second: 200 x 0.75 / ((800 + 1200) / 2).
    assert.ok(close(rows[1].roic ?? NaN, 0.15));
    assert.equal(rows[1].year, 2025);
    // Pooled: (80 + 150) / (800 + 1000).
    assert.ok(close(pooledRoic(rows) ?? NaN, 230 / 1800));
  });

  it("gives a loss no tax shield and skips years without capital", () => {
    const rows = roicByYear([
      fy("2025-06-30", { ebit: -50, pretax: -60, tax: -10, investedCapital: 500 }),
      fy("2026-06-30", { ebit: 10, investedCapital: null }),
    ]);
    assert.ok(close(rows[0].roic ?? NaN, -0.1));
    assert.equal(rows[1].roic, null);
    assert.equal(rows[0].year, 2025);
  });

  it("states dividends and buybacks as positive US dollars", () => {
    const [r] = cashReturned([fy("2025-12-31", { dividends: -100, buybacks: -40 })], 0.7);
    assert.ok(close(r.dividendsUsd, 70));
    assert.ok(close(r.buybacksUsd, 28));
    const [none] = cashReturned([fy("2025-12-31", {})], 1);
    assert.equal(none.dividendsUsd + none.buybacksUsd, 0);
  });
});

describe("shareholder returns", () => {
  // 100 at end-2022, 110 at end-2023, 121 at end-2024, then 133.1 by June 2025.
  const series: MonthlySeries = [
    ["2022-12", 100],
    ["2023-06", 105],
    ["2023-12", 110],
    ["2024-12", 121],
    ["2025-06", 133.1],
  ];

  it("reads the latest value on or before a month", () => {
    assert.equal(valueAt(series, "2023-09"), 105);
    assert.equal(valueAt(series, "2022-11"), null);
  });

  it("annualizes a return over a year or more", () => {
    const r = returnSince(series, "2022-12");
    assert.ok(r);
    assert.ok(close(r.cumulative, 0.331));
    assert.equal(r.months, 30);
    assert.ok(close(r.annualized, 1.331 ** (12 / 30) - 1));
    const short = returnSince(series, "2024-12");
    assert.ok(short && close(short.annualized, short.cumulative));
    assert.equal(returnSince(series, "2020-01"), null);
  });

  it("measures trailing windows back from the latest month", () => {
    assert.equal(shiftMonth("2025-06", -12), "2024-06");
    assert.equal(shiftMonth("2025-01", -1), "2024-12");
    const t = trailingReturns(series);
    assert.ok(t[1] && close(t[1].cumulative, 133.1 / 110 - 1)); // from 2024-06, read at 2023-12's 110
    assert.equal(t[5], null);
  });

  it("gives calendar-year returns, marking the current year as to date", () => {
    const c = calendarReturns(series);
    assert.deepEqual(
      c.map((x) => [x.year, Number(x.value.toFixed(4)), x.partial]),
      [
        [2023, 0.1, false],
        [2024, 0.1, false],
        [2025, 0.1, true],
      ],
    );
  });

  it("rebases to 100 at a start month", () => {
    const r = rebaseAt(series, "2023-12");
    assert.deepEqual(r[0], ["2023-12", 100]);
    assert.ok(close(r[r.length - 1][1], 121));
  });

  it("can rebase at one month and show earlier months around it", () => {
    const r = rebaseAt(series, "2023-12", "2022-12");
    assert.equal(r.length, series.length);
    assert.ok(close(r[0][1], (100 / 110) * 100));
    assert.ok(close(r[2][1], 100));
  });
});

describe("peer context", () => {
  const company = (...roics: [number, number | null][]): RoicYear[] =>
    roics.map(([year, roic]) => ({ fy: `${year}-12-31`, year, nopat: roic == null ? null : roic * 100, investedCapital: 100, capital: 100, roic }));

  it("takes the median ROIC per fiscal year, leaving thin years blank", () => {
    const m = roicMedianByYear([
      company([2024, 0.1], [2025, 0.2]),
      company([2024, 0.3], [2025, null]),
      company([2024, -0.1], [2025, 0.4]),
      company([2024, 0.05]),
    ]);
    assert.ok(close(m[2024].median ?? NaN, 0.075));
    assert.equal(m[2024].n, 4);
    assert.equal(m[2025].median, null); // two companies only
    assert.equal(m[2025].n, 2);
  });

  it("takes the median of each company's pooled ROIC", () => {
    const m = pooledRoicMedian([company([2024, 0.1], [2025, 0.3]), company([2025, 0.1]), company([2025, -0.2]), company([2025, null])]);
    assert.equal(m.n, 3);
    assert.ok(close(m.median ?? NaN, 0.1));
  });
});

describe("tenure record", () => {
  const monthly = (from: string, values: number[]): MonthlySeries => values.map((v, i) => [shiftMonth(from, i), v]);
  // Company doubles over 24 months; GDX up 50%; gold up 20%.
  const company: CompanyHistory = {
    symbol: "X",
    currency: "USD",
    monthlyUsd: monthly("2023-12", Array.from({ length: 25 }, (_, i) => 100 * 2 ** (i / 24))),
    fundamentals: {
      currency: "CAD",
      years: [
        fy("2023-12-31", { ebit: 10, investedCapital: 100, dividends: -5 }),
        fy("2024-12-31", { ebit: 20, investedCapital: 100, dividends: -10, buybacks: -10 }),
        fy("2025-12-31", { ebit: 30, investedCapital: 100, dividends: -10 }),
      ],
    },
  };
  const bench = (label: string, end: number): Benchmark => ({
    symbol: label,
    label,
    monthlyUsd: monthly("2020-12", Array.from({ length: 61 }, (_, i) => (i < 36 ? 100 : 100 + ((end - 100) * (i - 36)) / 24))),
  });
  const benchmarks = { gdx: bench("GDX", 150), gold: bench("Gold", 120) };

  it("measures returns, ROIC and cash returned from the start of the tenure", () => {
    const r = tenureRecord(company, benchmarks, "2023-12", 0.5);
    assert.ok(r);
    assert.equal(r.from, "2023-12");
    assert.equal(r.clipped, false);
    assert.ok(close(r.company?.cumulative ?? NaN, 1));
    assert.ok(close(r.gdx?.cumulative ?? NaN, 0.5));
    assert.ok(close(r.gold?.cumulative ?? NaN, 0.2));
    // Fiscal years ending after December 2023: 2024 and 2025.
    assert.deepEqual(r.roic.map((y) => y.year), [2024, 2025]);
    assert.ok(close(r.pooledRoic ?? NaN, 0.25));
    assert.ok(close(r.cashReturnedUsd, (20 + 10) * 0.5));
    assert.deepEqual(r.years.map((y) => y.year), [2024, 2025]);
  });

  it("starts at the first month of price history when the tenure began earlier", () => {
    const r = tenureRecord(company, benchmarks, "2019-12", 1);
    assert.ok(r);
    assert.equal(r.clipped, true);
    assert.equal(r.from, "2023-12");
    assert.equal(r.roic.length, 3);
  });

  it("starts where every line has prices, so the company and GDX cover the same months", () => {
    const late = { ...benchmarks, gdx: { ...benchmarks.gdx, monthlyUsd: benchmarks.gdx.monthlyUsd.filter(([m]) => m >= "2024-05") } };
    const r = tenureRecord(company, late, "2023-12", 1);
    assert.ok(r);
    assert.equal(r.from, "2024-05");
    assert.equal(r.clipped, true);
    assert.ok(r.gdx && r.company);
    assert.equal(r.gdx.from, r.company.from);
  });
});

describe("management tenure", () => {
  it("starts a tenure at the close of the month before, or the year before", () => {
    assert.equal(tenureStart("2012"), "2011-12");
    assert.equal(tenureStart("c. 2021 (unverified)"), "2020-12");
    assert.equal(tenureStart("May 2026"), "2026-04");
    assert.equal(tenureStart("January 2019"), "2018-12");
    assert.equal(tenureStart("2020-12"), "2020-11");
    assert.equal(tenureStart("2023-06-15"), "2023-05");
    assert.equal(tenureStart("Not verified"), null);
  });

  it("reads the chief executive clause of a note that covers several roles", () => {
    assert.equal(tenureStart("2021 (CEO); May 2026 (Executive Chairman)"), "2020-12");
    assert.equal(tenureStart("COO March 2026; acting CEO May 2026"), "2026-04");
    assert.equal(tenureStart("2020 (President August 2020, CEO November 2020)"), "2020-10");
    assert.equal(tenureStart("CEO since 2011; Chairman since about 2025-2026 (not verified)"), "2010-12");
    assert.equal(tenureStart("Oct 2026 (President since Sep 2025)"), "2026-09");
    assert.equal(tenureStart("2026 (named CEO in the September 2026 management succession)"), "2026-08");
  });

  it("gives no start for a missing CEO date or a bound on it", () => {
    assert.equal(tenureStart("Director since 2009; CEO start not verified"), null);
    assert.equal(tenureStart("Before 2025 (start date not re-verified)"), null);
    assert.equal(tenureStart("Not verified (CEO by 2024)"), null);
    assert.equal(tenureStart("Co-founder (year not verified)"), null);
  });

  it("finds the chief executive", () => {
    const people = [
      { group: "Executive", title: "Chief Financial Officer" },
      { group: "Executive", title: "President and Chief Executive Officer" },
      { group: "Board", title: "Chair" },
    ];
    assert.equal(findCeo(people)?.title, "President and Chief Executive Officer");
    assert.equal(findCeo([{ group: "Executive", title: "CFO" }]), null);
  });
});

describe("labels", () => {
  it("formats research dates given to the day or the month", () => {
    assert.equal(asOfLabel("2024-01"), "Jan 2024");
    assert.equal(asOfLabel("2026-09-30"), "30 Sep 2026");
    assert.equal(fiscalLabel("2025-12-31"), "2025");
    assert.equal(fiscalLabel("2026-06-30"), "FY Jun 2026");
  });
});
