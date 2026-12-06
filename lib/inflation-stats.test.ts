import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonths,
  breakevensFromCurves,
  buildAnalyticsView,
  colorForZ,
  forward5y5y,
  heatmapMonths,
  pointChange,
  quarterlyYoyFromIndex,
  rgbAt,
  sampleStdev,
  shiftDays,
  shiftMonthsISO,
  shiftQuarter,
  trailingMonthly,
  yoyFromIndex,
  zScore,
  type InflationSnapshot,
  type SnapshotMarket,
} from "./inflation-stats.ts";

test("addMonths and quarter shifts cross year boundaries", () => {
  assert.equal(addMonths("2012-01", -120), "2002-01");
  assert.equal(addMonths("2026-11", -11), "2025-12");
  assert.equal(shiftQuarter("2000-Q1", -1), "1999-Q4");
  assert.equal(shiftQuarter("2012-Q1", 3), "2012-Q4");
  assert.equal(shiftDays("2026-12-03", -7), "2026-11-26");
  assert.equal(shiftMonthsISO("2026-12-03", -1), "2026-11-03");
});

test("year-over-year from an index uses the month 12 back", () => {
  const yoy = yoyFromIndex([
    { date: "2024-01", value: 100 },
    { date: "2024-10", value: 110 },
    { date: "2025-01", value: 103 },
    { date: "2025-10", value: 100 },
  ]);
  assert.deepEqual(yoy, [
    { date: "2025-01", yoy: 3 },
    { date: "2025-10", yoy: -9.09 },
  ]);
});

test("quarterly year-over-year is versus the same quarter a year earlier", () => {
  const yoy = quarterlyYoyFromIndex([
    { quarter: "2024-Q1", value: 100 },
    { quarter: "2025-Q1", value: 102.5 },
  ]);
  assert.deepEqual(yoy, [{ quarter: "2025-Q1", yoy: 2.5 }]);
});

test("z-score uses the sample standard deviation and skips short samples", () => {
  const hist = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.equal(sampleStdev(hist), Math.sqrt(6));
  const flat = zScore(4.5, hist);
  assert.ok(flat);
  assert.ok(Math.abs(flat.z) < 1e-12);
  const one = zScore(4.5 + Math.sqrt(6), hist);
  assert.ok(one);
  assert.ok(Math.abs(one.z - 1) < 1e-12);
  assert.equal(zScore(4, [1, 2, 3]), null);
  assert.equal(zScore(2, [2, 2, 2, 2, 2, 2, 2, 2]), null);
});

test("trailing window is the prior 120 months and excludes the anchor", () => {
  const series = [];
  for (let i = 0; i <= 120; i++) {
    series.push({ date: addMonths("2002-01", i), yoy: i });
  }
  assert.equal(series[120].date, "2012-01");
  const window = trailingMonthly(series, "2012-01");
  assert.equal(window.length, 120);
  assert.equal(window[0], 0);
  assert.equal(window[119], 119);
});

test("color scale is green, yellow, red and clips at ±2", () => {
  assert.equal(colorForZ(0), "rgb(244, 228, 166)");
  assert.deepEqual(rgbAt(-2), [31, 122, 74]);
  assert.deepEqual(rgbAt(2), [163, 59, 53]);
  assert.deepEqual(rgbAt(9), rgbAt(2));
  assert.deepEqual(rgbAt(-9), rgbAt(-2));
});

test("5y5y forward matches the T5YIFR identity", () => {
  assert.ok(Math.abs(forward5y5y(2, 2) - 2) < 1e-10);
  assert.ok(Math.abs(forward5y5y(2, 2.5) - 3.002450980392135) < 1e-9);
  const curves = breakevensFromCurves(
    [{ date: "2026-12-03", y5: 4.92, y10: 5.08 }],
    [{ date: "2026-12-03", y5: 2.77, y10: 2.95 }],
  );
  assert.equal(curves.T5YIE[0].value, 2.15);
  assert.equal(curves.T10YIE[0].value, 2.13);
  assert.equal(curves.T5YIFR[0].value, 2.11);
  assert.equal(
    breakevensFromCurves(
      [{ date: "2026-12-03", y5: 4, y10: 5 }],
      [{ date: "2026-12-04", y5: 2, y10: 2 }],
    ).T5YIE.length,
    0,
  );
});

test("1-week and 1-month changes use the last print on or before the lookback date", () => {
  const points = [
    { date: "2026-11-01", value: 2 },
    { date: "2026-11-26", value: 2.1 },
    { date: "2026-12-03", value: 2.2 },
  ];
  assert.equal(pointChange(points, "2026-11-26"), 0.1);
  assert.equal(pointChange(points, "2026-11-03"), 0.2);
  assert.equal(pointChange(points, "2026-12-03"), null);
});

function fillMonths(from: string, to: string, yoyAt: (date: string, i: number) => number) {
  const series = [];
  let i = 0;
  for (let d = from; d <= to; d = addMonths(d, 1), i++) {
    series.push({ date: d, yoy: yoyAt(d, i) });
  }
  return series;
}

function market(over: Partial<SnapshotMarket> & Pick<SnapshotMarket, "id" | "name">): SnapshotMarket {
  return {
    group: "developed",
    source: "Test",
    sourceDetail: "fixture",
    sourceUrl: "https://example.com",
    retrievedAt: "2026-12-06T00:00:00.000Z",
    notes: "",
    zHistory: "monthly",
    series: [],
    quarterly: [],
    ...over,
  };
}

