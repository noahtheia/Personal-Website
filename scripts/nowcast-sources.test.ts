import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Cell } from "./macro-common.ts";
import {
  assembleQuarters,
  excelDay,
  gdpnowCurrentQuarter,
  parseGdpnow,
  parseGdpnowArchive,
  parseGdpnowCurrent,
  parseAds,
  parseClevelandMonthly,
  parseNyfed,
  parseTrackRecord,
  quarterEnd,
  quarterOfDay,
  type Update,
} from "./nowcast-sources.ts";

// Excel serials for the days the fixtures use.
const D = {
  "2026-06-30": 46203,
  "2026-07-30": 46233,
  "2026-09-30": 46295,
  "2026-10-01": 46296,
  "2026-10-29": 46324,
  "2026-12-17": 46373,
} as const;
const serial = (day: keyof typeof D) => D[day];
const plus = (day: keyof typeof D, n: number) => D[day] + n;

describe("dates", () => {
  it("reads Excel serials, dropping the time of day", () => {
    assert.equal(excelDay(46295), "2026-09-30");
    assert.equal(excelDay(46295.75), "2026-09-30");
  });

  it("maps days to quarters and quarters to their last day", () => {
    assert.equal(quarterOfDay("2026-09-30"), "2026-Q3");
    assert.equal(quarterOfDay("2026-10-01"), "2026-Q4");
    assert.equal(quarterOfDay("2026-01-15"), "2026-Q1");
    assert.equal(quarterEnd("2026-Q3"), "2026-09-30");
    assert.equal(quarterEnd("2026-Q4"), "2026-12-31");
    assert.equal(quarterEnd("2024-Q1"), "2024-03-31");
  });
});

describe("parseGdpnowArchive", () => {
  const header: Cell[] = ["Forecast Date", "Quarter being forecasted", "Data releases", "GDP Nowcast", "Publication Date of Advance Estimate"];

  it("collects updates by quarter, finds columns by name and keeps the last update on a day", () => {
    const rows: Cell[][] = [
      header,
      [plus("2026-07-30", 1), serial("2026-09-30"), "Initial nowcast", 2.1, serial("2026-10-29")],
      [plus("2026-07-30", 5), serial("2026-09-30"), "  ISM\nmanufacturing ", 2.4, serial("2026-10-29")],
      [plus("2026-07-30", 5), serial("2026-09-30"), "Construction spending", 2.5, serial("2026-10-29")],
      [null, serial("2026-09-30"), "", 9, null],
      ["n/a", serial("2026-09-30"), "", 9, null],
    ];
    const byQuarter = new Map<string, Map<string, Update>>();
    const published = new Map<string, string>();
    parseGdpnowArchive(rows, byQuarter, published, "TrackingArchives");
    const q3 = [...byQuarter.get("2026-Q3")!.values()];
    assert.deepEqual(q3, [
      { date: "2026-07-31", value: 2.1, releases: "Initial nowcast" },
      { date: "2026-08-04", value: 2.5, releases: "Construction spending" },
    ]);
    assert.equal(published.get("2026-Q3"), "2026-10-29");
  });

  it("ignores a publication day that is not after the quarter ends", () => {
    const rows: Cell[][] = [header, [plus("2026-07-30", 1), serial("2026-09-30"), "", 2.1, serial("2026-09-30")]];
    const published = new Map<string, string>();
    parseGdpnowArchive(rows, new Map(), published, "TrackingArchives");
    assert.equal(published.size, 0);
  });

  it("reads the older sheet, which has no releases or publication columns", () => {
    const rows: Cell[][] = [["Forecast Date", "Quarter being forecasted", "GDP Nowcast"], [plus("2026-07-30", 1), serial("2026-09-30"), 1.9]];
    const byQuarter = new Map<string, Map<string, Update>>();
    parseGdpnowArchive(rows, byQuarter, new Map(), "TrackingDeepArchives");
    assert.deepEqual([...byQuarter.get("2026-Q3")!.values()], [{ date: "2026-07-31", value: 1.9, releases: "" }]);
  });

  it("names the sheet and column when one is missing", () => {
    assert.throws(() => parseGdpnowArchive([["Forecast Date", "GDP Nowcast"]], new Map(), new Map(), "TrackingArchives"), /TrackingArchives has no "Quarter being forecasted" column/);
  });
});

