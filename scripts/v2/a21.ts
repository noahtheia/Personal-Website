// What amendments A21 and A23 (research/v2/PROTOCOL.md section 10) fix, shared
// by the step-down (scripts/v2/stepdown.ts) and its null-size calibration
// (scripts/v2/stepdown-calibrate.ts): the family line A21 names, the
// calibration's settings, the critical-level rule, and the checks that stop
// either computation from running twice or out of order. Pure apart from
// reading files it is given.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "../../lib/v2/lab/ledger.ts";
import { ROOT } from "../macro-common.ts";
import { CODE_PATHS, parseFamilyLines, realGit, RULE_FILES, type FamilyLine, type Git } from "./explore.ts";

/** The families A21 covers: family A only. */
export const A21_FAMILIES: readonly string[] = ["A"];
/** The marker an entry admitted only by A21 carries. */
export const A21_MARK = "post hoc (A21)";
/** The family line A21 names: family A's grid-2 line in research/v2/families.jsonl. */
export const A21_GRID = "research/v2/grid-2.json";
export const A21_FAMILY_LINE = { family: "A", sha256: "e1eeab6af03c7f0370aca8461f127bf0fb20f92ebe39ad7094027398c9e900da", trials: 110, draws: 683, G: 70, stride: 1 } as const;
export const STEPDOWN_LEDGER = path.join(ROOT, "research", "v2", "stepdown.jsonl");
/** The infix of a staged (not yet moved into place) report: stepdown-2.json.tmp-<pid>. */
export const STAGED = ".tmp-";
export const CALIBRATION_FILE = path.join(ROOT, "research", "v2", "stepdown-calibration.json");

/** The calibration's settings (A23). */
export const CALIBRATION = {
  family: "A",
  replicates: 400,
  firstSeed: 1,
  stride: 1,
  alpha: 0.1,
  garch: { omega: 0.05, alpha: 0.05, beta: 0.9 },
  tDf: 5,
  minCommonMonths: 36,
  maxLoading2: 0.9,
} as const;

/** The report for grid-N.json: research/v2/stepdown-N.json (stepdown-<name>.json otherwise). */
export function stepdownFileFor(gridRel: string, root: string = ROOT): string {
  const base = path.basename(gridRel, ".json");
  const n = /^grid-(\d+)$/.exec(base);
  return path.join(root, "research", "v2", n ? `stepdown-${n[1]}.json` : `stepdown-${base}.json`);
}

/** The family's latest families.jsonl line and the SHA-256 of its raw text; throws unless it is from gridFile. */
export function latestFamilyLine(familiesFile: string, family: string, gridFile: string): { line: FamilyLine; hash: string } {
  const text = readFileSync(familiesFile, "utf8");
  const parsed = parseFamilyLines(text);
  const raw = text === "" ? [] : text.slice(0, -1).split("\n");
  let idx = -1;
  parsed.forEach((l, i) => {
    if (l.family === family) idx = i;
  });
  if (idx < 0) throw new Error(`stepdown: ${path.basename(familiesFile)} has no line for family ${family}`);
  const line = parsed[idx];
  if (line.gridFile !== gridFile) throw new Error(`stepdown: family ${family}'s latest line is from ${line.gridFile}, not ${gridFile}`);
  return { line, hash: sha256(raw[idx]) };
}

/** Problems with a family line as the one A21 names (empty when it is that line). */
export function familyLineProblems(fam: FamilyLine, hash: string): string[] {
  const w = A21_FAMILY_LINE;
  const r = fam.realityCheck;
  return [
    fam.family !== w.family && `family ${fam.family}, not ${w.family}`,
    fam.gridFile !== A21_GRID && `grid ${fam.gridFile}, not ${A21_GRID}`,
    hash !== w.sha256 && `SHA-256 ${hash.slice(0, 12)}…, not ${w.sha256.slice(0, 12)}…`,
    fam.trials.length !== w.trials && `${fam.trials.length} trials, not ${w.trials}`,
    r.draws !== w.draws && `${r.draws} draws, not ${w.draws}`,
    r.G !== w.G && `G ${r.G}, not ${w.G}`,
    r.stride !== w.stride && `stride ${r.stride}, not ${w.stride}`,
  ].filter(Boolean) as string[];
}

/**
 * α* (A23): with k = floor(alpha · (R + 1)) (40 for 400 replicates), the
 * smaller of alpha and the k-th smallest replicate family p, stepping down past
 * ties so that at most k replicates are at or below it; 0 when none qualifies
 * (A21 then admits nothing). A replicate with no studentised p counts as not
 * rejecting. Under the null model the real family p is at or below α* with
 * probability at most k / (R + 1) (an exact Monte Carlo test).
 */
export function calibratedLevel(familyPs: readonly (number | null)[], alpha: number = CALIBRATION.alpha): { level: number; k: number; rejectingAtNominal: number; rejectingAtLevel: number } {
  const ps = familyPs.filter((p): p is number => p !== null && Number.isFinite(p)).sort((a, b) => a - b);
  const R = familyPs.length;
  const k = Math.floor(alpha * (R + 1) + 1e-9);
  const count = (a: number) => ps.filter((p) => p <= a).length;
  let level = alpha;
  if (k < 1) level = 0;
  else if (ps.length >= k) {
    let c = ps[k - 1];
    while (c > 0 && count(c) > k) {
      const lower = ps.filter((p) => p < c);
      c = lower.length ? lower[lower.length - 1] : 0;
    }
    level = Math.min(alpha, c);
  }
  return { level, k, rejectingAtNominal: count(alpha), rejectingAtLevel: level > 0 ? count(level) : 0 };
}

