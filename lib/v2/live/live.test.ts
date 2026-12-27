// The live log's pure parts: when an attempt is due and what an entry's state
// is (rules.ts), the append-only log (log.ts), the stores (store.ts) and the
// names the pages use (view.ts, labels.ts). research/v2/PROTOCOL.md amendments
// A33 (i) and (j), A35 and A41. Synthetic data only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import { P8_MEMBERS, singleCommodityPanelFrom } from "../panels/commodities.ts";
import { isHeldOut } from "../quarantine.ts";
import type { Month } from "../types.ts";
import { NO_RECORD, commodityLabel, covers, firstIssue, forecastStatus, type V2Live } from "./view.ts";
import { P8_MEMBER_LABELS } from "./labels.ts";
import { ABOUT, ABOUT_LABEL, appendLine, attemptsOf, newLog, parseLog, type AttemptLine } from "./log.ts";
import { FIRST_LIVE, LIVE_ENTRIES, deadlineMonth, dueAttempt, dueAttempts, outcomeMonths, stateAfter, type AttemptRecord } from "./rules.ts";
import { P13_LIVE_SERIES, fullPanel, mainPanel, p13Store, p8Store, withoutPrice } from "./store.ts";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const config = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", "config-v2.json"), "utf8")) as Record<string, unknown>;

// ---------------------------------------------------------------- rules

test("the live entries are the frozen ones, and Stage 3's verdicts decide which can be a call", () => {
  const report = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", "stage3.json"), "utf8")) as { results: { confirmed: number[]; scores: { key: string; members: { set: number } }[] }; panels: Record<string, { calendar: [Month, Month] }> };
  const entries = config.entries as { entry: number; specHash: string; spec: Record<string, unknown> }[];
  for (const e of Object.values(LIVE_ENTRIES)) {
    const frozen = entries.find((x) => x.entry === e.entry);
    assert.ok(frozen, `entry ${e.entry} is in config-v2.json`);
    const s = frozen.spec;
    // The price panels' one-month gap is in their data's basis (amendment A1), not in the entry.
    const gap = (s.extra as { gap?: number }).gap ?? 1;
    assert.deepEqual([s.panel, s.signal, s.h, gap, s.costsBp], [e.panel, e.signal, e.h, e.gap, e.costBp]);
    assert.equal(report.results.confirmed.includes(e.entry), e.confirmed);
    assert.equal(report.panels[e.panel].calendar[1], e.exploredTo);
  }
});

test("the forecast for t covers three months after the gap, and is issued by the deadline", () => {
  assert.deepEqual(outcomeMonths(LIVE_ENTRIES[3], "2027-01"), ["2027-03", "2027-05"]);
  assert.deepEqual(outcomeMonths(LIVE_ENTRIES[2], "2027-01"), ["2027-05", "2027-07"]);
  assert.deepEqual([deadlineMonth(LIVE_ENTRIES[3], "2027-01"), deadlineMonth(LIVE_ENTRIES[2], "2027-01")], ["2027-02", "2027-03"]);
  assert.deepEqual([firstIssue(3), firstIssue(2)], ["2027-02", "2027-03"]);
  assert.deepEqual(covers(3, FIRST_LIVE), ["2027-03", "2027-05"]);
});

const at = (iso: string) => new Date(iso);
const rec = (entry: 2 | 3, formation: Month, when: string, run: unknown = null): AttemptRecord => ({ entry, formation, at: when, run });

