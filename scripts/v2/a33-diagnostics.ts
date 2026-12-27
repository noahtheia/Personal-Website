// The two diagnostics on exploration data of amendment A33 (e)
// (research/v2/PROTOCOL.md section 13): the P8 audit and the five short-list
// entries' book returns. Exploratory and post hoc (A33). The lead runs them
// once, from a committed tree, after A33's commit and before the owner's
// section 6 review:
//
//   npm run v2:a33-diagnostics:check   re-score only (writes nothing)
//   npm run v2:a33-diagnostics         the diagnostics (writes research/v2/a33-diagnostics.json once)
//
// npm runs this file through scripts/v2/launch.ts, which reads HEAD before node
// loads this file's code (--check passes through); a real run started without
// it refuses, and --check reports that as a refusal.
//
// --check is the preflight on real data: it re-scores every trial below
// against its ledger line and prints, per trial, pass or fail and the largest
// relative difference, and on a failure the recorded and recomputed values.
// It computes none of the diagnostics and writes nothing. Its re-score is the
// diagnostics' own, so a failure is A33 (e)'s mismatch: Stage 2 stops until
// an amendment records it, and it exits with status 1. It then prints every
// refusal a real run would meet now (step 1 below, the launch's, the tree's
// change while its panels loaded, and the manifest's), without enforcing them; when it
// prints one it exits with status 2 (a no-go, though nothing failed), and
// otherwise 0.
//
// The run:
//   1. refuses unless research/v2/a33-diagnostics.json neither exists nor is
//      committed nor is in git history, and no earlier computation left a file
//      (a staged copy of the record, or anything in the cache directory, which
//      only this step writes): it is written once, and a second computation
//      refuses, even after the record is removed, committed or not. It refuses
//      once a later step of A33's order has run or started (B's or F's
//      calibration, family I's grid, family H's: a record of it in the working
//      tree or in git history, its working directory beside the cache, or its
//      family's trials or line; a33-order.ts). It also refuses unless the rules
//      (RULE_FILES, and the A24 pins P13 is built from, A25 R4), trials.jsonl
//      and families.jsonl are committed and unchanged, the lab's code
//      (CODE_PATHS) is committed, the protocol has section 13 (A33), and the
//      cache directory it writes to is git-ignored (owner's answer 4). The
//      commit state it checks here and the protocol's SHA-256, both taken
//      before any panel is read, once node has loaded this file's code, are
//      the run's start, which the record names. So that the start is the code
//      it loaded, it also refuses unless scripts/v2/launch.ts started it and
//      found that same commit, with nothing under lib, scripts or research/v2
//      changed or untracked, before node loaded the code (launchProblems in
//      a33-order.ts; not seen: a change made and undone while node loads it,
//      a fraction of a second);
//   2. loads P8, P9 and P13 from the cache in explore mode only
//      (loadExplorePanels; P13 from the bytes pinned in research/v2/a24-pins.json);
//      then, writing nothing, refuses unless HEAD, the rules, the code and the
//      protocol are still the start's ("the tree changed while the panels
//      loaded": HEAD must not move at all, even by an unrelated commit), unless
//      step 1's refusals still pass, and unless every raw file version the
//      panels read is in the committed manifest with the terms the code states
//      (A11, as explore.ts and stepdown.ts refuse), and is the version each
//      trial's family line recorded (A33 (e) re-scores the trials on the data
//      they were run on, as stepdown.ts refused before re-scoring; --check
//      refuses too);
//   3. re-scores the trials: the five entries, by full specHash, and every P8
//      trial in the ledger (entry 3 and nine others, A20). Each must carry its
//      panel's quarantine digest and reproduce every metric its ledger line
//      records except dsr (sameNumber, 10⁻¹⁰; nForecasts and months exactly).
//      On any mismatch nothing is written: it lists the mismatches and exits
//      non-zero (A33 (e): Stage 2 then stops until an amendment records it);
//   4. rebuilds each book exactly as evaluateTrial builds it (the same
//      forecast() call and tiltBook options), with keepWeights, and proves it
//      is the book and the forecast evaluateTrial scored (every BookStats and
//      ForecastMetrics field, sameNumber) before using it;
//   5. for every trial: the month of the book's largest absolute gross return
//      in its statistics range (the earliest on a tie) and that return; the
//      member with the largest |Ŵ_i(t − 1)·x_i(t)| (the earliest in member
//      order on a tie), its held weight and, on P8, its Pink Sheet series
//      (P8_MEMBERS); the annualised net Sharpe with that month left out of the
//      sample (BookStats.netSharpe's formula, which must first reproduce the
//      book's net Sharpe over the whole range); and whether Σ_i Ŵ_i(t − 1)·x_i(t)
//      reproduces g(t) at every return month. For the five entries, also the
//      monthly series, the exploration slope (Forecast.b at the last month of
//      the exploration calendar, A33 (c)), S, C and C/S over the forecasts
//      evaluateForecast scores (once climBrier − brier = 2C − S is proved), and
//      the correlations of their net returns over common months;
//   6. writes the books' monthly gross and net returns and turnover, and each
//      largest month's member excess return and contribution, to the
//      git-ignored cache (.cache/v2/a33; owner's answer 4: v2 publishes only
//      statistics of its books, R5), then research/v2/a33-diagnostics.json
//      with their SHA-256 and the ledger's trial count (section 4), each
//      through a temporary file and a hard link, which never replaces a file
//      that exists, only after every check and computation has succeeded and
//      only if HEAD, the rules, the code and the protocol are still as step 1
//      found them (the record's git and protocolSha256 are step 1's). It
//      appends nothing to trials.jsonl or families.jsonl, runs no new trial and
//      changes no holdout. Numbers are written at full precision.