/** Mean and sd of Beta(k, R + 1 − k): the size at α* conditional on the replicates drawn, when the test is oversized at alpha. */
export function conditionalSize(k: number, R: number): { mean: number; sd: number } {
  const a = k;
  const b = R + 1 - k;
  return { mean: a / (a + b), sd: Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1))) };
}

/** Whether a GARCH(1,1) with Student-t(df) innovations of unit variance has a finite fourth moment: (α + β)² + (κ − 1) α² < 1, κ = 3(df − 2)/(df − 4). */
export function finiteFourthMoment(g: { alpha: number; beta: number }, df: number): boolean {
  if (!(df > 4)) return false;
  const kappa = (3 * (df - 2)) / (df - 4);
  return (g.alpha + g.beta) ** 2 + (kappa - 1) * g.alpha ** 2 < 1;
}

/** What either A21 computation must find before it runs: no step-down result anywhere (working tree, HEAD or a staged copy). */
export function stepDownDone(o: { stepdownLines: number; outFile: string; outFileCommitted: boolean }): string[] {
  const dir = path.dirname(o.outFile);
  const staged = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(`${path.basename(o.outFile)}${STAGED}`)) : [];
  return [
    o.stepdownLines > 0 && `${path.basename(STEPDOWN_LEDGER)} holds an A21 line`,
    existsSync(o.outFile) && `${path.basename(o.outFile)} exists`,
    o.outFileCommitted && `${path.basename(o.outFile)} is committed`,
    ...staged.map((f) => `a staged report ${f} exists (a computation was started)`),
  ].filter(Boolean) as string[];
}

export type CalibrationFile = {
  config: typeof CALIBRATION;
  familyLine: string;
  trialIds: string[];
  manifest: { key: string; sha256: string }[];
  git: { head: string | null; clean: boolean };
  protocolSha256: string;
  result: { level: number; draws: number };
  replicates: { seed: number; familyP: number | null; draws: number }[];
};

/**
 * Problems with a calibration as the one A23 requires for this family line
 * (empty when it is): computed by stepdown-calibrate.ts with A23's settings,
 * on the line's trials and raw files, every replicate with the line's draws,
 * its level the rule's, from a clean tree whose protocol is the current one
 * and whose rules and code have not changed since (changedSince lists the
 * rule and code files that differ between the calibration's commit and HEAD).
 */
export function calibrationProblems(cal: CalibrationFile, fam: FamilyLine, hash: string, now: { protocolSha256: string; changedSince: (head: string) => string[] }): string[] {
  const out: string[] = [];
  if (JSON.stringify(cal.config) !== JSON.stringify(CALIBRATION)) out.push("its settings are not A23's");
  if (cal.familyLine !== hash) out.push("it was computed for another family line");
  if (JSON.stringify(cal.trialIds) !== JSON.stringify(fam.trials)) out.push("its trials are not the family line's");
  if (JSON.stringify(cal.manifest) !== JSON.stringify(fam.manifest)) out.push("its raw-file versions are not the family line's");
  const R = CALIBRATION.replicates;
  const seeds = cal.replicates?.map((r) => r.seed) ?? [];
  if (seeds.length !== R || seeds.some((s, i) => s !== CALIBRATION.firstSeed + i)) out.push(`its replicates are not seeds ${CALIBRATION.firstSeed}..${CALIBRATION.firstSeed + R - 1}`);
  if ((cal.replicates ?? []).some((r) => r.draws !== fam.realityCheck.draws) || cal.result?.draws !== fam.realityCheck.draws) out.push(`a replicate does not have the family line's ${fam.realityCheck.draws} draws`);
  if (cal.replicates?.length && calibratedLevel(cal.replicates.map((r) => r.familyP)).level !== cal.result?.level) out.push("its level is not the rule's level for its replicates");
  if (!cal.git?.clean || !cal.git?.head) out.push("it was not computed from a clean committed tree");
  if (cal.protocolSha256 !== now.protocolSha256) out.push("the protocol has changed since it was computed");
  if (cal.git?.head) {
    const changed = now.changedSince(cal.git.head);
    if (changed.length) out.push(`rules or code changed since it was computed: ${changed.slice(0, 6).join(", ")}`);
  }
  return out;
}

/** The paths whose change between the calibration's commit and HEAD makes the calibration stale. */
export const CALIBRATION_BOUND_PATHS: readonly string[] = [...RULE_FILES, ...CODE_PATHS, "research/v2/trials.jsonl", "research/v2/families.jsonl", A21_GRID];

/** Files under CALIBRATION_BOUND_PATHS that differ between `head` and HEAD (git diff --name-only). */
export function changedSince(head: string, git: Git = realGit): string[] {
  if (!/^[0-9a-f]{7,40}$/.test(head)) return [`not a commit: ${head}`];
  return git(["diff", "--name-only", head, "HEAD", "--", ...CALIBRATION_BOUND_PATHS])
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}
