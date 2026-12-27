// research/v2/config-v2.json, the frozen method (step 8 of A33's order;
// research/v2/PROTOCOL.md amendments A33 (h), A34 and A36 (h)): what it holds,
// built from the committed records alone, and the checks Stage 3 makes of it.
// Stage 3 builds it again and refuses on any difference, so the file cannot say
// something the records do not, and no record or line of code it names can
// change after the freeze.
//
// The functions here read committed records and hash files: they read no panel,
// write nothing and make no request. scripts/v2/freeze.ts writes the file.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson, parseLedger, specHash, type Trial, type TrialMetrics, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { HOLM_ALPHA } from "../../lib/v2/lab/confirm.ts";
import type { Month } from "../../lib/v2/types.ts";
import { A33_ENTRIES, type A33Entry } from "./a33-diagnostics.ts";
import { A21_MARK } from "./a21.ts";
import { A34_KEPT, combinedSpecs } from "./combined-book.ts";
import { parseFamilyLines, POST_HOC_A24_LABEL, POST_HOC_A33_LABEL, publicationYearVariant, type FamilyLine } from "./explore.ts";
import { P8_P9_RECORDED, pinnedStage3Files, type RecordedFile } from "./recorded.ts";
import { PREDICTIONS } from "./stage3-text.ts";

export const CONFIG_REL = "research/v2/config-v2.json";
export const PROTOCOL_REL = "research/v2/PROTOCOL.md";
/** The protocol section that must exist before Stage 3's code or the freeze runs. */
export const A36_HEADING = "## 16. Amendment on Stage 3's details";
/** What Stage 3 loads, followed from these two files (A36 (h)). */
export const STAGE3_ENTRIES = ["scripts/v2/launch.ts", "scripts/v2/stage3.ts"] as const;
const LOCKFILE = "package-lock.json";

const sha256 = (x: string | Buffer) => createHash("sha256").update(x).digest("hex");

// ---------------------------------------------------------------------------
// The code's identity
// ---------------------------------------------------------------------------

/**
 * The project files the entries load when they run, repo-relative and sorted:
 * imports, re-exports, side-effect imports and dynamic imports of a literal
 * path, followed from file to file. A type-only import is erased and loads
 * nothing; node's and packages' modules are not the project's. Throws on a file
 * that is missing or loads something this scan cannot follow (a computed import
 * outside the launcher, or require).
 */
