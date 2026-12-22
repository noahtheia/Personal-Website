import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calendarWarnings, regimeFreshness } from "./regime-freshness.ts";

const at = (iso: string) => new Date(`${iso}T13:30:00Z`);

describe("regime freshness", () => {
  it("expects the previous month after the 7th and the one before until then", () => {
    assert.equal(regimeFreshness(at("2026-12-21"), { decisionMonth: "2026-11" }).status, "current");
    assert.equal(regimeFreshness(at("2026-12-07"), { decisionMonth: "2026-10" }).status, "current");
    assert.equal(regimeFreshness(at("2026-12-07"), { decisionMonth: "2026-10" }).expected, "2026-10");
    assert.equal(regimeFreshness(at("2027-01-03"), { decisionMonth: "2026-11" }).status, "current");
  });

  it("is late from the 8th and failing once late for three days", () => {
    const late = regimeFreshness(at("2026-12-08"), { decisionMonth: "2026-10" });
    assert.equal(late.status, "late");
    assert.equal(late.lateDays, 1);
    assert.equal(regimeFreshness(at("2026-12-09"), { decisionMonth: "2026-10" }).status, "late");
    assert.equal(regimeFreshness(at("2026-12-10"), { decisionMonth: "2026-10" }).status, "failing");
    // Two months behind early in a month: late since the 8th of the month before.
    const far = regimeFreshness(at("2027-01-02"), { decisionMonth: "2026-10" });
    assert.equal(far.status, "failing");
    assert.equal(far.lateDays, 26);
  });

  it("names held inputs and reports a missing output", () => {
    const held = regimeFreshness(at("2026-12-12"), {
      decisionMonth: "2026-10",
      officialHeld: true,
      staleInputs: [{ id: "g_lvl", expected: "2026-10", last: "2026-09" }],
    });
    assert.match(held.message, /held for g_lvl \(last 2026-09, expected 2026-10\)/);
    assert.equal(regimeFreshness(at("2026-12-12"), null).status, "missing");
  });
});

describe("release calendar warnings", () => {
  it("warns within 60 days of the end and when a list is empty", () => {
    const now = at("2027-10-20");
    const w = calendarWarnings(now, { cpi: "2027-12-10", fomc: "2027-11-17", g17: "2028-03-01", employment: null });
    assert.equal(w.length, 3);
    assert.match(w[0], /^cpi: release dates run out 2027-12-10 \(50 days left\)/);
    assert.match(w[2], /employment: no release dates on file/);
    assert.deepEqual(calendarWarnings(at("2026-12-21"), { cpi: "2027-12-10" }), []);
    assert.match(calendarWarnings(at("2028-01-05"), { cpi: "2027-12-10" })[0], /already passed/);
  });
});
