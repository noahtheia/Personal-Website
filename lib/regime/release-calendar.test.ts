import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COVERAGE_END,
  COVERAGE_START,
  RELEASE_KINDS,
  RELEASES,
  calendarEnd,
  nextRelease,
  type ReleaseKind,
} from "./release-calendar.ts";

const OFFICIAL_HOST: Record<ReleaseKind, string> = {
  cpi: "www.bls.gov",
  employment: "www.bls.gov",
  g17: "www.federalreserve.gov",
  fomc: "www.federalreserve.gov",
};

function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

test("every kind is listed, from an official page, with a read date", () => {
  assert.deepEqual(Object.keys(RELEASES).sort(), [...RELEASE_KINDS].sort());
  for (const kind of RELEASE_KINDS) {
    const r = RELEASES[kind];
    const url = new URL(r.source);
    assert.equal(url.protocol, "https:", kind);
    assert.equal(url.host, OFFICIAL_HOST[kind], kind);
    assert.ok(isCalendarDate(r.retrieved), `${kind} retrieved ${r.retrieved}`);
    assert.ok(r.note.trim().length > 0, `${kind} note`);
  }
});

test("each list is non-empty or explicitly documented as unavailable", () => {
  for (const kind of RELEASE_KINDS) {
    const r = RELEASES[kind];
    assert.ok(r.dates.length > 0 || /unavailable/i.test(r.note), `${kind}: empty list without an "unavailable" note`);
  }
});

test("dates are valid weekdays, sorted, unique and inside the coverage window", () => {
  for (const kind of RELEASE_KINDS) {
    const { dates } = RELEASES[kind];
    for (const d of dates) {
      assert.ok(isCalendarDate(d), `${kind}: ${d} is not a calendar date`);
      assert.ok(d >= COVERAGE_START && d <= COVERAGE_END, `${kind}: ${d} outside coverage`);
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      assert.ok(wd !== 0 && wd !== 6, `${kind}: ${d} is a weekend`);
    }
    for (let i = 1; i < dates.length; i++) assert.ok(dates[i - 1] < dates[i], `${kind}: ${dates[i - 1]} !< ${dates[i]}`);
    assert.equal(new Set(dates).size, dates.length, `${kind}: duplicates`);
  }
});

test("transcription read on 2026-12-21 (update with the lists at yearly maintenance)", () => {
  for (const kind of RELEASE_KINDS) assert.equal(RELEASES[kind].retrieved, "2026-12-21");
  assert.equal(RELEASES.cpi.dates.length, 13);
  assert.equal(RELEASES.employment.dates.length, 13);
  assert.equal(RELEASES.g17.dates.length, 13);
  assert.equal(RELEASES.fomc.dates.length, 8);
  assert.ok(RELEASES.cpi.dates.includes("2027-01-13"));
  assert.ok(RELEASES.employment.dates.includes("2027-01-08"));
  assert.ok(RELEASES.g17.dates.includes("2027-01-15"));
  assert.ok(RELEASES.fomc.dates.includes("2027-01-27"));
  // The Oct 26-27, 2027 FOMC meeting is a strategy meeting with no policy decision.
  assert.ok(!RELEASES.fomc.dates.includes("2027-10-27"));
});

test("nextRelease is strictly after the given day", () => {
  assert.equal(nextRelease("cpi", "2026-12-21"), "2027-01-13");
  assert.equal(nextRelease("cpi", "2027-01-12"), "2027-01-13");
  assert.equal(nextRelease("cpi", "2027-01-13"), "2027-02-11"); // release day itself → the following one
  assert.equal(nextRelease("employment", "2026-12-31"), "2027-01-08");
  assert.equal(nextRelease("g17", "2027-02-28"), "2027-03-15");
  assert.equal(nextRelease("fomc", "2027-09-15"), "2027-11-17"); // skips the October strategy meeting
  // Timestamps use their day.
  assert.equal(nextRelease("cpi", "2027-01-13T23:59:59Z"), "2027-02-11");
  assert.equal(nextRelease("cpi", "2027-01-12T08:00:00.000Z"), "2027-01-13");
});

test("nextRelease returns null where the lists cannot answer", () => {
  for (const kind of RELEASE_KINDS) {
    const end = calendarEnd(kind);
    assert.ok(end);
    assert.equal(nextRelease(kind, end), null, `${kind} after its last date`);
    assert.equal(nextRelease(kind, "2030-01-01"), null);
    // Before coverage an unlisted earlier release could come first.
    assert.equal(nextRelease(kind, "2026-11-29"), null);
    assert.equal(nextRelease(kind, "2020-01-31"), null);
    // From the day before coverage the first listed date is the answer.
    assert.equal(nextRelease(kind, "2026-11-30"), RELEASES[kind].dates[0]);
  }
});

test("nextRelease rejects malformed dates", () => {
  assert.throws(() => nextRelease("cpi", "2027-02-30"));
  assert.throws(() => nextRelease("cpi", "2027-13-01"));
  assert.throws(() => nextRelease("cpi", "2027-01"));
  assert.throws(() => nextRelease("cpi", "Jan 13, 2027"));
  assert.throws(() => nextRelease("cpi", ""));
});

test("calendarEnd is the last listed date", () => {
  assert.equal(calendarEnd("cpi"), "2027-12-10");
  assert.equal(calendarEnd("employment"), "2027-12-03");
  assert.equal(calendarEnd("g17"), "2027-12-16");
  assert.equal(calendarEnd("fomc"), "2027-11-17");
  for (const kind of RELEASE_KINDS) assert.equal(calendarEnd(kind), RELEASES[kind].dates.at(-1) ?? null);
});