import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bookSeries, fieldMismatches, forecastSC, grossIdentity, largestAbs, pearsonByMonth, sharpeOver, statsBounds, topContributor, type SeriesRow } from "../../lib/v2/lab/diagnostics.ts";
import { forecast, type Forecast } from "../../lib/v2/lab/forecast.ts";
import { COMBINED_FAMILY, readTrials, sha256, type Trial, type TrialInput, type TrialMetrics } from "../../lib/v2/lab/ledger.ts";
import { evaluateForecast } from "../../lib/v2/lab/metrics.ts";
import { tiltBook, type BookResult } from "../../lib/v2/lab/portfolio.ts";
import { assertExplorePanel, checkHoldoutRecord, loadExplorePanels, manifestHashes, staleTerms, staleTermsAdvice, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { P8_MEMBERS } from "../../lib/v2/panels/commodities.ts";
import type { EventKind, Month, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import {
  A24_PINS_REL,
  CODE_PATHS,
  commitState,
  committedText,
  evaluateTrial,
  FAMILIES,
  fileSha,
  finiteOrNull,
  forecastSpecOf,
  LEDGER,
  ledgerMetrics,
  panelState,
  parseFamilyLines,
  POST_HOC_A33_LABEL,
  realGit,
  RULE_FILES,
  sameNumber,
  uncommittedSources,
  type CommitState,
  type FamilyLine,
  type Git,
  type PanelState,
  type TrialEval,
} from "./explore.ts";
import { cacheIgnored, historyProblem, launchProblems, laterStepProblems } from "./a33-order.ts";
import { MANIFEST_FILE, V2_CACHE } from "./fetch-common.ts";
// A type only, erased when this file is loaded: launch.ts imports this file, never the reverse.
import type { Launch } from "./launch.ts";

// A33's label is the constant in explore.ts, beside POST_HOC_A24_LABEL (section 13).
export { POST_HOC_A33_LABEL };
// Whether git ignores the cache directory: one function for every step's working directory (a33-order.ts).
export { cacheIgnored };

export type A33Entry = { entry: number; specHash: string; family: string; panel: PanelId; signal: string; event: EventKind; h: number; gap: number };

/** A33's five short-list entries (section 13), by full specHash, in the protocol's order. */
export const A33_ENTRIES: readonly A33Entry[] = [
  { entry: 1, specHash: "7495a0e05e7cba705e68fb803153e9c777284e42af61619d1a4e1b30e5581565", family: "A", panel: "P9", signal: "mom_1_12", event: "relative", h: 3, gap: 0 },
  { entry: 2, specHash: "37b330f3a0e3b363170aea1261726effa75ca8c0f3c5b7eeb6444a3a03928c16", family: "F", panel: "P13", signal: "carry", event: "relative", h: 3, gap: 3 },
  { entry: 3, specHash: "688ed03bc82029cabff96aefd00f0c3d849e0e37f8b6ee1ef86dc62e174cce10", family: "A", panel: "P8", signal: "rev_12_60", event: "relative", h: 3, gap: 1 },
  { entry: 4, specHash: "8383b86cd46dca26d9a1f6d9c7e644905ede832234c84726f47694a168beac9b", family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 3, gap: 0 },
  { entry: 5, specHash: "87e3580bad64b00ddfa2912e48b5036de39a409b40ec2b0094099dfa66aacfad", family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 1, gap: 0 },
];
/** The P8 audit covers every P8 trial in the ledger: entry 3 and the nine others (A33 (e), A20). */
export const A33_AUDIT_PANEL: PanelId = "P8";
export const A33_AUDIT_TRIALS = 10;
/** The panels the diagnostics read (F on grid 3's explore-mode P13). */
export const A33_PANELS: readonly PanelId[] = ["P8", "P9", "P13"];
export const A33_FILE = path.join(ROOT, "research", "v2", "a33-diagnostics.json");
/** The git-ignored cache directory of the books' series (under the panels' cache root). */
export const A33_CACHE = path.join(V2_CACHE, "a33");
/** The heading of the protocol section that adopts A33. */
export const A33_HEADING = "## 13. Amendment before Stage 2";
/** The metrics compared with the ledger: every one its line records except dsr, which depends on the family's earlier trials (A33 (e)). */
export const COMPARED_METRICS = ["bss", "logSkill", "ic", "brier", "climBrier", "rel", "res", "unc", "nForecasts", "months", "grossSharpe", "netSharpe", "turnover", "nwT", "bhNetSharpe"] as const;

const MANIFEST_REL = repoRel(ROOT, MANIFEST_FILE);

function repoRel(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join("/");
}

/** The ledger's trials, counted as explore.ts counts them (the latest result line per specHash), in all and by family, and how many of them A33 (e) re-scores and reports. */
export type TrialCounts = { total: number; byFamily: Record<string, number>; reported: number };

export function trialCounts(ledger: readonly Trial[], reported: number): TrialCounts {
  const latest = new Map<string, Trial>();
  for (const t of ledger) if (t.metrics) latest.set(t.specHash, t);
  const byFamily: Record<string, number> = {};
  for (const t of [...latest.values()].sort((a, b) => (a.spec.family < b.spec.family ? -1 : a.spec.family > b.spec.family ? 1 : 0))) byFamily[t.spec.family] = (byFamily[t.spec.family] ?? 0) + 1;
  return { total: latest.size, byFamily, reported };
}

/** The record's about text after its first sentence, which a33About adds with the trial count. */
export const A33_ABOUT =
  "Computed once, in explore mode only (loadExplorePanels), from a committed tree, after A33's commit and before the owner's section 6 review; they inform only the owner's keep-or-remove decision in that review and change no rule, level, set or entry in A33. " +
  "Every trial reported was first re-scored on these panels, from the raw file versions its family's latest line in families.jsonl recorded, and reproduced every metric its ledger line records except dsr (sameNumber, 1e-10; nForecasts and months exactly); nothing was appended to trials.jsonl or families.jsonl, no trial was run and no holdout changed. " +
  "The P8 audit gives, for each P8 trial in the ledger (entry 3 and nine others, A20), the month of its book's largest absolute gross return in the statistics range (the earliest on a tie) and that return, the member with the largest |W_i(t - 1)·x_i(t)| (W the held weight after the trade at the end of t - 1; the earliest member on a tie) with its held weight and Pink Sheet series (P8_MEMBERS), the book's annualised net Sharpe with that month left out of the sample (not set to 0), and whether the sum over members of W_i(t - 1)·x_i(t) reproduces the gross return at every return month. " +
  "For the five short-list entries (F on grid 3's explore-mode P13) it gives the same largest month; the exploration slope, Forecast.b at the last month of the exploration calendar (A33 (c)); S = mean((p - c)^2), C = mean((p - c)(y - c)) and C/S over the forecasts evaluateForecast scores, c the clipped climatology (climBrier - brier = 2C - S was checked); and the correlations of the five books' net returns over their common months. " +
  "Under owner's answer 4 v2 publishes only statistics of its books (R5): the monthly gross and net returns and turnover, and each largest month's member excess return, are kept in the git-ignored cache, and only the SHA-256 of those files is recorded here.";

/** The record's about text, labelled exploratory with the trial count (section 4: "wherever they appear, with the trial count") and post hoc (A33). */
export function a33About(c: TrialCounts): string {
  const families = Object.entries(c.byFamily)
    .map(([f, n]) => `${f} ${n}`)
    .join(", ");
  return `Amendment A33 (e) (research/v2/PROTOCOL.md section 13): two diagnostics on exploration data, ${POST_HOC_A33_LABEL}. EXPLORATORY: ${c.reported} of the ledger's ${c.total} trials (${families}) are re-scored and reported here. ${A33_ABOUT}`;
}

/** The cache files' about text: exploratory with the trial count too (section 4: "wherever they appear"), though never published. */
function cacheAbout(c: TrialCounts): string {
  return `Amendment A33 (e), ${POST_HOC_A33_LABEL}, exploratory (${c.reported} of the ledger's ${c.total} trials re-scored). Kept in the git-ignored cache under owner's answer 4 (v2 publishes only statistics of its books, R5); research/v2/a33-diagnostics.json records this file's SHA-256. Not for publication.`;
}

// ---------------------------------------------------------------------------
// The trials and their reproduction
// ---------------------------------------------------------------------------

export type A33Target = { trial: Trial; roles: string[]; entry: A33Entry | null; audit: boolean; gap: number };

/**
 * The trials the diagnostics report, from the ledger's latest result line per
 * specHash: the entries in order (each must be in the ledger with the spec
 * its description gives), then the audit panel's other trials in ledger
 * order. Throws unless the audit covers exactly auditTrials trials, the P8
 * entry among them.
 */
export function a33Targets(ledger: readonly Trial[], o: { entries?: readonly A33Entry[]; auditPanel?: PanelId; auditTrials?: number } = {}): A33Target[] {
  const entries = o.entries ?? A33_ENTRIES;
  const auditPanel = o.auditPanel ?? A33_AUDIT_PANEL;
  const auditTrials = o.auditTrials ?? A33_AUDIT_TRIALS;
  const latest = new Map<string, Trial>();
  for (const t of ledger) if (t.metrics) latest.set(t.specHash, t);
  const out: A33Target[] = [];
  const problems: string[] = [];
  for (const e of entries) {
    const t = latest.get(e.specHash);
    if (!t) {
      problems.push(`entry ${e.entry} (${e.specHash.slice(0, 12)}) has no result line in the ledger`);
      continue;
    }
    const gap = forecastSpecOf(t.spec).gap ?? 0;
    const got = { family: t.spec.family, panel: t.spec.panel, signal: t.spec.signal, event: t.spec.event, h: t.spec.h, gap };
    const want = { family: e.family, panel: e.panel, signal: e.signal, event: e.event, h: e.h, gap: e.gap };
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`entry ${e.entry} (${e.specHash.slice(0, 12)}) is ${JSON.stringify(got)} in the ledger, not ${JSON.stringify(want)}`);
    out.push({ trial: t, roles: [`entry ${e.entry}`], entry: e, audit: false, gap });
  }
  // A34 (c): family H's specs name a placeholder panel, so they are on no panel's list.
  const audited = [...latest.values()].filter((t) => t.spec.panel === auditPanel && t.spec.family !== COMBINED_FAMILY);
  if (audited.length !== auditTrials) problems.push(`the ledger has ${audited.length} ${auditPanel} trials, not the ${auditTrials} the audit covers`);
  const auditEntries = entries.filter((e) => e.panel === auditPanel);
  for (const e of auditEntries) if (!audited.some((t) => t.specHash === e.specHash)) problems.push(`entry ${e.entry} is not among the ledger's ${auditPanel} trials`);
  for (const t of audited) {
    const hit = out.find((x) => x.trial.specHash === t.specHash);
    if (hit) {
      hit.audit = true;
      hit.roles.push(`${auditPanel} audit`);
    } else out.push({ trial: t, roles: [`${auditPanel} audit`], entry: null, audit: true, gap: forecastSpecOf(t.spec).gap ?? 0 });
  }
  if (problems.length) throw new Error(`a33: the trials A33 (e) reports are not the ledger's:\n  ${problems.join("\n  ")}`);
  return out;
}

type NumericMetric = "bss" | "logSkill" | "ic" | "brier" | "climBrier" | "rel" | "res" | "unc" | "grossSharpe" | "netSharpe" | "turnover" | "nwT" | "bhNetSharpe";
const NUMERIC_METRICS: readonly NumericMetric[] = ["bss", "logSkill", "ic", "brier", "climBrier", "rel", "res", "unc", "grossSharpe", "netSharpe", "turnover", "nwT"];

/** |a − b| / max(1, |a|), the scale sameNumber tests at; 0 when both are NaN, Infinity when one is. */
export function relativeDifference(a: number, b: number): number {
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  if (Number.isNaN(a) || Number.isNaN(b)) return Infinity;
  return Math.abs(a - b) / Math.max(1, Math.abs(a));
}

/**
 * The metrics a ledger line records that a re-score does not reproduce: every
 * metric but dsr, numbers within sameNumber (the ledger stores a non-finite
 * value as null, read here as NaN), nForecasts and months exactly, and
 * bhNetSharpe present on exactly the directional trials.
 */
export function ledgerMismatches(recorded: TrialMetrics, recomputed: NonNullable<TrialInput["metrics"]>): { mismatches: string[]; maxRelDiff: number } {
  const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  const mismatches: string[] = [];
  let maxRelDiff = 0;
  const keys: NumericMetric[] = [...NUMERIC_METRICS];
  const hasBh = recorded.bhNetSharpe !== undefined;
  if (hasBh !== (recomputed.bhNetSharpe !== undefined)) {
    mismatches.push(`bhNetSharpe: ${hasBh ? "recorded but not recomputed" : "recomputed but not recorded"}`);
    maxRelDiff = Infinity;
  } else if (hasBh) keys.push("bhNetSharpe");
  for (const k of keys) {
    const a = num(recorded[k]);
    const b = num(recomputed[k]);
    maxRelDiff = Math.max(maxRelDiff, relativeDifference(a, b));
    if (!sameNumber(a, b)) mismatches.push(`${k}: recorded ${a}, recomputed ${b}`);
  }
  if (recorded.nForecasts !== recomputed.nForecasts) {
    mismatches.push(`nForecasts: recorded ${recorded.nForecasts}, recomputed ${recomputed.nForecasts}`);
    maxRelDiff = Math.max(maxRelDiff, relativeDifference(recorded.nForecasts, recomputed.nForecasts));
  }
  if (JSON.stringify(recorded.months) !== JSON.stringify(recomputed.months)) {
    mismatches.push(`months: recorded ${JSON.stringify(recorded.months)}, recomputed ${JSON.stringify(recomputed.months)}`);
    maxRelDiff = Infinity;
  }
  return { mismatches, maxRelDiff };
}

/**
 * Refusals unless the raw files each trial's panel reads are the versions its
 * family's latest line in families.jsonl recorded (A33 (e) re-scores the
 * trials on the data they were run on; stepdown.ts refused in this case before
 * re-scoring): that line must cover the trial and record each of the panel's
 * source files with the SHA-256 the panels read now. Another version is to be
 * restored, not reported as a re-score mismatch.
 */
export function familyLineRefusals(targets: readonly A33Target[], panels: Partial<Record<PanelId, ExplorePanel>>, manifest: readonly Pick<SourceHash, "key" | "sha256">[], familiesFile: string): string[] {
  const latest = new Map<string, FamilyLine>();
  for (const l of parseFamilyLines(readFileSync(familiesFile, "utf8"))) latest.set(l.family, l);
  const read = new Map(manifest.map((m) => [m.key, m.sha256]));
  const out: string[] = [];
  const checked = new Set<string>();
  for (const t of targets) {
    const { family, panel } = t.trial.spec;
    const line = latest.get(family);
    if (!line) {
      out.push(`family ${family} has no line in ${path.basename(familiesFile)} (${describe(t)})`);
      continue;
    }
    if (!line.trials.includes(t.trial.specHash)) out.push(`family ${family}'s latest line (${line.gridFile}) does not cover ${describe(t)}`);
    if (checked.has(`${family} ${panel}`)) continue;
    checked.add(`${family} ${panel}`);
    const p = panels[panel];
    if (!p) {
      out.push(`panel ${panel} is not loaded`);
      continue;
    }
    // A panel that lists no raw file cannot be checked.
    if (!p.sources.length) out.push(`${panel} lists no raw file, so its versions cannot be checked against family ${family}'s line`);
    const recorded = new Map(line.manifest.map((m) => [m.key, m.sha256]));
    for (const key of [...new Set(p.sources.map((s) => s.name))].sort()) {
      const now = read.get(key);
      const was = recorded.get(key);
      if (now === undefined) out.push(`${key} (${panel}) is not among the raw file versions read (manifestHashes)`);
      else if (was === undefined) out.push(`${key} (${panel}): family ${family}'s line (${line.gridFile}) records no version of it`);
      else if (was !== now) out.push(`${key} (${panel}) is ${now.slice(0, 12)}, family ${family}'s line (${line.gridFile}) recorded ${was.slice(0, 12)}; restore the recorded bytes (A33 (e) re-scores the trials on the data they were run on)`);
    }
  }
  return out;
}

export type ReproRow = {
  target: A33Target;
  digestMatches: boolean;
  mismatches: string[];
  maxRelDiff: number;
  ok: boolean;
};

export type Reproduction = { rows: ReproRow[]; ok: boolean; states: Map<PanelId, PanelState>; evals: Map<string, TrialEval> };

/** Re-score every target on its panel (one PanelState per panel, shared as the exploration runner shares them) and compare it with its ledger line. Computes nothing else. */
export function reproduce(panels: Partial<Record<PanelId, ExplorePanel>>, targets: readonly A33Target[]): Reproduction {
  const states = new Map<PanelId, PanelState>();
  const stateOf = (id: PanelId): PanelState => {
    let st = states.get(id);
    if (!st) {
      const p = panels[id];
      if (!p) throw new Error(`a33: panel ${id} is not loaded`);
      st = panelState(p);
      states.set(id, st);
    }
    return st;
  };
  const evals = new Map<string, TrialEval>();
  const rows: ReproRow[] = [];
  for (const target of targets) {
    const t = target.trial;
    const st = stateOf(t.spec.panel);
    if (st.panel.quarantineDigest !== t.quarantineDigest) {
      rows.push({ target, digestMatches: false, mismatches: [`quarantine digest: the ledger line's ${t.quarantineDigest.slice(0, 12)}, the panel's ${st.panel.quarantineDigest.slice(0, 12)}`], maxRelDiff: Infinity, ok: false });
      continue;
    }
    const ev = evaluateTrial(st, t.spec);
    evals.set(t.specHash, ev);
    const { mismatches, maxRelDiff } = ledgerMismatches(t.metrics!, ledgerMetrics(ev, NaN));
    rows.push({ target, digestMatches: true, mismatches, maxRelDiff, ok: mismatches.length === 0 });
  }
  return { rows, ok: rows.every((r) => r.ok), states, evals };
}

function describe(t: A33Target): string {
  const s = t.trial.spec;
  return `${t.roles.join(", ")} ${t.trial.specHash.slice(0, 12)} ${s.family} ${s.panel} ${s.signal} ${s.event} h${s.h}`;
}

/** The mismatches of a reproduction, one line each, for a refusal. */
export function mismatchLines(r: Reproduction): string[] {
  return r.rows.filter((x) => !x.ok).flatMap((x) => x.mismatches.map((m) => `${describe(x.target)}: ${m}`));
}

export type CheckOptions = {
  panels: Partial<Record<PanelId, ExplorePanel>>;
  ledgerFile: string;
  /** families.jsonl, whose lines record the raw file versions the trials were run on. */
  familiesFile: string;
  /** The manifest entries of the raw files the panels read (manifestHashes). */
  manifest: readonly Pick<SourceHash, "key" | "sha256">[];
  entries?: readonly A33Entry[];
  auditTrials?: number;
  log?: (line: string) => void;
};

/** What a failing --check means: its re-score is the diagnostics' own, so a mismatch is A33 (e)'s. */
export const CHECK_FAILED = "A33 (e): a re-score mismatch, as the diagnostics would find it; Stage 2 stops until an amendment records it, with the values above";

/**
 * --check: refuse unless the raw files are the versions the family lines
 * recorded, then re-score every trial and print, per trial, pass or fail and
 * the largest relative difference; on a failure also each mismatch with its
 * recorded and recomputed values, and what it means (A33 (e)). Computes none of
 * the diagnostics and writes nothing.
 */
export function checkA33(o: CheckOptions): { ok: boolean; rows: ReproRow[] } {
  const log = o.log ?? (() => {});
  const targets = a33Targets(readTrials(o.ledgerFile), { entries: o.entries, auditTrials: o.auditTrials });
  const versions = familyLineRefusals(targets, o.panels, o.manifest, o.familiesFile);
  if (versions.length) throw refusing(versions);
  const r = reproduce(o.panels, targets);
  for (const x of r.rows) {
    const why = x.ok ? "" : ` (${x.digestMatches ? x.mismatches.map((m) => m.split(":")[0]).join(", ") : "quarantine digest differs"})`;
    log(`${x.ok ? "PASS" : "FAIL"} ${describe(x.target)}: largest relative difference ${x.maxRelDiff}${why}`);
  }
  if (!r.ok) {
    log("the mismatches (as the ledger line records each metric, and as it is recomputed now):");
    for (const l of mismatchLines(r)) log(`  ${l}`);
  }
  log(`${r.rows.filter((x) => x.ok).length} of ${r.rows.length} trials reproduce their ledger lines (sameNumber, 1e-10); nothing was written`);
  if (!r.ok) log(CHECK_FAILED);
  return { ok: r.ok, rows: r.rows };
}

// ---------------------------------------------------------------------------
// The rebuilt book and the diagnostics
// ---------------------------------------------------------------------------

/**
 * The trial's forecast and book rebuilt exactly as evaluateTrial builds them
 * (its scores; forecast() with the trial's settings and the panel's calendar;
 * tiltBook centred on the climatology, A5, with the trial's gap, the panel's
 * publication gap as the scale lag, A27, the spec's cost and the panel's
 * range), with keepWeights. Throws unless they are the forecast and book
 * evaluateTrial scored, field by field.
 */
export function rebuild(st: PanelState, ev: TrialEval): { fc: Forecast; book: BookResult } {
  const fc = forecast(ev.scores, st.excess, ev.fspec, st.panel.months);
  const fm = fieldMismatches(evaluateForecast(fc, { from: st.from }), ev.forecast, sameNumber);
  if (fm.length) throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: the rebuilt forecast is not the one evaluateTrial scored (${fm.join(", ")})`);
  const opts = { event: ev.spec.event, h: ev.spec.h, gap: ev.fspec.gap ?? 0, scaleLag: st.panel.publicationGap ?? 0, costBp: ev.spec.costsBp, range: st.range, months: st.panel.months, keepWeights: true };
  const book = tiltBook(st.prep, { p: fc.p, centre: fc.clim }, opts);
  const bm = fieldMismatches(book.stats, ev.book, sameNumber);
  if (bm.length) throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: the rebuilt book is not the one evaluateTrial scored (${bm.join(", ")})`);
  return { fc, book };
}

