import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UA, YAHOO_UA, fedPeriod, fedXmlSeries, getText, historyPlan, mergeSnapshot, readXls, splicePoints, userAgentFor, type Fresh } from "./macro-common.ts";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<message:MessageGroup>
  <frb:DataSet id="H15">
    <kf:Series FREQ="129" SERIES_NAME="SKIPPED.M" UNIT_MULT="1">
      <frb:Obs OBS_STATUS="A" OBS_VALUE="9.99" TIME_PERIOD="2024-01-31" />
    </kf:Series>
    <kf:Series CURRENCY="USD" FREQ="129" SERIES_NAME="M2.M" UNIT="Currency" UNIT_MULT="1e+09">
      <frb:Annotations>
        <common:Annotation><common:AnnotationText>Money stock — M2</common:AnnotationText></common:Annotation>
      </frb:Annotations>
      <frb:Obs OBS_STATUS="A" OBS_VALUE="21000.5" TIME_PERIOD="2024-01-31" />
      <frb:Obs OBS_STATUS="ND" OBS_VALUE="-9999" TIME_PERIOD="2024-02-29" />
      <frb:Obs TIME_PERIOD="2024-03-31" OBS_VALUE="21100.0" OBS_STATUS="A" />
    </kf:Series>
    <kf:Series FREQ="162" SERIES_NAME="LM103164105.Q" UNIT_MULT="1000000">
      <frb:Obs OBS_STATUS="A" OBS_VALUE="84181482" TIME_PERIOD="2026-09-30" />
    </kf:Series>
  </frb:DataSet>
</message:MessageGroup>`;

/** The document as bytes, cut into pieces of `size` so tags and attributes straddle chunk edges. */
async function* pieces(text: string, size: number): AsyncGenerator<Buffer> {
  const bytes = Buffer.from(text, "utf8");
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

describe("Fed release XML", () => {
  it("keeps only the series asked for, dropping no-data observations", async () => {
    // Every small chunk size, so each tag and attribute is split at every possible point, and one chunk for all.
    for (const size of [...Array.from({ length: 64 }, (_, i) => i + 1), 100000]) {
      const found = await fedXmlSeries(pieces(XML, size), ["M2.M", "LM103164105.Q"]);
      assert.deepEqual([...found.keys()].sort(), ["LM103164105.Q", "M2.M"], `chunk size ${size}`);
      assert.deepEqual(found.get("M2.M"), {
        freq: "129",
        unitMult: 1e9,
        obs: [
          ["2024-01-31", 21000.5],
          ["2024-03-31", 21100],
        ],
      });
      assert.deepEqual(found.get("LM103164105.Q")?.obs, [["2026-09-30", 84181482]]);
    }
  });

  it("reports nothing for a series the file does not have", async () => {
    const found = await fedXmlSeries(pieces(XML, 50), ["NOT_THERE"]);
    assert.equal(found.size, 0);
  });

  it("turns period-end dates into stored periods by frequency", () => {
    assert.equal(fedPeriod("2026-11-30", "129"), "2026-11");
    assert.equal(fedPeriod("2026-09-30", "162"), "2026-Q3");
    assert.equal(fedPeriod("2026-03-31", "162"), "2026-Q1");
    assert.equal(fedPeriod("2026-12-16", "19"), "2026-12-16");
  });
});

describe("backfilling history", () => {
  it("splices point lists by date, the later list winning", () => {
    assert.deepEqual(splicePoints([["2020-01", 1], ["2020-02", 2]], [["2020-02", 20], ["2019-12", 0]]), [["2019-12", 0], ["2020-01", 1], ["2020-02", 20]]);
  });

  it("asks only for the recent window once history is stored", () => {
    const plan = historyPlan([{ code: "A", since: 1960 }, { code: "B", since: 2000 }], new Map([["A", 1960], ["B", 2000]]), 2026, 10, 25);
    assert.deepEqual(plan, [{ start: 2017, end: 2026, codes: ["A", "B"] }]);
  });

  it("adds windows back to each series' start, batched by the per-request limit", () => {
    const plan = historyPlan(
      [{ code: "A", since: 1990 }, { code: "B", since: 2005 }, { code: "C", since: 1990 }],
      new Map<string, number | null>([["A", null], ["B", 2016], ["C", 2010]]),
      2026,
      10,
      2,
    );
    assert.deepEqual(plan, [
      { start: 1990, end: 1999, codes: ["A", "C"] },
      { start: 2000, end: 2009, codes: ["A", "B"] },
      { start: 2000, end: 2009, codes: ["C"] },
      { start: 2010, end: 2016, codes: ["A", "B"] },
      { start: 2017, end: 2026, codes: ["A", "B"] },
      { start: 2017, end: 2026, codes: ["C"] },
    ]);
  });
});

describe("merging a fetch into the snapshot", () => {
  const fresh = (points: [string, number][]): Fresh => ({ name: "x", source: "s", sourceUrl: "", detail: "", unit: "", freq: "M", points });
  const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T13:30:00.000Z`;

  it("dates each failure from the first run of an unbroken streak", () => {
    const first = mergeSnapshot(null, new Map([["a", fresh([["2026-10", 1]])], ["b", fresh([["2026-10", 2]])]]), ["a", "b"], new Map(), day(1));
    assert.equal(first.snapshot.failures, undefined);

    const down = mergeSnapshot(first.snapshot, new Map([["a", fresh([["2026-10", 1]])]]), ["a", "b"], new Map([["b", "500"]]), day(2));
    assert.deepEqual(down.snapshot.failures, [{ id: "b", message: "500", since: day(2) }]);
    // The stored series stays.
    assert.deepEqual(down.snapshot.series.b.points, [["2026-10", 2]]);

    const still = mergeSnapshot(down.snapshot, new Map([["a", fresh([["2026-10", 1]])]]), ["a", "b"], new Map([["b", "timeout"]]), day(3));
    assert.deepEqual(still.snapshot.failures, [{ id: "b", message: "timeout", since: day(2) }]);

    const back = mergeSnapshot(still.snapshot, new Map([["a", fresh([["2026-10", 1]])], ["b", fresh([["2026-10", 2]])]]), ["a", "b"], new Map(), day(4));
    assert.equal(back.snapshot.failures, undefined);

    const again = mergeSnapshot(back.snapshot, new Map([["a", fresh([["2026-10", 1]])]]), ["a", "b"], new Map([["b", "500"]]), day(5));
    assert.deepEqual(again.snapshot.failures, [{ id: "b", message: "500", since: day(5) }]);
  });

  it("does not count an unchanged failure as a change", () => {
    const base = mergeSnapshot(null, new Map([["a", fresh([["2026-10", 1]])]]), ["a", "b"], new Map([["b", "500"]]), day(1));
    const next = mergeSnapshot(base.snapshot, new Map([["a", fresh([["2026-10", 1]])]]), ["a", "b"], new Map([["b", "500"]]), day(2));
    assert.equal(next.changed, false);
    assert.equal(next.snapshot.generatedAt, day(1));
  });
});

