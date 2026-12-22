// Unit tests for the pure helpers of scripts/build-regime.ts and
// scripts/regime-calibrate.ts. Synthetic data only: no cache read, no real
// return, no build.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CONFIG, CONFIG_SHA256 } from "../lib/regime/config.ts";
import { engineCalendar, N_PRIMITIVE, TARGET_INDEX, EQ_DUR_INDEX } from "../lib/regime/engine-types.ts";
import type { CalibrationFile, PreviousOutputs, ReturnsBook } from "../lib/regime/engine-types.ts";
import { CALIBRATION_METHOD } from "../lib/regime/evaluate.ts";
import { COORD_IDS, TARGET_IDS } from "../lib/regime/ids.ts";
import type { RegimeNow, RegimeRecord } from "../lib/regime/schema.ts";
import { addDays } from "../lib/regime/sources.ts";
import { releaseCalendarState } from "../lib/regime/state.ts";
import { publishedNullSizeMeta } from "../lib/regime/output.ts";
import { calibrationAction, calibrationKey, calibrationRefusal, calibrationState, codeRevision, decideMode, engineFiles, noLeakReferences, outputFileHashes, parseFlags, readBuildState, readCalibration, recordAllowsReal, resolveOutDir, runBuild, shouldSkip, writeBuildState } from "./build-regime.ts";
import { atPFloor, calibrationJson, calibrationOutPath, clusteredRate, FORCED_SETS, isGated, minHolmPenalised, parseCalibrateFlags, pFloor, RESULT_TESTS, setLabel, summarise, syntheticDataset, table, type DatasetResult, type ForcedResult, type Masks } from "./regime-calibrate.ts";

const ROOT = "/repo";
const N_TARGETS_ALL = TARGET_IDS.length;

// ---------------------------------------------------------------- flags and mode

test("parseFlags: modes, values and errors", () => {
  assert.deepEqual(parseFlags([]), { mode: null, force: false, runDate: null, out: null, verbose: false });
  assert.equal(parseFlags(["--blind"]).mode, "blind");
  assert.equal(parseFlags(["--unblind"]).mode, "real");
  assert.equal(parseFlags(["--state-only"]).mode, "state-only");
  const f = parseFlags(["--blind", "--force", "--run-date=2026-12-21", "--out", "x/y", "--verbose"]);
  assert.deepEqual(f, { mode: "blind", force: true, runDate: "2026-12-21", out: "x/y", verbose: true });
  assert.equal(parseFlags(["--out=z"]).out, "z");
  assert.equal(parseFlags(["--run-date", "2027-01-02"]).runDate, "2027-01-02");
  assert.throws(() => parseFlags(["--blind", "--unblind"]), /conflicting mode flags/);
  assert.throws(() => parseFlags(["--run-date=2026-12"]), /YYYY-MM-DD/);
  assert.throws(() => parseFlags(["--out"]), /needs a value/);
  assert.throws(() => parseFlags(["--nope"]), /unknown flag/);
});

function record(unblindedAt: string, configSha256 = CONFIG_SHA256, extra: Partial<RegimeRecord> = {}): RegimeRecord {
  return { meta: { unblindedAt, configSha256, inputsSha256: "in" }, nullSize: [], ...extra } as unknown as RegimeRecord;
}

test("decideMode: real only with --unblind or a qualifying committed record", () => {
  const none = parseFlags([]);
  assert.equal(decideMode(none, null), "blind");
  assert.equal(decideMode(none, record("blind run")), "blind");
  assert.equal(decideMode(none, record("2027-01-03", "0".repeat(64))), "blind");
  assert.equal(decideMode(none, record("2027-01-03")), "real");
  assert.equal(recordAllowsReal(record("2027-01-03")), true);
  assert.equal(decideMode(parseFlags(["--blind"]), record("2027-01-03")), "blind");
  assert.equal(decideMode(parseFlags(["--unblind"]), null), "real");
  assert.equal(decideMode(parseFlags(["--state-only"]), record("2027-01-03")), "state-only");
});

test("resolveOutDir: defaults per mode; blind output never under data/", () => {
  assert.equal(resolveOutDir("real", null, ROOT), path.join(ROOT, "data"));
  assert.equal(resolveOutDir("blind", null, ROOT), path.join(ROOT, ".cache", "regime", "blind"));
  assert.equal(resolveOutDir("blind", "tmp/out", ROOT), path.join(ROOT, "tmp", "out"));
  assert.equal(resolveOutDir("real", "/abs/dir", ROOT), "/abs/dir");
  assert.throws(() => resolveOutDir("blind", "data", ROOT), /under data/);
  assert.throws(() => resolveOutDir("blind", "data/sub", ROOT), /under data/);
  assert.throws(() => resolveOutDir("blind", path.join(ROOT, "data"), ROOT), /under data/);
  assert.equal(resolveOutDir("blind", "database", ROOT), path.join(ROOT, "database"));
});

// ---------------------------------------------------------------- skip key

function calFile(rates: number[], over: Partial<CalibrationFile> = {}): CalibrationFile {
  const gated = RESULT_TESTS.filter(isGated);
  return {
    configSha256: CONFIG_SHA256,
    codeRev: "abc",
    createdAt: "2026-12-21T00:00:00.000Z",
    datasets: CONFIG.evaluation.calibration.minDatasets,
    drawStride: CONFIG.evaluation.calibration.drawStride,
    directions: [...CONFIG.evaluation.calibration.directions],
    seconds: 1,
    method: CALIBRATION_METHOD,
    tests: gated.map((t, i) => ({ test: t, rejection5: rates[i % rates.length], n: 500, gated: true })),
    familyWise: [{ family: "system-gate", rejection5: 0.02, calibrated: true }],
    // amendment A9: pass is the system-level verdict; an oversize rate does not make it false
    pass: true,
    undersize: [],
    ...over,
  };
}