/** The Pink Sheet series of a P8 member (P8_MEMBERS); null on other panels. */
export function seriesOf(panel: PanelId, member: string): string | null {
  if (panel !== "P8") return null;
  const m = P8_MEMBERS.find((x) => x.id === member);
  if (!m) throw new Error(`a33: P8 member ${member} is not in P8_MEMBERS`);
  return m.series;
}

export type LargestMonth = {
  /** The return month of the book's largest absolute gross return in its statistics range (the earliest on a tie); null when the book has no return there. */
  month: Month | null;
  gross: number | null;
  /** The member with the largest |Ŵ_i(t − 1)·x_i(t)| that month (the earliest in member order on a tie), its held weight Ŵ_i(t − 1) after the trade at the end of t − 1, and its Pink Sheet series on P8 (P8_MEMBERS). */
  member: string | null;
  series: string | null;
  heldWeight: number | null;
  /** The book's annualised net Sharpe over its statistics range (BookStats.netSharpe, recomputed from the net series) and its return months. */
  netSharpe: number | null;
  months: number;
  /** The same with the largest month left out of the sample (not set to 0). */
  netSharpeWithoutMonth: number | null;
  monthsWithoutMonth: number;
  /** Whether Σ_i Ŵ_i(t − 1)·x_i(t), a missing x counting 0, reproduces g(t) (sameNumber) at every return month and at the largest month; when not, how it differs (note; each such month's two values are in the cache record). */
  grossFromWeights: { reproduces: boolean; months: number; maxAbsDifference: number; atLargestMonth: boolean; differingMonths: number; firstDifferingMonth: Month | null; note: string | null };
};

