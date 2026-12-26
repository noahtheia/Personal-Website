// What Stage 3 reads (scripts/v2/stage3-inputs.ts; amendments A28 and A36 (f)).
// Every row and file is synthetic; no recorded file is opened.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { addMonths, monthRange } from "../../lib/regime/months.ts";
import { neweyWestT } from "../../lib/v2/lab/portfolio.ts";
import type { Cell } from "../macro-common.ts";
import { P8_P9_RECORDED } from "./recorded.ts";
import { CENTURY_COLUMN, centuryCheck, loadRecordedPanels, parseCentury, readCenturyCheck } from "./stage3-inputs.ts";

/** An Excel serial for the last day of a month. */
const serial = (m: string) => {
  const next = addMonths(m, 1);
  return Math.round((Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)) - 1, 0) - Date.UTC(1899, 11, 30)) / 864e5);
};
const HEAD: Cell[] = ["Date", "Fixed income Value", " fixed  Income carry", "All asset classes Carry"];
const rows = (months: string[], value: (m: string, k: number) => Cell): Cell[][] => months.map((m, k) => [serial(m), 9, value(m, k), 9]);

test("the Century column: found by name under a Date header, months before 1964-01 only, blanks kept as missing", () => {
  const months = monthRange("1962-11", "1964-04");
  const sheet: Cell[][] = [["AQR notes"], [], HEAD, ...rows(months, (m, k) => (m === "1963-02" ? null : k / 100))];
  const got = parseCentury(sheet);
  assert.deepEqual(got.map((r) => r.month), monthRange("1962-11", "1963-12"));
  assert.ok(Number.isNaN(got[3].value));
  assert.equal(got[13].value, 0.13);
  // Text dates as the workbook has them, and as ISO.
  assert.deepEqual(parseCentury([HEAD, ["11/30/1963", 1, 0.5, 1], ["1963-12-31", 1, 0.25, 1], ["01/31/1964", 1, 0.75, 1]]), [
    { month: "1963-11", value: 0.5 },
    { month: "1963-12", value: 0.25 },
  ]);
});

test("a cell dated 1964-01 or later is never looked at, nor any other column", () => {
  const trap = (cells: Cell[], allowed: number[]) => new Proxy(cells, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key) && !allowed.includes(Number(key))) throw new Error(`read cell ${key}`);
      return Reflect.get(target, key) as unknown;
    },
  });
  const sheet = [HEAD, trap([serial("1963-12"), 1, 0.5, 1], [0, 2]), trap([serial("1964-01"), 1, 0.6, 1], [0]), trap([serial("2020-05"), 1, "not a number", 1], [0])];
  assert.deepEqual(parseCentury(sheet), [{ month: "1963-12", value: 0.5 }]);
});

test("a sheet that does not name the column exactly once, text in the column, or dates out of order is an error, not a guess", () => {
  const ok = rows(["1963-11", "1963-12"], () => 0.1);
  assert.throws(() => parseCentury([["Date", "Fixed income Value"], ...ok]), /0 header rows/);
  assert.throws(() => parseCentury([HEAD, HEAD, ...ok]), /2 header rows/);
  assert.throws(() => parseCentury([[...HEAD, CENTURY_COLUMN], ...ok]), /2 times/);
  assert.throws(() => parseCentury([HEAD, [serial("1963-11"), 1, "n/a", 1]]), /not a number/);
  assert.throws(() => parseCentury([HEAD, ...[...ok].reverse()]), /not increasing/);
});

test("the check's figures: the mean and the Newey-West t at 12 lags over the months with a value; nothing before 1964 is an error", () => {
  const series = monthRange("1930-01", "1963-12").map((month, k) => ({ month, value: k % 50 === 8 ? NaN : 0.002 + 0.01 * Math.sin(k * 1.7) }));
  const v = series.map((r) => r.value).filter(Number.isFinite);
  const c = centuryCheck(series);
  assert.deepEqual([c.first, c.last, c.n, c.missing, c.nwLag], ["1930-01", "1963-12", v.length, 408 - v.length, 12]);
  assert.ok(Math.abs(c.mean - v.reduce((a, b) => a + b, 0) / v.length) < 1e-15);
  assert.equal(c.nwT, neweyWestT(v, 12));
  assert.throws(() => centuryCheck([]), /no Fixed income Carry return/);
  assert.throws(() => centuryCheck([{ month: "1964-01", value: 0.1 }]), /read 1964-01/);
});

test("a file that is not recorded exactly once, not in the manifest, or not archived is an error", async () => {
  const cacheDir = mkdtempSync(path.join(tmpdir(), "v2-s3-in-"));
  const manifestFile = path.join(cacheDir, "manifest.json");
  writeFileSync(manifestFile, JSON.stringify({ entries: [] }));
  await assert.rejects(loadRecordedPanels([], { cacheDir, manifestFile }), /is recorded 0 times/);
  await assert.rejects(loadRecordedPanels([...P8_P9_RECORDED, ...P8_P9_RECORDED], { cacheDir, manifestFile }), /is recorded 2 times/);
  await assert.rejects(loadRecordedPanels(P8_P9_RECORDED, { cacheDir, manifestFile }), /is not in the manifest/);
  writeFileSync(manifestFile, JSON.stringify({ entries: P8_P9_RECORDED.map((f) => ({ ...f, bytes: 1, url: "https://example.org", retrievedAt: "2026-12-01T00:00:00.000Z", licence: "x" })) }));
  await assert.rejects(loadRecordedPanels(P8_P9_RECORDED, { cacheDir, manifestFile }), Error);
  assert.throws(() => readCenturyCheck([], { cacheDir }), /is recorded 0 times/);
});
