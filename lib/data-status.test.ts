import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bySource, dataFreshness, limitDays, needsAttention, periodEnd, statusCounts, withSince, type DataSnapshots } from "./data-status.ts";
import type { InflationSnapshot } from "./inflation-stats.ts";
import type { Freq, SeriesSnapshot, StoredSeries } from "./macro-series.ts";

const NOW = new Date("2026-12-20T13:30:00Z");

function stored(source: string, freq: Freq, last: string): StoredSeries {
  return { name: `${source} ${last}`, source, sourceUrl: "", detail: "", unit: "", freq, retrievedAt: "2026-12-01T00:00:00Z", points: [[last, 1]] };
}

function snap(series: Record<string, StoredSeries>, failures?: SeriesSnapshot["failures"]): SeriesSnapshot {
  return { generatedAt: "2026-12-20T00:00:00Z", series, ...(failures ? { failures } : {}) };
}

const emptyInflation = {
  generatedAt: "2026-12-20T00:00:00Z",
  markets: [],
  breakevens: { source: "FRED", sourceDetail: "", sourceUrl: "", retrievedAt: "", series: [] },
} as unknown as InflationSnapshot;

function inputs(parts: Partial<DataSnapshots>): DataSnapshots {
  const blank = snap({});
  return { us: blank, global: blank, activity: blank, markets: blank, signals: blank, nowcast: blank, assets: blank, inflation: emptyInflation, ...parts };
}

const status = (rows: ReturnType<typeof dataFreshness>, id: string) => rows.find((r) => r.id === id)!.status;

describe("period ends", () => {
  it("reads months, quarters and days", () => {
    assert.equal(periodEnd("2026-02")!.toISOString().slice(0, 10), "2026-02-28");
    assert.equal(periodEnd("2024-02")!.toISOString().slice(0, 10), "2024-02-29");
    assert.equal(periodEnd("2026-Q3")!.toISOString().slice(0, 10), "2026-09-30");
    assert.equal(periodEnd("2026-Q4")!.toISOString().slice(0, 10), "2026-12-31");
    assert.equal(periodEnd("2026-12-17")!.toISOString().slice(0, 10), "2026-12-17");
    assert.equal(periodEnd("2026"), null);
  });
});

describe("limits", () => {
  it("allow slow national-data sources more time", () => {
    assert.equal(limitDays("BLS", "M"), 100);
    assert.equal(limitDays("BIS", "M"), 200);
    assert.equal(limitDays("BIS", "Q"), 300);
    assert.equal(limitDays("OECD", "M"), 150);
    assert.equal(limitDays("OECD", "Q"), 160);
  });
});

describe("series freshness", () => {
  it("is current within the limit and late past it", () => {
    const rows = dataFreshness(
      inputs({
        us: snap({
          a: stored("BLS", "M", "2026-11"), // 20 days
          b: stored("BLS", "M", "2026-08"), // 111 days
          c: stored("Freddie Mac", "W", "2026-12-17"),
          d: stored("Freddie Mac", "W", "2026-11-26"), // 24 days
          e: stored("OECD", "M", "2026-08"), // 111 days, under OECD's 150
          f: stored("NY Fed", "M", "2027-06"), // a forecast: the period has not ended
        }),
      }),
      NOW,
    );
    assert.equal(status(rows, "a"), "current");
    assert.equal(status(rows, "b"), "late");
    assert.equal(status(rows, "c"), "current");
    assert.equal(status(rows, "d"), "late");
    assert.equal(status(rows, "e"), "current");
    assert.equal(status(rows, "f"), "current");
    assert.equal(rows.find((r) => r.id === "a")!.ageDays, 20);
    assert.ok(rows.find((r) => r.id === "f")!.ageDays! < 0);
  });

  it("marks a failed fetch as retrying, then failing after three days", () => {
    const rows = dataFreshness(
      inputs({
        global: snap(
          { a: stored("Fed", "W", "2026-12-17"), b: stored("Fed", "W", "2026-12-17"), c: stored("Fed", "W", "2026-12-17") },
          [
            { id: "a", message: "500", since: "2026-12-19T13:30:00Z" },
            { id: "b", message: "500", since: "2026-12-17T13:30:00Z" },
            { id: "c", message: "500" },
          ],
        ),
      }),
      NOW,
    );
    assert.equal(status(rows, "a"), "retrying");
    assert.equal(status(rows, "b"), "failing");
    assert.equal(rows.find((r) => r.id === "b")!.failure!.days, 3);
    // A failure recorded before `since` was kept counts from now.
    assert.equal(status(rows, "c"), "retrying");
  });

  it("keeps a failure for a series the snapshot never held", () => {
    const rows = dataFreshness(inputs({ signals: snap({}, [{ id: "new", message: "404", since: "2026-12-01T00:00:00Z" }]) }), NOW);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "failing");
    assert.equal(rows[0].latest, null);
  });

  it("reads CPI markets, breakevens and unemployment from the inflation file", () => {
    const inflation = {
      ...emptyInflation,
      markets: [
        { id: "us", name: "U.S.", source: "BLS", retrievedAt: "", latest: "2026-11", series: [{ date: "2026-11" }] },
        { id: "jp", name: "Japan", source: "OECD", retrievedAt: "", latest: "2026-10", series: [{ date: "2026-10" }] },
      ],
      breakevens: {
        source: "FRED",
        sourceDetail: "",
        sourceUrl: "",
        retrievedAt: "",
        series: [{ id: "T5YIE", name: "5-year breakeven", points: [{ date: "2026-12-18", value: 2.1 }] }],
      },
      unemployment: {
        source: "",
        sourceDetail: "",
        sourceUrl: "",
        retrievedAt: "",
        markets: [
          {
            id: "tw",
            name: "Taiwan",
            source: "DGBAS",
            retrievedAt: "",
            series: [{ date: "2022-08" }, { date: "2022-09" }, { date: "2022-10" }],
            carriedForwardDates: ["2022-09", "2022-10"],
          },
        ],
      },
      failures: [
        { id: "jp", message: "source unavailable", since: "2026-12-06T20:00:00Z" },
        { id: "breakevens", message: "FRED and Treasury failed", since: "2026-12-20T13:00:00Z" },
        { id: "oecd", message: "500", since: "2026-12-06T20:00:00Z" },
      ],
    } as unknown as InflationSnapshot;
    const rows = dataFreshness(inputs({ inflation }), NOW);
    assert.equal(status(rows, "cpi.us"), "current");
    assert.equal(status(rows, "cpi.jp"), "failing");
    assert.equal(status(rows, "breakeven.T5YIE"), "retrying");
    // Carried-forward months are not new data.
    const tw = rows.find((r) => r.id === "unemployment.tw")!;
    assert.equal(tw.latest, "2022-08");
    assert.equal(tw.status, "late");
    // A failure of a whole source shows on its own row.
    assert.equal(status(rows, "oecd"), "failing");
    // Worst first.
    assert.deepEqual(
      rows.map((r) => r.status),
      ["failing", "failing", "retrying", "late", "current"],
    );
  });
});