function previous(cal: CalibrationFile | null, over: { D?: string; held?: boolean; codeRev?: string; inputs?: string; meta?: CalibrationFile | null } = {}): PreviousOutputs {
  const nullSize = (cal?.tests ?? []).filter((t) => t.gated).map((t) => ({ test: t.test, rejection5: Math.round(t.rejection5 * 1000) / 1000 }));
  const nullSizeMeta = publishedNullSizeMeta(over.meta === undefined ? cal : over.meta);
  return {
    now: { meta: { decisionMonth: over.D ?? "2026-11", officialHeld: over.held ?? false, configSha256: CONFIG_SHA256, codeRev: over.codeRev ?? "abc" } },
    record: { meta: { inputsSha256: over.inputs ?? "in", configSha256: CONFIG_SHA256, unblindedAt: "blind run" }, nullSize, ...(nullSizeMeta ? { nullSizeMeta } : {}) },
    history: { months: [] },
    log: { entries: [] },
  } as unknown as PreviousOutputs;
}

const FILES = { now: "n1", history: "h1", record: "r1", log: "l1" };
const STATE = releaseCalendarState("2026-12-21");

test("shouldSkip: every key part must match", () => {
  const cal = calFile([0.05, 0.061234]);
  const stored = (c: CalibrationFile | null) => ({ releaseState: STATE, files: FILES, calibration: calibrationKey(c) });
  const key = { D: "2026-11", inputsSha256: "in", codeRev: "abc", calibration: cal, releaseState: STATE, stored: stored(cal), onDisk: { ...FILES } };
  assert.equal(shouldSkip(previous(cal), key), true);
  assert.equal(shouldSkip(previous(cal, { D: "2026-10" }), key), false);
  assert.equal(shouldSkip(previous(cal, { held: true }), key), false);
  assert.equal(shouldSkip(previous(cal, { codeRev: "def" }), key), false);
  assert.equal(shouldSkip(previous(cal, { inputs: "other" }), key), false);
  assert.equal(shouldSkip({ now: null, record: null, history: null, log: null }, key), false);
  // R7: a missing or invalid history or log (readPrevious returns null for either) forces a rebuild
  assert.equal(shouldSkip({ ...previous(cal), history: null }, key), false);
  assert.equal(shouldSkip({ ...previous(cal), log: null }, key), false);
  // R6: the run date's release-calendar state, and the files the last full build wrote
  assert.equal(shouldSkip(previous(cal), { ...key, releaseState: releaseCalendarState("2026-12-05") }), false, "a release passed since the last full build");
  assert.equal(shouldSkip(previous(cal), { ...key, stored: null }), false, "no build state");
  assert.equal(shouldSkip(previous(cal), { ...key, onDisk: { ...FILES, history: "edited" } }), false, "a file is not the one the build wrote");
  assert.equal(shouldSkip(previous(cal), { ...key, onDisk: { ...FILES, log: null } }), false);
  // calibration appears, disappears, changes, or stops passing
  assert.equal(shouldSkip(previous(null), key), false);
  assert.equal(shouldSkip(previous(cal), { ...key, calibration: null }), false);
  assert.equal(shouldSkip(previous(cal), { ...key, calibration: calFile([0.05, 0.07]) }), false);
  assert.equal(shouldSkip(previous(null), { ...key, calibration: null, stored: stored(null) }), true);
  const failed = calFile([0.05], { pass: false });
  assert.equal(shouldSkip(previous(failed), { ...key, calibration: failed, stored: stored(failed) }), true);
  // A9: an oversize test changes the grades: the oversize lists are part of the key, even when the published rates do not
  // show the change (0.0750 and 0.0754 both publish as 0.075; only the second is above maxRejection 0.075)
  const at = calFile([0.05, 0.075]);
  const above = calFile([0.05, 0.0754]);
  assert.equal(calibrationState(at).nullSize, calibrationState(above).nullSize, "premise: same published rates");
  assert.equal(calibrationState(at).ok && calibrationState(above).ok, true, "premise: both accepted");
  assert.notEqual(calibrationState(at).oversize, calibrationState(above).oversize);
  assert.equal(shouldSkip(previous(at), { ...key, calibration: above, stored: stored(at) }), false, "a test became oversize");
  assert.equal(shouldSkip(previous(above), { ...key, calibration: above, stored: stored(above) }), true);
  // A8: the gate checks more than nullSize shows (datasets, density, the system gate): the stored key catches it
  const small = { ...cal, datasets: 20 };
  assert.equal(calibrationState(small).nullSize, calibrationState(cal).nullSize, "premise: same published rates");
  assert.equal(shouldSkip(previous(cal), { ...key, calibration: small }), false, "the gate closed with the same rates");
  assert.equal(shouldSkip(previous(cal), { ...key, stored: { releaseState: STATE, files: FILES } }), false, "a build state written before A8 has no calibration key");
  // a stale file (other config) closes the gate: not the committed state when that was open
  assert.equal(shouldSkip(previous(cal), { ...key, calibration: { ...cal, configSha256: "0".repeat(64) } }), false);
  // A8 round: the record's nullSizeMeta must describe the current file too (a record written before it has none)
  const later = { ...cal, createdAt: "2026-12-22T00:00:00.000Z" };
  assert.equal(shouldSkip(previous(cal, { meta: later }), key), false, "nullSizeMeta of another run of the calibration");
  assert.equal(shouldSkip(previous(cal, { meta: null }), key), false, "a record without nullSizeMeta");
  assert.equal(shouldSkip(previous(later), { ...key, calibration: later, stored: stored(later) }), true);
});

test("releaseCalendarState: changes when a release date or the month end passes, not in between (R6)", () => {
  const s = JSON.parse(releaseCalendarState("2026-12-21")) as Record<string, string | null>;
  assert.equal(s.monthEnd, "2026-12-31");
  for (const k of ["cpi", "employment", "g17", "fomc"]) assert.ok(s[k] === null || s[k]! > "2026-12-21", k);
  // the day before and the day of the next release (or month end) differ; two days inside the same gap do not
  const first = ["cpi", "employment", "g17", "fomc"].map((k) => s[k]).filter((d): d is string => d !== null).sort()[0];
  assert.notEqual(releaseCalendarState(addDays(first, -1)), releaseCalendarState(first), "a release date passes");
  assert.notEqual(releaseCalendarState("2026-12-31"), releaseCalendarState("2027-01-01"), "the month end passes");
  assert.equal(releaseCalendarState("2026-12-21"), releaseCalendarState("2026-12-22"), "nothing passes in between");
});