test("heatmap uses quarterly columns through the quarter before a 12-month window snapped to a quarter start", () => {
  const { months, quarters } = heatmapMonths("2026-11");
  assert.equal(months[0], "2025-10");
  assert.equal(months[months.length - 1], "2026-11");
  assert.equal(months.length, 14);
  assert.equal(quarters[0], "2012-Q1");
  assert.equal(quarters[quarters.length - 1], "2025-Q3");
  assert.equal(quarters.length, 55);
  assert.equal(heatmapMonths("2026-09").months.length, 12);
});

test("cells average full quarters, hatch unpublished months, and keep a latest print", () => {
  const us = market({
    id: "us",
    name: "U.S.",
    series: [
      ...fillMonths("2002-01", "2026-10", (_d, i) => (i % 12) - 2),
      { date: "2012-01", yoy: 1 },
      { date: "2012-02", yoy: 2 },
      { date: "2012-03", yoy: 3 },
    ],
  });
  // fillMonths already wrote 2012-01..03; overwrite by rebuilding those three.
  us.series = us.series.filter((p) => p.date < "2012-01" || p.date > "2012-03");
  us.series.push(
    { date: "2012-01", yoy: 1 },
    { date: "2012-02", yoy: 2 },
    { date: "2012-03", yoy: 3 },
  );
  us.series.sort((a, b) => a.date.localeCompare(b.date));

  const ez = market({
    id: "ez",
    name: "Eurozone",
    series: fillMonths("2002-01", "2026-11", (_d, i) => (i % 9) - 1),
  });

  const view = buildAnalyticsView(snapshotOf([us, ez]), new Date("2026-12-06T00:00:00Z"));
  const columns = view.heatmap.columns;
  assert.equal(columns.filter((c) => c.kind === "quarter").length, 55);
  assert.equal(columns.filter((c) => c.kind === "month").length, 14);
  assert.ok(columns.some((c) => c.kind === "gap"));
  assert.equal(columns[columns.length - 1].kind, "latest");

  const usRow = view.heatmap.rows[0];
  const q1 = usRow.cells.find((c) => c.period === "2012-Q1");
  assert.ok(q1);
  assert.equal(q1.yoy, 2);
  assert.equal(q1.hatched, false);
  assert.ok(q1.z != null);
  assert.match(q1.tip, /quarterly average of 3 months/);
  assert.match(q1.tip, /U\.S\./);

  const nov = usRow.cells.find((c) => c.period === "2026-11");
  assert.ok(nov);
  assert.equal(nov.yoy, null);
  assert.equal(nov.hatched, true);
  assert.match(nov.tip, /not yet published/);

  const oct = usRow.cells.find((c) => c.period === "2026-10");
  assert.ok(oct);
  assert.equal(oct.kind, "month");
  assert.equal(oct.label, oct.yoy?.toFixed(1));

  const latest = usRow.cells.find((c) => c.kind === "latest");
  assert.ok(latest);
  assert.equal(latest.period, "2026-10");
  assert.equal(latest.sublabel, "Oct");
  assert.match(latest.label ?? "", /%$/);

  const ezNov = view.heatmap.rows[1].cells.find((c) => c.period === "2026-11");
  assert.ok(ezNov);
  assert.equal(ezNov.hatched, false);
  assert.equal(view.heatmap.header.sections[0].label, "Quarterly avg");
  assert.ok(view.heatmap.header.sections.some((s) => s.label === "Monthly"));
  assert.equal(view.heatmap.asOf, "November 2026");
});

test("quarterly z-scores are used when the monthly sample does not cover 10 years", () => {
  const quarterly = [];
  for (let i = 0; i < 100; i++) {
    quarterly.push({ quarter: shiftQuarter("2001-Q1", i), yoy: (i % 5) + 1 });
  }
  const au = market({
    id: "au",
    name: "Australia",
    zHistory: "quarterly",
    notes: "Monthly CPI begins later.",
    series: fillMonths("2025-04", "2026-10", () => 4),
    quarterly,
  });
  const view = buildAnalyticsView(snapshotOf([au]), new Date("2026-12-06T00:00:00Z"));
  const row = view.heatmap.rows[0];
  const old = row.cells.find((c) => c.period === "2014-Q2");
  assert.ok(old);
  assert.equal(old.basis, "quarterly");
  assert.ok(old.z != null);
  assert.match(old.tip, /official quarterly CPI/);
  const recent = row.cells.find((c) => c.period === "2026-10");
  assert.ok(recent);
  assert.equal(recent.basis, "quarterly");
  assert.match(view.heatmap.lines[0].note, /Monthly CPI begins later/);
});

function snapshotOf(markets: SnapshotMarket[]): InflationSnapshot {
  return {
    generatedAt: "2026-12-06T12:00:00.000Z",
    markets,
    breakevens: {
      source: "FRED",
      sourceDetail: "test",
      sourceUrl: "https://example.com",
      retrievedAt: "2026-12-06T12:00:00.000Z",
      series: [
        {
          id: "T5YIE",
          name: "5-year breakeven",
          points: [
            { date: "2026-11-03", value: 2.1 },
            { date: "2026-11-26", value: 2.2 },
            { date: "2026-12-03", value: 2.25 },
          ],
        },
      ],
    },
  };
}

test("breakeven panel reports the latest print and 1-week and 1-month changes", () => {
  const view = buildAnalyticsView(snapshotOf([]), new Date("2026-12-06T00:00:00Z"));
  const stat = view.breakevens?.stats[0];
  assert.ok(stat);
  assert.equal(stat.latest, 2.25);
  assert.equal(stat.asOf, "3 Dec 2026");
  assert.equal(stat.week, 0.05);
  assert.equal(stat.month, 0.15);
  assert.equal(stat.chart.length, 3);
});