export function runtimeFiles(entries: readonly string[], root: string): string[] {
  const seen = new Set<string>();
  const todo = entries.map((e) => path.join(root, e));
  const rel = (abs: string) => path.relative(root, abs).split(path.sep).join("/");
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    if (!existsSync(file)) throw new Error(`stage 3: ${rel(file)} is imported but does not exist`);
    if (!/\.(?:ts|json)$/.test(file)) throw new Error(`stage 3: ${rel(file)} is loaded, and the scan reads only .ts and .json files`);
    seen.add(file);
    if (file.endsWith(".json")) continue;
    // Without its comment lines, which may name an import.
    const src = readFileSync(file, "utf8").replace(/^[ \t]*(?:\/\/|\*|\/\*).*$/gm, "");
    // A statement starts a line or follows a semicolon.
    const statics = [...src.matchAll(/(?:^|;)[ \t]*(?:import|export)\b(?![ \t]+type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    const sideEffects = [...src.matchAll(/(?:^|;)[ \t]*import\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    const dynamics = [...src.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
    // The launcher imports the step's script, an entry here, by a computed path.
    const computed = rel(file) === "scripts/v2/launch.ts" ? 1 : 0;
    const calls = src.match(/\bimport\s*\(/g)?.length ?? 0;
    if (calls !== dynamics.length + computed) throw new Error(`stage 3: ${rel(file)} imports a computed path`);
    // Written with [R] and [M] so that this line does not match itself.
    if (/\b(?:[r]equire\s*\(|create[R]equire\b|getBuiltin[M]odule\b)/.test(src)) throw new Error(`stage 3: ${rel(file)} loads through require`);
    for (const s of [...statics, ...sideEffects, ...dynamics]) if (s.startsWith(".")) todo.push(path.resolve(path.dirname(file), s));
  }
  return [...seen].map(rel).sort();
}

/** SHA-256 of every file Stage 3 loads and of package-lock.json. */
export function codeHashes(root: string): Record<string, string> {
  return Object.fromEntries([...runtimeFiles(STAGE3_ENTRIES, root), LOCKFILE].sort().map((f) => [f, sha256(readFileSync(path.join(root, f)))]));
}

// ---------------------------------------------------------------------------
// The config
// ---------------------------------------------------------------------------

export type FrozenEntry = {
  entry: number;
  specHash: string;
  spec: TrialSpec;
  /** How it came onto the short list, and the label its results carry. */
  label: string;
  selection: { basis: string; p: number; level: number; source: string };
  exploration: { gridFile: string; metrics: TrialMetrics; slope: { month: Month; b: number }; deflation: { trials: number; sharpeVariance: number } };
  stage3: {
    /** The set whose p enters Holm, and the sets scored beside it. */
    decides: "held-out" | "pre-1964";
    reported: "broad"[];
    /** 2: enters with min(1, 2p); 1: with its raw p. */
    multiplier: 1 | 2;
    /** Whether the same-sign rule decides (A33 (c)); reported only for entry 2. */
    sameSignDecides: boolean;
  };
  /** A17's publication-year variant (A33 (g)), reported only. */
  variant: { specHash: string; spec: TrialSpec; metrics: TrialMetrics; memberMonths: number; deflation: { trials: number; sharpeVariance: number } } | null;
};

export type FrozenConfig = {
  about: string;
  frozenAt: string;
  /** The commit that holds the code and records frozen here. */
  commit: string;
  code: Record<string, string>;
  protocol: { file: string; bytes: number; sha256: string };
  rawFiles: RecordedFile[];
  holm: { level: number; m: number; bars: number[] };
  entries: FrozenEntry[];
  removed: { entry: number; specHash: string; by: string; on: string; answer: string }[];
  combinedBook: { label: string; specs: { specHash: string; spec: TrialSpec; exploration: TrialMetrics }[] };
  predictions: typeof PREDICTIONS;
};

export const CONFIG_ABOUT =
  "Signals v2, frozen (research/v2/PROTOCOL.md, step 8 of A33's order; A36 (h)): the short list the owner reviewed, how Stage 3 scores each entry, the raw files it reads and the code it runs. Exploration figures are in-sample. Stage 3 rebuilds this file from the committed records and refuses on any difference.";

const readJson = <T>(root: string, rel: string): T => JSON.parse(readFileSync(path.join(root, rel), "utf8")) as T;

/** The latest line of a family in families.jsonl. */
function latestLine(lines: readonly FamilyLine[], family: string): FamilyLine {
  const l = lines.filter((x) => x.family === family).pop();
  if (!l) throw new Error(`config: families.jsonl has no line for family ${family}`);
  return l;
}

function deflationOf(lines: readonly FamilyLine[], family: string): { trials: number; sharpeVariance: number } {
  const d = latestLine(lines, family).deflation;
  if (d.sharpeVariance === null) throw new Error(`config: family ${family}'s latest line has no Sharpe variance`);
  return { trials: d.trials, sharpeVariance: d.sharpeVariance };
}

/** The ledger's latest result for a spec hash. */
function resultOf(ledger: readonly Trial[], hash: string): Trial & { metrics: TrialMetrics } {
  const t = ledger.filter((x) => x.specHash === hash && x.metrics).pop();
  if (!t) throw new Error(`config: the ledger has no result for ${hash.slice(0, 12)}`);
  return t as Trial & { metrics: TrialMetrics };
}

type StepDown = { stepDown: { level: number }; shortlistWithA21: { specHash: string; basis: string; pAdjusted: number | null }[] };
type Calibration = { result: { rule: { familyP: number; level: number; holds: boolean; entries: number[] } } };
type Diagnostics = { entries: { entry: number; specHash: string; explorationSlope: { month: Month; b: number | null } }[] };

/** Entry 2's label: A28 asks for its last part in every report of F's entry, and A34 (a) says what became of it (A36 (j)). */
export const ENTRY_2_LABEL = `${POST_HOC_A24_LABEL}; provisional (A28) until its Stage 2 calibration, which kept it: binding since A34`;

/** Why an entry is on the list (A21's calibrated step-down, or its family's calibrated test), from the committed records. */
function selectionOf(root: string, e: A33Entry): { label: string; selection: FrozenEntry["selection"] } {
  if (e.family === "A") {
    const rel = "research/v2/stepdown-2.json";
    const s = readJson<StepDown>(root, rel);
    const row = s.shortlistWithA21.find((r) => r.specHash === e.specHash);
    if (!row || row.basis !== A21_MARK || row.pAdjusted === null || !(row.pAdjusted <= s.stepDown.level)) throw new Error(`config: ${rel} does not admit entry ${e.entry}`);
    return { label: `${A21_MARK}; ${POST_HOC_A33_LABEL}`, selection: { basis: "A21's calibrated step-down over family A (adjusted p)", p: row.pAdjusted, level: s.stepDown.level, source: rel } };
  }
  const rel = `research/v2/${e.family.toLowerCase()}-calibration.json`;
  const { rule } = readJson<Calibration>(root, rel).result;
  if (!rule.holds || !rule.entries.includes(e.entry)) throw new Error(`config: ${rel} does not keep entry ${e.entry}`);
  return { label: e.family === "F" ? ENTRY_2_LABEL : POST_HOC_A33_LABEL, selection: { basis: `family ${e.family}'s reality check at its calibrated level (family p)`, p: rule.familyP, level: rule.level, source: rel } };
}

/** The config from the committed records in the working tree (the callers check that the tree is HEAD's). */
export function buildConfig(root: string, o: { frozenAt: string; commit: string }): FrozenConfig {
  const ledger = parseLedger(readFileSync(path.join(root, "research/v2/trials.jsonl"), "utf8"));
  const lines = parseFamilyLines(readFileSync(path.join(root, "research/v2/families.jsonl"), "utf8"));
  const diagnostics = readJson<Diagnostics>(root, "research/v2/a33-diagnostics.json");
  const pins = readJson<Parameters<typeof pinnedStage3Files>[0]>(root, "research/v2/a24-pins.json");
  const protocol = readFileSync(path.join(root, PROTOCOL_REL));
  const entries = A33_ENTRIES.filter((e) => A34_KEPT.includes(e.entry)).map((e): FrozenEntry => {
    const t = resultOf(ledger, e.specHash);
    const d = diagnostics.entries.find((x) => x.entry === e.entry && x.specHash === e.specHash);
    if (!d || d.explorationSlope.b === null) throw new Error(`config: a33-diagnostics.json has no exploration slope for entry ${e.entry}`);
    const directional = e.event === "directional";
    const variantSpec = e.panel === "P9" ? publicationYearVariant(t.spec) : null;
    const v = variantSpec && resultOf(ledger, specHash(variantSpec));
    return {
      entry: e.entry,
      specHash: t.specHash,
      spec: t.spec,
      ...selectionOf(root, e),
      exploration: { gridFile: t.gridFile!, metrics: t.metrics, slope: { month: d.explorationSlope.month, b: d.explorationSlope.b }, deflation: deflationOf(lines, e.family) },
      stage3: { decides: directional ? "pre-1964" : "held-out", reported: directional ? ["broad"] : [], multiplier: directional ? 1 : 2, sameSignDecides: e.family !== "F" },
      variant: v && { specHash: v.specHash, spec: v.spec, metrics: v.metrics, memberMonths: v.metrics.nForecasts, deflation: deflationOf(lines, v.spec.family) },
    };
  });
  const m = entries.length;
  return {
    about: CONFIG_ABOUT,
    frozenAt: o.frozenAt,
    commit: o.commit,
    code: codeHashes(root),
    protocol: { file: PROTOCOL_REL, bytes: protocol.length, sha256: sha256(protocol) },
    rawFiles: [...P8_P9_RECORDED, ...pinnedStage3Files(pins)],
    holm: { level: HOLM_ALPHA, m, bars: entries.map((_, k) => HOLM_ALPHA / (m - k)) },
    entries,
    removed: A33_ENTRIES.filter((e) => !A34_KEPT.includes(e.entry)).map((e) => ({ entry: e.entry, specHash: e.specHash, by: "the owner, at the section 6 review (A34 (a))", on: "2026-12-25 (UTC)", answer: "yes, remove entry 4 and keep going" })),
    combinedBook: { label: POST_HOC_A33_LABEL, specs: combinedSpecs().map((spec) => ({ specHash: specHash(spec), spec, exploration: resultOf(ledger, specHash(spec)).metrics })) },
    predictions: PREDICTIONS,
  };
}

/** The file's text. */
export const configText = (c: FrozenConfig): string => `${JSON.stringify(c, null, 1)}\n`;

/**
 * Why the committed records and code are not what the config froze (empty when
 * they are). The protocol may have grown since: its first `bytes` bytes must
 * still hash as frozen.
 */
export function configProblems(frozen: FrozenConfig, root: string): string[] {
  let now: FrozenConfig;
  try {
    now = buildConfig(root, { frozenAt: frozen.frozenAt, commit: frozen.commit });
  } catch (error) {
    return [`the config cannot be rebuilt from the records: ${error instanceof Error ? error.message : String(error)}`];
  }
  const out: string[] = [];
  const text = readFileSync(path.join(root, PROTOCOL_REL));
  const p = frozen.protocol;
  if (p?.file !== PROTOCOL_REL || !Number.isInteger(p.bytes) || p.bytes > text.length || sha256(text.subarray(0, p.bytes)) !== p.sha256) out.push(`${PROTOCOL_REL} no longer begins with the text frozen in ${CONFIG_REL}`);
  now.protocol = p;
  const was = frozen.code ?? {};
  const changed = [...new Set([...Object.keys(was), ...Object.keys(now.code)])].sort().filter((f) => was[f] !== now.code[f]);
  if (changed.length) out.push(`Stage 3's code is not the frozen code: ${changed.slice(0, 6).join(", ")}${changed.length > 6 ? `, ... (${changed.length} files)` : ""}`);
  now.code = was;
  const keys = [...new Set([...Object.keys(frozen), ...Object.keys(now)])] as (keyof FrozenConfig)[];
  for (const k of keys) if (canonicalJson(frozen[k] ?? null) !== canonicalJson(now[k] ?? null)) out.push(`${CONFIG_REL}: "${k}" is not what the committed records give`);
  return out;
}