test("entry 3 is due once a day from 1 February 2027 until its month has a run, and never from 23:00 on the last day", () => {
  const e = LIVE_ENTRIES[3];
  assert.equal(dueAttempt(e, at("2027-01-31T23:59:00Z"), []), null);
  assert.deepEqual(dueAttempt(e, at("2027-02-01T00:00:00Z"), []), { entry: 3, formation: "2027-01", date: "2027-02-01", lastDay: false });
  const tried = [rec(3, "2027-01", "2027-02-01T18:37:00Z")];
  assert.equal(dueAttempt(e, at("2027-02-01T23:00:00Z"), tried), null);
  assert.ok(dueAttempt(e, at("2027-02-02T00:10:00Z"), tried));
  assert.equal(dueAttempt(e, at("2027-02-02T18:37:00Z"), [...tried, rec(3, "2027-01", "2027-02-02T00:10:00Z", {})]), null);
  // Another entry's run and another month's do not count.
  assert.ok(dueAttempt(e, at("2027-03-02T18:37:00Z"), [rec(2, "2027-02", "2027-03-01T18:37:00Z", {}), rec(3, "2027-01", "2027-02-02T18:37:00Z", {})]));
  assert.equal(dueAttempt(e, at("2027-02-28T22:59:00Z"), [])?.lastDay, true);
  assert.equal(dueAttempt(e, at("2027-02-28T23:00:00Z"), []), null);
});

test("entry 2 is due on the last three days of t + 2, 12:00 to 23:00 UTC, the last of them always", () => {
  const e = LIVE_ENTRIES[2];
  assert.equal(dueAttempt(e, at("2027-02-28T18:37:00Z"), []), null, "its first formation is 2027-01, due in March");
  assert.equal(dueAttempt(e, at("2027-03-28T18:37:00Z"), []), null);
  assert.deepEqual(dueAttempt(e, at("2027-03-29T18:37:00Z"), []), { entry: 2, formation: "2027-01", date: "2027-03-29", lastDay: false });
  assert.equal(dueAttempt(e, at("2027-03-30T11:59:00Z"), []), null);
  assert.equal(dueAttempt(e, at("2027-03-30T23:00:00Z"), []), null);
  assert.equal(dueAttempt(e, at("2027-03-31T12:00:00Z"), [])?.lastDay, true);
  assert.deepEqual(dueAttempts(at("2027-03-31T18:37:00Z"), []).map((a) => [a.entry, a.formation]), [[3, "2027-02"], [2, "2027-01"]]);
});

test("a call needs 36 live months with both numbers positive, both negative withdraw for good, and entry 2 is never a call", () => {
  const e3 = LIVE_ENTRIES[3];
  const r = (liveMonths: number, bss: number | null, netSharpe: number | null) => ({ liveMonths, bss, netSharpe });
  assert.equal(stateAfter(e3, null, NO_RECORD), "tilt");
  assert.equal(stateAfter(e3, "tilt", r(35, 0.1, 1)), "tilt");
  assert.equal(stateAfter(e3, "tilt", r(36, 0.1, 1)), "call");
  assert.equal(stateAfter(e3, "call", r(37, 0.1, -0.1)), "tilt");
  assert.equal(stateAfter(e3, "tilt", r(36, null, -1)), "tilt");
  assert.equal(stateAfter(e3, "tilt", r(35, -0.1, -1)), "tilt");
  assert.equal(stateAfter(e3, "tilt", r(36, 0, 0)), "withdrawn");
  assert.equal(stateAfter(e3, "withdrawn", r(60, 0.1, 1)), "withdrawn");
  const e2 = LIVE_ENTRIES[2];
  assert.equal(stateAfter(e2, null, r(40, 0.1, 1)), "not confirmed at Stage 3");
  assert.equal(stateAfter(e2, null, r(40, -0.1, -1)), "withdrawn");
});

// ---------------------------------------------------------------- the log

