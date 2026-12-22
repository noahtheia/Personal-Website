import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CONFIG, CONFIG_SHA256 } from "./config.ts";
import { NAME_IDS, TARGET_IDS } from "./ids.ts";
import {
  CalibrationFileSchema,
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

test("optional additions (A8 round): pricing gapPctile / gapPctileN and record.targets[].episodes", () => {
  const now = clone(readFixture("no-edge", "now")) as RegimeNow;
  const rec = clone(readFixture("no-edge", "record")) as RegimeRecord;
  const okNow = (f: (n: RegimeNow) => void) => {
    const x = clone(now);
    f(x);
    return RegimeNowSchema.safeParse(x).success;
  };
  const okRec = (f: (r: RegimeRecord) => void) => {
    const x = clone(rec);
    f(x);
    return RegimeRecordSchema.safeParse(x).success;
  };
  // absent (files written before the additions) and present
  assert.ok(okNow((n) => n.pricing.forEach((p) => (delete p.gapPctile, delete p.gapPctileN))));
  assert.ok(okNow((n) => n.pricing.forEach((p) => Object.assign(p, { gapPctile: 87.5, gapPctileN: 312 }))));
  assert.ok(okNow((n) => n.pricing.forEach((p) => Object.assign(p, { gapPctile: null, gapPctileN: 0 }))), "null when unavailable");
  assert.ok(!okNow((n) => Object.assign(n.pricing[0], { gapPctile: 100.1 })));
  assert.ok(!okNow((n) => Object.assign(n.pricing[0], { gapPctileN: -1 })));
  assert.ok(okRec((r) => r.pricing.forEach((p) => Object.assign(p, { gapPctile: 12.3, gapPctileN: 40 }))));
  assert.ok(!okRec((r) => Object.assign(r.pricing[0], { gapPctileN: 1.5 })));
  const ep = { spells: 9, hits: 6, hitRate: 0.667, loeoPass: true, lodoPass: false, pass: false };
  assert.ok(okRec((r) => r.targets.forEach((t) => delete t.episodes)));
  assert.ok(okRec((r) => Object.assign(r.targets[0], { episodes: ep })));
  assert.ok(okRec((r) => Object.assign(r.targets[0], { episodes: { ...ep, spells: 0, hits: 0, hitRate: null } })), "no spell: hitRate null");
  assert.ok(!okRec((r) => Object.assign(r.targets[0], { episodes: { ...ep, hitRate: null } })), "hitRate null only with no spell");
  assert.ok(!okRec((r) => Object.assign(r.targets[0], { episodes: { ...ep, spells: 0, hits: 0 } })), "no spell needs hitRate null");
  assert.ok(!okRec((r) => Object.assign(r.targets[0], { episodes: { ...ep, hits: 10 } })), "hits ≤ spells");
  assert.ok(!okRec((r) => Object.assign(r.targets[0], { episodes: { ...ep, extra: 1 } })), "strict");
});

test("optional additions (A8 page round): convergenceHits, meta.draws[].family and record.nullSizeMeta", () => {
  const now = clone(readFixture("no-edge", "now")) as RegimeNow;
  const rec = clone(readFixture("no-edge", "record")) as RegimeRecord;
  const okNow = (f: (n: RegimeNow) => void) => {
    const x = clone(now);
    f(x);
    return RegimeNowSchema.safeParse(x).success;
  };
  const okRec = (f: (r: RegimeRecord) => void) => {
    const x = clone(rec);
    f(x);
    return RegimeRecordSchema.safeParse(x).success;
  };
  // convergenceHits: optional, a count, ≤ convergenceN, only beside convergenceN (regime-now and the record)
  for (const ok of [okNow, okRec] as ((f: (x: { pricing: { convergenceN?: number; convergenceHits?: number }[] }) => void) => boolean)[]) {
    assert.ok(ok((x) => x.pricing.forEach((p) => (delete p.convergenceHits, delete p.convergenceN))), "absent");
    assert.ok(ok((x) => x.pricing.forEach((p) => Object.assign(p, { convergenceN: 31, convergenceHits: 18 }))));
    assert.ok(ok((x) => x.pricing.forEach((p) => Object.assign(p, { convergenceN: 0, convergenceHits: 0 }))));
    assert.ok(!ok((x) => Object.assign(x.pricing[0], { convergenceN: 3, convergenceHits: 4 })), "hits ≤ N");
    assert.ok(!ok((x) => Object.assign(x.pricing[0], { convergenceN: 3, convergenceHits: 1.5 })), "a count");
    assert.ok(!ok((x) => (delete x.pricing[0].convergenceN, Object.assign(x.pricing[0], { convergenceHits: 1 }))), "needs N");
  }
  // meta.draws[].family: optional; one of the five families; each at most once
  const fam = ["main", "macro", "pricing:growth", "pricing:inflation", "pricing:policy"] as const;
  const draws = (r: RegimeRecord) => fam.map((family, i) => ({ window: r.meta.draws[0].window, n: i === 0 ? 539 : 1056, family }));
  assert.ok(okRec((r) => r.meta.draws.forEach((d) => delete d.family)), "absent (records written before the addition)");
  assert.ok(okRec((r) => (r.meta.draws = draws(r))));
  assert.ok(!okRec((r) => (r.meta.draws = draws(r).map((d, i) => (i === 1 ? { ...d, family: "main" as const } : d)))), "a family twice");
  assert.ok(!okRec((r) => (r.meta.draws = draws(r).map((d, i) => (i === 1 ? { ...d, family: "pricing" as unknown as "main" } : d)))), "unknown family");
  // nullSizeMeta: optional, nullable, strict
  const meta = {
    datasets: 512,
    method: "forced-operative-v3-forward",
    drawStride: 1,
    directions: ["forward"],
    pass: true,
    accepted: true,
    createdAt: "2026-12-22T03:04:05.000Z",
    systemGate: { rejection5: 0.034, calibrated: true },
  };
  assert.ok(okRec((r) => delete r.nullSizeMeta), "absent");
  assert.ok(okRec((r) => (r.nullSizeMeta = null)), "null: no calibration file for this config and method");
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: meta })));
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, systemGate: null, accepted: false, directions: [] } })), "a file without the system-gate row");
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, datasets: -1 } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, drawStride: 0 } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, directions: ["sideways"] } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, systemGate: { rejection5: 1.2, calibrated: true } } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...meta, extra: 1 } })), "strict");
});

