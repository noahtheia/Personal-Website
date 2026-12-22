// Build the regime engine's four committed files from the raw cache (spec
// 6.5–6.6 as amended; contracts in lib/regime/ENGINE.md section 9).
//
// Run: node --experimental-strip-types scripts/build-regime.ts [--blind | --unblind | --state-only]
//        [--force] [--run-date=YYYY-MM-DD] [--out=<dir>] [--verbose]
//
// Modes (ENGINE.md section 5):
// - blind (--blind): every target's return series is blinded inside
//   returns.buildReturns before anything reads it; outputs go to
//   .cache/regime/blind/ only (never data/). The summary prints only the
//   decision month, data health, stage timings and output paths: never the
//   verdict kind, operative rungs, grades, counts or any statistic.
// - real (--unblind, or no flag once data/regime-record.json carries a real
//   unblindedAt date and the current config hash): writes data/regime-*.json.
//   Before unblinding, real mode is refused unless --unblind is passed; with no
//   mode flag the build then runs blind. The first real run records its date
//   as unblindedAt.
// - state-only (--state-only): real state, regimes, chips, pricing readouts,
//   macro outcomes (no tests), splice checks and data health only; writes
//   .cache/regime/state-only.json. No target outcome, forecast or test.
//
// Fail closed (spec 2.1, 6.6): when a core coordinate or a primitive target's
// data are missing at their expected observation month, the official month is
// held: the previous files are kept, regime-now.json is rewritten with
// meta.officialHeld = true and the stale inputs, and the build exits 0. An
// unreadable cache file is treated the same way (the item is listed as a
// stale input), but the build then exits 1 so CI reports it (R10). A first
// run with no previous files that has to step back writes the earlier month
// in full and marks regime-now.json held with the candidate's stale inputs
// (R8). A run whose outputs fail validation also keeps the previous files and
// exits 0. An unexpected error writes nothing and exits 1.
//
// Input-hash skip (ENGINE.md choice 20): when the decision month, the inputs
// hash (the inputs as used through D, R4), the config hash, the code revision,
// the calibration state and the run date's release-calendar state (R6) all
// match, and the four files in the output directory are the ones the last
// full build wrote and pass validation (R7), the build writes nothing and
// exits 0 (--force overrides). The release state and file hashes live in
// .cache/regime/build-state.json.
//
// The calibration gate (amendments A6, A8 and A9) lives in evaluate.runEvaluation:
// a failed or stale data/regime-calibration.json (config
// evaluation.calibration.file, written by the lead's full run of
// scripts/regime-calibrate.ts and committed; neither this build nor CI
// produces it) gives the verdict "no-edge" with the reason "calibration
// failed or missing", and in real mode the build says why in a GitHub
// warning annotation. In real mode a missing or unreadable file is an error,
// not a verdict (A8 review, INT-2): the build writes nothing, keeps the
// previous files and exits 1, so a deleted or corrupted file can never
// append an ungraded month to the record in silence. The check runs before
// any write path (a held month, an unreadable cache), so a real build with a
// missing file always exits 1 with nothing written (A9 review, INT-A9-4).
// Blind builds go on with the no-edge verdict and a plain log line. Amendment A9: only
// system-level problems refuse the file; a gated test above maxRejection
// (oversize) leaves the file accepted, the build grades the rest (an
// oversize rung cannot pass, an oversize target is capped at Watch) and logs
// each oversize test (a ::notice annotation in real mode).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAnalogWeights, novelty, runAnalog } from "../lib/regime/analog.ts";
import { CONFIG, CONFIG_SHA256, configHashMatches } from "../lib/regime/config.ts";
import { calIndex, engineCalendar, vecFromSeries } from "../lib/regime/engine-types.ts";
import type { Calendar, CalibrationFile, EngineBundle, OfficialMonth, PreviousOutputs, RegimeOutputs, ReturnsBook, RunContext, SeriesBook, SpliceCheck, StatePanel, Vec } from "../lib/regime/engine-types.ts";
import { CALIBRATION_METHOD, calibrationGate, calibrationOversizeTests, GATED_TESTS, oversizeConsequence, precompute, runEvaluation, SYSTEM_GATE_TEST } from "../lib/regime/evaluate.ts";
import { COORD_IDS, MACRO_OUTCOME_IDS, PRICING_IDS, PRIMITIVE_TARGET_IDS, TARGET_IDS } from "../lib/regime/ids.ts";
import { macroOutcomeAt, runMacroAll } from "../lib/regime/macro.ts";
import { addMonths, monthOf } from "../lib/regime/months.ts";
import { appendLog, assembleHistory, assembleNow, assembleRecord, BLIND_UNBLINDED_AT, heldNow, logEntry, outputDir, publishedNullSize, publishedNullSizeMeta, readPrevious, validateOutputs, writeOutputsAtomic } from "../lib/regime/output.ts";
import { pricingRowAt, runPricingAll } from "../lib/regime/pricing.ts";
import { fmtLimitPct, fmtRateNearLimit } from "../lib/regime/rate-text.ts";
import { dataDepth, determineOfficialMonth, inputsSha256, marketsAsOf, nextOfficialUpdate, obsMonthsAt, resolveSeries, stateSpliceChecks, type VintageCache } from "../lib/regime/realtime.ts";
import { measurementModel, memberships, panelAxes, publishedNames, runRegimes } from "../lib/regime/regimes.ts";
import { buildReturns, deriveTargets } from "../lib/regime/returns.ts";
import { CalibrationFileSchema, REGIME_FILES, type RegimeRecord } from "../lib/regime/schema.ts";
import { buildScoreBook } from "../lib/regime/score.ts";
import { addDays, loadRegimeInputs, REGIME_CACHE, zonedDate, type RegimeInputs } from "../lib/regime/sources.ts";
import { buildPanel, releaseCalendarState, revisedAxes, stateRows } from "../lib/regime/state.ts";
import { runTakeaways } from "../lib/regime/takeaways.ts";
import type { Month, TargetId } from "../lib/regime/types.ts";