describe("unemployment failures", () => {
  it("show on the market's own row, not as a separate one", () => {
    const inflation = {
      ...emptyInflation,
      unemployment: {
        source: "",
        sourceDetail: "",
        sourceUrl: "",
        retrievedAt: "",
        markets: [{ id: "cn", name: "China", source: "NBS", retrievedAt: "", series: [{ date: "2026-11" }], carriedForwardDates: [] }],
      },
      failures: [{ id: "unemployment.cn", message: "DBnomics: 500; NBS releases: 403", since: "2026-12-20T06:00:00Z" }],
    } as unknown as InflationSnapshot;
    const rows = dataFreshness(inputs({ inflation }), NOW);
    assert.equal(status(rows, "unemployment.cn"), "retrying");
    assert.equal(rows.find((r) => r.id === "unemployment.cn")?.failure?.message, "DBnomics: 500; NBS releases: 403");
    assert.equal(rows.filter((r) => r.id.startsWith("unemployment")).length, 1);
  });
});

describe("summaries", () => {
  const rows = dataFreshness(
    inputs({
      us: snap(
        {
          a: stored("BLS", "M", "2026-11"),
          b: stored("BLS", "M", "2026-01"),
          c: stored("Census", "M", "2026-10"),
          d: stored("Census", "M", "2026-11"),
          e: stored("Census", "M", "2026-11"),
        },
        [{ id: "c", message: "500", since: "2026-12-10T00:00:00Z" }],
      ),
    }),
    NOW,
  );

  it("counts each status", () => {
    assert.deepEqual(statusCounts(rows), { failing: 1, retrying: 0, late: 1, current: 3 });
  });

  it("lists problems worst first", () => {
    assert.deepEqual(
      needsAttention(rows).map((r) => r.id),
      ["c", "b"],
    );
  });

  it("puts sources with problems first, then the larger ones", () => {
    const sources = bySource(rows);
    assert.deepEqual(
      sources.map((s) => s.source),
      ["Census", "BLS"],
    );
    assert.equal(sources[0].total, 3);
    assert.equal(sources[0].medianAgeDays, 20);
  });
});

describe("failure start dates", () => {
  it("carry forward while a failure repeats and start over after a recovery", () => {
    const now = "2026-12-20T13:30:00Z";
    const out = withSince(
      [
        { id: "a", message: "500 again" },
        { id: "b", message: "new" },
        { id: "c", message: "older format" },
      ],
      [
        { id: "a", since: "2026-12-18T13:30:00Z" },
        { id: "c" },
        { id: "gone", since: "2026-12-01T00:00:00Z" },
      ],
      now,
    );
    assert.deepEqual(out, [
      { id: "a", message: "500 again", since: "2026-12-18T13:30:00Z" },
      { id: "b", message: "new", since: now },
      { id: "c", message: "older format", since: now },
    ]);
  });
});