test("optional additions (amendment A9): ladder oversize, the calibration-oversize card flag, nullSizeMeta oversize / runRule / familyWise n and se", () => {
  const now = clone(readFixture("calls", "now")) as RegimeNow;
  const rec = clone(readFixture("calls", "record")) as RegimeRecord;
  const okNow = (f: (n: RegimeNow) => void) => {
    const x = clone(now);
    f(x);
    return RegimeNowSchema.safeParse(x).success;
  };
  const okRec = (f: (r: RegimeRecord) => void) => {
    const x = clone(rec);
    f(x);
    return RegimeRecordSchema.safeParse(x).success;
  };
  // ladder rows: oversize optional; an oversize rung cannot pass
  assert.ok(okRec((r) => r.ladder.forEach((l) => delete l.oversize)), "absent (records written before A9)");
  assert.ok(okRec((r) => r.ladder.forEach((l) => (l.oversize = false))));
  assert.ok(okRec((r) => r.ladder.forEach((l) => Object.assign(l, { oversize: true, pass: false }))));
  assert.ok(!okRec((r) => Object.assign(r.ladder[0], { oversize: true, pass: true })), "an oversize rung that passes");
  assert.ok(!okRec((r) => Object.assign(r.ladder[0], { oversize: "yes" })));
  // card flags: "calibration oversize" on a Watch card only (the cap is Watch); unknown flags are rejected
  assert.ok(now.watch.length > 0 && now.calls.length > 0, "premise: the calls fixture has calls and Watch cards");
  assert.ok(okNow((n) => (n.watch[0].flags = ["calibration oversize"])));
  assert.ok(okNow((n) => (n.watch[0].flags = ["revision-dependent", "calibration oversize"])));
  assert.ok(!okNow((n) => (n.calls[0].flags = ["calibration oversize"])), "a call cannot carry the oversize flag");
  assert.ok(!okNow((n) => (n.watch[0].flags = ["calibration-oversize" as "calibration oversize"])), "the exact config flag only");
  assert.equal(CONFIG.evaluation.calibration.onOversize.flag, "calibration oversize");
  // nullSizeMeta: the A9 additions are optional; present, they are strict
  const meta = {
    datasets: 512,
    method: "forced-operative-v4-forward",
    drawStride: 1,
    directions: ["forward"],
    pass: true,
    accepted: true,
    createdAt: "2026-12-22T03:04:05.000Z",
    systemGate: { rejection5: 0.034, calibrated: true },
  };
  const a9 = {
    ...meta,
    familyWise: [
      { family: "system-gate", rejection5: 0.034, designLevel: 0.01, n: 512, se: 0.008 },
      { family: "ladder:p-floor", rejection5: 0.012, designLevel: 0.00185, n: 2048, se: 0.0024 },
      { family: "h1:p-floor", rejection5: 0.015, designLevel: 0.00185, n: 28160, se: 0.0011 },
      { family: "ladder:holm", rejection5: 0.05, designLevel: 0.05, n: null, se: null },
    ],
    oversize: [
      { test: "ladder:r3", rejection5: 0.0812, consequence: "cannot pass: this rung cannot open the system gate or join the signals in use" },
      { test: "h1:EQ", rejection5: 0.081, consequence: 'capped at Watch: this asset can be on Watch but never a call (flag "calibration oversize")' },
    ],
    runRule: CONFIG.evaluation.calibration.runRule,
  };
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: meta })), "a record written before A9");
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: a9 })));
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, oversize: [], runRule: null } })));
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, familyWise: a9.familyWise.map(({ n: _n, se: _se, ...f }) => f) } })), "familyWise rows without n and se");
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, oversize: [{ ...a9.oversize[0], rejection5: 1.5 }] } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, oversize: [{ ...a9.oversize[0], extra: 1 }] } })), "strict");
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, familyWise: [{ ...a9.familyWise[0], n: 1.5 }] } })), "n is a count");
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, familyWise: [{ ...a9.familyWise[0], se: -0.1 }] } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, runRule: 3 } })));
  // A9 review (A9-STAT-3): the per (target, forced set) rows, optional, strict, a known target id
  const bySet = [{ target: "EQ", set: "2", rejection5: 0.1167, n: 540, se: 0.0138 }];
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, byTargetSet: bySet } })));
  assert.ok(okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, byTargetSet: [{ ...bySet[0], se: null }] } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, byTargetSet: [{ ...bySet[0], target: "XX" }] } })));
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, byTargetSet: [{ ...bySet[0], extra: 1 }] } })), "strict");
  assert.ok(!okRec((r) => Object.assign(r, { nullSizeMeta: { ...a9, byTargetSet: [{ ...bySet[0], rejection5: 1.2 }] } })));
});