/** What the cache keeps of a largest month (owner's answer 4): the member's excess return and contribution, and any month where Σ Ŵ·x and g differ. */
export type LargestMonthCache = { specHash: string; month: Month | null; member: string | null; heldWeight: number | null; excessReturn: number | null; contribution: number | null; grossFromWeightsDiffering: { month: Month; gross: number; sum: number }[] };

/** A33 (d)7 and (e)'s P8 audit for one rebuilt book. Throws unless the net series reproduces BookStats.netSharpe over the range. */
export function largestMonthOf(st: PanelState, ev: TrialEval, book: BookResult): { record: LargestMonth; cache: LargestMonthCache } {
  const months = st.panel.months;
  const [a, b] = statsBounds(months.length, st.range);
  const full = sharpeOver(book.net, a, b);
  if (full.n !== book.stats.n || !sameNumber(full.sharpe, book.stats.netSharpe)) {
    throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: the net series gives net Sharpe ${full.sharpe} over ${full.n} months, the book ${book.stats.netSharpe} over ${book.stats.n}`);
  }
  const id = grossIdentity(book, st.excess, a, b, sameNumber);
  const s = largestAbs(book.gross, a, b);
  const top = s < 0 ? null : topContributor(book.weights!, st.excess, s);
  const without = s < 0 ? full : sharpeOver(book.net, a, b, s);
  const member = top ? st.panel.members[top.member].id : null;
  const record: LargestMonth = {
    month: s < 0 ? null : months[s],
    gross: s < 0 ? null : book.gross[s],
    member,
    series: member === null ? null : seriesOf(st.panel.id, member),
    heldWeight: top ? top.weight : null,
    netSharpe: finiteOrNull(full.sharpe),
    months: full.n,
    netSharpeWithoutMonth: finiteOrNull(without.sharpe),
    monthsWithoutMonth: without.n,
    grossFromWeights: {
      reproduces: id.reproduces,
      months: id.months,
      maxAbsDifference: id.maxAbsDiff,
      atLargestMonth: s >= 0 && !id.differing.some((d) => d.s === s),
      differingMonths: id.differing.length,
      firstDifferingMonth: id.differing.length ? months[id.differing[0].s] : null,
      note: id.reproduces
        ? null
        : `the sum differs from g(t) beyond sameNumber at ${id.differing.length} of ${id.months} return months${s >= 0 && id.differing.some((d) => d.s === s) ? ", the largest month among them" : ""}, by at most ${id.maxAbsDiff} (first at ${months[id.differing[0].s]}); tiltBook earns k(t − 1)·Σ W_i(t − 1)·x_i(t) over held members with a return, so a difference beyond rounding means the held weights are not k·W`,
    },
  };
  const cache: LargestMonthCache = {
    specHash: ev.specHash,
    month: record.month,
    member,
    heldWeight: record.heldWeight,
    excessReturn: top ? finiteOrNull(top.x) : null,
    contribution: top ? top.contribution : null,
    grossFromWeightsDiffering: id.differing.map((d) => ({ month: months[d.s], gross: d.gross, sum: d.sum })),
  };
  return { record, cache };
}

/** The book's monthly series (bookSeries), checked against its statistics: the rows are the months BookStats counts, and their means are its mean gross return and mean turnover. */
export function checkedSeries(st: PanelState, ev: TrialEval, book: BookResult): SeriesRow[] {
  const [a, b] = statsBounds(st.panel.months.length, st.range);
  const rows = bookSeries(book, a, b);
  const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
  const problems = [
    ...(rows.length !== book.stats.n ? [`${rows.length} rows for ${book.stats.n} book months`] : []),
    ...(rows.length && !sameNumber(mean(rows.map((r) => r.gross)), book.stats.mean) ? ["mean gross return"] : []),
    ...(rows.length && !sameNumber(mean(rows.map((r) => r.net)), book.stats.netMean) ? ["mean net return"] : []),
    ...(rows.length && !sameNumber(mean(rows.map((r) => r.turnover)), book.stats.meanTurnover) ? ["mean turnover"] : []),
  ];
  if (problems.length) throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: the series does not reproduce the book's statistics (${problems.join(", ")})`);
  return rows;
}