test("the log chains its lines, and an edit, a cut, a reorder or a torn line is refused", () => {
  const line = (k: number): Omit<AttemptLine, "prev"> => ({ kind: "attempt", entry: 3, formation: "2027-01", at: `2027-02-0${k}T18:37:00.000Z`, commit: "abc", files: [], problems: [`p${k}`], run: null });
  let text = appendLine("", { kind: "about", at: "2026-12-27T00:00:00.000Z", text: [...ABOUT] });
  for (const k of [1, 2, 3]) text = appendLine(text, line(k));
  assert.deepEqual(attemptsOf(parseLog(text)).map((l) => l.problems[0]), ["p1", "p2", "p3"]);
  const lines = text.slice(0, -1).split("\n");
  const joined = (xs: string[]) => `${xs.join("\n")}\n`;
  assert.throws(() => parseLog(text.replace('"p1"', '"p9"')), /line 3 does not follow/);
  assert.throws(() => parseLog(joined([lines[0], lines[2], lines[1], lines[3]])), /does not follow/);
  assert.throws(() => parseLog(joined([lines[0], lines[2], lines[3]])), /does not follow/);
  assert.throws(() => parseLog(joined(lines.slice(1))), /does not follow/);
  assert.throws(() => parseLog(text.slice(0, -1)), /not complete/);
  assert.throws(() => parseLog(text.replace('"kind":"about"', '"kind": "about"')), /canonical/);
  assert.throws(() => appendLine("", line(1)), /wrong kind/);
  // A second opening line can follow the first (A42 (e)), but none comes after an attempt.
  const about = { kind: "about" as const, at: "2026-12-28T00:00:00.000Z", text: ["more"] };
  assert.equal(parseLog(appendLine(newLog("2026-12-28T00:00:00.000Z"), line(1))).length, 3);
  assert.throws(() => appendLine(text, about), /line 5 is of the wrong kind/);
});

test("the committed log is whole", () => {
  const lines = parseLog(readFileSync(path.join(ROOT, "research", "v2", "live-log.jsonl"), "utf8"));
  assert.deepEqual(lines.slice(0, 2).map((l) => l.kind === "about" && l.text), [[...ABOUT], [...ABOUT_LABEL]]);
  assert.ok(ABOUT_LABEL[0].includes('"post hoc (A33)"'));
});

// ---------------------------------------------------------------- the stores

