import { test } from "node:test";
import assert from "node:assert/strict";
import { EQ_DUR_INDEX, MINUS, N_PRIMITIVE, N_TARGETS, NAME_INDEX, TARGET_INDEX, calIndex, dayMonth, engineCalendar, engineStart, fmtNum, fmtSigned, makeCalendar, monthLabel, nanVec, vecFromSeries } from "./engine-types.ts";

test("the engine calendar starts at the earliest target return month and ends at D", () => {
  assert.equal(engineStart(), "1926-01");
  const cal = engineCalendar("2026-11");
  assert.equal(cal.start, "1926-01");
  assert.equal(cal.end, "2026-11");
  assert.equal(cal.n, 1211);
  assert.equal(cal.months[cal.n - 1], "2026-11");
  assert.equal(calIndex(cal, "1972-01"), 552);
  assert.equal(calIndex(cal, "2026-12"), -1);
  assert.equal(calIndex(cal, "1925-12"), -1);
  assert.throws(() => makeCalendar("2026-11", "2026-10"));
});

test("vecFromSeries places values by month and drops months after D", () => {
  const cal = makeCalendar("2026-01", "2026-04");
  const v = vecFromSeries(cal, { start: "2025-12", values: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual([...v], [2, 3, 4, 5]);
  const w = vecFromSeries(cal, { start: "2026-03", values: [7] });
  assert.ok(Number.isNaN(w[0]) && Number.isNaN(w[1]) && w[2] === 7 && Number.isNaN(w[3]));
  assert.ok(nanVec(3).every((x) => Number.isNaN(x)));
});

test("index constants follow ids.ts order with EQ_DUR last", () => {
  assert.equal(N_TARGETS, 11);
  assert.equal(N_PRIMITIVE, 10);
  assert.equal(EQ_DUR_INDEX, 10);
  assert.equal(TARGET_INDEX.EQ, 0);
  assert.equal(TARGET_INDEX.INTL, 9);
  assert.equal(NAME_INDEX.overheating, 0);
  assert.equal(NAME_INDEX.early_recovery, 7);
});

test("number formatting uses U+2212 and never prints a signed zero", () => {
  assert.equal(fmtNum(-0.3, 1), `${MINUS}0.3`);
  assert.equal(fmtNum(-0.04, 1), "0.0");
  assert.equal(fmtNum(Number.NaN, 1), "n/a");
  assert.equal(fmtSigned(0.9, 1), "+0.9");
  assert.equal(fmtSigned(-3.1, 1), `${MINUS}3.1`);
  assert.equal(fmtSigned(0.01, 1), "0.0");
  assert.equal(monthLabel("2026-10"), "Oct 2026");
  assert.equal(dayMonth("2027-01-13"), "13 Jan");
});