export type EntryRecord = {
  entry: number;
  specHash: string;
  family: string;
  panel: PanelId;
  signal: string;
  event: EventKind;
  h: number;
  gap: number;
  costBp: number;
  series: { file: string; sha256: string; bytes: number; months: number; first: Month | null; last: Month | null; columns: string[] };
  /** Forecast.b at the last month of the exploration calendar (A33 (c)); null, with a note, when not finite. */
  explorationSlope: { month: Month; b: number | null; note: string | null };
  /** S = mean((p − c)²), C = mean((p − c)(y − c)), C/S over the n forecasts evaluateForecast scores, c the clipped climatology; climBrier − brier = 2C − S was proved before recording. */
  forecastSC: { n: number; S: number | null; C: number | null; CoverS: number | null; climBrierMinusBrier: number | null; twoCMinusS: number | null };
  largestMonth: LargestMonth;
};

/** The exploration slope and S, C for one entry. Throws unless S and C cover exactly the forecasts evaluateForecast scored and climBrier − brier = 2C − S. */
export function entryForecastLines(st: PanelState, ev: TrialEval, fc: Forecast): Pick<EntryRecord, "explorationSlope" | "forecastSC"> {
  const T = st.panel.months.length;
  const b = fc.b[T - 1];
  const sc = forecastSC(fc, st.from);
  const f = ev.forecast;
  const lhs = f.climBrier - f.brier;
  const rhs = 2 * sc.C - sc.S;
  if (sc.n !== f.n) throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: S and C cover ${sc.n} forecasts, evaluateForecast scored ${f.n}`);
  if (!sameNumber(lhs, rhs)) throw new Error(`a33: trial ${ev.specHash.slice(0, 12)}: climBrier − brier = ${lhs} but 2C − S = ${rhs}`);
  return {
    explorationSlope: { month: st.panel.months[T - 1], b: finiteOrNull(b), note: Number.isFinite(b) ? null : "Forecast.b is not finite at the last month of the exploration calendar (the map never formed)" },
    forecastSC: { n: sc.n, S: finiteOrNull(sc.S), C: finiteOrNull(sc.C), CoverS: finiteOrNull(sc.ratio), climBrierMinusBrier: finiteOrNull(lhs), twoCMinusS: finiteOrNull(rhs) },
  };
}

// ---------------------------------------------------------------------------
// The record and the refusals
// ---------------------------------------------------------------------------

export type A33Record = {
  about: string;
  status: "exploratory";
  label: string;
  /** The ledger's trials and the number reported here (section 4: exploratory results carry the trial count). */
  trialCounts: TrialCounts;
  amendment: string;
  runAt: string;
  git: { head: string | null; clean: boolean };
  protocolSha256: string;
  ledger: { file: string; sha256: string; lines: number };
  families: { file: string; sha256: string };
  manifest: SourceHash[];
  panels: Record<string, { quarantineDigest: string; explorationFrom: Month; calendar: [Month, Month]; members: number }>;
  reproduction: {
    tolerance: number;
    compared: string[];
    trials: { specHash: string; roles: string[]; family: string; panel: PanelId; signal: string; event: EventKind; h: number; gap: number; quarantineDigest: string; reproduced: boolean; largestRelativeDifference: number }[];
  };
  checks: string[];
  p8Audit: { specHash: string; family: string; signal: string; event: EventKind; h: number; gap: number; largestMonth: LargestMonth }[];
  entries: EntryRecord[];
  netReturnCorrelations: { entries: [number, number]; months: number; first: Month | null; last: Month | null; r: number | null }[];
  cache: { dir: string; files: { file: string; sha256: string; bytes: number; holds: string }[] };
};

export type A33Options = {
  /** Explore-mode panels by id (loadExplorePanels). */
  panels: Partial<Record<PanelId, ExplorePanel>>;
  ledgerFile: string;
  familiesFile: string;
  outFile: string;
  cacheDir: string;
  /** The repository root: rule files, the ledger and the record are named relative to it, and research/v2/PROTOCOL.md is read from it. */
  root: string;
  git?: Git;
  /** The manifest entries of the raw files the panels read (manifestHashes) and the files whose recorded terms differ from the code's (staleTerms). */
  manifest: readonly SourceHash[];
  stale?: readonly string[];
  entries?: readonly A33Entry[];
  auditTrials?: number;
  /**
   * The run's start: the commit state and the protocol's SHA-256 taken before
   * any panel was read (runA33Main). The tree must still be the start's when
   * this is called (the panels are loaded) and again before anything is
   * written, and the record names the start. Without it, the start is this
   * call's own preflight, with the protocol read then.
   */
  start?: A33Start;
  now?: () => Date;
  log?: (line: string) => void;
};

/**
 * What an earlier computation left beside the record and in the cache
 * directory: staged copies of the record (<record>.tmp-<pid>), and every entry
 * of the cache directory, which only this step writes (its series, its
 * largest months, and their staged copies). The cache is git-ignored, so it
 * outlives `git stash -u` and `git clean -f`, which remove an uncommitted
 * record.
 */
export function earlierRunFiles(outFile: string, cacheDir: string): { staged: string[]; cached: string[]; cacheIsFile: boolean } {
  const dir = path.dirname(outFile);
  const stem = `${path.basename(outFile)}.tmp-`;
  const staged = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(stem)).sort().map((f) => path.join(dir, f)) : [];
  const cacheIsFile = existsSync(cacheDir) && !statSync(cacheDir).isDirectory();
  const cached = existsSync(cacheDir) && !cacheIsFile ? readdirSync(cacheDir).sort().map((f) => path.join(cacheDir, f)) : [];
  return { staged, cached, cacheIsFile };
}

/** The write-once refusals (A33 (e): "They write research/v2/a33-diagnostics.json once, and a second computation refuses"), in the working tree: the record, a staged copy of it, or any file in the cache directory. */
export function writtenOnceRefusals(o: Pick<A33Options, "outFile" | "cacheDir" | "root">): string[] {
  const rel = (abs: string) => repoRel(o.root, abs);
  const { staged, cached, cacheIsFile } = earlierRunFiles(o.outFile, o.cacheDir);
  const some = (xs: readonly string[]) => `${xs.slice(0, 3).map(rel).join(", ")}${xs.length > 3 ? `, ... (${xs.length})` : ""}`;
  return [
    ...(existsSync(o.outFile) ? [`${rel(o.outFile)} exists (A33 (e): it is written once)`] : []),
    ...(staged.length ? [`a staged copy of the record exists (${some(staged)}): an earlier computation stopped while writing it (A33 (e): a second computation refuses)`] : []),
    ...(cacheIsFile ? [`${rel(o.cacheDir)} is a file, not the cache directory`] : []),
    // Removed by hand only after a run that stopped before its record, and then said so in the write-up.
    ...(cached.length ? [`${rel(o.cacheDir)} holds files of an earlier A33 (e) computation (${some(cached)}) (A33 (e): a second computation refuses; if that run stopped before writing the record, remove the directory by hand and say so in the write-up)`] : []),
  ];
}

/** The files a run binds (commitState's rule files): RULE_FILES, the A24 pins P13 is built from (A25 R4), the ledger and the family lines. */
function a33Rules(o: Pick<A33Options, "ledgerFile" | "familiesFile" | "root">): string[] {
  return [...RULE_FILES, A24_PINS_REL, repoRel(o.root, o.ledgerFile), repoRel(o.root, o.familiesFile)];
}

/** Refusals that need no panel: the record written once (no record, in the working tree or in git history, and no staged copy or cache file of an earlier computation), no later step of A33's order run or started, the rules, ledger, family lines and code committed, the protocol's section 13, and a git-ignored cache. */
export function preflightRefusals(o: Pick<A33Options, "outFile" | "cacheDir" | "ledgerFile" | "familiesFile" | "root" | "git">): { refusals: string[]; cs: CommitState } {
  const git = o.git ?? realGit;
  const rel = (abs: string) => repoRel(o.root, abs);
  const refusals: string[] = [...writtenOnceRefusals(o)];
  if (committedText(rel(o.outFile), git) !== null) refusals.push(`${rel(o.outFile)} is committed (A33 (e): it is written once)`);
  else {
    // Committed once and removed by a later commit: the step has run (A33's order: each step runs once).
    const h = historyProblem(rel(o.outFile), git, "it was committed and then removed; A33 (e): it is written once");
    if (h) refusals.push(h);
  }
  refusals.push(...laterStepRefusals(o, git));
  const cs = commitState(a33Rules(o), CODE_PATHS, git);
  refusals.push(...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules.map((l) => `differs from HEAD: ${l}`), ...cs.dirtyCode.map((l) => `code differs from HEAD: ${l}`), ...(cs.head ? [] : ["no git HEAD"]));
  const protocol = path.join(o.root, "research", "v2", "PROTOCOL.md");
  const text = existsSync(protocol) ? readFileSync(protocol, "utf8") : "";
  if (!text.split("\n").some((l) => l.startsWith(A33_HEADING))) refusals.push(`research/v2/PROTOCOL.md has no "${A33_HEADING}" (A33 is not adopted)`);
  if (!cacheIgnored(o.cacheDir, o.root, git)) refusals.push(`${rel(o.cacheDir)} is not git-ignored (owner's answer 4: the books' series are not published)`);
  return { refusals, cs };
}

/**
 * A33's order: (e)'s diagnostics (step 1) come first. A later step that has run
 * or started refuses them: its record in the working tree or in git history,
 * its working directory (beside this step's, in the cache root), or its
 * family's trials or line (a33-order.ts).
 */
export function laterStepRefusals(o: Pick<A33Options, "cacheDir" | "ledgerFile" | "familiesFile" | "root">, git: Git): string[] {
  let trials: Trial[];
  let lines: FamilyLine[];
  try {
    trials = readTrials(o.ledgerFile);
    lines = existsSync(o.familiesFile) ? parseFamilyLines(readFileSync(o.familiesFile, "utf8")) : [];
  } catch (e) {
    return [`A33's order cannot be checked: ${e instanceof Error ? e.message : String(e)}`];
  }
  return laterStepProblems(1, "(e)'s diagnostics (step 1)", { root: o.root, cacheRoot: path.dirname(o.cacheDir), git, trials, lines });
}