const FROM: Month = "2020-01";
const TO: Month = "2026-10";
/** A price for every P8 series and month, distinct by series, month and workbook. */
function prices(to: Month, salt = 0, blank?: { series: string; month: Month }) {
  const months = monthRange(FROM, to);
  return { months, prices: new Map(P8_MEMBERS.map(({ series }, i) => [series, Float64Array.from(months, (m, k) => (blank && blank.series === series && blank.month === m ? NaN : 100 + 10 * Math.sin(i + k) + k + salt * (m > TO ? 1 : 0)))])) };
}
const bills = (to: Month, v = 0.001) => new Map(monthRange(FROM, to).map((m, k): [Month, number] => [m, v + k * 1e-6]));
const weightNames = P8_MEMBERS.map((m) => m.weight);
const p8 = (firstTo: Month = "2026-11") => {
  const wb = prices(firstTo);
  return { wb, recorded: singleCommodityPanelFrom({ ...prices(TO), weightNames }, bills(TO), []) };
};
const closeTo = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ${b}`);

test("P8's store keeps the exploration calendar and the first print of every later month, less the first T-bill return for it", () => {
  const { wb, recorded } = p8();
  const s = p8Store(recorded, { prices: wb, rf: bills(TO) });
  const gold = P8_MEMBERS.findIndex((m) => m.id === "gold");
  assert.deepEqual(s.raw(TO).members[gold].excess, recorded.members[gold].excess);
  // A workbook without its T-bill file: the price changes are kept, the returns wait.
  s.add({ prices: prices("2027-01") });
  const waiting = s.raw("2027-01").members[gold].excess;
  assert.ok(waiting.slice(-3).every(Number.isNaN));
  s.add({ prices: prices("2027-02", 5), rf: bills("2027-01") });
  const x = s.raw("2027-02").members[gold].excess;
  const n = x.length;
  const p = prices("2027-01").prices.get("gold")!;
  closeTo(x[n - 2], p[n - 1] / p[n - 2] - 1 - bills("2027-01").get("2027-01")!);
  assert.ok(Number.isNaN(x[n - 1]), "2027-02 has no T-bill return yet");
  // 2027-02's return is from the salted workbook, which had it first; the later one is not read for it.
  s.add({ prices: prices("2027-02", 9), rf: bills("2027-02") });
  const q = prices("2027-02", 5).prices.get("gold")!;
  closeTo(s.raw("2027-02").members[gold].excess[n - 1], q[n] / q[n - 1] - 1 - bills("2027-02").get("2027-02")!);
  assert.throws(() => s.raw("2026-09"), /inside the exploration calendar/);
});

test("a member whose price for t is blank is named, and so is one whose series is gone", () => {
  const blank = prices("2027-01", 0, { series: "gold", month: "2027-01" });
  assert.deepEqual([...withoutPrice(blank, "2027-01")], ["gold"]);
  assert.equal(withoutPrice(prices("2026-12"), "2027-01").size, P8_MEMBERS.length);
  const { wb, recorded } = p8();
  const s = p8Store(recorded, { prices: wb, rf: bills(TO) });
  const gone = prices("2027-01");
  gone.prices.delete("tsp");
  assert.deepEqual(s.add({ prices: gone }), ["phosphate"]);
});

test("the main panel holds the 26 explored commodities and the full one all 40, blank before 1965", () => {
  const months = monthRange("1960-02", TO);
  const recorded = { ...p8().recorded, months, members: P8_MEMBERS.map((m) => ({ id: m.id, label: m.series, excess: new Float64Array(months.length).fill(0.01), inputs: {} })) };
  const main = mainPanel(recorded);
  const full = fullPanel(recorded);
  assert.equal(main.members.length, 26);
  assert.ok(main.members.every((m) => !isHeldOut("P8", m.id)));
  assert.equal(full.members.length, 40);
  const cut = monthDiff("1960-02", "1965-01");
  for (const m of [...main.members, ...full.members]) assert.ok(Number.isNaN(m.excess[cut - 1]) && m.excess[cut] === 0.01);
});

test("P13's store reads the 40 series of the 20 explored members, keeps first prints and refuses a held-out series", () => {
  assert.equal(P13_LIVE_SERIES.length, 40);
  const to: Month = "2026-11";
  const obs = (end: Month, v: number): [Month, number | null][] => monthRange("2000-01", end).map((m) => [m, m > to ? v : 3]);
  const files = (end: Month, v: number) => P13_LIVE_SERIES.map((id) => ({ id, obs: obs(end, v) }));
  // The recorded file already carries 2026-12: only exploration's calendar is read from it.
  const s = p13Store(files("2026-12", 9));
  const us10 = P13_LIVE_SERIES.find((id) => id.includes("USM") && id.startsWith("IRLT"))!;
  assert.ok(us10);
  s.add(files("2027-01", 4));
  s.add(files("2027-02", 5));
  const carry = (t: Month) => s.raw(t).members.find((m) => m.id === "US")!;
  assert.equal(carry("2027-02").inputs.carry.length, monthDiff(s.raw("2027-02").months[0], "2027-02") + 1);
  assert.ok(carry("2027-02").inputs.carry.slice(-1)[0] === 0);
  const heldOut = s.raw("2027-02").members.filter((m) => isHeldOut("P13", m.id));
  assert.equal(heldOut.length, 17);
  assert.ok(heldOut.every((m) => m.excess.every(Number.isNaN)));
  assert.throws(() => s.add([{ id: "IRLTLT01ITM156N", obs: [] }]), /held out/);
  assert.throws(() => p13Store(files(to, 3).slice(1)), /39 recorded/);
});

// ---------------------------------------------------------------- names

test("every commodity has a name for the page", () => {
  assert.deepEqual(Object.keys(P8_MEMBER_LABELS).sort(), P8_MEMBERS.map((m) => m.id).sort());
  assert.equal(commodityLabel("maize"), "Corn");
  assert.equal(addMonths(FIRST_LIVE, 1), firstIssue(3));
});

test("a forecast is shown as current until the months it is about are over", () => {
  const live: V2Live = { state: "tilt", latest: null, record: NO_RECORD, fullPanel: NO_RECORD };
  assert.equal(forecastStatus(3, live, "2027-02"), "none");
  const issued: V2Live = { ...live, latest: { formation: "2027-01", issuedAt: "2027-02-04T18:37:00.000Z", clim: 0.48, members: [], without: [] } };
  assert.deepEqual(["2027-02", "2027-05", "2027-06"].map((m) => forecastStatus(3, issued, m)), ["current", "current", "ended"]);
});
