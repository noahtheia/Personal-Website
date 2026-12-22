import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, align, at, endOf, lastDay, lastValid, monthDiff, monthOf, monthRange, seriesFrom, slice } from "./months.ts";

test("month arithmetic crosses year ends both ways", () => {
  assert.equal(addMonths("2026-11", 2), "2027-01");
  assert.equal(addMonths("1964-01", -1), "1963-12");
  assert.equal(addMonths("1926-07", 1200), "2026-07");
  assert.equal(monthDiff("1972-01", "2026-10"), 657);
  assert.deepEqual(monthRange("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthRange("2026-02", "2026-01"), []);
  assert.throws(() => addMonths("2026-13", 0));
});

test("lastDay handles leap years and month lengths", () => {
  assert.equal(lastDay("2024-02"), "2024-02-29");
  assert.equal(lastDay("2026-02"), "2026-02-28");
  assert.equal(lastDay("2026-11"), "2026-11-30");
  assert.equal(lastDay("2026-12"), "2026-12-31");
  assert.equal(monthOf("2026-12-21"), "2026-12");
});

test("series lookups, slicing and alignment", () => {
  const s = seriesFrom({ "2020-03": 3, "2020-01": 1 });
  assert.equal(s.start, "2020-01");
  assert.equal(s.values.length, 3);
  assert.ok(Number.isNaN(s.values[1]));
  assert.equal(at(s, "2020-03"), 3);
  assert.ok(Number.isNaN(at(s, "2019-12")));
  assert.equal(endOf(s), "2020-03");
  assert.equal(lastValid({ start: "2020-01", values: [1, NaN] }), "2020-01");
  assert.deepEqual(slice(s, "2019-12", "2020-01").values.map((v) => (Number.isNaN(v) ? null : v)), [null, 1]);
  assert.deepEqual(align([s, s], "2020-03", "2020-03"), [[3], [3]]);
});