/** The run's start: the commit state step 1 found and the protocol's SHA-256 it read, before any panel was read. */
export type A33Start = { cs: CommitState; protocolSha256: string };

/** The protocol's SHA-256 now ("" when the file is missing, which no SHA-256 equals). */
function protocolSha(root: string): string {
  const protocol = path.join(root, "research", "v2", "PROTOCOL.md");
  return existsSync(protocol) ? fileSha(protocol) : "";
}

/** The refusal when the tree is no longer the run's start once the panels are loaded (the changes as treeChanges lists them). */
function loadedRefusal(changes: readonly string[]): string {
  return `the tree changed while the panels loaded (${changes.slice(0, 8).join("; ")})`;
}

/** Why the tree is not as step 1 found it (empty when it is): HEAD, the rules and code (commitState) and the protocol's SHA-256. */
export function treeChanges(start: CommitState, o: Pick<A33Options, "ledgerFile" | "familiesFile" | "root">, git: Git, protocolSha256: string): string[] {
  const end = commitState(a33Rules(o), CODE_PATHS, git);
  const protocol = path.join(o.root, "research", "v2", "PROTOCOL.md");
  return [
    ...(end.head !== start.head ? [`HEAD moved from ${start.head} to ${end.head}`] : []),
    ...end.untracked.map((f) => `not committed: ${f}`),
    ...end.dirtyRules.map((l) => `differs from HEAD: ${l}`),
    ...end.dirtyCode.map((l) => `code differs from HEAD: ${l}`),
    ...(existsSync(protocol) && fileSha(protocol) === protocolSha256 ? [] : ["research/v2/PROTOCOL.md's SHA-256 is not the one step 1 read"]),
  ];
}

/** Refusals about the raw files the panels read: each version in the committed manifest (uncommittedSources), with the terms the code states (A11). */
export function manifestRefusals(manifest: readonly SourceHash[], stale: readonly string[], git: Git = realGit): string[] {
  const notCommitted = uncommittedSources(manifest, MANIFEST_REL, git);
  return [
    ...(notCommitted.length ? [`${notCommitted.length} raw file versions the panels read are not in the committed ${MANIFEST_REL} (${notCommitted.slice(0, 5).join(", ")}${notCommitted.length > 5 ? ", ..." : ""})`] : []),
    ...(stale.length ? [`${stale.length} raw files record licence terms that differ from the code's (A11); ${staleTermsAdvice(stale)}`] : []),
  ];
}

function refusing(refusals: readonly string[]): Error {
  return new Error(`refusing to run the A33 (e) diagnostics:\n  ${refusals.join("\n  ")}`);
}

/**
 * Writes a file that must not exist, whole or not at all: through a temporary
 * file and a hard link, which, unlike a rename, fails when the file exists, so
 * a file written earlier is never replaced (A33 (e): written once).
 */
export function writeOnce(file: string, text: string, shown: string = file): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { flag: "wx" });
  try {
    linkSync(tmp, file);
  } catch (e) {
    unlinkSync(tmp);
    if ((e as { code?: string }).code === "EEXIST") throw refusing([`${shown} appeared while the diagnostics ran (A33 (e): it is written once)`]);
    throw e;
  }
  unlinkSync(tmp);
}

/**
 * The diagnostics, once: refusals first, then the reproduction (nothing is
 * written on any mismatch), the rebuilt books and every computation; the
 * cache files and then the record are written only after all of them succeed.
 */