test("build state: written per output directory, read back, malformed entries ignored (R6)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "regime-buildstate-"));
  try {
    const cache = path.join(root, "cache");
    const out = path.join(root, "out");
    mkdirSync(out, { recursive: true });
    assert.equal(readBuildState(cache, "out"), null, "no file");
    for (const f of ["regime-now.json", "regime-history.json", "regime-record.json"]) writeFileSync(path.join(out, f), `{"f":"${f}"}\n`);
    const partial = outputFileHashes(out);
    assert.equal(partial.log, null);
    assert.match(partial.now ?? "", /^[0-9a-f]{64}$/);
    writeFileSync(path.join(out, "regime-log.json"), "{}\n");
    const files = outputFileHashes(out) as { now: string; history: string; record: string; log: string };
    writeBuildState(cache, "out", { releaseState: STATE, files, calibration: "k" });
    writeBuildState(cache, "other", { releaseState: "x", files });
    assert.deepEqual(readBuildState(cache, "out"), { releaseState: STATE, files, calibration: "k" });
    assert.equal(readBuildState(cache, "other")?.releaseState, "x", "other directories kept");
    writeFileSync(path.join(out, "regime-history.json"), "{}\n");
    assert.notEqual(outputFileHashes(out).history, files.history, "an edited file hashes differently");
    writeFileSync(path.join(cache, "build-state.json"), "{ not json");
    assert.equal(readBuildState(cache, "out"), null);
    writeFileSync(path.join(cache, "build-state.json"), JSON.stringify({ out: { releaseState: STATE, files: { now: "a" } } }));
    assert.equal(readBuildState(cache, "out"), null, "incomplete entry");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("calibrationState: gate, oversize lists and rounded nullSize; the A8 gate (production density, datasets, system gate); A9 scopes", () => {
  const NONE = JSON.stringify({ rungs: [], targets: [] });
  assert.deepEqual(calibrationState(null), { ok: false, oversize: NONE, nullSize: "[]", nullSizeMeta: "null" });
  const s = calibrationState(calFile([0.0612345]));
  assert.equal(s.ok, true);
  assert.match(s.nullSize, /"rejection5":0.061\b/);
  assert.deepEqual(JSON.parse(s.nullSizeMeta), {
    datasets: CONFIG.evaluation.calibration.minDatasets,
    method: CALIBRATION_METHOD,
    drawStride: CONFIG.evaluation.calibration.drawStride,
    directions: [...CONFIG.evaluation.calibration.directions],
    pass: true,
    accepted: true,
    createdAt: "2026-12-21T00:00:00.000Z",
    systemGate: { rejection5: 0.02, calibrated: true },
    familyWise: [{ family: "system-gate", rejection5: 0.02, designLevel: null, n: null, se: null }],
    oversize: [],
    runRule: null,
    byTargetSet: [],
  });
  assert.equal(s.oversize, NONE);
  assert.equal(calibrationState(calFile([0.0612345], { pass: false })).ok, false);
  const max = CONFIG.evaluation.calibration.maxRejection;
  const closed = (over: Partial<CalibrationFile>, why: string) => {
    const c = calibrationState(calFile([0.05], over));
    assert.equal(c.ok, false, why);
    return c;
  };
  // refused, but its rates are still published (same config and method)
  assert.notEqual(closed({ datasets: CONFIG.evaluation.calibration.minDatasets - 1 }, "too few datasets").nullSize, "[]");
  closed({ drawStride: 4 }, "another draw density");
  closed({ directions: ["forward", "reversed"] }, "both directions");
  closed({ directions: undefined }, "directions not recorded");
  closed({ familyWise: [] }, "no system-gate row");
  closed({ familyWise: [{ family: "system-gate", rejection5: max + 0.01, calibrated: true }] }, "the system gate opens too often");
  closed({ familyWise: [{ family: "system-gate", rejection5: 0.5, calibrated: false, note: "cannot open" }] }, "a system-gate row not calibrated at the production density (A8-MIN-6)");
  closed({ tests: calFile([0.05]).tests.map((t, i) => (i === 0 ? { ...t, n: 0 } : t)) }, "a gated test never exercised");
  closed({ tests: calFile([0.05]).tests.slice(1) }, "a gated test without a row");
  // A9: an oversize gated test leaves the file accepted; the state carries the recomputed lists
  const over = calibrationState(calFile([0.05], { tests: calFile([0.05]).tests.map((t) => (t.test === "ladder:r2" || t.test === "h1:AU" ? { ...t, rejection5: max + 0.001 } : t)) }));
  assert.equal(over.ok, true, "an oversize test does not fail the file");
  assert.deepEqual(JSON.parse(over.oversize), { rungs: [{ rung: 2, rejection5: max + 0.001 }], targets: [{ target: "AU", rejection5: max + 0.001 }] });
  assert.deepEqual(
    JSON.parse(over.nullSizeMeta).oversize.map((o: { test: string }) => o.test),
    ["ladder:r2", "h1:AU"],
  );
  // a file refused for a system-level reason applies no oversize consequence
  assert.equal(calibrationState(calFile([0.05, 0.2], { datasets: 20 })).oversize, NONE);
  // another config or method: refused and nothing published
  assert.equal(closed({ method: "forced-operative-v2" }, "the earlier method").nullSize, "[]");
  assert.equal(closed({ configSha256: "0".repeat(64) }, "another config").nullSize, "[]");
  assert.equal(closed({ method: "forced-operative-v2" }, "the earlier method").nullSizeMeta, "null", "no metadata for a file that describes another run");
  // a refused file of this run is still described, with accepted false
  assert.equal(JSON.parse(closed({ datasets: 20 }, "too few datasets").nullSizeMeta).accepted, false);
  assert.equal(calibrationKey(calFile([0.05])), JSON.stringify(calibrationState(calFile([0.05]))));
});

test("calibrationAction (INT-2): real mode stops on a missing file and warns on a refused one; blind goes on; A9 oversize grades the rest", () => {
  assert.deepEqual(calibrationAction("real", calFile([0.05])), { stop: false, lines: [] }, "an accepted file: nothing to say");
  // A9: a file with an oversize target (and rung) is accepted: the build grades the rest and says which tests are capped
  const max = CONFIG.evaluation.calibration.maxRejection;
  const withOversize = calFile([0.05], { tests: calFile([0.05]).tests.map((t) => (t.test === "h1:EQ" ? { ...t, rejection5: 0.081 } : t.test === "ladder:r3" ? { ...t, rejection5: 0.09 } : t)) });
  assert.equal(calibrationRefusal(withOversize), null);
  const real = calibrationAction("real", withOversize);
  assert.equal(real.stop, false);
  assert.deepEqual(real.lines.length, 2);
  assert.match(real.lines[0], /^::notice title=Regime calibration oversize::ladder:r3 rejected 9\.0% of the time on noise, above 7\.5%: cannot pass/);
  assert.match(real.lines[1], /^::notice title=Regime calibration oversize::h1:EQ rejected 8\.1% .*capped at Watch/);
  assert.match(calibrationAction("blind", withOversize).lines[0], /^\[regime\] calibration oversize: ladder:r3/);
  // A9 review (A9-TEXT-1): a rate just above the limit never reads as equal to it (49/650 = 0.0754: "7.54%, above 7.5%")
  const near = calFile([0.05], { tests: calFile([0.05]).tests.map((t) => (t.test === "ladder:r3" ? { ...t, rejection5: 49 / 650 } : t.test === "h1:AU" ? { ...t, rejection5: 188 / 2500 } : t)) });
  const nearLines = calibrationAction("blind", near).lines;
  assert.match(nearLines[0], /ladder:r3 rejected 7\.54% of the time on noise, above 7\.5%:/);
  assert.match(nearLines[1], /h1:AU rejected 7\.52% of the time on noise, above 7\.5%:/);
  // the system gate above maxRejection is system-level: refused, the designed no-edge verdict (a warning, the build goes on)
  const sysOver = calFile([0.05], { familyWise: [{ family: "system-gate", rejection5: max + 0.01, calibrated: true }] });
  assert.match(calibrationRefusal(sysOver)!, /system gate opened on .* of the noise datasets, above 0\.075/);
  const sysAction = calibrationAction("real", sysOver);
  assert.equal(sysAction.stop, false);
  assert.match(sysAction.lines[0], /^::warning title=Regime calibration::.*no-edge/);
  assert.match(calibrationRefusal(calFile([0.05], { tests: calFile([0.05]).tests.filter((t) => t.test !== "h1:USD") }))!, /no exercised gated row for h1:USD/);
  assert.match(calibrationRefusal(calFile([0.05], { method: "forced-operative-v3-forward" }))!, /used method forced-operative-v3-forward, not forced-operative-v4-forward/);
  assert.equal(calibrationRefusal(calFile([0.05])), null);
  const missing = calibrationAction("real", null);
  assert.equal(missing.stop, true);
  assert.match(missing.lines[0], /^::error title=Regime calibration::data\/regime-calibration\.json is missing or unreadable/);
  assert.match(missing.lines[1], /previous files are kept/);
  const failed = calibrationAction("real", calFile([0.05], { pass: false }));
  assert.equal(failed.stop, false, "a failed file is the designed no-edge verdict");
  assert.match(failed.lines[0], /^::warning title=Regime calibration::.*failed \(pass false\): the system gate opened on more than 0\.075 of the noise datasets, or a gated test was never exercised.*no-edge/);
  assert.match(calibrationRefusal(calFile([0.05], { configSha256: "0".repeat(64) }))!, /another config/);
  assert.match(calibrationRefusal(calFile([0.05], { datasets: 20 }))!, /20 datasets/);
  assert.match(calibrationRefusal(calFile([0.05], { drawStride: 4 }))!, /production draw density/);
  assert.match(calibrationRefusal(calFile([0.05], { familyWise: [] }))!, /no system-gate row/);
  assert.match(calibrationRefusal(calFile([0.05], { familyWise: [{ family: "system-gate", rejection5: 0.01, calibrated: false }] }))!, /not mark the system gate calibrated/);
  for (const c of [null, calFile([0.05], { pass: false })]) {
    const b = calibrationAction("blind", c);
    assert.equal(b.stop, false, "blind builds go on with the no-edge verdict");
    assert.match(b.lines[0], /^\[regime\] calibration gate closed: .*no-edge$/);
  }
});

test("readCalibration: the committed file under the root; missing, malformed or invalid files read as null with a warning", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "regime-readcal-"));
  try {
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    const file = path.join(root, CONFIG.evaluation.calibration.file);
    assert.equal(CONFIG.evaluation.calibration.file, "data/regime-calibration.json");
    assert.equal(readCalibration(root, warn), null, "missing");
    assert.deepEqual(warnings, [], "a missing file is not a warning (the verdict says so)");
    mkdirSync(path.dirname(file), { recursive: true });
    const good = calFile([0.05, 0.061]);
    writeFileSync(file, calibrationJson(good));
    assert.deepEqual(readCalibration(root, warn), good);
    writeFileSync(file, "{ not json");
    assert.equal(readCalibration(root, warn), null);
    writeFileSync(file, JSON.stringify({ ...good, tests: [{ test: "x", rejection5: 2, n: 1, gated: true }] }));
    assert.equal(readCalibration(root, warn), null, "a rate above 1");
    writeFileSync(file, JSON.stringify({ ...good, configSha256: "short" }));
    assert.equal(readCalibration(root, warn), null, "not a SHA-256");
    assert.equal(warnings.length, 3);
    assert.match(warnings[0], /not valid JSON/);
    assert.match(warnings[1], /tests\.0\.rejection5/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("engineFiles: the build's import closure, without the page-side modules", () => {
  const files = engineFiles();
  for (const f of ["scripts/build-regime.ts", "lib/regime/evaluate.ts", "lib/regime/output.ts", "lib/regime/sources.ts", "lib/regime/config-v1.json"]) assert.ok(files.includes(f), f);
  assert.ok(!files.includes("lib/regime/view.ts"));
  assert.ok(!files.includes("lib/regime/labels.ts"));
  assert.ok(!files.some((f) => f.endsWith(".test.ts")));
  // R3: a content hash of those files (no git history), stable across calls
  assert.match(codeRevision(), /^[0-9a-f]{12}$/);
  assert.equal(codeRevision(), codeRevision());
});

test("codeRevision: content of the import closure only, no git (R3)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "regime-coderev-"));
  try {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    mkdirSync(path.join(root, "lib", "regime"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "build-regime.ts"), 'import { x } from "../lib/regime/a.ts";\n');
    writeFileSync(path.join(root, "lib", "regime", "a.ts"), "export const x = 1;\n");
    writeFileSync(path.join(root, "lib", "regime", "config-v1.json"), "{}\n");
    writeFileSync(path.join(root, "lib", "regime", "view.ts"), "export const page = 1;\n");
    const r0 = codeRevision(root);
    assert.match(r0, /^[0-9a-f]{12}$/);
    assert.deepEqual(engineFiles(root), ["lib/regime/a.ts", "lib/regime/config-v1.json", "scripts/build-regime.ts"]);
    // a file outside the closure (page side) does not change it
    writeFileSync(path.join(root, "lib", "regime", "view.ts"), "export const page = 2;\n");
    assert.equal(codeRevision(root), r0);
    // an engine file or the config does
    writeFileSync(path.join(root, "lib", "regime", "a.ts"), "export const x = 2;\n");
    const r1 = codeRevision(root);
    assert.notEqual(r1, r0);
    writeFileSync(path.join(root, "lib", "regime", "config-v1.json"), '{"a":1}\n');
    assert.notEqual(codeRevision(root), r1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- unreadable cache (R10)

test("runBuild: an unreadable cache file marks the previous regime-now.json held and exits 1 (R10)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "regime-unreadable-"));
  try {
    const cache = path.join(root, ".cache", "regime");
    mkdirSync(path.join(cache, "fred"), { recursive: true });
    const item = { fetchedAt: "2026-12-20T10:00:00Z", lastObs: "2026-11", sha256: "0".repeat(64), url: "https://example.org" };
    writeFileSync(path.join(cache, "fred", "manifest.json"), JSON.stringify({ source: "fred", ...item, ttlHours: 24, items: { GS10: item } }));
    writeFileSync(path.join(cache, "fred", "GS10.json"), '{"observations": [');
    const out = path.join(cache, "blind");
    const run = () => runBuild(["--blind", "--run-date=2026-12-21"], { root, log: () => {}, now: () => new Date("2026-12-21T12:00:00Z") });
    // No previous files: nothing to mark, nothing written, exit 1.
    const none = run();
    assert.deepEqual([none.status, none.exitCode, none.written], ["held", 1, []]);
    assert.equal(existsSync(path.join(out, "regime-now.json")), false);
    // With a previous regime-now.json: only its meta changes.
    mkdirSync(out, { recursive: true });
    const fixture = readFileSync(path.join(import.meta.dirname, "fixtures", "regime", "calls", "regime-now.json"), "utf8");
    writeFileSync(path.join(out, "regime-now.json"), fixture);
    const res = run();
    assert.equal(res.status, "held");
    assert.equal(res.exitCode, 1, "CI still reports the corrupt cache");
    const prev = JSON.parse(fixture) as RegimeNow;
    const now = JSON.parse(readFileSync(path.join(out, "regime-now.json"), "utf8")) as RegimeNow;
    assert.equal(now.meta.officialHeld, true);
    assert.deepEqual(now.meta.staleInputs, [{ id: "fred/GS10 (cache file unreadable)", expected: "2026-11", last: "" }]);
    assert.equal(now.meta.nextOfficialUpdate, "2026-12-22");
    assert.equal(now.meta.decisionMonth, prev.meta.decisionMonth);
    assert.deepEqual(now.targets, prev.targets);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runBuild: the calibration check runs before any write path (A9 review, INT-A9-4; shown in blind mode)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "regime-calorder-"));
  try {
    const cache = path.join(root, ".cache", "regime");
    mkdirSync(path.join(cache, "fred"), { recursive: true });
    const item = { fetchedAt: "2026-12-20T10:00:00Z", lastObs: "2026-11", sha256: "0".repeat(64), url: "https://example.org" };
    writeFileSync(path.join(cache, "fred", "manifest.json"), JSON.stringify({ source: "fred", ...item, ttlHours: 24, items: { GS10: item } }));
    writeFileSync(path.join(cache, "fred", "GS10.json"), '{"observations": [');
    const out = path.join(cache, "blind");
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "regime-now.json"), readFileSync(path.join(import.meta.dirname, "fixtures", "regime", "calls", "regime-now.json"), "utf8"));
    const lines: string[] = [];
    const res = runBuild(["--blind", "--run-date=2026-12-21"], { root, log: (l) => lines.push(l), now: () => new Date("2026-12-21T12:00:00Z") });
    assert.equal(res.status, "held", "the unreadable cache still marks the month held in blind mode");
    const cal = lines.findIndex((l) => l.startsWith("[regime] calibration gate closed: data/regime-calibration.json is missing or unreadable"));
    const write = lines.findIndex((l) => l.includes("input cache could not be read"));
    assert.ok(cal >= 0 && write > cal, "the missing calibration file is reported before the first write path; in real mode calibrationAction stops there (exit 1, nothing written)");
    assert.ok(lines.slice(0, cal).every((l) => !l.startsWith("[regime] wrote")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- no-leak references

test("noLeakReferences: blind mode lists both blinded copies only", () => {
  const cal = engineCalendar("1930-12");
  const n = cal.n;
  const r = TARGET_IDS.map((_, a) => new Float64Array(n).fill(a));
  const rPred = TARGET_IDS.map((_, a) => new Float64Array(n).fill(-a));
  const book = { cal, r, rPred, cash: new Float64Array(n), parBond: new Float64Array(n) } as unknown as ReturnsBook;
  const refs = noLeakReferences("blind", book, null);
  assert.equal(refs.length, 2 * TARGET_IDS.length);
  assert.ok(refs.every((x) => x.start === cal.start));
  assert.ok(!refs.some((x) => x.id === "cash" || x.id === "parBond"));
  const same = { ...book, rPred: r } as ReturnsBook;
  assert.equal(noLeakReferences("blind", same, null).length, TARGET_IDS.length);
  const real = noLeakReferences("real", same, null);
  assert.deepEqual(
    real.map((x) => x.id),
    [...TARGET_IDS.map((id) => `${id} r`), "cash", "parBond"],
  );
});

// ---------------------------------------------------------------- calibration helpers

function masks(): Masks {
  const D = "1990-12";
  const n = engineCalendar(D).n;
  const coord = COORD_IDS.map((_, j) => {
    const m = new Uint8Array(n);
    for (let t = 300 + 10 * j; t < n; t++) m[t] = 1;
    return m;
  });
  const span: [number, number][] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) span.push([100 + a, n - 1 - (a % 2)]);
  return { D, coord, span };
}

test("syntheticDataset: seeded, real masks and spans, EQ_DUR = EQ − DUR, rPred = r", () => {
  const m = masks();
  const a = syntheticDataset(m, 7);
  const b = syntheticDataset(m, 7);
  const c = syntheticDataset(m, 8);
  const n = a.cal.n;
  assert.deepEqual(Array.from(a.panel.z.g_lvl), Array.from(b.panel.z.g_lvl));
  assert.notDeepEqual(Array.from(a.panel.z.g_lvl.slice(400)), Array.from(c.panel.z.g_lvl.slice(400)));
  COORD_IDS.forEach((id, j) => {
    for (let t = 0; t < n; t++) {
      assert.equal(Number.isFinite(a.panel.z[id][t]), m.coord[j][t] === 1);
      if (m.coord[j][t]) assert.ok(Math.abs(a.panel.z[id][t]) <= 3);
    }
  });
  assert.equal(a.panel.firstFull, 300 + 10 * (COORD_IDS.length - 1));
  for (let k = 0; k < N_PRIMITIVE; k++) {
    const [f, l] = m.span[k];
    const r = a.returns.r[k];
    assert.ok(!Number.isFinite(r[f - 1]) && Number.isFinite(r[f]) && Number.isFinite(r[l]));
    if (l + 1 < n) assert.ok(!Number.isFinite(r[l + 1]));
  }
  const t = n - 3;
  assert.equal(a.returns.r[EQ_DUR_INDEX][t], a.returns.r[TARGET_INDEX.EQ][t] - a.returns.r[TARGET_INDEX.DUR][t]);
  assert.equal(a.returns.rPred, a.returns.r);
});

test("summarise: rates over exercised observations, gating, pass, undersize, not-calibrated tests and the gate note", () => {
  const unexercised = TARGET_INDEX.USD;
  const forced = (rejectEq: boolean): ForcedResult[] =>
    FORCED_SETS.map((set) => ({
      set: setLabel(set),
      // USD is never exercised (NaN p): it must count as not calibrated, not as a non-rejection
      p1: TARGET_IDS.map((_, a) => (a === unexercised ? NaN : rejectEq && a === TARGET_INDEX.EQ ? 0.01 : 0.5)),
      p12: TARGET_IDS.map(() => 0.5),
      wyAny: rejectEq,
      strongBar: rejectEq && set.length === 1,
      moderateBar: rejectEq,
      anyExercised: true,
    }));
  const mk = (seed: number, rejectAll: boolean): DatasetResult => ({
    seed,
    ladderP: [rejectAll ? 0.01 : 0.5, rejectAll ? 0.01 : 0.5, 0.5, 0.5],
    forced: forced(rejectAll),
    holmAny: rejectAll,
    gate: false,
    operative: false,
    draws: 270,
    seconds: 1,
  });
  const res = Array.from({ length: 100 }, (_, i) => mk(i + 1, i < 8));
  const s = summarise(res, 0.075);
  const r2 = s.tests.find((t) => t.test === "ladder:r2")!;
  assert.equal(r2.rejection5, 0.08);
  assert.equal(r2.n, 100);
  assert.equal(r2.gated, true);
  const eq = s.tests.find((t) => t.test === "h1:EQ")!;
  assert.equal(eq.n, 100 * FORCED_SETS.length, "one observation per dataset and forced set");
  assert.equal(eq.rejection5, 0.08);
  const usd = s.tests.find((t) => t.test === "h1:USD")!;
  assert.deepEqual([usd.n, usd.rejection5], [0, 0]);
  assert.equal(s.pass, false, "h1:USD never exercised (a system-level failure)");
  // amendment A9: the oversize gated tests are listed with their consequence; reported tests never are
  assert.deepEqual(
    s.oversize.map((o) => [o.test, o.rejection5]),
    [
      ["ladder:r1", 0.08],
      ["ladder:r2", 0.08],
      ["h1:EQ", 0.08],
    ],
  );
  assert.match(s.oversize[0].consequence, /^cannot pass/);
  assert.match(s.oversize[2].consequence, /^capped at Watch/);
  assert.equal(s.tests.find((t) => t.test === "h12:EQ")!.gated, false);
  assert.ok(s.undersize.includes("h1:DUR"));
  assert.ok(!s.undersize.includes("h1:USD"), "a test never exercised is not calibrated, not undersize");
  assert.ok(!s.undersize.includes("ladder:r2"));
  assert.equal(s.familyWise.find((f) => f.family === "ladder:holm")!.rejection5, 0.08);
  assert.equal(s.familyWise.find((f) => f.family === "h1:westfall-young")!.rejection5, 0.08);
  const gate = s.familyWise.find((f) => f.family === "system-gate")!;
  assert.equal(gate.calibrated, false, "at 270 draws the Holm-penalised gate cannot open");
  assert.match(gate.note ?? "", /not calibrated/);
  // A8: the production draw set (forward only, L − 119 = 539 at L = 658) lets the gate open; half of it (270) does not
  assert.ok(minHolmPenalised(270) > 0.05 && minHolmPenalised(539) <= 0.05);
  assert.ok(Math.abs(minHolmPenalised(539) - 20 / 540) < 1e-12);
  assert.equal(summarise(res.map((r) => ({ ...r, draws: 539 })), 0.1).familyWise.find((f) => f.family === "system-gate")!.calibrated, true);
  // with every gated test exercised and within the bar the run passes
  const all = res.map((r) => ({ ...r, forced: r.forced.map((f) => ({ ...f, p1: f.p1.map((p) => (Number.isNaN(p) ? 0.5 : p)) })) }));
  assert.equal(summarise(all, 0.1).pass, true);
  assert.deepEqual(summarise(all, 0.1).oversize, []);
  assert.equal(summarise([], 0.1).pass, false);
  // A9: every gated test exercised, three of them oversize at 0.075: the run still passes (system-level checks only)
  const scoped = summarise(all, 0.075);
  assert.equal(scoped.pass, true, "oversize tests do not fail the run");
  assert.deepEqual(
    scoped.oversize.map((o) => o.test),
    ["ladder:r1", "ladder:r2", "h1:EQ"],
  );
  // the measured rates are the same whatever the bar: only the verdict and the oversize list depend on it
  assert.deepEqual(scoped.tests, summarise(all, 0.1).tests);
  assert.deepEqual(scoped.familyWise, summarise(all, 0.1).familyWise);
  // the system gate is gated once it can open (A8): a false-opening rate above the bar fails the run
  const opens = (share: number, draws: number) => all.map((r, i) => ({ ...r, draws, gate: i < share * all.length }));
  assert.equal(summarise(opens(0.08, 539), 0.1).pass, true);
  assert.equal(summarise(opens(0.08, 539), 0.075).pass, false, "A9: the system gate above maxRejection still fails the run");
  const over = summarise(opens(0.12, 539), 0.1);
  assert.equal(over.familyWise.find((f) => f.family === "system-gate")!.rejection5, 0.12);
  assert.equal(over.pass, false, "the gate opened in 12% of noise datasets > 10%");
  assert.equal(summarise(opens(0.12, 270), 0.1).pass, true, "not calibrated at 270 draws: reported, not gated");
  assert.deepEqual(
    s.bySet.map((b) => b.set),
    FORCED_SETS.map(setLabel),
  );
  // A8-STAT-2: the grading-bar rows, beside the level each bar is built to hold (bar / kSpec); reported, never gated
  const fw = (f: string) => s.familyWise.find((x) => x.family === f)!;
  const K = CONFIG.specSearch.kSpec;
  assert.equal(fw("h1:strong-bar").rejection5, (8 * 4) / (100 * FORCED_SETS.length), "the single-rung sets of the 8 rejecting datasets");
  assert.equal(fw("h1:moderate-bar").rejection5, 0.08);
  assert.equal(fw("h1:strong-bar").designLevel, CONFIG.evaluation.grades.strong.pWYPenMax / K);
  assert.equal(fw("h1:moderate-bar").designLevel, CONFIG.evaluation.grades.moderate.qBHPenMax / K);
  assert.equal(fw("system-gate").designLevel, 0.05 / K, "the ladder alpha over kSpec: 1%");
  assert.equal(fw("ladder:holm").designLevel, CONFIG.evaluation.calibration.nominal);
  assert.deepEqual([fw("ladder:holm").n, fw("h1:westfall-young").n, fw("h1:moderate-bar").n], [100, 100 * FORCED_SETS.length, 100 * FORCED_SETS.length]);
  const bars = (r: DatasetResult[]) => r.map((x) => ({ ...x, forced: x.forced.map((f) => ({ ...f, strongBar: true, moderateBar: true })) }));
  assert.equal(summarise(bars(all), 0.1).pass, true, "the bar rows do not gate the run");
  // A8-MIN-7: the per-target se is clustered by dataset (5 forced sets per dataset are not independent)
  const binom = (p: number, n: number) => Math.sqrt((p * (1 - p)) / n);
  assert.equal(r2.clusters, 100);
  assert.ok(Math.abs(r2.se! - Math.sqrt(100 / 99) * binom(0.08, 100)) < 1e-12, "one observation per dataset: binomial up to G/(G − 1)");
  assert.equal(eq.clusters, 100);
  assert.ok(eq.se! > 2 * binom(0.08, eq.n), `clustered ${eq.se} vs binomial ${binom(0.08, eq.n)}`);
  assert.ok(s.bySet.every((b) => b.se >= 0));
  // A9: the p-floor rows, the share of tests whose p is 1/(1 + draws) (the observed statistic beat every draw), reported
  assert.equal(pFloor(270), 1 / 271);
  assert.ok(atPFloor(1 / 271, 270) && !atPFloor(2 / 271, 270) && !atPFloor(NaN, 270) && !atPFloor(1 / 271, 0));
  const floored = all.map((r, i) => ({
    ...r,
    ladderP: [i < 3 ? 1 / 271 : 0.5, 0.5, 0.5, i === 0 ? 1 / 271 : 0.5],
    forced: r.forced.map((f) => ({ ...f, p1: f.p1.map((p, a) => (a === TARGET_INDEX.EQ && i < 5 ? 1 / 271 : p)) })),
  }));
  const fl = summarise(floored, 0.075);
  const lf = fl.familyWise.find((f) => f.family === "ladder:p-floor")!;
  const hf = fl.familyWise.find((f) => f.family === "h1:p-floor")!;
  assert.deepEqual([lf.rejection5, lf.n, lf.designLevel, lf.calibrated], [4 / 400, 400, 1 / 271, true], "4 of the 100 × 4 (dataset, rung) tests at the floor");
  assert.deepEqual([hf.n, hf.designLevel], [100 * FORCED_SETS.length * N_TARGETS_ALL, 1 / 271]);
  assert.ok(Math.abs(hf.rejection5 - (5 * FORCED_SETS.length) / hf.n!) < 1e-15, "EQ under every forced set in 5 datasets");
  assert.ok(lf.se! > 0 && hf.se! > 0, "se clustered by dataset");
  assert.ok(Math.abs(hf.se! - clusteredRate(floored.map((x) => x.forced.flatMap((f) => f.p1.map((p) => atPFloor(p, x.draws))))).se) < 1e-15);
  assert.equal(fl.pass, true, "the p-floor rows are reported, never gated");
  assert.deepEqual(
    s.familyWise.map((f) => f.family),
    ["ladder:holm", "h1:westfall-young", "system-gate", "h1:strong-bar", "h1:moderate-bar", "ladder:p-floor", "h1:p-floor"],
  );
  // the printed table shows each oversize test with the consequence that will apply
  const txt = table(scoped, 0.075);
  assert.match(txt, /ladder:r1 .*OVERSIZE: cannot pass/);
  assert.match(txt, /h1:EQ .*OVERSIZE: capped at Watch/);
  assert.match(txt, /oversize gated tests \(rate above 7\.50%; amendment A9/);
  assert.match(txt, /h1:p-floor/);
  assert.match(table(summarise(all, 0.1), 0.1), /oversize gated tests: none/);
  // A9 review (A9-STAT-3): each target's h = 1 rate under each single forced set, reported (never gated), n = 0 pairs left out
  const skew = all.map((r, i) => ({ ...r, forced: r.forced.map((f) => ({ ...f, p1: f.p1.map((p, a) => (a === TARGET_INDEX.DUR && f.set === "2" && i < 12 ? 0.01 : p)) })) }));
  const sk = summarise(skew, 0.075);
  assert.equal(sk.byTargetSet.length, TARGET_IDS.length * FORCED_SETS.length);
  assert.deepEqual(
    sk.byTargetSet.slice(0, FORCED_SETS.length).map((b) => [b.target, b.set]),
    FORCED_SETS.map((set) => [TARGET_IDS[0], setLabel(set)]),
    "TARGET_IDS order, then FORCED_SETS order",
  );
  const dur2 = sk.byTargetSet.find((b) => b.target === "DUR" && b.set === "2")!;
  assert.deepEqual([dur2.rejection5, dur2.n], [0.12, 100], "12 of the 100 datasets under set 2 alone");
  assert.ok(Math.abs(dur2.se! - Math.sqrt(100 / 99) * binom(0.12, 100)) < 1e-12);
  const durPooled = sk.tests.find((t) => t.test === "h1:DUR")!;
  assert.ok(durPooled.rejection5 <= 0.075, "the pooled row is within the bar, so DUR is not oversize");
  assert.ok(!sk.oversize.some((o) => o.test === "h1:DUR"));
  assert.deepEqual(sk.tests, summarise(skew, 0.1).tests, "the per-set rows change no measured rate");
  assert.ok(!s.byTargetSet.some((b) => b.target === "USD"), "a pair no dataset exercised is left out");
  assert.match(table(sk, 0.075), /target × forced set above 7\.50% \(reported, not gated[^\n]*\n(?: {2}h1:EQ [^\n]*\n)+ {2}h1:DUR +rungs 2 +12\.00%/);
  assert.match(table(summarise(all, 0.1), 0.1), /target × forced set: none above 10\.00%/);
});

test("clusteredRate: pooled rate, dataset-clustered se, empty datasets left out", () => {
  assert.deepEqual(clusteredRate([]), { rejection5: 0, n: 0, se: 0, clusters: 0 });
  assert.deepEqual(clusteredRate([[true, false]]), { rejection5: 0.5, n: 2, se: 0, clusters: 1 }, "one cluster: no se");
  const r = clusteredRate([[true, true], [false, false], [], [true, false]]);
  assert.deepEqual([r.rejection5, r.n, r.clusters], [0.5, 6, 3]);
  // residuals 1, −1, 0: se² = 3/2 · 2 / 36
  assert.ok(Math.abs(r.se - Math.sqrt(1.5 * 2) / 6) < 1e-12);
  // perfectly correlated clusters: the se is the binomial se over clusters, not over observations
  const corr = clusteredRate(Array.from({ length: 50 }, (_, i) => new Array<boolean>(5).fill(i < 10)));
  assert.equal(corr.rejection5, 0.2);
  assert.ok(Math.abs(corr.se - Math.sqrt(50 / 49) * Math.sqrt((0.2 * 0.8) / 50)) < 1e-12);
});

test("parseCalibrateFlags", () => {
  const d = parseCalibrateFlags([]);
  assert.equal(d.datasets, null);
  assert.equal(d.minutes, CONFIG.evaluation.calibration.targetMinutes);
  assert.ok(d.workers >= 1 && d.workers <= 4);
  assert.equal(parseCalibrateFlags(["--smoke"]).datasets, CONFIG.evaluation.calibration.smokeTest.datasets);
  assert.equal(parseCalibrateFlags(["--datasets=300", "--workers=2"]).datasets, 300);
  assert.equal(d.stride, CONFIG.evaluation.calibration.drawStride);
  assert.equal(parseCalibrateFlags(["--stride=1"]).stride, 1);
  assert.throws(() => parseCalibrateFlags(["--datasets=0"]), /positive/);
  assert.throws(() => parseCalibrateFlags(["--what"]), /unknown flag/);
  assert.equal(d.out, null);
  assert.equal(parseCalibrateFlags(["--out=/tmp/x/cal.json"]).out, "/tmp/x/cal.json");
  assert.equal(parseCalibrateFlags(["--out=rel.json"]).out, path.resolve("rel.json"));
  assert.throws(() => parseCalibrateFlags(["--out="]), /needs a path/);
});

test("calibrationOutPath and calibrationJson (A8): only a full run writes data/regime-calibration.json; --out goes anywhere", () => {
  const C = CONFIG.evaluation.calibration;
  const full = { smoke: false, stride: C.drawStride, out: null };
  assert.equal(C.file, "data/regime-calibration.json");
  assert.equal(calibrationOutPath(full, C.minDatasets, ROOT), path.join(ROOT, "data", "regime-calibration.json"));
  assert.equal(calibrationOutPath(full, C.minDatasets - 1, ROOT), null, "fewer than minDatasets");
  assert.equal(calibrationOutPath({ ...full, smoke: true }, C.minDatasets, ROOT), null, "smoke");
  assert.equal(calibrationOutPath({ ...full, stride: C.drawStride + 1 }, C.minDatasets, ROOT), null, "diagnostic stride");
  assert.equal(calibrationOutPath({ ...full, smoke: true, out: "/tmp/s.json" }, 20, ROOT), "/tmp/s.json");
  assert.equal(calibrationOutPath({ ...full, out: "/tmp/f.json" }, C.minDatasets, ROOT), "/tmp/f.json", "--out replaces the default");
  const text = calibrationJson(calFile([0.05]));
  assert.ok(text.endsWith("}\n") && !text.endsWith("\n\n"));
  assert.match(text, /^\{\n {2}"configSha256": /);
  assert.deepEqual(JSON.parse(text), calFile([0.05]));
});