/** Repository root (this file lives in scripts/). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ================================================================ flags and mode

export type BuildMode = "real" | "blind" | "state-only";

export type BuildFlags = {
  /** The explicit mode flag, or null when none was given. */
  mode: BuildMode | null;
  force: boolean;
  runDate: string | null;
  out: string | null;
  verbose: boolean;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse the command line. Throws on an unknown flag, conflicting mode flags or a malformed value. */
export function parseFlags(argv: readonly string[]): BuildFlags {
  const flags: BuildFlags = { mode: null, force: false, runDate: null, out: null, verbose: false };
  const setMode = (m: BuildMode) => {
    if (flags.mode && flags.mode !== m) throw new Error(`conflicting mode flags: --${flagOf(flags.mode)} and --${flagOf(m)}`);
    flags.mode = m;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [key, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, null];
    const value = (): string => {
      if (inline !== null) return inline;
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${key} needs a value`);
      return v;
    };
    switch (key) {
      case "--blind":
        setMode("blind");
        break;
      case "--unblind":
        setMode("real");
        break;
      case "--state-only":
        setMode("state-only");
        break;
      case "--force":
        flags.force = true;
        break;
      case "--verbose":
        flags.verbose = true;
        break;
      case "--run-date": {
        const v = value();
        if (!DATE_RE.test(v)) throw new Error(`--run-date must be YYYY-MM-DD, got ${v}`);
        flags.runDate = v;
        break;
      }
      case "--out":
        flags.out = value();
        break;
      default:
        throw new Error(`unknown flag ${a}`);
    }
  }
  return flags;
}

function flagOf(m: BuildMode): string {
  return m === "real" ? "unblind" : m;
}

/** A committed record that allows real mode without --unblind: a real unblindedAt date and the current config hash (ENGINE.md section 5). */
export function recordAllowsReal(record: RegimeRecord | null): boolean {
  return record !== null && DATE_RE.test(record.meta.unblindedAt) && record.meta.configSha256 === CONFIG_SHA256;
}

/**
 * The run's mode: an explicit flag wins (--unblind is the only way into real
 * mode before unblinding); with no flag the build runs real only when the
 * committed record qualifies, and blind otherwise.
 */
export function decideMode(flags: BuildFlags, committedRecord: RegimeRecord | null): BuildMode {
  if (flags.mode) return flags.mode;
  return recordAllowsReal(committedRecord) ? "real" : "blind";
}

/** A path for messages: relative to the repository when inside it, else absolute. */
function shown(root: string, p: string): string {
  return inside(p, root) ? path.relative(root, p) || "." : p;
}

/** True when p is dir or inside it. */
function inside(p: string, dir: string): boolean {
  const rel = path.relative(dir, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** The output directory (absolute). Blind outputs never go under data/. */
export function resolveOutDir(mode: "real" | "blind", out: string | null, root: string = ROOT): string {
  const dir = out ? path.resolve(root, out) : path.join(root, outputDir(mode));
  if (mode === "blind" && inside(dir, path.join(root, "data"))) throw new Error(`blind outputs may not be written under data/ (got ${dir})`);
  return dir;
}

// ================================================================ code revision, calibration, skip key

const IMPORT_RE = /^\s*(?:import|export)\b[^;]*?\bfrom\s+"(\.{1,2}\/[^"]+\.ts)"/gm;

/**
 * Files whose content defines the engine code (the dirty-tree part of
 * codeRev): the relative-import closure of scripts/build-regime.ts, plus the
 * JSON files in lib/regime (the frozen config). Page-side files in lib/regime
 * that the build never imports (view.ts, labels.ts) are left out, so editing
 * them does not defeat the input-hash skip. Repository-relative, sorted.
 */
export function engineFiles(root: string = ROOT): string[] {
  const seen = new Set<string>();
  const stack = [path.join(root, "scripts", "build-regime.ts")];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(IMPORT_RE)) stack.push(path.resolve(path.dirname(file), m[1]));
  }
  const dir = path.join(root, "lib", "regime");
  for (const f of readdirSync(dir)) if (f.endsWith(".json")) seen.add(path.join(dir, f));
  return [...seen].map((f) => path.relative(root, f)).sort();
}

/**
 * meta.codeRev: a content hash of the engine code, the first 12 hex digits of
 * sha256 over every file of engineFiles (the build's relative-import closure
 * plus the JSON files in lib/regime), each as its repository-relative path,
 * a NUL and its bytes, in sorted order (reviewer fix R3). Git history is not
 * used: in a depth-1 CI clone `git log -- <files>` returns HEAD for any
 * commit, which changed codeRev (and defeated the input-hash skip) on every
 * push. A commit that leaves those files byte-identical keeps codeRev; any
 * change to them, committed or not, changes it.
 */
export function codeRevision(root: string = ROOT): string {
  const files = engineFiles(root);
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f);
    h.update("\u0000");
    h.update(readFileSync(path.join(root, f)));
    h.update("\u0000");
  }
  return h.digest("hex").slice(0, 12);
}

/**
 * The committed calibration file, data/regime-calibration.json (config
 * evaluation.calibration.file, resolved against the repository root, never
 * the output directory or the cache: the record's nullSize and nullSizeMeta
 * and the gate always describe the committed file, in blind, real and --out
 * runs alike). null when missing, unreadable or not a CalibrationFile
 * (schema.CalibrationFileSchema): the gate then stays closed and nullSize is
 * empty, so a malformed file can never make the record fail validation.
 * `warn` receives the reason a present file was not used.
 */
export function readCalibration(root: string = ROOT, warn?: (message: string) => void): CalibrationFile | null {
  const rel = CONFIG.evaluation.calibration.file;
  const file = path.join(root, rel);
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    warn?.(`${rel} is not valid JSON (${(e as Error).message}); treated as missing`);
    return null;
  }
  const parsed = CalibrationFileSchema.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    warn?.(`${rel} is not a calibration file (${i ? `${i.path.join(".")}: ${i.message}` : "?"}); treated as missing`);
    return null;
  }
  return parsed.data as CalibrationFile;
}

/**
 * Why the calibration gate (evaluate.calibrationGate) refuses a file, in
 * words, or null when it accepts it. The first failing condition, in the
 * gate's order. Since amendment A9 only system-level problems refuse a file;
 * an oversize gated test does not (calibrationOversizeLines reports it).
 */
export function calibrationRefusal(c: CalibrationFile | null): string | null {
  if (calibrationGate(c).ok) return null;
  const rel = CONFIG.evaluation.calibration.file;
  if (c === null) return `${rel} is missing or unreadable`;
  const C = CONFIG.evaluation.calibration;
  if (c.configSha256 !== CONFIG_SHA256) return `${rel} was made for another config (${c.configSha256.slice(0, 12)}, this one ${CONFIG_SHA256.slice(0, 12)})`;
  if (c.method !== CALIBRATION_METHOD) return `${rel} used method ${c.method ?? "(none)"}, not ${CALIBRATION_METHOD}`;
  if (c.pass !== true) return `${rel} failed (pass false): the system gate opened on more than ${C.maxRejection} of the noise datasets, or a gated test was never exercised`;
  if (c.datasets < C.minDatasets) return `${rel} has ${c.datasets} datasets, fewer than ${C.minDatasets} (a smoke or scratch run)`;
  if (c.drawStride !== C.drawStride || JSON.stringify(c.directions ?? null) !== JSON.stringify(C.directions)) return `${rel} was not run at the production draw density (stride ${C.drawStride}, ${C.directions.join(" and ")})`;
  const missing = GATED_TESTS.find((id) => {
    const rows = c.tests.filter((t) => t.test === id);
    return !(rows.length > 0 && rows.every((t) => t.gated && t.n > 0 && Number.isFinite(t.rejection5)));
  });
  if (missing) return `${rel} has no exercised gated row for ${missing}`;
  const sys = c.familyWise.find((f) => f.family === SYSTEM_GATE_TEST);
  if (!sys) return `${rel} has no system-gate row`;
  if (sys.calibrated !== true) return `${rel} does not mark the system gate calibrated`;
  return `${rel}: the system gate opened on ${sys.rejection5} of the noise datasets, above ${C.maxRejection}`;
}

/**
 * The build's log lines on an accepted file's oversize tests (amendment A9):
 * one line per oversize rung or target with its rate and consequence; [] when
 * the gate refuses the file or nothing is oversize. Plain log lines in blind
 * mode; ::notice annotations in real mode (the build grades the rest). The
 * rate has 1 dp, more when 1 dp would read as the limit ("7.52%, above 7.5%";
 * rate-text.fmtRateNearLimit, A9-TEXT-1).
 */
export function calibrationOversizeLines(mode: BuildMode, c: CalibrationFile | null): string[] {
  const g = calibrationGate(c);
  if (!g.ok || c === null) return [];
  const max = CONFIG.evaluation.calibration.maxRejection;
  return calibrationOversizeTests(c).map((o) => {
    const text = `${o.test} rejected ${fmtRateNearLimit(o.rejection5, max)} of the time on noise, above ${fmtLimitPct(max)}: ${oversizeConsequence(o.test)}`;
    return mode === "real" ? `::notice title=Regime calibration oversize::${text}` : `[regime] calibration oversize: ${text}`;
  });
}

/**
 * What a build does about the calibration file before it evaluates (A8
 * review, INT-2). Real mode: a missing or unreadable file stops the build
 * (an ::error annotation, nothing written, exit 1, the previous files kept);
 * a valid file the gate refuses lets it go on to the designed no-edge record,
 * with a ::warning annotation naming the reason. Blind mode always goes on;
 * a closed gate is a plain log line. An accepted file with oversize tests
 * (amendment A9) goes on and grades the rest; its oversize tests are logged
 * (calibrationOversizeLines).
 */
export function calibrationAction(mode: BuildMode, c: CalibrationFile | null): { stop: boolean; lines: string[] } {
  const why = calibrationRefusal(c);
  if (why === null) return { stop: false, lines: calibrationOversizeLines(mode, c) };
  if (mode !== "real") return { stop: false, lines: [`[regime] calibration gate closed: ${why}; the verdict is no-edge`] };
  if (c === null)
    return {
      stop: true,
      lines: [`::error title=Regime calibration::${why}. A real build does not grade without it and does not write a no-edge month over the graded files: run npm run regime:calibrate and commit the file.`, "[regime] nothing written; the previous files are kept"],
    };
  return { stop: false, lines: [`::warning title=Regime calibration::${why}. The verdict is no-edge ("${CONFIG.evaluation.calibration.onMissingOrFailed.reason}") until a passing file is committed.`] };
}

/**
 * The calibration state the skip key compares: whether the gate is open and
 * the oversize rungs and targets it applies (evaluate.calibrationGate;
 * amendment A9: a change in either list changes the grades, so it defeats the
 * skip), and record.nullSize and record.nullSizeMeta exactly as
 * output.assembleRecord publishes them (output.publishedNullSize,
 * publishedNullSizeMeta).
 */
export function calibrationState(c: CalibrationFile | null): { ok: boolean; oversize: string; nullSize: string; nullSizeMeta: string } {
  const g = calibrationGate(c);
  return { ok: g.ok, oversize: JSON.stringify(g.oversize), nullSize: JSON.stringify(publishedNullSize(c)), nullSizeMeta: JSON.stringify(publishedNullSizeMeta(c)) };
}

/** calibrationState as one string (stored in the build state of the run that used it). */
export function calibrationKey(c: CalibrationFile | null): string {
  return JSON.stringify(calibrationState(c));
}

// ---------------------------------------------------------------- build state (skip key, R6)

/** The output files by key, as written by writeOutputsAtomic. */
const OUTPUT_KEYS = ["now", "history", "record", "log"] as const;

/**
 * What a full build records about the files it wrote, outside the committed
 * outputs (reviewer fix R6): the release-calendar state of its run date
 * (state.releaseCalendarState) and the SHA-256 of each of the four files.
 * Kept in .cache/regime/build-state.json (git-ignored; CI restores and saves
 * that directory), keyed by the output directory relative to the repository.
 * The run date reaches the outputs only through that state, and the file
 * hashes tie the entry to the exact files it describes, so a missing entry,
 * a different release state or any change to the files (a failed commit, a
 * revert, an edit) forces a rebuild.
 */
export type BuildStateEntry = {
  releaseState: string;
  files: Record<(typeof OUTPUT_KEYS)[number], string>;
  /** calibrationKey of the calibration file the build used (amendment A8: the gate checks more than the record's nullSize shows). Absent in entries written before A8: no skip. */
  calibration?: string;
};

const BUILD_STATE_FILE = "build-state.json";

/** SHA-256 of each output file's bytes in dir (null when absent). */
export function outputFileHashes(dir: string): Record<(typeof OUTPUT_KEYS)[number], string | null> {
  const out = {} as Record<(typeof OUTPUT_KEYS)[number], string | null>;
  for (const k of OUTPUT_KEYS) {
    const f = path.join(dir, REGIME_FILES[k].file);
    out[k] = existsSync(f) ? createHash("sha256").update(readFileSync(f)).digest("hex") : null;
  }
  return out;
}

function readBuildStates(cacheDir: string): Record<string, BuildStateEntry> {
  const file = path.join(cacheDir, BUILD_STATE_FILE);
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, BuildStateEntry>) : {};
  } catch {
    return {};
  }
}

/** The stored entry for an output directory, or null when missing or malformed. */
export function readBuildState(cacheDir: string, outKey: string): BuildStateEntry | null {
  const e = readBuildStates(cacheDir)[outKey];
  if (!e || typeof e.releaseState !== "string" || !e.files || OUTPUT_KEYS.some((k) => typeof e.files[k] !== "string")) return null;
  return e;
}

/** Record the entry for an output directory (atomic; other directories' entries kept). */
export function writeBuildState(cacheDir: string, outKey: string, entry: BuildStateEntry): void {
  const all = readBuildStates(cacheDir);
  all[outKey] = entry;
  writeJsonAtomic(path.join(cacheDir, BUILD_STATE_FILE), all);
}

/**
 * Skip key (ENGINE.md choice 20): true when all four files in the output
 * directory are present and valid (readPrevious parsed each against its
 * schema, R7), were built for the same decision month, inputs hash (the
 * inputs as used through D, R4), config hash and code revision, are not a
 * held month, carry the same calibration state (the record's nullSize and
 * nullSizeMeta equal what the current calibration file publishes, and the
 * stored build state's calibrationKey, gate included, equals the current
 * one), and the stored
 * build state matches: the same release-calendar state of the run date and
 * the same bytes of every file (R6). The caller then runs validateOutputs on the
 * files before it skips (R7).
 */
export function shouldSkip(
  previous: PreviousOutputs,
  key: { D: Month; inputsSha256: string; codeRev: string; calibration: CalibrationFile | null; releaseState: string; stored: BuildStateEntry | null; onDisk: Record<(typeof OUTPUT_KEYS)[number], string | null> },
): boolean {
  const { now, record, history, log } = previous;
  if (!now || !record || !history || !log) return false;
  if (now.meta.officialHeld) return false;
  if (now.meta.decisionMonth !== key.D) return false;
  if (record.meta.inputsSha256 !== key.inputsSha256) return false;
  if (now.meta.configSha256 !== CONFIG_SHA256 || record.meta.configSha256 !== CONFIG_SHA256) return false;
  if (now.meta.codeRev !== key.codeRev) return false;
  if (!key.stored || key.stored.releaseState !== key.releaseState) return false;
  if (OUTPUT_KEYS.some((k) => key.onDisk[k] === null || key.onDisk[k] !== key.stored!.files[k])) return false;
  if (key.stored.calibration !== calibrationKey(key.calibration)) return false;
  const current = calibrationState(key.calibration);
  if (JSON.stringify(record.nullSize.map((r) => ({ test: r.test, rejection5: r.rejection5 }))) !== current.nullSize) return false;
  return JSON.stringify(record.nullSizeMeta ?? null) === current.nullSizeMeta;
}

// ================================================================ no-leak references

/** Simple monthly returns of a level series as a calendar vector. */
function levelReturnVec(cal: Calendar, s: { start: Month; values: number[] }): Vec {
  const lv = vecFromSeries(cal, s);
  const out = new Float64Array(cal.n).fill(NaN);
  for (let t = 1; t < cal.n; t++) if (lv[t] > 0 && lv[t - 1] > 0) out[t] = lv[t] / lv[t - 1] - 1;
  return out;
}

/**
 * The no-leak scan's reference series (ENGINE.md choice 22). Blind mode: the
 * blinded copies of every target (r, rPred, and rState where a failed splice
 * makes it differ). Real mode: the real target
 * returns plus cash, the par bond and the raw monthly legs (French, Goyal,
 * AQR, BoE gold, Yahoo monthly ETF returns).
 */
export function noLeakReferences(mode: "real" | "blind", returns: ReturnsBook, inputs: RegimeInputs | null): { id: string; start: Month; values: Vec }[] {
  const cal = returns.cal;
  const refs: { id: string; start: Month; values: Vec }[] = [];
  TARGET_IDS.forEach((id, a) => refs.push({ id: `${id} r`, start: cal.start, values: returns.r[a] }));
  if (mode === "blind") {
    TARGET_IDS.forEach((id, a) => {
      if (returns.rPred[a] !== returns.r[a]) refs.push({ id: `${id} rPred`, start: cal.start, values: returns.rPred[a] });
      const st = returns.rState?.[a];
      if (st && st !== returns.rPred[a] && st !== returns.r[a]) refs.push({ id: `${id} rState`, start: cal.start, values: st });
    });
    return refs;
  }
  refs.push({ id: "cash", start: cal.start, values: returns.cash }, { id: "parBond", start: cal.start, values: returns.parBond });
  if (!inputs) return refs;
  const monthly: [string, { start: Month; values: number[] }][] = [
    ["french mkt", inputs.french.mkt],
    ["french smb", inputs.french.smb],
    ["french intlIndAll", inputs.french.intlIndAll],
    ["french devExUsMkt", inputs.french.devExUsMkt],
    ["goyal ltr", inputs.goyal.ltr],
    ["goyal corpr", inputs.goyal.corpr],
    ["aqr commodities", inputs.aqr.commodities],
    ...Object.entries(inputs.french.ind12).map(([k, v]) => [`french ind12 ${k}`, v] as [string, { start: Month; values: number[] }]),
  ];
  for (const [id, s] of monthly) refs.push({ id, start: cal.start, values: vecFromSeries(cal, s) });
  refs.push({ id: "boe gold", start: cal.start, values: levelReturnVec(cal, inputs.boe.goldUsdMonthEnd) });
  for (const [k, s] of Object.entries(inputs.yahoo.monthly)) refs.push({ id: `yahoo ${k}`, start: cal.start, values: levelReturnVec(cal, s) });
  return refs;
}

// ================================================================ stage timer

type Timer = { stage<T>(name: string, fn: () => T): T; lines: string[] };

function makeTimer(print: (s: string) => void): Timer {
  const lines: string[] = [];
  return {
    lines,
    stage<T>(name: string, fn: () => T): T {
      const t0 = performance.now();
      const out = fn();
      const line = `${name.padEnd(40)} ${((performance.now() - t0) / 1000).toFixed(2).padStart(7)} s`;
      lines.push(line);
      print(`[regime] ${line}`);
      return out;
    },
  };
}

// ================================================================ the run

type CandidateBuild = { cal: Calendar; returns: ReturnsBook; book: SeriesBook; panel: StatePanel; stateSplices: SpliceCheck[]; cache: VintageCache };

export type BuildResult = { status: "written" | "held" | "skipped" | "invalid" | "no-official-month" | "state-only" | "no-calibration"; exitCode: number; written: string[]; decisionMonth: Month | null };

/** The stale inputs to report: the official month's, or the candidate's when a first run stepped back (R8). */
function staleLines(official: OfficialMonth): string[] {
  return (official.candidateHealth ?? official.health).stale.map((s) => `${s.id}: expected ${s.expected}, last ${s.last ?? "never"}${s.core ? " (core)" : ""}`);
}

/** The whole build. Pure apart from the cache read, the clock, git and the writes into the output directory. */
export function runBuild(argv: readonly string[], io: { log?: (s: string) => void; root?: string; now?: () => Date } = {}): BuildResult {
  const log = io.log ?? ((s: string) => console.log(s));
  const root = io.root ?? ROOT;
  const clock = io.now ?? (() => new Date());
  const tStart = performance.now();
  const timer = makeTimer(log);
  const flags = parseFlags(argv);

  const committed = readPrevious(path.join(root, outputDir("real"))).previous.record;
  const mode = decideMode(flags, committed);
  const blind = mode === "blind";
  log(`[regime] mode ${mode}${flags.mode ? "" : " (no mode flag)"}`);

  if (!configHashMatches()) throw new Error("lib/regime/config-v1.json does not hash to CONFIG_SHA256: the frozen config was edited (spec 5.1 needs a new version)");

  const runDate = flags.runDate ?? zonedDate(clock().getTime());
  const outDir = mode === "state-only" ? path.join(root, ".cache", "regime") : resolveOutDir(mode, flags.out, root);
  const prevDir = mode === "state-only" ? path.join(root, outputDir("real")) : outDir;
  const prevRead = readPrevious(prevDir);
  for (const w of prevRead.warnings) log(`[regime] previous files: ${w}`);
  const previous = prevRead.previous;

  // The calibration check comes before anything can be written (choice 46; A9 review, INT-A9-4): in real mode a missing or
  // unreadable file stops the build here, so a held month or an unreadable cache cannot rewrite regime-now.json and exit 0 first.
  const calibration = readCalibration(root, (m) => log(`[regime] warning: ${m}`));
  if (mode !== "state-only") {
    const action = calibrationAction(mode, calibration);
    for (const line of action.lines) log(line);
    if (action.stop) return { status: "no-calibration", exitCode: 1, written: [], decisionMonth: null };
  }

  const cacheDir = root === ROOT ? REGIME_CACHE : path.join(root, ".cache", "regime");
  let inputs: RegimeInputs;
  try {
    inputs = timer.stage("load inputs", () => loadRegimeInputs(cacheDir, { allowMissing: true }));
  } catch (e) {
    // Reviewer fix R10: an unreadable cache file (truncated, not valid JSON or
    // zip) fails closed like a missing core input: the previous regime-now.json
    // is marked held with the unreadable item listed, the other files are kept,
    // and the build still exits 1 so CI reports the corrupt cache.
    const msg = (e as Error).message;
    log(`[regime] the input cache could not be read: ${msg}`);
    const item = /regime cache (\S+) \(/.exec(msg)?.[1] ?? "regime input cache";
    const prevNow = mode === "state-only" ? null : previous.now;
    if (!prevNow) {
      log("[regime] no previous regime-now.json to mark held: nothing written");
      return { status: "held", exitCode: 1, written: [], decisionMonth: null };
    }
    const stale = [{ id: `${item} (cache file unreadable)`, expected: addMonths(monthOf(runDate), -1), last: "" }];
    const now = heldNow(prevNow, stale, { generatedAt: clock().toISOString(), nextOfficialUpdate: addDays(runDate, 1) });
    const ok = REGIME_FILES.now.schema.safeParse(now);
    if (!ok.success) {
      log(`[regime] held regime-now.json does not validate (${ok.error.issues[0]?.message}); nothing written`);
      return { status: "invalid", exitCode: 1, written: [], decisionMonth: prevNow.meta.decisionMonth };
    }
    const written = writeOutputsAtomic({ now }, outDir);
    log(`[regime] official month held at ${prevNow.meta.decisionMonth}: ${item} is unreadable; only regime-now.json meta was rewritten`);
    for (const f of written) log(`[regime] wrote ${shown(root, f)}`);
    return { status: "held", exitCode: 1, written, decisionMonth: prevNow.meta.decisionMonth };
  }
  if (inputs.missing.length) log(`[regime] cache items missing: ${inputs.missing.join(", ")}`);

  // ---- official month (fail closed)
  const builds = new Map<Month, CandidateBuild>();
  const buildAt = (D: Month): CandidateBuild => {
    const hit = builds.get(D);
    if (hit) return hit;
    const cal = engineCalendar(D);
    const returns = buildReturns(inputs, cal, { blind, spliceShift: 0 });
    const book = resolveSeries(inputs, returns, cal);
    const cache: VintageCache = new Map();
    const panel = buildPanel(book, { vintage: "realtime", altFrameCoords: CONFIG.regimes.frameSensitivity.coords, cache });
    const stateSplices = stateSpliceChecks(inputs, cal);
    const b = { cal, returns, book, panel, stateSplices, cache };
    builds.set(D, b);
    return b;
  };
  let official: OfficialMonth;
  try {
    official = timer.stage("official month (returns, series, panel)", () =>
      determineOfficialMonth({ runDate, previous: mode === "state-only" ? null : (previous.now?.meta.decisionMonth ?? null), build: buildAt }),
    );
  } catch (e) {
    log(`[regime] no official month: ${(e as Error).message}`);
    log("[regime] nothing written; the previous files are kept");
    return { status: "no-official-month", exitCode: 0, written: [], decisionMonth: null };
  }
  const D = official.decisionMonth;
  log(`[regime] candidate ${official.candidate} → decision month ${D}${official.held ? " (HELD)" : official.candidateHealth ? " (first run, STEPPED BACK: regime-now.json marks the month held)" : ""}`);
  const stale = staleLines(official);
  log(`[regime] stale inputs: ${stale.length ? stale.length : "none"}`);
  for (const s of stale) log(`[regime]   ${s}`);

  if (official.held) {
    // The held candidate becomes official as soon as its inputs arrive, so the next official update is the next daily run.
    const prevNow = previous.now;
    if (!prevNow) {
      log("[regime] held, and there is no previous regime-now.json to keep: nothing written");
      return { status: "held", exitCode: 0, written: [], decisionMonth: D };
    }
    const now = heldNow(prevNow, official, { generatedAt: clock().toISOString(), nextOfficialUpdate: addDays(runDate, 1) });
    const ok = REGIME_FILES.now.schema.safeParse(now);
    if (!ok.success) {
      log(`[regime] held regime-now.json does not validate (${ok.error.issues[0]?.message}); nothing written`);
      return { status: "invalid", exitCode: 0, written: [], decisionMonth: D };
    }
    const written = writeOutputsAtomic({ now }, outDir);
    log(`[regime] official month held at ${D}: the missing inputs are listed above; only regime-now.json meta was rewritten`);
    for (const f of written) log(`[regime] wrote ${shown(root, f)}`);
    return { status: "held", exitCode: 0, written, decisionMonth: D };
  }

  // ---- input-hash skip
  const inHash = timer.stage("inputs hash (through D)", () => inputsSha256(inputs, D));
  const codeRev = timer.stage("code revision", () => codeRevision(root));
  const releaseState = releaseCalendarState(runDate);
  const outKey = path.relative(root, outDir) || ".";
  if (mode !== "state-only" && !flags.force && prevRead.warnings.length === 0) {
    const key = { D, inputsSha256: inHash, codeRev, calibration, releaseState, stored: readBuildState(cacheDir, outKey), onDisk: outputFileHashes(outDir) };
    if (shouldSkip(previous, key)) {
      // R7: the files must also pass the full pre-write validation (schemas, consistency, no-leak scan, append-only) before they are kept as they are.
      const { now, history, record, log: prevLog } = previous;
      const check = timer.stage("validate previous files", () =>
        validateOutputs({ now: now!, history: history!, record: record!, log: prevLog! }, { now: null, history: null, record: null, log: prevLog }, noLeakReferences(blind ? "blind" : "real", buildAt(D).returns, blind ? null : inputs)),
      );
      if (check.ok) {
        log(`[regime] unchanged: decision month ${D}, inputs through D, config, code (${codeRev}), calibration and release calendar match ${shown(root, outDir)}; nothing written (--force to rebuild)`);
        log(`[regime] total ${((performance.now() - tStart) / 1000).toFixed(2)} s`);
        return { status: "skipped", exitCode: 0, written: [], decisionMonth: D };
      }
      log(`[regime] the files in ${shown(root, outDir)} fail validation (${check.errors[0] ?? "?"}); rebuilding`);
    }
  }

  // ---- state
  const base = buildAt(D);
  const { cal, book, panel, cache } = base;
  const returnsBase = base.returns;
  const t = calIndex(cal, D);
  const health = official.health;
  const panelLatest = timer.stage("latest-vintage panel", () => buildPanel(book, { vintage: "latest", cache }));
  const revised = timer.stage("revised axes", () => revisedAxes(book, panel, CONFIG.regimes.measurement.revisionVintageLag, cache));
  const model = timer.stage("measurement model", () => measurementModel(panel, revised));
  const realtimeM = timer.stage("memberships", () => memberships(panelAxes(panel), model));
  const published = publishedNames(realtimeM, previous.log, cal);
  const analog = timer.stage("analog weights, novelty, spells", () => runAnalog(panel, { names: published }, mode === "state-only" ? null : returnsBase, cal));
  const pricing = timer.stage("pricing readouts", () => runPricingAll(panel, book, cal));
  const macro = timer.stage("macro outcomes", () => runMacroAll(panel, book, analog.weights, cal));
  const regimes = timer.stage("regimes (names, chips, flips)", () => runRegimes({ book, panel, panelLatest, revised, pricing, analog, log: previous.log, runDate, model, realtime: realtimeM }));

  if (mode === "state-only") {
    const summary = {
      generatedAt: clock().toISOString(),
      decisionMonth: D,
      runDate,
      held: official.held,
      health: { ...health, stale: health.stale },
      firstStateMonths: health.firstStateMonths,
      obsMonths: obsMonthsAt(D),
      marketsAsOf: marketsAsOf(book),
      nextOfficialUpdate: official.candidateHealth ? addDays(runDate, 1) : nextOfficialUpdate(D),
      firstFull: panel.firstFull >= 0 ? cal.months[panel.firstFull] : null,
      state: stateRows(panel, D),
      regime: regimes.now,
      novelty: { pct: analog.novelty.pct[t], unusual: analog.novelty.unusual[t] === 1 },
      analogs: { kish: analog.kish, spells80: analog.spells80, spells: analog.spells },
      forward12: analog.forward12,
      pricing: PRICING_IDS.map((id) => pricingRowAt(id, pricing, t, cal, { badge: false, pPen: 1 })),
      macro: MACRO_OUTCOME_IDS.map((id) => {
        const m = macroOutcomeAt(id, macro, t, { supported: false, pPen: 1, loroOk: null });
        return { id, p: m.p, benchmark: m.benchmark, baseRate: m.baseRate, sentence: m.sentence };
      }),
      splices: [...returnsBase.splices, ...health.stateSplices],
      dataDepth: dataDepth(book, panel),
    };
    const file = writeJsonAtomic(path.join(outDir, "state-only.json"), summary);
    log(`[regime] wrote ${shown(root, file)}`);
    log(`[regime] total ${((performance.now() - tStart) / 1000).toFixed(2)} s`);
    return { status: "state-only", exitCode: 0, written: [file], decisionMonth: D };
  }

  // ---- targets, scores, precomputation
  const returnsSplice = timer.stage("returns (splice variant)", () => buildReturns(inputs, cal, { blind, spliceShift: CONFIG.targets.spliceShiftMonths }));
  const derived = timer.stage("derived targets", () => deriveTargets(returnsBase));
  const derivedSplice = deriveTargets(returnsSplice);
  const weightsRev = timer.stage("analog weights (latest vintage)", () => buildAnalogWeights(panelLatest));
  const noveltyRev = novelty(panelLatest);
  const targetsOkAtD = health.targetsOk;
  const pre = timer.stage("precompute (base, revised, splice)", () => ({
    base: precompute({ variant: "base", cal, scores: buildScoreBook(panel, derived), weights: analog.weights, novelty: analog.novelty, derived, memberships: realtimeM, targetsOkAtD }),
    revised: precompute({ variant: "revised", cal, scores: buildScoreBook(panelLatest, derived), weights: weightsRev, novelty: noveltyRev, derived, memberships: regimes.hindsight, targetsOkAtD }),
    splice: precompute({ variant: "splice", cal, scores: buildScoreBook(panel, derivedSplice), weights: analog.weights, novelty: analog.novelty, derived: derivedSplice, memberships: realtimeM, targetsOkAtD }),
  }));

  // ---- evaluation (placebo families, grades, gates)
  const staleTargets = TARGET_IDS.map((id) => !targetsOkAtD[id as TargetId]);
  const progressStart = new Map<string, number>();
  const evaluation = timer.stage("evaluation (all families)", () =>
    runEvaluation({
      base: pre.base,
      revised: pre.revised,
      splice: pre.splice,
      yBase: derived.outcomes,
      ySplice: derivedSplice.outcomes,
      macro,
      pricing,
      returns: returnsBase,
      derived,
      log: previous.log,
      previousNow: previous.now,
      calibration,
      staleTargets,
      unusualAtD: analog.novelty.unusual[t] === 1,
      onProgress: (stage, done, total) => {
        if (!progressStart.has(stage)) progressStart.set(stage, performance.now());
        if (done === total) {
          const s = (performance.now() - (progressStart.get(stage) ?? performance.now())) / 1000;
          log(`[regime]   ${stage.padEnd(10)} ${total > 1 ? `${total} steps ` : ""}${s.toFixed(2)} s`);
        } else if (flags.verbose && total > 1 && done % Math.max(1, Math.floor(total / 4)) === 0) {
          log(`[regime]   ${stage} ${done}/${total}`);
        }
      },
    }),
  );
  const takeaways = timer.stage("takeaways", () => runTakeaways({ D, runDate, panel, derived, pre: pre.base, matrix: analog.matrix, evaluation, regimes, analog, macro, pricing, health, previousNow: previous.now, returns: returnsBase }));

  // ---- assembly, validation, write
  const ctx: RunContext = { mode: blind ? "blind" : "real", D, cal, runDate };
  const prevUnblinded = previous.record?.meta.unblindedAt;
  const unblindedAt = blind ? BLIND_UNBLINDED_AT : prevUnblinded && DATE_RE.test(prevUnblinded) ? prevUnblinded : runDate;
  const bundle: EngineBundle = {
    ctx,
    official,
    inputsSha256: inHash,
    codeRev,
    generatedAt: clock().toISOString(),
    marketsAsOf: marketsAsOf(book),
    unblindedAt,
    panel,
    panelLatest,
    returns: returnsBase,
    derived,
    splices: [...returnsBase.splices, ...health.stateSplices],
    dataDepth: dataDepth(book, panel),
    regimes,
    analog,
    pricing,
    macro,
    evaluation,
    takeaways,
    calibration,
    previous,
  };
  const warnings: string[] = [];
  let outs: RegimeOutputs;
  let validation: { ok: boolean; errors: string[] };
  try {
    outs = timer.stage("assemble", () => {
      const now = assembleNow(bundle, { warnings });
      const history = assembleHistory(bundle, { warnings });
      const record = assembleRecord(bundle);
      const log = appendLog(previous.log, logEntry(bundle), official);
      return { now, history, record, log };
    });
    validation = timer.stage("validate (schema, no-leak, append-only)", () => validateOutputs(outs, previous, noLeakReferences(ctx.mode === "blind" ? "blind" : "real", returnsBase, blind ? null : inputs)));
  } catch (e) {
    for (const w of warnings) log(`[regime] warning: ${w}`);
    log(`[regime] assembly failed: ${(e as Error).message}`);
    log("[regime] the previous files are kept");
    return { status: "invalid", exitCode: 0, written: [], decisionMonth: D };
  }
  for (const w of warnings) log(`[regime] warning: ${w}`);
  if (!validation.ok) {
    log(`[regime] validation failed (${validation.errors.length} errors); the previous files are kept:`);
    for (const e of validation.errors) log(`[regime]   ${e}`);
    return { status: "invalid", exitCode: 0, written: [], decisionMonth: D };
  }
  const written = timer.stage("write", () => writeOutputsAtomic(outs, outDir));
  // The skip key's build state (R6): this run date's release-calendar state and the bytes just written.
  const hashes = outputFileHashes(outDir);
  if (OUTPUT_KEYS.every((k) => hashes[k] !== null)) writeBuildState(cacheDir, outKey, { releaseState, files: hashes as BuildStateEntry["files"], calibration: calibrationKey(calibration) });

  // ---- summary (blind mode: D, data health, timings and paths only)
  log(`[regime] decision month ${D}; markets as of ${bundle.marketsAsOf}; next official update ${outs.now.meta.nextOfficialUpdate}`);
  log(`[regime] data health: ${COORD_IDS.filter((c) => !health.coordsOk[c]).length} coordinates not ok; targets not ok: ${PRIMITIVE_TARGET_IDS.filter((id) => !health.targetsOk[id]).join(", ") || "none"}; held: ${official.candidateHealth ? `stepped back from ${official.candidate} (first run)` : "no"}`);
  if (!blind) {
    log(`[regime] verdict ${outs.now.verdict.kind}; operative rungs [${outs.now.verdict.operativeRungs.join(", ")}]; calls ${outs.now.calls.length}`);
    if (flags.verbose) log(`[regime] ${outs.now.verdict.sentence}`);
  }
  for (const f of written) log(`[regime] wrote ${shown(root, f)}`);
  log(`[regime] total ${((performance.now() - tStart) / 1000).toFixed(2)} s`);
  return { status: "written", exitCode: 0, written, decisionMonth: D };
}

/** Write one JSON file atomically (tmp + rename); typed arrays become plain arrays and non-finite numbers null. */
function writeJsonAtomic(file: string, value: unknown): string {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const replacer = (_k: string, v: unknown) => (typeof v === "number" && !Number.isFinite(v) ? null : v instanceof Float64Array || v instanceof Uint8Array ? Array.from(v) : v);
  writeFileSync(tmp, `${JSON.stringify(value, replacer, 2)}\n`);
  renameSync(tmp, file);
  return file;
}

// ================================================================ entry point

function isMain(): boolean {
  const arg = process.argv[1];
  return !!arg && path.resolve(arg) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  try {
    const res = runBuild(process.argv.slice(2));
    process.exitCode = res.exitCode;
  } catch (e) {
    console.error(`[regime] build failed: ${(e as Error).stack ?? (e as Error).message}`);
    console.error("[regime] nothing written; the previous files are kept");
    process.exitCode = 1;
  }
}