export function runA33Diagnostics(o: A33Options): { record: A33Record; cacheFiles: string[] } {
  const log = o.log ?? (() => {});
  const git = o.git ?? realGit;
  const rel = (abs: string) => repoRel(o.root, abs);
  // The run's start (runA33Main's, taken before any panel was read): the panels are loaded now, and HEAD, the rules, the
  // code and the protocol must still be the start's, or nothing is computed. A commit meanwhile, even an unrelated one,
  // refuses: this process loaded the start's code, and step 1 binds that commit.
  if (o.start) {
    const moved = treeChanges(o.start.cs, o, git, o.start.protocolSha256);
    if (moved.length) throw refusing([`${loadedRefusal(moved)}; nothing was written`]);
  }
  const pre = preflightRefusals({ ...o, git });
  const refusals = [...pre.refusals, ...manifestRefusals(o.manifest, o.stale ?? [], git)];
  if (refusals.length) throw refusing(refusals);
  // The commit and the protocol the record binds, compared again before anything is written: the start, or without one
  // this preflight's, with the protocol read now.
  const start: A33Start = o.start ?? { cs: pre.cs, protocolSha256: protocolSha(o.root) };

  // Re-score first: on any mismatch nothing is written (A33 (e)). The raw files must be the versions the trials were run on.
  const ledgerText = readFileSync(o.ledgerFile, "utf8");
  const ledger = readTrials(o.ledgerFile);
  const targets = a33Targets(ledger, { entries: o.entries, auditTrials: o.auditTrials });
  const versions = familyLineRefusals(targets, o.panels, o.manifest, o.familiesFile);
  if (versions.length) throw refusing(versions);
  const repro = reproduce(o.panels, targets);
  if (!repro.ok) {
    const lines = mismatchLines(repro);
    throw new Error(`refusing to write: ${repro.rows.filter((r) => !r.ok).length} of ${repro.rows.length} trials do not reproduce their ledger lines (A33 (e): nothing is written; Stage 2 stops until an amendment records the mismatch):\n  ${lines.join("\n  ")}`);
  }
  log(`re-scored ${repro.rows.length} trials: each reproduces every metric its ledger line records except dsr`);

  // Every computation, before anything is written.
  const entries = o.entries ?? A33_ENTRIES;
  const largest = new Map<string, { record: LargestMonth; cache: LargestMonthCache }>();
  const entryParts = new Map<number, { target: A33Target; rows: SeriesRow[]; lines: Pick<EntryRecord, "explorationSlope" | "forecastSC">; st: PanelState }>();
  for (const target of targets) {
    const st = repro.states.get(target.trial.spec.panel)!;
    const ev = repro.evals.get(target.trial.specHash)!;
    const { fc, book } = rebuild(st, ev);
    largest.set(ev.specHash, largestMonthOf(st, ev, book));
    if (target.entry) entryParts.set(target.entry.entry, { target, rows: checkedSeries(st, ev, book), lines: entryForecastLines(st, ev, fc), st });
  }
  log(`rebuilt ${targets.length} books with their held weights: each is the book evaluateTrial scored`);

  // The trial count every exploratory result carries (section 4).
  const counts = trialCounts(ledger, targets.length);
  const cacheFiles: { file: string; text: string; holds: string }[] = [];
  const entryRecords: EntryRecord[] = [];
  const netByEntry = new Map<number, { month: Month; value: number }[]>();
  for (const e of entries) {
    const part = entryParts.get(e.entry)!;
    const t = part.target.trial;
    const months = part.st.panel.months;
    const columns = ["month", "gross", "net", "turnover"];
    const text = `${JSON.stringify({
      about: cacheAbout(counts),
      label: POST_HOC_A33_LABEL,
      entry: e.entry,
      specHash: t.specHash,
      panel: t.spec.panel,
      costBp: t.spec.costsBp,
      columns,
      turnover: "turnover in the row of month s is tau(s - 1), the one-way turnover of the trade at the end of s - 1 whose cost month s's net return pays (BookStats.meanTurnover's alignment)",
      rows: part.rows.map((r) => [months[r.s], r.gross, r.net, r.turnover]),
    })}\n`;
    const file = `entry-${e.entry}-${t.specHash.slice(0, 12)}.json`;
    cacheFiles.push({ file, text, holds: `entry ${e.entry}'s monthly gross and net returns and turnover over its statistics range` });
    netByEntry.set(
      e.entry,
      part.rows.map((r) => ({ month: months[r.s], value: r.net })),
    );
    entryRecords.push({
      entry: e.entry,
      specHash: t.specHash,
      family: t.spec.family,
      panel: t.spec.panel,
      signal: t.spec.signal,
      event: t.spec.event,
      h: t.spec.h,
      gap: part.target.gap,
      costBp: t.spec.costsBp,
      series: { file, sha256: sha256(text), bytes: Buffer.byteLength(text), months: part.rows.length, first: part.rows.length ? months[part.rows[0].s] : null, last: part.rows.length ? months[part.rows[part.rows.length - 1].s] : null, columns },
      ...part.lines,
      largestMonth: largest.get(t.specHash)!.record,
    });
  }
  const correlations: A33Record["netReturnCorrelations"] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const c = pearsonByMonth(netByEntry.get(entries[i].entry)!, netByEntry.get(entries[j].entry)!);
      correlations.push({ entries: [entries[i].entry, entries[j].entry], months: c.n, first: c.first, last: c.last, r: finiteOrNull(c.r) });
    }
  }
  const largestText = `${JSON.stringify({ about: cacheAbout(counts), label: POST_HOC_A33_LABEL, trials: targets.map((t) => largest.get(t.trial.specHash)!.cache) })}\n`;
  cacheFiles.push({ file: "largest-months.json", text: largestText, holds: "each trial's largest month: the member's excess return and its contribution W_i(t - 1)·x_i(t), and any month where the sum over members differs from the gross return" });

  const panelsUsed = [...new Set(targets.map((t) => t.trial.spec.panel))];
  const record: A33Record = {
    about: a33About(counts),
    status: "exploratory",
    label: POST_HOC_A33_LABEL,
    trialCounts: counts,
    amendment: "A33 (e), research/v2/PROTOCOL.md section 13",
    runAt: (o.now ?? (() => new Date()))().toISOString(),
    git: { head: start.cs.head, clean: start.cs.ok },
    protocolSha256: start.protocolSha256,
    ledger: { file: rel(o.ledgerFile), sha256: sha256(ledgerText), lines: ledger.length },
    families: { file: rel(o.familiesFile), sha256: fileSha(o.familiesFile) },
    manifest: [...o.manifest],
    panels: Object.fromEntries(
      panelsUsed.map((id) => {
        const p = repro.states.get(id)!.panel;
        return [id, { quarantineDigest: p.quarantineDigest, explorationFrom: p.explorationFrom, calendar: [p.months[0], p.months[p.months.length - 1]] as [Month, Month], members: p.members.length }];
      }),
    ),
    reproduction: {
      tolerance: 1e-10,
      compared: COMPARED_METRICS.map((k) => (k === "bhNetSharpe" ? "bhNetSharpe (directional trials, A5)" : k)),
      trials: repro.rows.map((r) => {
        const t = r.target.trial;
        return { specHash: t.specHash, roles: r.target.roles, family: t.spec.family, panel: t.spec.panel, signal: t.spec.signal, event: t.spec.event, h: t.spec.h, gap: r.target.gap, quarantineDigest: t.quarantineDigest, reproduced: r.ok, largestRelativeDifference: r.maxRelDiff };
      }),
    },
    checks: [
      "each raw file a trial's panel reads is the version its family's latest line in families.jsonl recorded, and that line covers the trial",
      "each trial's panel has the quarantine digest of its ledger line",
      "each rebuilt forecast gives every ForecastMetrics field evaluateTrial scored, and each rebuilt book (tiltBook with keepWeights, evaluateTrial's options) every BookStats field (sameNumber)",
      "each book's net Sharpe recomputed from its net series over the statistics range equals BookStats.netSharpe before the largest month is left out",
      "each entry's series has one row per book month (stats.n), and its means reproduce the book's mean gross and net return and mean turnover",
      "each entry's S and C cover exactly the forecasts evaluateForecast scored, and climBrier - brier = 2C - S (sameNumber)",
    ],
    p8Audit: targets.filter((t) => t.audit).map((t) => ({ specHash: t.trial.specHash, family: t.trial.spec.family, signal: t.trial.spec.signal, event: t.trial.spec.event, h: t.trial.spec.h, gap: t.gap, largestMonth: largest.get(t.trial.specHash)!.record })),
    entries: entryRecords,
    netReturnCorrelations: correlations,
    cache: { dir: rel(o.cacheDir), files: cacheFiles.map((f) => ({ file: f.file, sha256: sha256(f.text), bytes: Buffer.byteLength(f.text), holds: f.holds })) },
  };
  const out = `${JSON.stringify(record, null, 1)}\n`;

  // Everything succeeded: the cache files, then the record, each written once (writeOnce never replaces a file). Checked again
  // first: nothing of another run appeared meanwhile, and HEAD, the rules, the code and the protocol are as step 1 found them.
  const changed = treeChanges(start.cs, o, git, start.protocolSha256);
  const again = [...writtenOnceRefusals(o), ...(changed.length ? [`the tree changed while the diagnostics ran (${changed.slice(0, 8).join("; ")}); nothing was written`] : [])];
  if (again.length) throw refusing(again);
  mkdirSync(o.cacheDir, { recursive: true });
  const written: string[] = [];
  for (const f of cacheFiles) {
    const abs = path.join(o.cacheDir, f.file);
    writeOnce(abs, f.text, rel(abs));
    if (fileSha(abs) !== sha256(f.text)) throw new Error(`a33: ${f.file} does not read back as written`);
    written.push(abs);
  }
  writeOnce(o.outFile, out, rel(o.outFile));
  log(`wrote ${written.length} files to ${rel(o.cacheDir)} (git-ignored) and ${rel(o.outFile)}`);
  return { record, cacheFiles: written };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv: string[]): { check: boolean } {
  let check = false;
  for (const x of argv) {
    if (x === "--check") check = true;
    else throw new Error(`unknown argument ${x}`);
  }
  return { check };
}