test("fixtures exercise amendment A9 consistently: an oversize target in calls, an oversize rung in no-call, none in no-edge", () => {
  const C = CONFIG.evaluation.calibration;
  const expected = { calls: ["h1:SL"], "no-call": ["ladder:r3"], "no-edge": [] } as const;
  for (const scenario of SCENARIOS) {
    const now = RegimeNowSchema.parse(readFixture(scenario, "now"));
    const rec = RegimeRecordSchema.parse(readFixture(scenario, "record"));
    const meta = rec.nullSizeMeta;
    assert.ok(meta, `${scenario}: nullSizeMeta present`);
    assert.equal(meta.accepted, true);
    assert.equal(meta.runRule, C.runRule, `${scenario}: the run rule is echoed`);
    // the oversize list: exactly the scenario's test, above the limit, and the same rate (3 dp) in nullSize
    const over = meta.oversize ?? [];
    assert.deepEqual(
      over.map((o) => o.test),
      [...expected[scenario]],
    );
    for (const o of over) {
      assert.ok(o.rejection5 > C.maxRejection, `${o.test} is above the limit`);
      assert.equal(rec.nullSize.find((n) => n.test === o.test)?.rejection5, Math.round(o.rejection5 * 1000) / 1000);
      assert.ok(o.consequence.startsWith(o.test.startsWith("ladder:") ? C.onOversize.ladderRung : "capped at Watch"), o.consequence);
    }
    for (const n of rec.nullSize) if (!over.some((o) => o.test === n.test)) assert.ok(n.rejection5 <= C.maxRejection, `${n.test} within the limit`);
    // an oversize target: capped at Watch in both files, never a call, its Watch card flagged; no other card flagged
    for (const o of over.filter((x) => x.test.startsWith("h1:"))) {
      const id = o.test.slice(3);
      assert.equal(now.targets.find((t) => t.id === id)?.grade, "watch");
      assert.equal(now.targets.find((t) => t.id === id)?.isCall, false);
      assert.equal(rec.targets.find((t) => t.id === id)?.grade, "watch");
      assert.ok(!now.calls.some((c) => c.target === id));
      const card = now.watch.find((c) => c.target === id);
      assert.ok(card?.flags.includes("calibration oversize"), `${id}'s Watch card carries the flag`);
      assert.equal(CONFIG.evaluation.calibration.onOversize.flag, "calibration oversize");
      assert.match(card?.basis ?? "", /its test fires too often on pure noise \(\d+\.\d+% against a 7\.5% limit\)/);
      // the cap binds: its record clears the false-discovery bar on its own numbers
      assert.ok((rec.targets.find((t) => t.id === id)?.h1.q ?? 1) <= CONFIG.evaluation.grades.moderate.qBHPenMax);
    }
    for (const c of [...now.calls, ...now.watch]) if (c.flags.includes("calibration oversize")) assert.ok(over.some((o) => o.test === `h1:${c.target}`), `${c.target} flagged only when listed`);
    // an oversize rung: marked in the ladder, never passing, never in use; it is blocked by the calibration alone (its Holm p would pass)
    const ladderAlpha = CONFIG.evaluation.families.find((f) => f.id === "ladder")?.alpha ?? 0;
    for (const l of rec.ladder) {
      const listed = over.some((o) => o.test === `ladder:r${l.rung}`);
      assert.equal(l.oversize === true, listed, `rung ${l.rung} marked exactly when listed`);
      if (listed) {
        assert.equal(l.pass, false);
        assert.ok(!now.verdict.operativeRungs.includes(l.rung));
        assert.ok(l.pHolm <= (ladderAlpha ?? 0), "the rung would pass on its own numbers");
        assert.match(now.verdict.sentence, /is not counted: its test fires too often on pure noise/);
      }
    }
    // the reported rows (A8-STAT-2, A9): the bar rows and the two p-floor rows, each beside its design level and with n
    const fw = meta.familyWise ?? [];
    for (const family of ["system-gate", "h1:strong-bar", "h1:moderate-bar", "ladder:p-floor", "h1:p-floor"]) {
      const row = fw.find((f) => f.family === family);
      assert.ok(row && row.designLevel !== null && (row.n ?? 0) > 0, `${scenario}: ${family} with its design level and n`);
    }
    // the p-floor design level 1/(1 + draws) reads back as the calibration's draw count (6 significant digits; INT-A9-5); the
    // fixtures' calibration ran at this month's main draw count
    const mainDraws = rec.meta.draws.find((d) => d.family === "main")?.n ?? 0;
    for (const family of ["ladder:p-floor", "h1:p-floor"]) assert.equal(Math.round(1 / (fw.find((f) => f.family === family)?.designLevel ?? 1)) - 1, mainDraws);
    // the per (target, forced set) rows (A9-STAT-3): reported, one above the limit in calls and no-call although its pooled row is within it
    const bySet = meta.byTargetSet ?? [];
    assert.ok(bySet.length > 0, `${scenario}: byTargetSet present`);
    const aboveBySet = bySet.filter((b) => b.rejection5 > C.maxRejection && !over.some((o) => o.test === `h1:${b.target}`)).map((b) => `${b.target}@${b.set}`);
    assert.deepEqual(aboveBySet, scenario === "no-edge" ? [] : ["EQ@2"], "above the limit under one set only, besides an oversize target's own rows");
    assert.ok((rec.nullSize.find((n) => n.test === "h1:EQ")?.rejection5 ?? 1) <= C.maxRejection, "EQ's pooled row is within the limit");
    assert.equal(rec.variantLog.filter((v) => v.version === "1.2.0").length, 6, "the six 1.2.0 entries (five of A9, one of the A9 review)");
  }
});

