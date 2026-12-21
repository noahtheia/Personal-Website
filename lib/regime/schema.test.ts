import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CONFIG, CONFIG_SHA256 } from "./config.ts";
import { NAME_IDS, TARGET_IDS } from "./ids.ts";
import {
  PROB_SUM_TOLERANCE,
  REGIME_FILES,
  RegimeHistorySchema,
  RegimeLogEntrySchema,
  RegimeLogSchema,
  RegimeNowSchema,
  RegimeRecordSchema,
  type RegimeHistory,
  type RegimeLogEntry,
  type RegimeNow,
  type RegimeRecord,
} from "./schema.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "fixtures", "regime");
const SCENARIOS = ["calls", "no-call", "no-edge"] as const;
type FileKey = keyof typeof REGIME_FILES;
const FILE_KEYS = Object.keys(REGIME_FILES) as FileKey[];

function readFixture(scenario: string, key: FileKey): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, scenario, REGIME_FILES[key].file), "utf8"));
}

function issues(r: { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } }): string {
  return r.success ? "" : (r.error?.issues ?? []).slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

const clone = <T>(x: T): T => structuredClone(x);
const r1 = (x: number) => Math.round(x * 10) / 10;

for (const scenario of SCENARIOS) {
  for (const key of FILE_KEYS) {
    test(`fixture ${scenario}/${REGIME_FILES[key].file} parses`, () => {
      const r = REGIME_FILES[key].schema.safeParse(readFixture(scenario, key));
      assert.ok(r.success, issues(r));
    });
  }

  test(`fixture ${scenario} files agree with each other and with the config`, () => {
    const now = RegimeNowSchema.parse(readFixture(scenario, "now"));
    const hist = RegimeHistorySchema.parse(readFixture(scenario, "history"));
    const rec = RegimeRecordSchema.parse(readFixture(scenario, "record"));
    assert.equal(now.verdict.kind, scenario);
    assert.equal(now.provisional, null);
    assert.equal(now.meta.configSha256, CONFIG_SHA256);
    assert.equal(rec.meta.configSha256, CONFIG_SHA256);
    assert.equal(now.meta.version, CONFIG.version);
    assert.equal(now.meta.statisticsExamined, CONFIG.statisticsExamined.total);
    assert.equal(hist.months.at(-1), now.meta.decisionMonth);
    assert.deepEqual(
      now.targets.map((t) => t.id),
      [...TARGET_IDS],
    );
    assert.ok(now.calls.length <= CONFIG.calls.maxCards);
    assert.equal(now.calls.length > 0, scenario === "calls");
    assert.equal(now.noCall !== null, scenario === "no-call");
    if (scenario === "no-edge") assert.equal(now.calls.length + now.watch.length, 0);
    for (const c of now.calls) assert.ok(now.targets.find((t) => t.id === c.target)?.isCall, `${c.target} flagged as a call`);
    assert.deepEqual(
      now.regime.names.map((n) => n.id),
      [...NAME_IDS],
    );
    const probSum = now.regime.names.reduce((s, n) => s + n.p, 0);
    assert.ok(Math.abs(probSum - 1) <= CONFIG.output.validation.probSumTolerance, `names sum to ${probSum}`);
    const top = now.regime.names.reduce((a, b) => (b.p > a.p ? b : a));
    assert.equal(now.regime.modal, top.id);
    assert.equal(now.regime.mixed, top.p < CONFIG.regimes.headline.mixedBelow);
    const last = hist.months.length - 1;
    for (const n of now.regime.names) assert.ok(Math.abs((hist.names[n.id][last] ?? NaN) - n.p) <= 0.005, `${n.id} history matches now`);
    assert.equal(rec.statisticsExamined.v1, CONFIG.evaluation.totalTests);
  });
}

test("a log entry round-trips and the log rejects out-of-order months", () => {
  const s = Object.fromEntries(TARGET_IDS.map((id) => [id, 0])) as RegimeLogEntry["s"];
  const names = Object.fromEntries(NAME_IDS.map((id) => [id, 0.125])) as RegimeLogEntry["names"];
  const entry: RegimeLogEntry = {
    decisionMonth: "2026-12",
    loggedAt: "2027-01-02T06:00:00.000Z",
    configSha256: CONFIG_SHA256,
    operativeRungs: [1, 2],
    names,
    calls: [{ target: "DUR", dir: -1, grade: "moderate", tiltPp12: -1.8 }],
    watch: ["EQ"],
    s: { ...s, DUR: -0.9, EQ: -0.8 },
    rec: 0.18,
    inf: 0.41,
  };
  const parsed = RegimeLogEntrySchema.parse(JSON.parse(JSON.stringify(entry)));
  assert.deepEqual(parsed, entry);
  const log = { about: "test", entries: [entry, { ...entry, decisionMonth: "2027-01" }] };
  assert.ok(RegimeLogSchema.safeParse(log).success);
  assert.equal(RegimeLogSchema.safeParse({ ...log, entries: [log.entries[1], log.entries[0]] }).success, false);
  assert.equal(RegimeLogSchema.safeParse({ ...log, entries: [entry, entry] }).success, false, "duplicate month");
  const { s: _s, ...partial } = entry;
  assert.equal(RegimeLogEntrySchema.safeParse({ ...partial, s: { DUR: -0.9 } }).success, false, "s must cover every target");
});

test("schemas reject extra keys, wrong lengths, provisional figures and bad units", () => {
  const now = readFixture("calls", "now") as RegimeNow;
  assert.ok(RegimeNowSchema.safeParse(now).success);

  const extra = clone(now) as RegimeNow & { leaked?: number };
  extra.leaked = 1;
  assert.equal(RegimeNowSchema.safeParse(extra).success, false, "unknown top-level key");

  const provisional = clone(now) as unknown as Record<string, unknown>;
  provisional.provisional = { decisionMonth: "2026-12" };
  assert.equal(RegimeNowSchema.safeParse(provisional).success, false, "provisional must be null");

  const shortState = clone(now);
  shortState.state = shortState.state.slice(1);
  assert.equal(RegimeNowSchema.safeParse(shortState).success, false, "state must have 14 rows");

  const missingName = clone(now);
  missingName.regime.names = missingName.regime.names.filter((n) => n.id !== "stagflation");
  assert.equal(RegimeNowSchema.safeParse(missingName).success, false, "names must cover all 8 regimes");

  const tooManyCalls = clone(now);
  tooManyCalls.calls = [...now.calls, ...now.calls];
  assert.equal(RegimeNowSchema.safeParse(tooManyCalls).success, false, "at most 5 call cards");

  const badMonth = clone(now);
  badMonth.meta.decisionMonth = "2026-13";
  assert.equal(RegimeNowSchema.safeParse(badMonth).success, false, "month format");

  const badProb = clone(now);
  badProb.macro.rec.p = 1.2;
  assert.equal(RegimeNowSchema.safeParse(badProb).success, false, "probability above 1");

  const badTarget = clone(now) as unknown as { targets: { id: string }[] };
  badTarget.targets[0].id = "BTC";
  assert.equal(RegimeNowSchema.safeParse(badTarget).success, false, "unknown target id");

  const hist = readFixture("calls", "history") as RegimeHistory;
  const shortCoord = clone(hist);
  shortCoord.coords.g_lvl = shortCoord.coords.g_lvl.slice(1);
  assert.equal(RegimeHistorySchema.safeParse(shortCoord).success, false, "series length must match months");
  const unordered = clone(hist);
  [unordered.months[0], unordered.months[1]] = [unordered.months[1], unordered.months[0]];
  assert.equal(RegimeHistorySchema.safeParse(unordered).success, false, "months strictly increasing");

  const rec = readFixture("calls", "record") as RegimeRecord;
  const ladder = clone(rec);
  ladder.ladder = ladder.ladder.slice(0, 3);
  assert.equal(RegimeRecordSchema.safeParse(ladder).success, false, "ladder has 4 rungs");
  const counter = clone(rec);
  counter.statisticsExamined.v1 = 30 as typeof counter.statisticsExamined.v1;
  assert.equal(RegimeRecordSchema.safeParse(counter).success, false, "v1 test count is fixed at 31");
});

/** Asserts the schema rejects `value` with an issue whose path or message matches `re`. */
function rejects(schema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } } }, value: unknown, re: RegExp, what: string): void {
  const r = schema.safeParse(value);
  assert.equal(r.success, false, `${what}: accepted`);
  const all = (r.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);
  assert.ok(
    all.some((s) => re.test(s)),
    `${what}: expected an issue matching ${re}, got ${all.slice(0, 5).join("; ")}`,
  );
}