// Workbooks LibreOffice wrote as Excel 97-2003 files (scripts/fixtures/make-readxls-fixture.py
// rebuilds them), so the reader is checked against an independent writer.
describe("reading legacy .xls workbooks", () => {
  const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  const book = readXls(fixture("readxls.xls"));
  const filler = (i: number) => `row ${String(i).padStart(3, "0")} Ω ` + Array(3).fill(i % 3 === 0 ? "ünïcödé" : "plain").join(" ");

  it("lists the sheets in order", () => {
    assert.deepEqual([...book.keys()], ["Data", "Second"]);
  });

  it("reads numbers, shared strings and formula results", () => {
    const rows = book.get("Data")!;
    assert.deepEqual(rows.slice(0, 7), [
      ["Date", "Value", "Label", null, "Note"],
      [1, 0.5, "alpha", null, "Zürich — café"],
      [2, -3.25, "東京 (Tokyo)"],
      [3, 123456789.125, "alpha", null, "€ 100"],
      [4, 1e-7, "x".repeat(300)],
      [5, 42, 84, null, "abcd"],
      [6, 1.23],
    ]);
  });

  it("follows the shared string table across CONTINUE records", () => {
    // 400 unique 16-bit strings; three of them straddle a record boundary.
    const rows = book.get("Data")!.slice(7);
    assert.equal(rows.length, 400);
    rows.forEach((row, i) => assert.deepEqual(row, [100 + i, i * 0.25, filler(i)], `filler row ${i}`));
  });

  it("keeps empty rows and leading gaps", () => {
    assert.deepEqual(book.get("Second"), [["Second sheet"], [null, 7, "seven"], [], [null, null, null, 2026]]);
  });

  it("reads a workbook small enough to sit in the mini stream", () => {
    const small = readXls(fixture("readxls-small.xls"));
    assert.deepEqual(small.get("Rates"), [
      ["Month", "Rate"],
      ["2026-01", 4.25],
      ["2026-02", 4],
    ]);
  });

  it("refuses a file that is not a compound document", () => {
    assert.throws(() => readXls(Buffer.from("not a workbook, just text padding it out to a header")), /not an \.xls/);
  });
});

describe("the user agent each host gets", () => {
  it("sends Yahoo's hosts the compatible string and every other host the browser string", () => {
    assert.notEqual(YAHOO_UA, UA);
    assert.equal(userAgentFor("https://query1.finance.yahoo.com/v8/finance/chart/SPY?interval=1mo"), YAHOO_UA);
    assert.equal(userAgentFor("https://query2.finance.yahoo.com/v8/finance/chart/%5EGSPC"), YAHOO_UA);
    assert.equal(userAgentFor("https://finance.yahoo.com/quote/SPY/"), YAHOO_UA);
    assert.equal(userAgentFor("https://api.bls.gov/publicAPI/v2/timeseries/data/"), UA);
    assert.equal(userAgentFor("https://notyahoo.com/v8/finance/chart/SPY"), UA);
    assert.equal(userAgentFor("not a url"), UA);
  });

  it("puts that string on each request, unless the caller sets its own", async () => {
    const seen: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("user-agent") ?? "");
      return new Response("ok");
    }) as typeof fetch;
    try {
      await getText("https://query1.finance.yahoo.com/v8/finance/chart/SPY");
      await getText("https://api.bls.gov/publicAPI/v2/timeseries/data/");
      await getText("https://query1.finance.yahoo.com/v8/finance/chart/IWM", { init: { headers: { "user-agent": "caller" } } });
    } finally {
      globalThis.fetch = real;
    }
    assert.deepEqual(seen, [YAHOO_UA, UA, "caller"]);
  });
});