describe("parseGdpnowCurrent", () => {
  it("reads every Date, Major Releases, GDP* block side by side", () => {
    const rows: Cell[][] = [
      ["Date", "Major Releases", "GDP*", "", "Date", "Major Releases", "GDP**"],
      [plus("2026-10-29", 1), "Initial nowcast", 2.2, "", plus("2026-12-17", -1), "Industrial production", 1.66],
      [plus("2026-10-29", 3), "ISM", 2.0, "", serial("2026-12-17"), "Housing starts", 1.47],
      ["", "", "", "", "", "", ""],
    ];
    const byQuarter = new Map<string, Map<string, Update>>();
    parseGdpnowCurrent(rows, "2026-Q4", byQuarter);
    assert.deepEqual(
      [...byQuarter.get("2026-Q4")!.values()].map((u) => [u.date, u.value, u.releases]),
      [
        ["2026-10-30", 2.2, "Initial nowcast"],
        ["2026-12-16", 1.66, "Industrial production"],
        ["2026-11-01", 2.0, "ISM"],
        ["2026-12-17", 1.47, "Housing starts"],
      ],
    );
  });

  it("fails when the layout changes", () => {
    assert.throws(() => parseGdpnowCurrent([["Day", "Releases", "GDP"]], "2026-Q4", new Map()), /CurrentQtrEvolution/);
  });
});

describe("gdpnowCurrentQuarter", () => {
  it("reads the quarter from the sheet title", () => {
    assert.equal(gdpnowCurrentQuarter([[], ["", "Evolution of Atlanta Fed GDPNow real GDP estimate for 2026 Q4"]]), "2026-Q4");
    assert.equal(gdpnowCurrentQuarter([["GDPNow model nowcasts for 2027q1"]]), "2027-Q1");
    assert.equal(gdpnowCurrentQuarter([["GDPNow"]]), null);
  });
});

describe("parseTrackRecord", () => {
  it("takes the advance estimate with the archive's publication day over the sheet's own", () => {
    const rows: Cell[][] = [
      ["Quarter", "GDPNow", "Advance", "Release"],
      [serial("2026-06-30"), 1.6, 1.5, serial("2026-07-30")],
      // The newest row has given the quarter's last day as its release day.
      [serial("2026-09-30"), 3.3, 3.37, serial("2026-09-30")],
      [serial("2026-09-30") + 92, 1.5, null, null],
    ];
    const withArchive = parseTrackRecord(rows, new Map([["2026-Q3", "2026-10-29"]]));
    assert.deepEqual([...withArchive], [
      ["2026-Q2", { value: 1.5, date: "2026-07-30" }],
      ["2026-Q3", { value: 3.37, date: "2026-10-29" }],
    ]);
    // Without the archive's day, a release day inside the quarter is not used at all.
    assert.deepEqual([...parseTrackRecord(rows)].map(([q]) => q), ["2026-Q2"]);
  });
});

describe("parseNyfed", () => {
  const book = (rows: Cell[][]) => new Map([["Forecasts By Quarter", rows]]);

  it("reads each quarter's weekly nowcasts below the header, oldest first", () => {
    const rows: Cell[][] = [
      ["New York Fed Staff Nowcast"],
      [],
      ["Forecast Date", "2026Q3", "2026Q4", "Notes"],
      [plus("2026-10-29", 1), 2.67, 2.9, ""],
      [plus("2026-10-29", -6), 2.7, 2.8, ""],
      [plus("2026-10-29", 8), null, 3.0, ""],
      ["Source: FRBNY", null, null, ""],
    ];
    const out = parseNyfed(book(rows));
    assert.deepEqual(out.get("2026-Q3"), [
      ["2026-10-23", 2.7],
      ["2026-10-30", 2.67],
    ]);
    assert.deepEqual(out.get("2026-Q4"), [
      ["2026-10-23", 2.8],
      ["2026-10-30", 2.9],
      ["2026-11-06", 3.0],
    ]);
    assert.equal(out.size, 2);
  });

  it("fails without the sheet or its header", () => {
    assert.throws(() => parseNyfed(new Map()), /no sheet "Forecasts By Quarter"/);
    assert.throws(() => parseNyfed(book([["Date", "2026Q4"]])), /no Forecast Date header/);
  });
});