test("cross-field rules of regime-now.json", () => {
  assert.equal(PROB_SUM_TOLERANCE, CONFIG.output.validation.probSumTolerance);
  const now = readFixture("calls", "now") as RegimeNow;
  const at = (n: RegimeNow, id: string) => n.targets.find((t) => t.id === id)!;

  const tr = clone(now);
  at(tr, "AU").why.find((l) => l.coord === "TR")!.block = "pricing";
  rejects(RegimeNowSchema, tr, /trend/, "TR line filed under a block");
  const blk = clone(now);
  const line = at(blk, "AU").why.find((l) => l.coord !== "TR" && l.coord !== "V")!;
  line.block = line.block === "growth" ? "inflation" : "growth";
  rejects(RegimeNowSchema, blk, /block/, "coordinate under the wrong block");

  const swapped = clone(now);
  [swapped.targets[0], swapped.targets[1]] = [swapped.targets[1], swapped.targets[0]];
  rejects(RegimeNowSchema, swapped, /order|targets/, "targets out of order");
  const dup = clone(now);
  dup.targets[1] = clone(dup.targets[0]);
  rejects(RegimeNowSchema, dup, /targets/, "duplicate target id");

  const sum = clone(now);
  sum.regime.names[0].p = Math.min(1, sum.regime.names[0].p + 0.01);
  rejects(RegimeNowSchema, sum, /sum/, "names do not sum to 1");
  const modal = clone(now);
  modal.regime.modal = modal.regime.names.find((n) => n.id !== now.regime.modal)!.id;
  rejects(RegimeNowSchema, modal, /modal/, "modal is not the most likely name");

  const noCalls = clone(now);
  noCalls.calls = [];
  for (const t of noCalls.targets) t.isCall = false;
  rejects(RegimeNowSchema, noCalls, /calls/, "verdict calls without call cards");
  const isCall = clone(now);
  at(isCall, "HY").isCall = true;
  rejects(RegimeNowSchema, isCall, /isCall/, "isCall without a call card");
  const twice = clone(now);
  twice.watch[0] = { ...clone(twice.calls[0]), kind: "watch", grade: "watch", size: { units: 0, activeWeightPct: 0 } };
  rejects(RegimeNowSchema, twice, /more than one|twice|repeat/, "a target in two cards");
  const tilt = clone(now);
  tilt.calls[0].tiltPp12 = r1(tilt.calls[0].tiltPp12 * 2);
  rejects(RegimeNowSchema, tilt, /tilt/, "card tilt differs from the target row");
  const units = clone(now);
  units.calls[0].size.units = 1;
  rejects(RegimeNowSchema, units, /units/, "a moderate call sized 1 unit");
  const dir = clone(now);
  dir.calls[0].direction = dir.calls[0].direction === "overweight" ? "underweight" : "overweight";
  rejects(RegimeNowSchema, dir, /direction/, "direction against the tilt");

  const cov = clone(now);
  cov.regime.measurementCov[0][1] += 0.05;
  rejects(RegimeNowSchema, cov, /symmetric/, "asymmetric measurement covariance");

  const noCall = readFixture("no-call", "now") as RegimeNow;
  assert.equal(at(noCall, "HY").status, "stale");
  const stale = clone(noCall);
  at(stale, "HY").tiltPp12 = 0.3;
  rejects(RegimeNowSchema, stale, /stale/, "a stale target with a tilt");

  const noEdge = readFixture("no-edge", "now") as RegimeNow;
  const edgeTilt = clone(noEdge);
  at(edgeTilt, "EQ").tiltPp12 = 0.5;
  rejects(RegimeNowSchema, edgeTilt, /no-edge|tilt/, "a tilt without a demonstrated edge");
  const edgeWatch = clone(noEdge);
  edgeWatch.watch = [clone(now.watch[0])];
  at(edgeWatch, now.watch[0].target).tiltPp12 = now.watch[0].tiltPp12;
  rejects(RegimeNowSchema, edgeWatch, /no-edge|watch/, "a watch card without a demonstrated edge");
});