export type A33MainDeps = {
  /** The repository root (ROOT) and the run's files (A33_FILE, A33_CACHE, the ledger and the family lines). */
  root?: string;
  outFile?: string;
  cacheDir?: string;
  ledgerFile?: string;
  familiesFile?: string;
  git?: Git;
  /** Explore mode only (A33 (e)): loadExplorePanels of A33_PANELS, P13 from the bytes pinned in research/v2/a24-pins.json. */
  loadPanels?: () => Promise<Partial<Record<PanelId, ExplorePanel>>>;
  /** checkHoldoutRecord (research/v2/holdout.json). */
  checkHoldout?: (panels: Partial<Record<PanelId, ExplorePanel>>) => string[];
  /** The manifest entries of the raw files the panels read (manifestHashes). */
  manifestHashes?: (panels: readonly ExplorePanel[]) => SourceHash[];
  /**
   * What scripts/v2/launch.ts found before node loaded this file's code, as the
   * CLI passes it: null when this file was started without it. A real run
   * refuses (and --check reports) unless it launched the run and found the
   * start's commit with nothing changed (launchProblems). Left out by a call
   * that is not the CLI's (the tests, in their own repositories): not checked then.
   */
  launch?: Launch | null;
  now?: () => Date;
  log?: (line: string) => void;
};

/**
 * The CLI. Before any panel is read, step 1's preflight (preflightRefusals):
 * its commit state, with the protocol's SHA-256 read then, is the run's start.
 * A real run refuses there on the preflight's refusals and the launch's (when
 * the CLI passes one), and once the panels are loaded computes and writes once
 * (runA33Diagnostics, which first refuses if the tree is no longer the
 * start's). --check re-scores only and then reports every refusal a real run
 * would meet now (the preflight's, the launch's, the manifest's, and a change
 * of the tree while its own panels loaded, as a real run's check would find
 * it), without enforcing them; it writes nothing. status is the CLI's exit
 * status: 2 when --check reports a refusal (a no-go, though nothing failed),
 * else 0. An error, a refusal of the real run included, exits with status 1.
 */
export async function runA33Main(argv: string[], deps: A33MainDeps = {}): Promise<{ check: boolean; refusals: string[]; status: 0 | 2 }> {
  const { check } = parseArgs(argv);
  const root = deps.root ?? ROOT;
  const where = { outFile: deps.outFile ?? A33_FILE, cacheDir: deps.cacheDir ?? A33_CACHE, ledgerFile: deps.ledgerFile ?? LEDGER, familiesFile: deps.familiesFile ?? FAMILIES, root, git: deps.git ?? realGit };
  const log = deps.log ?? ((l: string) => console.log(l));
  const rel = (abs: string) => repoRel(root, abs);
  log(`amendment A33 (e): two diagnostics on exploration data (${POST_HOC_A33_LABEL}; exploratory)${check ? ", --check: re-score only, nothing is written" : ""}`);
  // The run's start, before any panel is read: the commit state the preflight found and the protocol's SHA-256. It is the
  // code this process loaded when scripts/v2/launch.ts found the same commit, with nothing changed, before node loaded
  // this file (launchProblems). A real run refuses here; --check only reports.
  const pre = preflightRefusals(where);
  const launched = deps.launch === undefined ? [] : launchProblems(deps.launch, pre.cs.head, "npm run v2:a33-diagnostics");
  if (!check && (pre.refusals.length || launched.length)) throw refusing([...pre.refusals, ...launched]);
  const start: A33Start = { cs: pre.cs, protocolSha256: protocolSha(root) };
  // Explore mode only (A33 (e)); P13 is built from the bytes pinned in research/v2/a24-pins.json.
  const panels = await (deps.loadPanels ?? (() => loadExplorePanels({ panels: A33_PANELS })))();
  for (const id of A33_PANELS) assertExplorePanel(panels[id]!);
  const holdout = (deps.checkHoldout ?? checkHoldoutRecord)(panels);
  const loaded = A33_PANELS.map((id) => panels[id]!);
  const manifest = (deps.manifestHashes ?? manifestHashes)(loaded);
  const stale = staleTerms(loaded, manifest);
  if (check) {
    // As a real run checks once its panels are loaded: the tree against a clean start (a start that is not clean is a
    // refusal of the preflight already).
    const moved = pre.cs.ok ? treeChanges(start.cs, where, where.git, start.protocolSha256) : [];
    // The same refusal as the run's when a raw file is not the version the trials were run on (restore it; not a mismatch).
    const r = checkA33({ panels, ledgerFile: where.ledgerFile, familiesFile: where.familiesFile, manifest, log });
    // What a real run would refuse now: reported, not enforced.
    const refusals = [...preflightRefusals(where).refusals, ...launched, ...manifestRefusals(manifest, stale, where.git), ...(moved.length ? [loadedRefusal(moved)] : [])];
    log(refusals.length ? `a real run would be REFUSED now:\n  ${refusals.join("\n  ")}` : "a real run would not be refused now");
    if (!r.ok) throw new Error(`check failed: ${r.rows.filter((x) => !x.ok).length} of ${r.rows.length} trials do not reproduce their ledger lines (${CHECK_FAILED})`);
    return { check, refusals, status: refusals.length ? 2 : 0 };
  }
  for (const l of holdout) log(`holdout ${l}`);
  runA33Diagnostics({ panels, ...where, manifest, stale, start, now: deps.now, log });
  log(`done: EXPLORATORY, ${POST_HOC_A33_LABEL}; commit ${rel(where.outFile)} before the owner's section 6 review (the series stay in the git-ignored cache)`);
  return { check, refusals: [], status: 0 };
}

/**
 * The CLI, as scripts/v2/launch.ts runs it (npm run v2:a33-diagnostics[:check]):
 * launch is what the launcher found before node loaded this file, null when
 * this file was started without it (a real run then refuses, and --check
 * reports it). Its exit status is runA33Main's; an error exits with status 1.
 */
export async function cli(argv: string[], launch: Launch | null): Promise<number> {
  return (await runA33Main(argv, { launch })).status;
}

// Started with node directly, not through scripts/v2/launch.ts: a real run then refuses, and --check reports it.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2), null)
    .then((status) => {
      process.exitCode = status;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
