import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dedupeUne, parseDgbasSdmx, parseNbsRelease } from "./labor-data.ts";

describe("dedupeUne", () => {
  it("keeps one point per month, the later one winning, sorted", () => {
    const out = dedupeUne([
      { date: "2026-02", rate: 5.3 },
      { date: "2026-01", rate: 5.2 },
      { date: "2026-02", rate: 5.4 },
    ]);
    assert.deepEqual(out.map((p) => [p.date, p.rate]), [["2026-01", 5.2], ["2026-02", 5.4]]);
  });

  it("lets a real print replace a carried-forward month and clears the mark", () => {
    const old = [
      { date: "2022-08", rate: 3.79 },
      { date: "2022-09", rate: 3.79, carriedForward: true },
    ];
    const out = dedupeUne([...old, { date: "2022-09", rate: 3.75 }]);
    assert.deepEqual(out[1], { date: "2022-09", rate: 3.75, carriedForward: undefined });
  });

  it("never lets a carried-forward month replace a real print", () => {
    const out = dedupeUne([{ date: "2026-03", rate: 5.2 }, { date: "2026-03", rate: 5.3, carriedForward: true }]);
    assert.deepEqual(out, [{ date: "2026-03", rate: 5.2, carriedForward: undefined }]);
  });
});

describe("parseDgbasSdmx", () => {
  const reply = (values: (number | null)[], times: string[]) => ({
    data: {
      dataSets: [{ series: { "0:0": { observations: Object.fromEntries(values.map((v, i) => [String(i), [v]])) } } }],
      structure: { dimensions: { observation: [{ id: "ym", values: times.map((id) => ({ id })) }] } },
    },
  });

  it("dates observations by their position in the time dimension", () => {
    const out = parseDgbasSdmx(reply([3.36, 3.35], ["2026-M9", "2026-M10"]));
    assert.deepEqual(out.map((p) => [p.date, p.rate]), [["2026-09", 3.36], ["2026-10", 3.35]]);
  });

  it("drops months past the latest release, which come back as 0", () => {
    const out = parseDgbasSdmx(reply([3.35, 0, null], ["2026-M10", "2026-M11", "2026-M12"]));
    assert.deepEqual(out.map((p) => p.date), ["2026-10"]);
  });
});

describe("parseNbsRelease", () => {
  const page = (sentence: string) =>
    `<html><body><p>National Economy ...</p><p>${sentence} The surveyed unemployment rate of population with local household registration was 5.2 percent.</p></body></html>`;

  it("reads the month's surveyed urban unemployment rate", () => {
    const point = parseNbsRelease(
      "202612/t20261215_1966085.html",
      page("In November, the urban surveyed unemployment rate was 5.1 percent, maintaining the same level as that of the previous month."),
    );
    assert.deepEqual(point, { date: "2026-11", rate: 5.1 });
  });

  it("puts December's figure, released in January, in the year before", () => {
    const point = parseNbsRelease("202701/t20270116_1.html", page("In December, the surveyed urban unemployment rate stood at 5.0 percent."));
    assert.deepEqual(point, { date: "2026-12", rate: 5 });
  });

  it("returns null for a release without the sentence", () => {
    assert.equal(parseNbsRelease("202612/t20261210_1966056.html", "<p>Consumer prices rose 0.2 percent.</p>"), null);
  });
});