test("cross-field rules of regime-history.json, regime-record.json and the log", () => {
  const hist = readFixture("calls", "history") as RegimeHistory;
  const rows = clone(hist);
  const n0 = NAME_IDS[0];
  rows.names[n0][5] = Math.min(1, (rows.names[n0][5] ?? 0) + 0.02);
  rejects(RegimeHistorySchema, rows, /sum/, "a month's names do not sum to 1");
  const hind = clone(hist);
  hind.namesHindsight[n0][7] = Math.min(1, (hind.namesHindsight[n0][7] ?? 0) + 0.02);
  rejects(RegimeHistorySchema, hind, /sum/, "a month's hindsight names do not sum to 1");
  const flagged = clone(hist);
  flagged.pricing.growth.flagged = flagged.pricing.growth.flagged.slice(1);
  rejects(RegimeHistorySchema, flagged, /flagged|length/, "flagged shorter than months");
  const bench = clone(hist);
  bench.recBenchmark = bench.recBenchmark.slice(1);
  rejects(RegimeHistorySchema, bench, /recBenchmark|length/, "benchmark shorter than months");
  const nber = clone(hist);
  nber.nber[0] = [nber.nber[0][1], nber.nber[0][0]];
  rejects(RegimeHistorySchema, nber, /nber/, "a recession ending before it starts");

  const rec = readFixture("calls", "record") as RegimeRecord;
  const pricing = clone(rec) as unknown as { pricing: { id: string }[] };
  pricing.pricing[0].id = "labor";
  rejects(RegimeRecordSchema, pricing, /pricing/, "unknown pricing id");
  const splice = clone(rec);
  splice.splices[0].pass = !splice.splices[0].pass;
  rejects(RegimeRecordSchema, splice, /pass/, "splice pass disagrees with corr ≥ minCorr");
  const spliceDup = clone(rec);
  spliceDup.splices[1] = clone(spliceDup.splices[0]);
  rejects(RegimeRecordSchema, spliceDup, /splices/, "duplicate splice id");
  const placebo = clone(rec);
  placebo.targets[0].placeboRange = [0.08, -0.08];
  rejects(RegimeRecordSchema, placebo, /placeboRange/, "reversed placebo range");
  const order = clone(rec);
  [order.targets[0], order.targets[1]] = [order.targets[1], order.targets[0]];
  rejects(RegimeRecordSchema, order, /targets/, "record targets out of order");
  const total = clone(rec);
  total.statisticsExamined.total += 1;
  rejects(RegimeRecordSchema, total, /total|statisticsExamined/, "statisticsExamined total is not the sum of its parts");
  assert.equal(new Set(rec.splices.map((x) => x.id)).size, rec.splices.length, "fixture splice ids are unique");
  assert.ok(
    rec.splices.every((s) => s.pass === s.corr >= s.minCorr),
    "fixture splices pass exactly when corr ≥ minCorr",
  );

  const s = Object.fromEntries(TARGET_IDS.map((id) => [id, 0])) as RegimeLogEntry["s"];
  const names = Object.fromEntries(NAME_IDS.map((id) => [id, 0.2])) as RegimeLogEntry["names"];
  const entry = { decisionMonth: "2026-12", loggedAt: "2027-01-02T06:00:00.000Z", configSha256: CONFIG_SHA256, operativeRungs: [1], names, calls: [], watch: [], s, rec: 0.1, inf: 0.4 };
  rejects(RegimeLogEntrySchema, entry, /sum/, "log names do not sum to 1");
  const even = Object.fromEntries(NAME_IDS.map((id) => [id, 1 / NAME_IDS.length]));
  rejects(RegimeLogEntrySchema, { ...entry, names: even, watch: ["EQ", "EQ"] }, /watch|repeat|unique/, "a target watched twice");
});
