import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GOLD_SERIES,
  LINE_PALETTE,
  buildGoldFlowsView,
  buildGoldHeatmap,
  buildGoldHoldingsView,
  colorFor,
  goldFlowColor,
  initialPins,
  holdingsMap,
  legendGoldFlows,
  monthlyFlows,
  shortName,
  yoyPercent,
  type GoldCountry,
  type GoldReservesSnapshot,
} from "./gold-flows.ts";
import { addMonths } from "./inflation-stats.ts";

const START = "2015-01";

/** Holdings that change by `step` tonnes every month, through `end`. */
function steady(code: string, name: string, base: number, step: number, end: string): GoldCountry {
  const tonnes: number[] = [];
  for (let m = START, i = 0; m <= end; m = addMonths(m, 1), i++) tonnes.push(base + step * i);
  return { code, name, imfName: name, start: START, tonnes };
}

function snapshot(countries: GoldCountry[]): GoldReservesSnapshot {
  return {
    source: "test",
    dataset: "test",
    indicator: "RGV_REVS",
    sourceDetail: "test",
    sourceUrl: "https://example.com",
    apiUrl: "https://example.com",
    retrievedAt: "2026-12-01T00:00:00Z",
    unit: "tonnes",
    ozPerTonne: 32150.7466,
    countries,
  };
}

describe("gold flows: series", () => {
  it("takes month-over-month changes only between consecutive reported months", () => {
    const c: GoldCountry = { code: "AAA", name: "A", imfName: "A", start: "2020-01", tonnes: [10, 12, null, 15, 14] };
    const flows = monthlyFlows(holdingsMap(c));
    assert.deepEqual([...flows.entries()], [
      ["2020-02", 2],
      ["2020-05", -1],
    ]);
  });

  it("shortens IMF names and applies overrides", () => {
    assert.equal(shortName("POL", "Poland, Republic of"), "Poland");
    assert.equal(shortName("CHN", "China, People's Republic of"), "China");
    assert.equal(shortName("EZB", undefined), "European Central Bank");
    assert.equal(shortName("COD", "Congo, Democratic Republic of the"), "DR Congo");
    assert.equal(shortName("XYZ", undefined), "XYZ");
  });
});

describe("gold flows: monthly view", () => {
  it("sums named countries and the rest, and splits the rest into buys and sells", () => {
    const view = buildGoldFlowsView(
      snapshot([
        steady("CHN", "China", 2000, 5, "2026-06"),
        steady("POL", "Poland", 300, 10, "2026-06"),
        steady("AAA", "A-land", 100, 2, "2026-06"),
        steady("BBB", "B-land", 100, -1, "2026-06"),
      ]),
    )!;
    const jun = view.months.find((m) => m.date === "2026-06")!;
    assert.equal(jun.named.CHN, 5);
    assert.equal(jun.named.POL, 10);
    assert.equal(jun.named.RUS, null);
    assert.equal(jun.restBuys, 2);
    assert.equal(jun.restSells, -1);
    assert.equal(jun.net, 16);
    assert.equal(jun.partial, false);
    assert.equal(view.end, "2026-06");
    assert.equal(view.lastComplete, "2026-06");
    assert.equal(view.stats[0].value, "+192 t");
    assert.equal(view.stats[1].value, "Poland");
    assert.equal(view.stats[2].value, "B-land");
  });

  it("marks a month partial when big movers have not reported, and drops months below half coverage", () => {
    const view = buildGoldFlowsView(
      snapshot([
        steady("CHN", "China", 2000, 10, "2026-06"),
        steady("POL", "Poland", 300, 5, "2026-05"),
        steady("AAA", "A-land", 100, 1, "2026-04"),
      ]),
    )!;
    // Typical gross flow a month: China 10, Poland 5, A-land 1.
    // May: China + Poland report (15 of 16) → complete.
    // June: only China (10 of 16) → partial but shown.
    assert.equal(view.end, "2026-06");
    assert.equal(view.lastComplete, "2026-05");
    const may = view.months.find((m) => m.date === "2026-05")!;
    const jun = view.months.find((m) => m.date === "2026-06")!;
    assert.equal(may.partial, false);
    assert.equal(jun.partial, true);
    assert.equal(Math.round(jun.coverage.share * 1000), 625);
    assert.equal(jun.coverage.reporters, 1);
    assert.equal(jun.coverage.expected, 3);
  });

  it("leaves out a month once coverage falls below half", () => {
    const view = buildGoldFlowsView(
      snapshot([
        steady("CHN", "China", 2000, 10, "2026-06"),
        steady("POL", "Poland", 300, 10, "2026-05"),
        steady("AAA", "A-land", 100, 1, "2026-05"),
      ]),
    )!;
    // June: China alone is 10 of 21 → below half, so the chart ends in May.
    assert.equal(view.end, "2026-05");
  });

  it("stops expecting a country that has not reported for months, and says so for named countries", () => {
    const view = buildGoldFlowsView(
      snapshot([
        steady("CHN", "China", 2000, 10, "2026-10"),
        steady("RUS", "Russia", 2300, 10, "2025-11"),
      ]),
    )!;
    const oct = view.months.find((m) => m.date === "2026-10")!;
    assert.equal(oct.partial, false);
    assert.equal(oct.named.RUS, null);
    assert.match(view.stoppedNote ?? "", /Russia has not reported since November 2025/);
  });
});