test("CalibrationFileSchema: the committed calibration file's shape", () => {
  const file = {
    configSha256: CONFIG_SHA256,
    codeRev: "0123456789ab",
    createdAt: "2026-12-22T03:04:05.000Z",
    datasets: 512,
    drawStride: 1,
    directions: ["forward"],
    seconds: 3600.5,
    method: "forced-operative-v3-forward",
    tests: [{ test: "ladder-1", rejection5: 0.046, n: 512, gated: true }],
    familyWise: [{ family: "system-gate", rejection5: 0.031, calibrated: true }],
    pass: true,
    undersize: [],
  };
  assert.ok(CalibrationFileSchema.safeParse(file).success);
  assert.ok(CalibrationFileSchema.safeParse({ ...file, directions: undefined, method: undefined }).success, "files before A8 lack directions and method");
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, configSha256: "abc" }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, datasets: 1.5 }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, drawStride: 0 }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, tests: [{ ...file.tests[0], rejection5: -0.1 }] }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, pass: "yes" }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...file, familyWise: undefined }).success);
  // amendment A9: the p-floor rows' se, the informational oversize list and the run rule (optional: earlier files parse)
  const a9 = {
    ...file,
    method: "forced-operative-v4-forward",
    familyWise: [...file.familyWise, { family: "h1:p-floor", rejection5: 0.015, calibrated: true, designLevel: 1 / 540, n: 28160, se: 0.0011 }],
    oversize: [{ test: "h1:EQ", rejection5: 0.081, consequence: "capped at Watch" }],
    runRule: CONFIG.evaluation.calibration.runRule,
  };
  assert.ok(CalibrationFileSchema.safeParse(a9).success);
  assert.ok(CalibrationFileSchema.safeParse({ ...a9, oversize: [] }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...a9, familyWise: [{ ...a9.familyWise[1], se: -1 }] }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...a9, oversize: [{ test: "h1:EQ", rejection5: 2, consequence: "x" }] }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...a9, runRule: 1 }).success);
  // A9 review (A9-STAT-3): per (target, forced set) rows, optional
  assert.ok(CalibrationFileSchema.safeParse({ ...a9, byTargetSet: [{ target: "EQ", set: "2", rejection5: 0.117, n: 540, se: 0.0138 }] }).success);
  assert.ok(CalibrationFileSchema.safeParse({ ...a9, byTargetSet: [{ target: "EQ", set: "2", rejection5: 0.117, n: 540 }] }).success);
  assert.ok(!CalibrationFileSchema.safeParse({ ...a9, byTargetSet: [{ target: "EQ", set: "2", rejection5: 0.117, n: -1 }] }).success);
});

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