describe("parseGdpnow", () => {
  it("joins the archives, the current quarter and the track record", () => {
    const archive: Cell[][] = [
      ["Forecast Date", "Quarter being forecasted", "Data releases", "GDP Nowcast", "Publication Date of Advance Estimate"],
      [plus("2026-07-30", 1), serial("2026-09-30"), "Initial nowcast", 2.1, serial("2026-10-29")],
      [plus("2026-10-29", -1), serial("2026-09-30"), "Final nowcast", 3.27, serial("2026-10-29")],
    ];
    const book = new Map<string, Cell[][]>([
      ["TrackingDeepArchives", [["Forecast Date", "Quarter being forecasted", "GDP Nowcast"]]],
      ["TrackingArchives", archive],
      ["TrackingHistory", [["GDPNow for 2026q4"]]],
      ["CurrentQtrEvolution", [["Date", "Major Releases", "GDP*"], [serial("2026-12-17"), "Housing starts", 1.47], [plus("2026-10-29", 1), "Initial nowcast", 2.2]]],
      ["TrackRecord", [["Quarter", "GDPNow", "Advance", "Release"], [serial("2026-09-30"), 3.27, 3.37, serial("2026-09-30")]]],
    ]);
    const data = parseGdpnow(book);
    assert.deepEqual(data.updates.get("2026-Q3")!.map((u) => u.date), ["2026-07-31", "2026-10-28"]);
    assert.deepEqual(data.updates.get("2026-Q4")!.map((u) => [u.date, u.value]), [["2026-10-30", 2.2], ["2026-12-17", 1.47]]);
    assert.deepEqual(data.advance.get("2026-Q3"), { value: 3.37, date: "2026-10-29" });

    const quarters = assembleQuarters(data, new Map([["2026-Q4", [["2026-12-18", 3] as [string, number]]], ["2027-Q1", [["2026-12-18", 2.4] as [string, number]]]]));
    assert.deepEqual(quarters.map((q) => q.quarter), ["2026-Q3", "2026-Q4", "2027-Q1"]);
    assert.deepEqual(quarters[0], {
      quarter: "2026-Q3",
      advance: 3.37,
      advanceDate: "2026-10-29",
      gdpnow: [["2026-07-31", 2.1], ["2026-10-28", 3.27]],
      gdpnowReleases: ["Initial nowcast", "Final nowcast"],
      nyfed: [],
    });
    assert.equal(quarters[1].advance, null);
    assert.deepEqual(quarters[1].gdpnowReleases, ["Initial nowcast", "Housing starts"]);
    assert.deepEqual(quarters[2].gdpnow, []);
  });

  it("fails when it cannot tell which quarter is in progress", () => {
    const empty: Cell[][] = [["Forecast Date", "Quarter being forecasted", "GDP Nowcast"]];
    const book = new Map<string, Cell[][]>([["TrackingDeepArchives", empty], ["TrackingArchives", empty], ["TrackingHistory", [["GDPNow"]]]]);
    assert.throws(() => parseGdpnow(book), /which quarter GDPNow is tracking/);
  });
});

describe("Cleveland Fed inflation nowcasts", () => {
  const chart = (month: string, cpi: string[], extra: { seriesname: string; data: { value: string }[] }[] = []) => ({
    chart: { subcaption: month },
    dataset: [
      { seriesname: "CPI Inflation", data: cpi.map((value) => ({ value })) },
      { seriesname: "Actual CPI Inflation", data: cpi.map(() => ({ value: "" })).concat([{ value: "0.9" }]) },
      ...extra,
    ],
  });

  it("keeps each month's latest nowcast, padding the month and skipping blanks and the actuals", () => {
    const out = parseClevelandMonthly([
      chart("2026-9", ["0.40", "0.45", "", ""]),
      chart("2026-10", ["", "0.20"], [{ seriesname: "Core PCE Inflation", data: [{ value: "0.25" }, { value: "0.27" }] }]),
      chart("not a month", ["1"]),
    ]);
    assert.deepEqual(out.get("clev_cpi"), [["2026-09", 0.45], ["2026-10", 0.2]]);
    assert.deepEqual(out.get("clev_core_pce"), [["2026-10", 0.27]]);
    assert.deepEqual(out.get("clev_core_cpi"), []);
    assert.equal(out.has("Actual CPI Inflation"), false);
  });
});

describe("ADS business conditions index", () => {
  it("averages the daily readings by month, skipping the header and blanks", () => {
    const rows: Cell[][] = [["Date", "ADS_Index", "RECBARS"], ["1960:03:01", -0.5, 0], ["1960:03:02", -0.7, 0], ["1960:04:01", 0.2, 0], ["1960:04:02", null, 0]];
    assert.deepEqual(parseAds(rows), [["1960-03", -0.6], ["1960-04", 0.2]]);
  });
});