describe("gold holdings: line chart", () => {
  it("sums reporters from 2013, carrying a stopped bank at its last print and counting how much is carried", () => {
    const snap = snapshot([
      steady("CHN", "China", 2000, 10, "2026-06"),
      steady("RUS", "Russia", 2300, 0, "2025-11"),
    ]);
    const flows = buildGoldFlowsView(snap)!;
    const view = buildGoldHoldingsView(snap, flows);
    assert.equal(view.months[0], "2013-01");
    assert.equal(view.months[view.months.length - 1], flows.end);
    const i = view.months.indexOf("2026-06");
    const china = view.banks.find((b) => b.code === "CHN")!;
    assert.equal(view.total[i], china.values[i]! + 2300);
    assert.equal(view.carried[i], 2300);
    assert.equal(view.carried[view.months.indexOf("2025-11")], 0);
    const russia = view.banks.find((b) => b.code === "RUS")!;
    assert.equal(russia.values[i], null);
    assert.equal(russia.latestMonth, "2025-11");
    assert.deepEqual(
      view.banks.map((b) => b.code),
      ["CHN", "RUS"],
    );
  });

  it("stops carrying a reporter once its successor reports", () => {
    const antilles: GoldCountry = { code: "ANT", name: "Netherlands Antilles", imfName: "", start: "2012-01", tonnes: [13, 13] };
    // Curaçao and Sint Maarten from March 2012 through June 2026.
    const curacao: GoldCountry = { code: "CWX", name: "Curaçao", imfName: "", start: "2012-03", tonnes: Array(172).fill(13) };
    const snap = snapshot([steady("CHN", "China", 1000, 1, "2026-06"), antilles, curacao]);
    const view = buildGoldHoldingsView(snap, buildGoldFlowsView(snap)!);
    // 2014: China (from 2015) not yet reporting; Antilles not carried because Curaçao reports.
    assert.equal(view.total[view.months.indexOf("2014-01")], 13);
    assert.equal(view.carried[view.months.indexOf("2014-01")], 0);
    assert.equal(view.total[view.months.indexOf("2016-01")], 1012 + 13);
  });

  it("keeps a bank's flows-chart color when free and otherwise takes the next free hue", () => {
    const pins = initialPins(["USA", "DEU", "RUS", "CHN"]);
    const color = Object.fromEntries(pins.map((p) => [p.code, p.color]));
    assert.equal(color.CHN, GOLD_SERIES.find((s) => s.code === "CHN")!.color);
    assert.equal(color.RUS, GOLD_SERIES.find((s) => s.code === "RUS")!.color);
    assert.equal(new Set(Object.values(color)).size, 4);
    assert.deepEqual(pins.map((p) => p.code), ["USA", "DEU", "RUS", "CHN"]);
    assert.equal(colorFor("XYZ", [...LINE_PALETTE]), null);
  });
});

describe("gold holdings: year-on-year change", () => {
  it("compares each month with the same month a year earlier, only where both were reported", () => {
    const values: (number | null)[] = Array.from({ length: 15 }, (_, i) => 100 + i);
    values[13] = null; // a missing report
    values[2] = null; // the base month is missing
    const yoy = yoyPercent(values);
    assert.equal(yoy.length, 15);
    assert.deepEqual(yoy.slice(0, 12), Array(12).fill(null), "no year-earlier month yet");
    assert.equal(yoy[12], 12, "112 t against 100 t");
    assert.equal(yoy[13], null, "this month unreported");
    assert.equal(yoy[14], null, "year-earlier month unreported");
    assert.equal(yoyPercent([0, 50], 1)[1], null, "growth from zero is undefined");
    assert.equal(yoyPercent([200, 150], 1)[1], -25);
  });
});

describe("gold flows: heatmap", () => {
  it("builds rows sorted by 12-month change with hatched unreported months", () => {
    const heat = buildGoldHeatmap(
      snapshot([
        steady("CHN", "China", 2000, 5, "2026-06"),
        steady("POL", "Poland", 300, 10, "2026-05"),
        steady("TUR", "Türkiye", 500, -3, "2026-06"),
      ]),
      "2026-06",
    )!;
    assert.deepEqual(
      heat.rows.map((r) => r.name),
      ["Poland", "China", "Türkiye"],
    );
    const poland = heat.rows[0];
    const june = poland.cells.find((c) => c.kind === "month" && c.period === "2026-06")!;
    assert.equal(june.hatched, true);
    assert.match(june.tip, /not reported/);
    const latest = poland.cells[poland.cells.length - 1];
    assert.equal(latest.label, "+120");
    assert.equal(latest.sublabel, "May");
    const q = poland.cells.find((c) => c.kind === "quarter" && c.period === "2024-Q1")!;
    assert.equal(q.yoy, 30);
    assert.match(q.tip, /10\.0 t a month/);
    assert.equal(heat.header.sections[2].label, "Monthly · tonnes");
  });

  it("colors additions and reductions on opposite arms and keeps zero neutral", () => {
    const up = goldFlowColor(10).fill;
    const down = goldFlowColor(-10).fill;
    const zero = goldFlowColor(0).fill;
    assert.notEqual(up, down);
    assert.equal(zero, "rgb(244,241,232)");
    assert.equal(goldFlowColor(500).fill, goldFlowColor(20).fill);
    assert.match(legendGoldFlows(), /^linear-gradient/);
  });
});
