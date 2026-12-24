// The null-size calibrations of family B (amendment A33 (b)) and family F (A28)
// (research/v2/PROTOCOL.md sections 11 and 13). Each runs once, from a committed
// tree, at step 2 of A33's Stage 2 order: after (e)'s diagnostics are committed,
// before family I's grid and the owner's section 6 review. Its result decides
// whether the family's short-list entries stay.
//
//   npm run v2:family-calibrate -- --family B --time   time one replicate (seed 0, not a calibration replicate; shows no p, writes nothing)
//   npm run v2:family-calibrate -- --family B          B's calibration (writes research/v2/b-calibration.json)
//   npm run v2:family-calibrate -- --family F [--time] F's (writes research/v2/f-calibration.json)
//
// --workers N sets the coordinator's worker processes, an integer from 1 to 16
// (default 4). npm runs this file through scripts/v2/launch.ts (the -- passes
// the arguments), which reads HEAD before node loads this file's code; a real
// run started without it refuses, and --time reports that as a refusal.
// --time also reports whether a real run would be refused now; when one would
// be, or seed 0's replicate does not have the line's shape, it exits with
// status 2 (a no-go, though nothing failed), and otherwise 0. An error, a
// refusal of a real run included, exits with status 1; a real run that writes
// its record, and a worker that computes its seeds, exit 0.
//
// A real run is long: --time prints the estimate (on 4 workers, about 1.6 to
// 1.8 h for B and 13 to 15 min for F). Start it detached from the terminal and
// from any shell with a time limit, its output in a git-ignored log, e.g.
//   setsid nohup sh -c 'npm run v2:family-calibrate -- --family B; echo "exit $?"' > b-calibration.log 2>&1 < /dev/null &
// and stop it, if it must stop, with SIGTERM to its process group
// (kill -TERM -- -<pgid>). On SIGINT, SIGTERM or SIGHUP the coordinator stops its
// workers. A worker whose coordinator is gone (the pid the coordinator passed it
// is no longer its parent) stops at once if it was gone before the worker
// started, and otherwise before its next replicate. A stopped run keeps its
// working directory, so a second run refuses (below).
//
// A replicate keeps every panel of the family's latest line in its explore-mode
// shape (calendar, exploration members, missing months, inputs, averaging flag,
// publication gap) and replaces only the members' excess returns:
//
//   B (A33 (b)): r_it = exp(y_it) − 1, y_it = μ_i + σ_i (b f_t + √(1 − b²) e_it),
//     with σ_i, b, f_t and e_it exactly as A23's nullPanel
//     (scripts/v2/stepdown-calibrate.ts), and μ_i, A5's drift, member i's mean of
//     ln(1 + r) over its readable explore-mode months, floored at 0. Streams are
//     sfc32 from SHA-256 of "A33-B|<panel>|<seed>|<path>"; seeds 2801 to 3200.
//   F (A28): A23's null unchanged (nullPanel), whose streams are A23's,
//     "a21-null|<panel>|<seed>|<path>"; seeds 2001 to 2400. P13 keeps its carry
//     and eligible inputs, its averaging flag and its publication gap.
//
// The replicate then computes the family's reality check as runExploration
// (scripts/v2/explore.ts) computes a family line: one panel state per null
// panel, shared by its trials; each ledgered trial of the line, in ledger order,
// evaluated (the signal recomputed from the null returns, the walk-forward map,
// the book centred on the climatology (A5) with its scale lagged by the panel's
// publication gap (A27)) and re-scored on the draws; the identity check; and
// realityCheck with A3's draws at stride 1. It must reproduce the line's G,
// calendars and draws. Its statistic is the family p; a p that is not finite
// counts as not rejecting.
//
// α* is a21.ts calibratedLevel's value, A23's form as A23's own calibration
// computed it: the k-th smallest replicate family p, stepped down past ties
// until at most k replicates are at or below it, then the smaller of that and
// the nominal level. B at section 1's 0.10 with k = 40 (A33, owner's answer 2),
// F at A28's 0.05 with k = 20. That value decides, as computed. The rule: B's
// entries 4 and 5 become binding (A12) iff B's line p (0.0419) is at most α*_B,
// and otherwise both are removed and neither is replaced; F's entry 2 stays iff
// F's line p (0.0256) is at most α*_F, and otherwise it is removed and not
// replaced.
//
// Reported beside α*, deciding nothing, for B only: what A33 (b) declares (the
// share of replicates in which some B trial meets section 1's rule at α*_B, and
// each replicate's best net Sharpe beside its buy-and-hold book's, A5), with the
// per-trial values they come from. A28 declares no such report for F, and its
// lock covers F's calibration, so F's record holds α*, the rule and each
// replicate's family p. E's A28 calibration is not run: E placed no entry (its
// grid-3 line's p, 0.0514, is above 0.05), so its α* could remove nothing, and
// A33's order names F's only.
//
// Once: the coordinator refuses if the output exists, is committed, is in git
// history or was staged, or if the family's working directory exists
// (.cache/v2/b-calibration or .cache/v2/f-calibration, which must be
// git-ignored): a real run makes it, with one coordinator only, before any
// replicate, and never removes it, so an output removed before or after its
// commit does not reopen the step (if a run stopped before writing its record,
// remove the directory by hand and say so in the write-up). It refuses unless the
// rules, (e)'s diagnostics, the ledger, the family lines and the family's grid
// (for F also the A24 pins) are committed and unchanged and the lab's code is
// clean; unless no later step of A33's order (family I's grid, family H's) has
// run or started (a33-order.ts); and unless the ledger's family trials are the
// line's, each trial's quarantine digest is its panel's, every raw file the
// panels read is a committed version that the line's manifest records, every
// trial re-scores on the real panels to its ledger line (A20), and the family's
// reality check on the real panels reproduces its line, as stepdown.ts
// reproduces A21's (so the replicates compute the statistic behind the line's
// p). The commit it starts from, which the record names as git.head and
// coordinator.json as head, and the protocol's SHA-256 are taken before any
// panel is read, once node has loaded this file's code. So that the start is
// the code it loaded, it also refuses unless scripts/v2/launch.ts started it
// and found that same commit, with nothing under lib, scripts or research/v2
// changed or untracked, before node loaded the code (launchProblems in
// a33-order.ts).
// Once the panels are loaded and the line reproduced, before it makes its
// working directory, it refuses if a rule, the code or the protocol is no
// longer the start's ("the tree changed while the panels loaded"); after the
// replicates it writes the record, once, only if they are still the start's.
// HEAD may move meanwhile by a commit that changes none of them: the record
// names both commits (git.head, git.headAtEnd). Its workers run only under it
// (a token bound to the family, in the lock in its working directory, and its
// pid, their parent's) and only on the family's seeds. Each worker loads this
// file from disk when it is spawned, after the coordinator's last check before
// the replicates, so before it reads anything it checks that the rules, the
// code and the protocol are still its coordinator's start, which the
// coordinator passes it: the code it loaded is then the commit the record
// names. Not seen: a change made and undone while a process loads its code (a
// fraction of a second).

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { familyResults, readTrials, type Trial } from "../../lib/v2/lab/ledger.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { assertExplorePanel, loadExplorePanels, manifestHashes, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import type { Month, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { CALIBRATION, calibratedLevel, conditionalSize, latestFamilyLine, STAGED } from "./a21.ts";
import {
  A24_PINS_REL,
  checkIdentity,
  CODE_PATHS,
  commitState,
  committedText,
  evaluateTrial,
  FAMILIES,
  fileSha,
  finiteOrNull,
  LEDGER,
  panelState,
  parseFamilyLines,
  POST_HOC_A24_LABEL,
  POST_HOC_A33_LABEL,
  realGit,
  realityTrial,
  RULE_FILES,
  sameNumber,
  uncommittedSources,
  type CommitState,
  type FamilyLine,
  type Git,
  type PanelState,
} from "./explore.ts";
import { A33_STEPS, cacheIgnored, cacheRootOf, historyProblem, launchProblems, laterStepProblems as laterA33Steps } from "./a33-order.ts";
import { MANIFEST_FILE, V2_CACHE } from "./fetch-common.ts";
// A type only, erased when this file is loaded: launch.ts imports this file, never the reverse.
import type { Launch } from "./launch.ts";
import { garchPath, normals, nullPanel, panelLoading, stream } from "./stepdown-calibrate.ts";

/** The label of every report of what A33 adds or governs: the one constant in explore.ts (A33), re-exported for the tests. */
export { POST_HOC_A33_LABEL };
/** A33 (b): the prefix of B's streams, "A33-B|<panel>|<seed>|<path>". */
export const B_STREAM = "A33-B";
/** A23's prefix, which nullPanel uses and A28's calibration keeps. */
export const A23_STREAM = "a21-null";
/** A33's order: (e)'s diagnostics are committed, and unchanged, before either calibration runs. */
export const A33_DIAGNOSTICS = "research/v2/a33-diagnostics.json";
/** A33's order: the Stage 2 steps after the calibrations (step 2), whose record, working directory, trials or line mean the step has run or started, so a calibration may no longer run (a33-order.ts). */
export const LATER_STEPS = A33_STEPS.filter((s) => s.step > 2);
/** Family E's latest line (A28) [measured]: its p is above A28's 0.05, so E placed no entry and its A28 calibration is not run; F's record says so. */
export const E_LINE = { family: "E", gridFile: "research/v2/grid-3.json", p: 0.051440329218107, level: 0.05 } as const;

const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");
const LEDGER_REL = rel(LEDGER);
const FAMILIES_REL = rel(FAMILIES);
const MANIFEST_REL = rel(MANIFEST_FILE);
const PROTOCOL_REL = "research/v2/PROTOCOL.md";

export type FamilyId = "B" | "F";

export type FamilyCalibration = {
  family: FamilyId;
  amendment: string;
  label: string;
  /** The grid of the family's latest line. */
  gridFile: string;
  /** Repo-relative; written once. */
  outFile: string;
  firstSeed: number;
  replicates: number;
  stride: number;
  /** The nominal level; α* = calibratedLevel(ps, alpha), k = floor(alpha (R + 1)). */
  alpha: number;
  /** "drift": A33 (b)'s null (A23's with A5's drift, B_STREAM keys); "a23": nullPanel unchanged (A23_STREAM keys). */
  nullModel: "drift" | "a23";
  streamPrefix: string;
  /** Committed records the family's panels are built from, beside RULE_FILES (F: the A24 pins, A25 R4). */
  extraRules: readonly string[];
  /** The family's latest line in research/v2/families.jsonl, as the amendment names it [measured]. */
  line: { sha256: string; trials: number; p: number; draws: number; G: number; stride: number; calendars: readonly { panel: string; window: readonly [Month, Month]; L: number; draws: number }[] };
  /** The short-list entries the rule governs, numbered as A33 numbers them. */
  entries: readonly { position: number; specHash: string; what: string }[];
  decision: { holds: string; fails: string };
  /** A33 (b)'s reports beside α*, deciding nothing (B only: A28 declares none for F, and its lock covers F's calibration). */
  a33Reports: boolean;
};

export const B_CALIBRATION: FamilyCalibration = {
  family: "B",
  amendment: "A33 (b)",
  label: POST_HOC_A33_LABEL,
  gridFile: "research/v2/grid-2.json",
  outFile: "research/v2/b-calibration.json",
  firstSeed: 2801,
  replicates: 400,
  stride: 1,
  alpha: 0.1,
  nullModel: "drift",
  streamPrefix: B_STREAM,
  extraRules: [],
  line: {
    sha256: "150f125e943835eb06f523745d8324127cddb4d640b2661f62c64ed6efdaa807",
    trials: 6,
    p: 0.041891891891891894,
    draws: 739,
    G: 14,
    stride: 1,
    calendars: [
      { panel: "P2", window: ["1964-01", "2026-10"], L: 754, draws: 739 },
      { panel: "P7", window: ["1964-01", "2026-10"], L: 754, draws: 739 },
      { panel: "P9", window: ["1964-01", "2025-12"], L: 744, draws: 729 },
    ],
  },
  entries: [
    { position: 4, specHash: "8383b86cd46dca26d9a1f6d9c7e644905ede832234c84726f47694a168beac9b", what: "family B, P9 trend_12, directional, h = 3 (provisional, A12)" },
    { position: 5, specHash: "87e3580bad64b00ddfa2912e48b5036de39a409b40ec2b0094099dfa66aacfad", what: "family B, P9 trend_12, directional, h = 1 (provisional, A12)" },
  ],
  decision: { holds: "entries 4 and 5 become binding (A12)", fails: "entries 4 and 5 are removed, and neither is replaced (A33 (b))" },
  a33Reports: true,
};

export const F_CALIBRATION: FamilyCalibration = {
  family: "F",
  amendment: "A28",
  label: POST_HOC_A24_LABEL,
  gridFile: "research/v2/grid-3.json",
  outFile: "research/v2/f-calibration.json",
  firstSeed: 2001,
  replicates: 400,
  stride: 1,
  alpha: 0.05,
  nullModel: "a23",
  streamPrefix: A23_STREAM,
  extraRules: [A24_PINS_REL],
  line: {
    sha256: "14347eaffe51864132ac2ed8bd08a27bcb26cb852c6b28608414d4be22287bf2",
    trials: 2,
    p: 0.02557200538358008,
    draws: 742,
    G: 6,
    stride: 1,
    calendars: [{ panel: "P13", window: ["1964-07", "2026-11"], L: 749, draws: 742 }],
  },
  entries: [{ position: 2, specHash: "37b330f3a0e3b363170aea1261726effa75ca8c0f3c5b7eeb6444a3a03928c16", what: "family F, P13 carry, relative, h = 3, gap 3 (provisional, A28)" }],
  decision: { holds: "entry 2 stays (A28)", fails: "entry 2 is removed and not replaced (A28)" },
  a33Reports: false,
};

export const FAMILY_CALIBRATIONS: Readonly<Record<FamilyId, FamilyCalibration>> = { B: B_CALIBRATION, F: F_CALIBRATION };

// ---------------------------------------------------------------------------
// The null panels
// ---------------------------------------------------------------------------

/** Sample sd of the finite values (n − 1); NaN with fewer than 2. stepdown-calibrate.ts's sdOf, which it does not export (a test checks the copy reproduces nullPanel). */
function sdOf(v: ArrayLike<number>): number {
  let n = 0;
  let s = 0;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) {
    n++;
    s += v[i];
  }
  if (n < 2) return NaN;
  const m = s / n;
  let ss = 0;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) ss += (v[i] - m) ** 2;
  return Math.sqrt(ss / (n - 1));
}

/**
 * A33 (b): a member's drift μ, its mean of ln(1 + r) over its readable
 * explore-mode months (the finite values, the months sdOf reads), floored at 0
 * (A5's positive drift); raw is the mean before the floor, n the months. A
 * member with no readable month has μ 0 (its null has no month either). Throws
 * on a return at or below −100%, which has no log return.
 */
export function memberDrift(excess: ArrayLike<number>): { mu: number; raw: number; n: number } {
  let n = 0;
  let s = 0;
  for (let t = 0; t < excess.length; t++) {
    const r = excess[t];
    if (!Number.isFinite(r)) continue;
    if (!(r > -1)) throw new Error(`calibrate: a readable return of ${r} has no log return (A33 (b) takes the mean of ln(1 + r))`);
    n++;
    s += Math.log1p(r);
  }
  const raw = n ? s / n : NaN;
  return { mu: n ? Math.max(0, raw) : 0, raw, n };
}

/**
 * The panel with every member's excess return replaced by
 * r_it = exp(μ_i + σ_i (b f_t + √(1 − b²) e_it)) − 1 on the same readable
 * months: nullPanel's construction (the same sd, loading, GARCH-t paths and
 * per-path keys "factor" and "member|<id>"), with the streams keyed
 * "<prefix>|<panel>|<seed>|<path>" and each member's drift added. Calendar,
 * members, inputs and flags unchanged. Deterministic in (prefix, panel, seed).
 */
export function driftNullPanel(p: ExplorePanel, seed: number, o: { prefix: string; loading?: number; drifts?: readonly number[]; label?: string }): ExplorePanel {
  const T = p.months.length;
  const b = o.loading ?? panelLoading(p).b;
  const mus = o.drifts ?? p.members.map((m) => memberDrift(m.excess).mu);
  if (mus.length !== p.members.length) throw new Error(`calibrate: ${mus.length} drifts for ${p.members.length} members of ${p.id}`);
  const key = (part: string) => `${o.prefix}|${p.id}|${seed}|${part}`;
  const f = garchPath(T, normals(stream(key("factor"))));
  const members = p.members.map((m, i) => {
    const sd = sdOf(m.excess);
    const mu = mus[i];
    const e = garchPath(T, normals(stream(key(`member|${m.id}`))));
    const excess = Float64Array.from(m.excess, (v, t) => (Number.isFinite(v) && Number.isFinite(sd) ? Math.expm1(mu + sd * (b * f[t] + Math.sqrt(1 - b * b) * e[t])) : NaN));
    return { ...m, excess };
  });
  return { ...p, label: `${p.label} (${o.label ?? "NULL"})`, members };
}

/** A33 (b)'s null for family B: driftNullPanel with B's stream keys and each member's floored drift. */
export function bNullPanel(p: ExplorePanel, seed: number, loading?: number, drifts?: readonly number[]): ExplorePanel {
  return driftNullPanel(p, seed, { prefix: B_STREAM, loading, drifts, label: "A33 NULL" });
}

/** The family's null for a panel: B's drift null (A33 (b)), or A23's nullPanel unchanged (F, A28). */
export function familyNullPanel(cal: Pick<FamilyCalibration, "nullModel">, p: ExplorePanel, seed: number, o: { loading?: number; drifts?: readonly number[] } = {}): ExplorePanel {
  return cal.nullModel === "drift" ? bNullPanel(p, seed, o.loading, o.drifts) : nullPanel(p, seed, o.loading);
}

/**
 * Counts only (R5: v2 publishes derived statistics, p values and counts; owner's
 * answer 4: only statistics of its books). The drifts themselves are means of
 * the members' real log returns, which A33 (b) does not declare for the record,
 * so neither they nor any summary of them is written or printed.
 */
export type DriftSummary = { members: number; readable: number; floored: number; positive: number };

/** The panel's members' drifts (μ, in member order) and their counts: how many were floored at 0 (raw mean below 0), how many are positive. */
export function panelDrifts(p: Pick<ExplorePanel, "members">): { drifts: number[]; summary: DriftSummary } {
  const ds = p.members.map((m) => memberDrift(m.excess));
  const readable = ds.filter((d) => d.n > 0);
  return {
    drifts: ds.map((d) => d.mu),
    summary: {
      members: p.members.length,
      readable: readable.length,
      floored: readable.filter((d) => d.raw < 0).length,
      positive: readable.filter((d) => d.mu > 0).length,
    },
  };
}

export type NullInputs = {
  /** Each panel's loading b (A23), computed once from the real explore-mode panel. */
  loadings: Partial<Record<PanelId, number>>;
  /** B: each panel's members' drifts μ (A33 (b)); absent for F. */
  drifts: Partial<Record<PanelId, number[]>>;
  /** For the record: each panel's loading statistics and (B) drift summary. */
  panels: Record<string, { members: number; loading: { b: number; meanCorrelation: number; pairs: number }; drift: DriftSummary | null }>;
};

/** What every replicate of the family takes from the real panels: loadings and (B) drifts. */
export function nullInputs(cal: Pick<FamilyCalibration, "nullModel">, panels: Partial<Record<PanelId, ExplorePanel>>, ids: readonly PanelId[]): NullInputs {
  const out: NullInputs = { loadings: {}, drifts: {}, panels: {} };
  for (const id of ids) {
    const p = panels[id];
    if (!p) throw new Error(`calibrate: panel ${id} is not loaded`);
    const loading = panelLoading(p);
    out.loadings[id] = loading.b;
    let drift: DriftSummary | null = null;
    if (cal.nullModel === "drift") {
      const d = panelDrifts(p);
      out.drifts[id] = d.drifts;
      drift = d.summary;
    }
    out.panels[id] = { members: p.members.length, loading, drift };
  }
  return out;
}

// ---------------------------------------------------------------------------
// The family's reality check, and one replicate
// ---------------------------------------------------------------------------

type FamilyTrial = Pick<Trial, "specHash" | "spec" | "quarantineDigest">;

/** The panels a family's trials use, in order of first use. */
export function usedPanels(trials: readonly Pick<Trial, "spec">[]): PanelId[] {
  return [...new Set(trials.map((t) => t.spec.panel))];
}

export type FamilyCheck = {
  p: number;
  pNetSharpe: number;
  draws: number;
  finiteDraws: { bss: number; netSharpe: number };
  G: number;
  calendars: { panel: string; window: [Month, Month]; L: number; draws: number }[];
  observed: { bss: number; bssTrial: string | null; netSharpe: number; netSharpeTrial: string | null };
  /** Each trial's BSS, net Sharpe and (a directional trial, A5) buy-and-hold net Sharpe, in the order given. */
  trials: { id: string; bss: number; netSharpe: number; bhNetSharpe: number | null }[];
};

/**
 * The family's reality check on these panels, computed as runExploration's
 * family step computes a family line (scripts/v2/explore.ts): one panel state
 * per panel, shared by its trials; each trial (in the order given, the
 * ledger's) evaluated and re-scored on the draws; the identity check; then
 * realityCheck with A3's draws at stride 1 and no other option.
 */
export function familyCheck(panels: Partial<Record<PanelId, ExplorePanel>>, trials: readonly FamilyTrial[]): FamilyCheck {
  const states = new Map<PanelId, PanelState>();
  const stateOf = (id: PanelId): PanelState => {
    let st = states.get(id);
    if (!st) {
      const p = panels[id];
      if (!p) throw new Error(`calibrate: panel ${id} is not loaded`);
      st = panelState(p);
      states.set(id, st);
    }
    return st;
  };
  const evs = trials.map((t) => {
    const st = stateOf(t.spec.panel);
    if (t.quarantineDigest !== st.panel.quarantineDigest) throw new Error(`calibrate: trial ${t.specHash.slice(0, 12)} was run under another quarantine digest; it cannot be re-scored on these panels`);
    const ev = evaluateTrial(st, t.spec);
    if (ev.specHash !== t.specHash) throw new Error(`calibrate: trial ${t.specHash.slice(0, 12)}'s spec hashes to ${ev.specHash.slice(0, 12)}`);
    return ev;
  });
  const rts = evs.map((ev) => realityTrial(stateOf(ev.spec.panel), ev));
  for (const rt of rts) checkIdentity(rt);
  const rc = realityCheck(rts, { stride: 1 });
  // A calendar holds the trials that share one panel's outcomes; it is that panel's, as runExploration names it.
  const panelOf = new Map(evs.map((ev) => [ev.specHash, ev.spec.panel]));
  const calendars = rc.calendars.map((c) => {
    const st = states.get(panelOf.get(c.trials[0])!)!;
    return { panel: st.panel.id as string, window: [st.panel.months[c.window[0]], st.panel.months[c.window[1]]] as [Month, Month], L: c.L, draws: c.draws };
  });
  return {
    p: rc.p,
    pNetSharpe: rc.pNetSharpe,
    draws: rc.draws,
    finiteDraws: rc.finiteDraws,
    G: rc.G,
    calendars,
    observed: rc.observed,
    trials: evs.map((ev) => ({ id: ev.specHash, bss: ev.forecast.bss, netSharpe: ev.book.netSharpe, bhNetSharpe: ev.buyAndHold ? ev.buyAndHold.netSharpe : null })),
  };
}

/**
 * The family's reality check on the real explore-mode panels against its line,
 * as stepdown.ts reproduces A21's line: p and p on net Sharpe, draws, finite
 * draws, G, calendars, the trials and the observed best. A mismatch means the
 * replicates would compute another statistic than the one behind the line's p.
 */
export function lineReproduction(panels: Partial<Record<PanelId, ExplorePanel>>, trials: readonly FamilyTrial[], line: Pick<FamilyLine, "trials" | "realityCheck" | "observedBest">): { check: FamilyCheck | null; problems: string[] } {
  let fc: FamilyCheck;
  try {
    fc = familyCheck(panels, trials);
  } catch (e) {
    return { check: null, problems: [`the family's reality check on these panels failed: ${e instanceof Error ? e.message : String(e)}`] };
  }
  return { check: fc, problems: reproductionProblems(fc, line) };
}

/** Why a family check does not reproduce the family line (empty when it does): stepdown.ts's comparison, within sameNumber's tolerance. */
export function reproductionProblems(fc: FamilyCheck, line: Pick<FamilyLine, "trials" | "realityCheck" | "observedBest">): string[] {
  const f = line.realityCheck;
  const ob = line.observedBest;
  const num = (a: number | null, b: number) => (a === null ? Number.isNaN(b) : sameNumber(a, b));
  const mismatches = [
    JSON.stringify(fc.trials.map((t) => t.id)) !== JSON.stringify(line.trials) && "trials",
    !num(f.p, fc.p) && `p ${fc.p} vs ${f.p}`,
    !num(f.pNetSharpe, fc.pNetSharpe) && `p on net Sharpe ${fc.pNetSharpe} vs ${f.pNetSharpe}`,
    f.draws !== fc.draws && `draws ${fc.draws} vs ${f.draws}`,
    JSON.stringify(f.finiteDraws) !== JSON.stringify(fc.finiteDraws) && "finite draws",
    f.G !== fc.G && `G ${fc.G} vs ${f.G}`,
    JSON.stringify(f.calendars) !== JSON.stringify(fc.calendars) && "calendars",
    !(num(ob.bss, fc.observed.bss) && ob.bssTrial === fc.observed.bssTrial && num(ob.netSharpe, fc.observed.netSharpe) && ob.netSharpeTrial === fc.observed.netSharpeTrial) && "observed best",
  ].filter(Boolean) as string[];
  return mismatches.length ? [`the family's reality check on these panels does not reproduce its line (${mismatches.join("; ")})`] : [];
}

export type Replicate = {
  seed: number;
  familyP: number | null;
  draws: number;
  finiteDraws: { bss: number; netSharpe: number };
  G: number;
  calendars: FamilyCheck["calendars"];
  /** Per trial, in the line's order: BSS, net Sharpe and buy-and-hold net Sharpe (null where not finite, or for a relative trial). */
  trials: { bss: number | null; netSharpe: number | null; bhNetSharpe: number | null }[];
  seconds: number;
};

/** One null replicate: the family's null of every panel its trials use, then the family's reality check on them. */
export function replicate(cal: Pick<FamilyCalibration, "nullModel">, panels: Partial<Record<PanelId, ExplorePanel>>, trials: readonly FamilyTrial[], seed: number, o: Partial<Pick<NullInputs, "loadings" | "drifts">> = {}): Replicate {
  const t0 = Date.now();
  const nulls: Partial<Record<PanelId, ExplorePanel>> = {};
  for (const id of usedPanels(trials)) {
    const real = panels[id];
    if (!real) throw new Error(`calibrate: panel ${id} is not loaded`);
    nulls[id] = familyNullPanel(cal, real, seed, { loading: o.loadings?.[id], drifts: o.drifts?.[id] });
  }
  const fc = familyCheck(nulls, trials);
  return {
    seed,
    familyP: finiteOrNull(fc.p),
    draws: fc.draws,
    finiteDraws: fc.finiteDraws,
    G: fc.G,
    calendars: fc.calendars,
    trials: fc.trials.map((t) => ({ bss: finiteOrNull(t.bss), netSharpe: finiteOrNull(t.netSharpe), bhNetSharpe: t.bhNetSharpe === null ? null : finiteOrNull(t.bhNetSharpe) })),
    seconds: (Date.now() - t0) / 1000,
  };
}

/** Throws unless a replicate's G, draws and calendars (panel, window, length, draws) are the family line's. */
export function checkShape(r: Pick<Replicate, "seed" | "draws" | "G" | "calendars">, line: Pick<FamilyLine, "realityCheck">): void {
  const rc = line.realityCheck;
  const want = JSON.stringify(rc.calendars.map((c) => [c.panel, c.window, c.L, c.draws]));
  const got = JSON.stringify(r.calendars.map((c) => [c.panel, c.window, c.L, c.draws]));
  if (r.draws !== rc.draws || r.G !== rc.G || got !== want) throw new Error(`calibrate: replicate ${r.seed} has ${r.draws} draws, G ${r.G} and calendars ${got}, not the family line's (${rc.draws} draws, G ${rc.G}, ${want})`);
}

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

function aboutText(cal: FamilyCalibration): string {
  const R = cal.replicates;
  const k = Math.floor(cal.alpha * (R + 1) + 1e-9);
  const seeds = `seeds ${cal.firstSeed} to ${cal.firstSeed + R - 1}`;
  // The reading of A23's form is fixed here, before the run (A33 (b), A28): calibratedLevel's value decides as computed.
  const level = `the smaller of ${cal.alpha} and the ${k}th smallest of the ${R} replicate family p values, stepping down past ties so that at most ${k} replicates are at or below it (0 if none qualifies), so that under the null model the line's p is at or below it with probability at most ${k}/${R + 1}. It is a21.ts calibratedLevel's value, A23's form as A23's own calibration computed it (research/v2/stepdown-calibration.json): the ${k}th smallest p, stepped down past ties until at most ${k} replicates are at or below it, then the smaller of that and ${cal.alpha}. The rule applies to that value as computed; result.kthSmallest and result.tieStepBelowNominal record a tie step below ${cal.alpha} and decide nothing`;
  const keep = (what: string) => `SYNTHETIC: no real excess return enters a replicate except through ${what}; the calendars, members, missing months and inputs are kept. α* is calibrated for the family p under a complete null in this model only.`;
  const reproduced = (what: string) => `Before any replicate ran, the family's reality check on the real explore-mode ${what} reproduced its line (familyLine.reproduced), so the replicates compute the statistic behind the line's p.`;
  if (cal.family === "B")
    return `Family B's null-size calibration under amendment A33 (b) (research/v2/PROTOCOL.md section 13), ${POST_HOC_A33_LABEL}, computed once before the owner's section 6 review (scripts/v2/family-calibrate.ts). ${reproduced("panels")} Each replicate replaces the exploration members' excess returns on B's three panels (P2, P7, P9) with A23's null extended by A5's drift, r = exp(y) − 1 with y_it = μ_i + σ_i (b f_t + √(1 − b²) e_it): σ_i, b, f and e as in A23 (stepdown-calibrate.ts nullPanel: GARCH(1,1) with Student-t(5) innovations), μ_i the member's mean ln(1 + r) over its readable explore-mode months floored at 0; streams sfc32 from SHA-256 of "${B_STREAM}|<panel>|<seed>|<path>", ${seeds}. It recomputes trend_12 from the null returns, scores B's six ledgered trials of its grid-2 line (books centred on the climatology, A5) and runs the section 4 reality check with A3's draws at stride 1 as scripts/v2/explore.ts computes a family line, reproducing the line's G, calendars and draws; a family p that is not finite counts as not rejecting. result.level is α*_B (A23's form at section 1's level, owner's answer 2): ${level}. result.rule: entries 4 and 5 become binding (A12) iff B's family p on its latest line is at most α*_B; otherwise both are removed and neither is replaced. Also reported, deciding nothing, as A33 (b) declares: the share of replicates in which some B trial meets all of section 1's rule at α*_B (result.meetsRuleAtLevel), and each replicate's best net Sharpe beside its trial's buy-and-hold net Sharpe (A5) (replicates[].best), with the per-trial BSS, net Sharpe and buy-and-hold net Sharpe they come from (replicates[].trials). ${keep("each member's sd and drift and each panel's mean correlation")}`;
  return `Family F's null-size calibration under amendment A28 (research/v2/PROTOCOL.md section 11), a ${POST_HOC_A24_LABEL}, computed once before the owner's section 6 review (scripts/v2/family-calibrate.ts). ${reproduced("P13")} Each replicate replaces P13's exploration members' excess returns with A23's null unchanged (stepdown-calibrate.ts nullPanel: r = exp(y) − 1, y_it = σ_i (b f_t + √(1 − b²) e_it), GARCH(1,1) with Student-t(5) innovations), whose streams are A23's: sfc32 from SHA-256 of "${A23_STREAM}|<panel>|<seed>|<path>", ${seeds}. P13 keeps its explore-mode calendar, members, missing months, inputs (carry, eligible), averaging flag and publication gap (trial gap 3; the book's scale lagged by the publication gap, A27). The replicate scores F's two ledgered grid-3 trials and runs the section 4 reality check with A3's draws at stride 1 as scripts/v2/explore.ts computes a family line, reproducing the line's G, calendar and draws; a family p that is not finite counts as not rejecting. result.level is α*_F (A28): ${level}. result.rule: F's entry (entry 2 of A33's list) stays iff F's family p on its grid-3 line is at most α*_F; otherwise it is removed and not replaced. E's A28 calibration is not run: E placed no entry (its grid-3 line's p, ${E_LINE.p.toFixed(4)}, is above ${E_LINE.level}), so its α* could remove nothing, and A33's Stage 2 order names F's calibration only; this script computes no E replicate (P12, seeds 2001 to 2400) and no replicate of E's ρ diagnostic (seeds 2401 to 2800). ${keep("each member's sd and the panel's mean correlation")}`;
}

/** The calibration file's content. */
export function calibrationRecord(
  cal: FamilyCalibration,
  o: {
    reps: readonly Replicate[];
    line: FamilyLine;
    lineSha256: string;
    /** The family's reality check on the real panels, which reproduced the line (lineReproduction) before any replicate ran. */
    reproduced: { p: number | null; pNetSharpe: number | null };
    manifest: { key: string; sha256: string }[];
    quarantineDigests: Record<string, string>;
    /** HEAD and the commit state when the run started; headAtEnd, HEAD when the replicates were done (the rules and code unchanged between them). */
    git: { head: string | null; clean: boolean; headAtEnd?: string | null };
    /** The protocol's SHA-256 when the run started (it is the same when the replicates are done). */
    protocolSha256: string;
    panels: NullInputs["panels"];
    runAt: string;
    seconds: number;
  },
) {
  const R = o.reps.length;
  const lev = calibratedLevel(o.reps.map((r) => r.familyP), cal.alpha);
  const lineP = o.line.realityCheck.p;
  const holds = lineP !== null && lineP <= lev.level;
  // Section 1's rule at α*_B (A33 (b)): some trial with BSS > 0 and net Sharpe > 0, and the family p at most α*.
  const meets = (r: Replicate) => r.familyP !== null && r.familyP <= lev.level && r.trials.some((t) => t.bss !== null && t.bss > 0 && t.netSharpe !== null && t.netSharpe > 0);
  // The replicate's best net Sharpe (the first of equal ones) and its trial's buy-and-hold net Sharpe (A5).
  const best = (r: Replicate) => {
    let i = -1;
    r.trials.forEach((t, k) => {
      if (t.netSharpe !== null && (i < 0 || t.netSharpe > r.trials[i].netSharpe!)) i = k;
    });
    return i < 0 ? null : { trial: o.line.trials[i], netSharpe: r.trials[i].netSharpe!, bhNetSharpe: r.trials[i].bhNetSharpe };
  };
  // Only what A33 (b) declares, and for B only: A28 declares no such report for F, and its lock covers F's calibration.
  const a33 = cal.a33Reports;
  const nMeets = a33 ? o.reps.filter(meets).length : 0;
  // calibratedLevel (A23's form as A23's calibration computed it) steps down past ties at the k-th smallest p before taking
  // the smaller with the nominal level, so a tie above the nominal level can put α* below it. Its value decides as computed
  // (fixed before the run); kthSmallest and tieStepBelowNominal only record that case.
  const finite = o.reps.map((r) => r.familyP).filter((p): p is number => p !== null && Number.isFinite(p)).sort((a, b) => a - b);
  const kth = lev.k >= 1 && finite.length >= lev.k ? finite[lev.k - 1] : null;
  return {
    about: aboutText(cal),
    label: cal.label,
    runAt: o.runAt,
    git: o.git,
    protocolSha256: o.protocolSha256,
    config: {
      family: cal.family,
      amendment: cal.amendment,
      gridFile: cal.gridFile,
      replicates: cal.replicates,
      firstSeed: cal.firstSeed,
      lastSeed: cal.firstSeed + cal.replicates - 1,
      stride: cal.stride,
      alpha: cal.alpha,
      garch: CALIBRATION.garch,
      tDf: CALIBRATION.tDf,
      minCommonMonths: CALIBRATION.minCommonMonths,
      maxLoading2: CALIBRATION.maxLoading2,
      nullModel: cal.nullModel === "drift" ? "A23's null with A5's drift: μ_i = max(0, mean ln(1 + r) over the member's readable explore-mode months) (A33 (b))" : "A23's null unchanged (scripts/v2/stepdown-calibrate.ts nullPanel) (A28)",
      streams: `sfc32 from SHA-256 of "${cal.streamPrefix}|<panel>|<seed>|<path>", <path> "factor" or "member|<member id>"`,
    },
    familyLine: { sha256: o.lineSha256, gridFile: o.line.gridFile, p: lineP, draws: o.line.realityCheck.draws, G: o.line.realityCheck.G, stride: o.line.realityCheck.stride, calendars: o.line.realityCheck.calendars, reproduced: o.reproduced },
    entries: cal.entries,
    trials: o.line.trials.length,
    trialIds: o.line.trials,
    quarantineDigests: o.quarantineDigests,
    manifest: o.manifest,
    panels: o.panels,
    result: {
      level: lev.level,
      nominal: cal.alpha,
      k: lev.k,
      replicates: R,
      familyRejectionAtNominal: lev.rejectingAtNominal / R,
      familyRejectionAtLevel: lev.rejectingAtLevel / R,
      sizeAtLevel: { unconditionalAtMost: lev.k / (R + 1), conditionalIfOversized: conditionalSize(lev.k, R) },
      notFinite: o.reps.filter((r) => r.familyP === null).length,
      kthSmallest: kth,
      tieStepBelowNominal: kth !== null && kth > cal.alpha && lev.level < cal.alpha,
      draws: o.reps[0]?.draws ?? 0,
      seconds: o.seconds,
      rule: { familyP: lineP, level: lev.level, holds, decision: holds ? cal.decision.holds : cal.decision.fails, entries: cal.entries.map((e) => e.position) },
      ...(a33 ? { meetsRuleAtLevel: { replicates: nMeets, share: nMeets / R } } : {}),
    },
    replicates: o.reps.map((r) => ({ seed: r.seed, familyP: r.familyP, draws: r.draws, finiteDraws: r.finiteDraws, ...(a33 ? { meetsRuleAtLevel: meets(r), best: best(r), trials: r.trials } : {}) })),
  };
}

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/** Problems with a family line as the one the calibration names (empty when it is that line). */
export function lineProblems(cal: FamilyCalibration, line: FamilyLine, hash: string): string[] {
  const w = cal.line;
  const r = line.realityCheck;
  return [
    line.family !== cal.family && `family ${line.family}, not ${cal.family}`,
    line.gridFile !== cal.gridFile && `grid ${line.gridFile}, not ${cal.gridFile}`,
    hash !== w.sha256 && `SHA-256 ${hash.slice(0, 12)}…, not ${w.sha256.slice(0, 12)}…`,
    line.trials.length !== w.trials && `${line.trials.length} trials, not ${w.trials}`,
    r.p !== w.p && `p ${r.p}, not ${w.p}`,
    r.draws !== w.draws && `${r.draws} draws, not ${w.draws}`,
    r.G !== w.G && `G ${r.G}, not ${w.G}`,
    r.stride !== w.stride && `stride ${r.stride}, not ${w.stride}`,
    JSON.stringify(r.calendars) !== JSON.stringify(w.calendars) && "its calendars are not the ones named",
    cal.entries.some((e) => !line.trials.includes(e.specHash)) && "an entry the rule governs is not among its trials",
  ].filter(Boolean) as string[];
}

/** The family's latest line (it must be from the calibration's grid), its SHA-256 and the ledger's trials of the family, with what keeps them from being the ones the calibration names. */
export function familyTrials(cal: FamilyCalibration, root: string = ROOT): { line: FamilyLine | null; hash: string | null; trials: Trial[]; problems: string[] } {
  let found: { line: FamilyLine; hash: string };
  try {
    found = latestFamilyLine(path.join(root, FAMILIES_REL), cal.family, cal.gridFile);
  } catch (e) {
    return { line: null, hash: null, trials: [], problems: [`family ${cal.family}'s line: ${e instanceof Error ? e.message : String(e)}`] };
  }
  const { line, hash } = found;
  const trials = familyResults(readTrials(path.join(root, LEDGER_REL)), cal.family);
  const problems = lineProblems(cal, line, hash).map((x) => `family ${cal.family}'s latest line is not the one ${cal.amendment} names: ${x}`);
  if (JSON.stringify(trials.map((t) => t.specHash)) !== JSON.stringify(line.trials)) problems.push(`the ledger's family ${cal.family} trials are not its latest line's`);
  return { line, hash, trials, problems };
}

/** The files a run binds (commitState's rule files): RULE_FILES, (e)'s diagnostics (A33's order), the ledger, the family lines, the family's grid and its extra records (F: the A24 pins). */
export function calibrationRules(cal: Pick<FamilyCalibration, "gridFile" | "extraRules">): string[] {
  return [...RULE_FILES, A33_DIAGNOSTICS, LEDGER_REL, FAMILIES_REL, cal.gridFile, ...cal.extraRules];
}

/** The family's working directory in the git-ignored cache (.cache/v2/<family>-calibration): a real run's coordinator makes it before any replicate, by one coordinator only, and never removes it. */
export function calibrationDir(cal: Pick<FamilyCalibration, "family">, cacheRoot: string = V2_CACHE): string {
  return path.join(cacheRoot, `${cal.family.toLowerCase()}-calibration`);
}

/** The file in the working directory that names the run that made it: a second run's refusal quotes it. */
export const RUN_FILE = "coordinator.json";

type RunInfo = { family: string; pid: number; startedAt: string; head: string | null; argv: string[] };

/** The run that made the working directory, as its run file names it, and whether a process with that pid runs now. */
function runInfoText(dir: string): string {
  const file = path.join(dir, RUN_FILE);
  if (!existsSync(file)) return `no ${RUN_FILE} names the run`;
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as RunInfo;
    let running = "no process has that pid now";
    try {
      process.kill(r.pid, 0);
      running = "a process with that pid is running";
    } catch (e) {
      if ((e as { code?: string }).code === "EPERM") running = "a process with that pid is running";
    }
    return `pid ${r.pid}, started ${r.startedAt} at commit ${r.head ?? "none"}: ${(r.argv ?? []).join(" ")}; ${running}`;
  } catch {
    return `${RUN_FILE} does not parse`;
  }
}

/** Before any panel is read: why a real run must not start (empty when it may). cacheRoot is the git-ignored cache root (V2_CACHE for ROOT). */
export function setupRefusals(cal: FamilyCalibration, o: { root?: string; git?: Git; cacheRoot?: string } = {}): string[] {
  return setupCheck(cal, o).refusals;
}

/** setupRefusals, with the commit state of the rules and code it found (cs): a real run's start, taken before any panel is read. */
function setupCheck(cal: FamilyCalibration, o: { root?: string; git?: Git; cacheRoot?: string } = {}): { refusals: string[]; cs: CommitState } {
  const root = o.root ?? ROOT;
  const git = o.git ?? realGit;
  const cacheRoot = o.cacheRoot ?? cacheRootOf(root);
  const out: string[] = [];
  const outAbs = path.join(root, cal.outFile);
  if (existsSync(outAbs)) out.push(`${cal.outFile} exists`);
  if (committedText(cal.outFile, git) !== null) out.push(`${cal.outFile} is committed`);
  else {
    const h = historyProblem(cal.outFile, git, `it was committed and then removed: ${cal.amendment}'s calibration runs once`);
    if (h) out.push(h);
  }
  const dir = path.dirname(outAbs);
  const staged = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(`${path.basename(outAbs)}${STAGED}`)) : [];
  for (const f of staged) out.push(`a staged ${f} exists (a calibration was started)`);
  // The working directory a run makes before its first replicate: it outlives an uncommitted record removed by hand,
  // git stash -u, git clean -f or git checkout, so the step does not reopen.
  const work = calibrationDir(cal, cacheRoot);
  const workRel = path.relative(root, work).split(path.sep).join("/");
  if (existsSync(work)) out.push(`${workRel} exists: a family ${cal.family} calibration started there (${runInfoText(work)}) (${cal.amendment}: it runs once; if that run stopped before writing its record, remove the directory by hand and say so in the write-up)`);
  if (!cacheIgnored(work, root, git, RUN_FILE)) out.push(`${workRel} is not git-ignored (the working directory must outlive git stash -u and git clean -f)`);
  const cs = commitState(calibrationRules(cal), CODE_PATHS, git);
  if (!cs.ok) {
    const why = [...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules, ...cs.dirtyCode, ...(cs.head ? [] : ["no git HEAD"])];
    out.push(`the rules, (e)'s diagnostics, the ledger, the family lines, the grid and the lab's code must be committed and unchanged from HEAD (${why.slice(0, 8).join("; ")})`);
  }
  if (committedText(A33_DIAGNOSTICS, git) === null) out.push(`${A33_DIAGNOSTICS} is not committed: A33's Stage 2 order runs (e)'s diagnostics first`);
  out.push(...laterStepProblems(root, git, cacheRoot));
  if (cal.family === "F") out.push(...eLineProblems(root));
  out.push(...familyTrials(cal, root).problems);
  return { refusals: out, cs };
}

/** A33's order: a later Stage 2 step (LATER_STEPS) has run or started: its record exists or is in git history, its working directory exists, or the ledger holds a trial of its family or families.jsonl a line of it. The calibrations (step 2) come first. */
export function laterStepProblems(root: string = ROOT, git: Git = realGit, cacheRoot: string = cacheRootOf(root)): string[] {
  let trials: Trial[];
  let lines: FamilyLine[];
  try {
    trials = readTrials(path.join(root, LEDGER_REL));
    const fam = path.join(root, FAMILIES_REL);
    lines = existsSync(fam) ? parseFamilyLines(readFileSync(fam, "utf8")) : [];
  } catch (e) {
    return [`A33's order cannot be checked: ${e instanceof Error ? e.message : String(e)}`];
  }
  return laterA33Steps(2, "B's and F's calibrations (step 2)", { root, cacheRoot, git, trials, lines });
}

/** F's record says E placed no entry, so E's A28 calibration is not run: that holds while E's latest line is grid 3's, its p above A28's 0.05 (E_LINE). */
export function eLineProblems(root: string = ROOT): string[] {
  const why = "F's record says E placed no entry, so E's A28 calibration is not run";
  try {
    const p = latestFamilyLine(path.join(root, FAMILIES_REL), E_LINE.family, E_LINE.gridFile).line.realityCheck.p;
    return p === E_LINE.p && p > E_LINE.level ? [] : [`family E's grid-3 line has p ${p}, not ${E_LINE.p}: ${why}`];
  } catch (e) {
    return [`family E's line: ${e instanceof Error ? e.message : String(e)} (${why})`];
  }
}

/** Once the panels are loaded: why their data are not the family line's (empty when they are). */
export function panelRefusals(o: { line: FamilyLine; trials: readonly FamilyTrial[]; panels: Partial<Record<PanelId, Pick<ExplorePanel, "quarantineDigest">>>; used: readonly SourceHash[]; git?: Git }): string[] {
  const out: string[] = [];
  for (const t of o.trials) {
    const p = o.panels[t.spec.panel];
    if (!p) out.push(`panel ${t.spec.panel} is not loaded`);
    else if (t.quarantineDigest !== p.quarantineDigest) out.push(`trial ${t.specHash.slice(0, 12)} was run under quarantine digest ${t.quarantineDigest.slice(0, 12)}…, not ${t.spec.panel}'s ${p.quarantineDigest.slice(0, 12)}…`);
  }
  for (const [id, d] of Object.entries(o.line.quarantineDigests)) {
    const p = o.panels[id as PanelId];
    if (p && p.quarantineDigest !== d) out.push(`the family line records ${id}'s quarantine digest ${d.slice(0, 12)}…, not ${p.quarantineDigest.slice(0, 12)}…`);
  }
  const notCommitted = uncommittedSources(o.used, MANIFEST_REL, o.git ?? realGit);
  if (notCommitted.length) out.push(`raw file versions the panels read are not in the committed manifest (${notCommitted.slice(0, 5).join(", ")})`);
  // The line's manifest lists every file of its run; the calibration's panels read a subset of them.
  const recorded = new Map(o.line.manifest.map((m) => [m.key, m.sha256]));
  for (const u of o.used) {
    const want = recorded.get(u.key);
    if (want === undefined) out.push(`${u.key} is not among the raw files the family line recorded`);
    else if (want !== u.sha256) out.push(`${u.key}: the cached version ${u.sha256.slice(0, 12)}… is not the one the family line recorded (${want.slice(0, 12)}…)`);
  }
  return out;
}

/** Trials that do not re-score on these panels to their ledger line (A20's check, as runExploration makes it): the data are not the ones the line was computed on. */
export function rescoreProblems(panels: Partial<Record<PanelId, ExplorePanel>>, trials: readonly Pick<Trial, "specHash" | "spec" | "metrics">[]): string[] {
  const states = new Map<PanelId, PanelState>();
  const out: string[] = [];
  for (const t of trials) {
    const p = panels[t.spec.panel];
    if (!p) {
      out.push(`panel ${t.spec.panel} is not loaded`);
      continue;
    }
    if (!states.has(p.id)) states.set(p.id, panelState(p));
    const ev = evaluateTrial(states.get(p.id)!, t.spec);
    const same = sameNumber(t.metrics?.bss ?? NaN, ev.forecast.bss) && sameNumber(t.metrics?.netSharpe ?? NaN, ev.book.netSharpe);
    if (!same) out.push(`trial ${t.specHash.slice(0, 12)} (${t.spec.panel}/${t.spec.signal}/h${t.spec.h}) re-scored on these panels differs from its ledger line (did the data change?)`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The coordinator and its workers
// ---------------------------------------------------------------------------

const TOKEN_ENV = "V2_FAMILY_CALIBRATION_TOKEN";
/** The coordinator's pid, which it passes to its workers beside the token: their parent while it runs. */
export const COORDINATOR_ENV = "V2_FAMILY_CALIBRATION_COORDINATOR";
const LOCK = "coordinator.lock";
const MAX_WORKERS = 16;

/**
 * A worker's check that its coordinator still runs, made at once and before
 * each replicate: the coordinator spawns the worker itself and passes its own
 * pid in COORDINATOR_ENV, and the check throws once that pid is no longer the
 * worker's parent. The passed pid shows a coordinator that was gone even before
 * the worker started (its parent is then already another process), which the
 * parent the worker finds at start would not. Without a passed pid the worker
 * does not run (it runs only under its coordinator).
 */
export function coordinatorCheck(from: number, to: number, env: Readonly<Record<string, string | undefined>> = process.env, ppid: () => number = () => process.ppid): () => void {
  const text = env[COORDINATOR_ENV] ?? "";
  const coordinator = /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : null;
  if (coordinator === null) throw new Error(`calibrate: worker ${from}-${to}: ${COORDINATOR_ENV} does not name its coordinator's pid; a worker runs only under its coordinator`);
  return () => {
    if (ppid() !== coordinator) throw new Error(`calibrate: worker ${from}-${to}: its coordinator (pid ${coordinator}) is gone; stopping`);
  };
}

/** The coordinator's start, which it passes to its workers beside its pid: "<commit> <the protocol's SHA-256>". */
export const START_ENV = "V2_FAMILY_CALIBRATION_START";

/** START_ENV's value: the run's start commit and the protocol's SHA-256 it read. */
export function startText(start: { head: string; protocolSha256: string }): string {
  return `${start.head} ${start.protocolSha256}`;
}

/**
 * A worker's check, once node has loaded its code and before it reads
 * anything, that the rules, the code and the protocol are its coordinator's
 * start (START_ENV): treeChanges against the start commit, so they are clean
 * and unchanged from it, whether or not HEAD moved by a commit that changes
 * none of them. The worker loads this file from disk when its coordinator
 * spawns it, after the coordinator's last check before the replicates: this
 * binds the code it loaded to the commit the record names. Throws otherwise,
 * and when no start was passed (a worker runs only under its coordinator).
 */
export function workerStartCheck(cal: Pick<FamilyCalibration, "gridFile" | "extraRules">, from: number, to: number, o: { env?: Readonly<Record<string, string | undefined>>; git?: Git; root?: string } = {}): void {
  const m = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{64})$/.exec((o.env ?? process.env)[START_ENV] ?? "");
  if (!m) throw new Error(`calibrate: worker ${from}-${to}: ${START_ENV} does not name its coordinator's start; a worker runs only under its coordinator`);
  const t = treeChanges({ head: m[1] }, calibrationRules(cal), o.git ?? realGit, path.join(o.root ?? ROOT, PROTOCOL_REL), m[2]);
  if (t.problems.length) throw new Error(`calibrate: worker ${from}-${to}: the rules, the code or the protocol are not its coordinator's start (${t.problems.slice(0, 8).join("; ")}); stopping`);
}

/** The lock's content: the token, bound to the family. */
export function lockText(cal: Pick<FamilyCalibration, "family">, token: string): string {
  return `${cal.family}|${token}`;
}

/** Throws unless this is a worker of the family's coordinator (its token, bound to the family, in the lock beside its output) on seeds within the family's. */
export function checkWorker(cal: Pick<FamilyCalibration, "family" | "firstSeed" | "replicates">, from: number, to: number, outFile: string, token: string | undefined): void {
  const lock = path.join(path.dirname(path.resolve(outFile)), LOCK);
  if (!token || !existsSync(lock) || readFileSync(lock, "utf8") !== lockText(cal, token)) throw new Error(`calibrate: a worker runs only under family ${cal.family}'s coordinator`);
  const first = cal.firstSeed;
  const last = first + cal.replicates - 1;
  if (!(Number.isInteger(from) && Number.isInteger(to) && first <= from && from <= to && to <= last)) throw new Error(`calibrate: worker seeds ${from}..${to} are outside family ${cal.family}'s ${first}..${last}`);
}

/** One worker's share of the replicates: seeds from..to, written to file. */
export type Job = { from: number; to: number; file: string };

/** The family's seeds split into at most `workers` consecutive runs, each written to its file in dir. */
export function calibrationJobs(cal: Pick<FamilyCalibration, "firstSeed" | "replicates">, workers: number, dir: string): Job[] {
  const first = cal.firstSeed;
  const last = first + cal.replicates - 1;
  const per = Math.ceil(cal.replicates / workers);
  const jobs: Job[] = [];
  for (let w = 0; w < workers; w++) {
    const from = first + w * per;
    const to = Math.min(last, from + per - 1);
    if (from <= to) jobs.push({ from, to, file: path.join(dir, `worker-${w}.jsonl`) });
  }
  return jobs;
}

/** What every replicate of a run reads: the family's real panels, its ledgered trials, the null inputs taken from the panels, and its line. */
export type ReplicateContext = { cal: FamilyCalibration; panels: Partial<Record<PanelId, ExplorePanel>>; trials: readonly FamilyTrial[]; inputs: NullInputs; line: FamilyLine };

/**
 * A job's replicates, in seed order: before each, the caller's check (a
 * worker's: its coordinator is still there); then the replicate, checked against
 * the line's shape, and every line so far written to the job's file.
 */
export function writeReplicates(ctx: ReplicateContext, job: Job, o: { beforeEach?: (seed: number) => void; log?: (line: string) => void } = {}): void {
  const lines: string[] = [];
  for (let seed = job.from; seed <= job.to; seed++) {
    o.beforeEach?.(seed);
    const r = replicate(ctx.cal, ctx.panels, ctx.trials, seed, ctx.inputs);
    checkShape(r, ctx.line);
    lines.push(JSON.stringify(r));
    writeFileSync(job.file, `${lines.join("\n")}\n`);
    o.log?.(`worker ${job.from}-${job.to}: seed ${seed} done in ${r.seconds.toFixed(0)} s`);
  }
}

async function loadFamilyPanels(trials: readonly Pick<Trial, "spec">[]): Promise<Partial<Record<PanelId, ExplorePanel>>> {
  const ids = usedPanels(trials);
  const all = await loadExplorePanels({ panels: ids });
  const out: Partial<Record<PanelId, ExplorePanel>> = {};
  for (const id of ids) {
    assertExplorePanel(all[id]!);
    out[id] = all[id];
  }
  return out;
}

async function worker(cal: FamilyCalibration, from: number, to: number, outFile: string): Promise<void> {
  const token = process.env[TOKEN_ENV];
  checkWorker(cal, from, to, outFile, token);
  // The coordinator is this process's parent, and passed its pid. Once it is gone (stopped by a signal, or killed, even
  // before this worker started), the worker stops, now or before its next replicate, rather than compute for nobody.
  const coordinatorThere = coordinatorCheck(from, to);
  coordinatorThere();
  // Its code is loaded: the rules, the code and the protocol must still be the coordinator's start, so the code it runs
  // is the commit the record names.
  workerStartCheck(cal, from, to);
  const ft = familyTrials(cal);
  if (!ft.line || ft.problems.length) throw new Error(`calibrate: ${ft.problems.join("; ")}`);
  const ids = usedPanels(ft.trials);
  const panels = await loadFamilyPanels(ft.trials);
  const problems = panelRefusals({ line: ft.line, trials: ft.trials, panels, used: manifestHashes(ids.map((id) => panels[id]!)) });
  if (problems.length) throw new Error(`calibrate: worker ${from}-${to}: ${problems.join("; ")}`);
  const inputs = nullInputs(cal, panels, ids);
  writeReplicates(
    { cal, panels, trials: ft.trials, inputs, line: ft.line },
    { from, to, file: outFile },
    {
      beforeEach: () => {
        coordinatorThere();
        checkWorker(cal, from, to, outFile, token);
      },
      log: (l) => console.log(l),
    },
  );
}

function runWorker(cal: FamilyCalibration, script: string, from: number, to: number, outFile: string, token: string, start: string, children: ChildProcess[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", script, "--family", cal.family, "--worker", String(from), String(to), outFile], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, [TOKEN_ENV]: token, [COORDINATOR_ENV]: String(process.pid), [START_ENV]: start } });
    children.push(child);
    child.on("exit", (code, signal) => (code === 0 ? resolve() : reject(new Error(`worker ${from}-${to} exited with ${code ?? signal}`))));
  });
}

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * The real run's replicates: one worker process per job, under this
 * coordinator. A worker's failure stops the others; so does SIGINT, SIGTERM or
 * SIGHUP to the coordinator, which then exits. The working directory keeps what
 * they wrote. The workers run this file (the tests give another script), with
 * the run's start, which each checks once its code is loaded (workerStartCheck).
 */
export async function spawnWorkers(jobs: readonly Job[], o: { cal: FamilyCalibration; token: string; dir: string; start: { head: string; protocolSha256: string }; script?: string }): Promise<void> {
  const script = o.script ?? fileURLToPath(import.meta.url);
  const start = startText(o.start);
  const children: ChildProcess[] = [];
  const stopAll = () => {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGTERM");
  };
  const onSignal = (signal: NodeJS.Signals) => {
    stopAll();
    console.error(`calibrate: ${signal}: the workers were stopped; ${o.dir} keeps what they wrote, and a second run refuses while it exists`);
    process.exit(128 + (constants.signals[signal] ?? 0));
  };
  for (const s of STOP_SIGNALS) process.on(s, onSignal);
  try {
    await Promise.all(jobs.map((j) => runWorker(o.cal, script, j.from, j.to, j.file, o.token, start, children)));
  } catch (e) {
    stopAll();
    throw e;
  } finally {
    for (const s of STOP_SIGNALS) process.off(s, onSignal);
  }
}

function printInputs(inputs: NullInputs, log: (line: string) => void): void {
  for (const [id, p] of Object.entries(inputs.panels)) {
    const l = p.loading;
    log(`  ${id}: ${p.members} members; loading b ${l.b.toFixed(3)} (mean pairwise correlation ${l.meanCorrelation.toFixed(3)} over ${l.pairs} pairs)`);
    const d = p.drift;
    if (d) log(`  ${id}: drift μ (A33 (b)): ${d.floored} of ${d.readable} members floored at 0, ${d.positive} positive`);
  }
}

/** The rules and code now against the run's start (empty when nothing changed): commitState again; every rule file and code path unchanged between the two HEADs (git diff); the protocol's SHA-256. */
export function treeChanges(start: Pick<CommitState, "head">, rules: readonly string[], git: Git, protocolFile: string, protocolSha256: string): { head: string | null; problems: string[] } {
  const end = commitState(rules, CODE_PATHS, git);
  const problems = [...end.untracked.map((f) => `not committed: ${f}`), ...end.dirtyRules, ...end.dirtyCode, ...(end.head ? [] : ["no git HEAD"])];
  if (end.head && start.head && end.head !== start.head) {
    try {
      const files = git(["diff", "--name-only", start.head, end.head, "--", ...rules, ...CODE_PATHS])
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      problems.push(...files.map((f) => `${f} differs between ${start.head!.slice(0, 12)} and ${end.head!.slice(0, 12)}`));
    } catch (e) {
      problems.push(`git cannot compare ${start.head} with ${end.head} (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`);
    }
  }
  if (!existsSync(protocolFile) || fileSha(protocolFile) !== protocolSha256) problems.push(`${PROTOCOL_REL}'s SHA-256 is not the one the run started with`);
  return { head: end.head, problems };
}

/** The refusal when the rules, the code or the protocol are no longer the run's start once its panels are loaded (treeChanges' problems). */
function loadedRefusal(problems: readonly string[]): string {
  return `the tree changed while the panels loaded (${problems.slice(0, 8).join("; ")})`;
}

/** Writes a file that must not exist, whole or not at all: a temporary file and a hard link, which, unlike a rename, fails when the file exists. */
function writeOnce(file: string, text: string, shown: string): void {
  const tmp = `${file}${STAGED}${process.pid}`;
  writeFileSync(tmp, text, { flag: "wx" });
  try {
    linkSync(tmp, file);
  } catch (e) {
    unlinkSync(tmp);
    if ((e as { code?: string }).code === "EEXIST") throw new Error(`${shown} appeared while the calibration ran; nothing written`);
    throw e;
  }
  unlinkSync(tmp);
}

const refusing = (refusals: readonly string[]) => new Error(`refusing to run the calibration:\n  ${refusals.join("\n  ")}`);

export type CalibrationRecord = ReturnType<typeof calibrationRecord>;

export type CalibrationDeps = {
  /** The repository root (ROOT). */
  root?: string;
  /** The git-ignored cache root that holds the family's working directory (V2_CACHE for ROOT). */
  cacheRoot?: string;
  git?: Git;
  /** The panels the family's trials use, in explore mode (loadExplorePanels). */
  loadPanels?: (trials: readonly Pick<Trial, "spec">[]) => Promise<Partial<Record<PanelId, ExplorePanel>>>;
  /** The manifest entries of the raw files the panels read (manifestHashes). */
  manifestHashes?: (panels: readonly ExplorePanel[]) => SourceHash[];
  /** Worker processes, 1 to 16 (default 4). */
  workers?: number;
  /** Computes the jobs' replicates into their files: by default one worker process per job under this coordinator, which reads the repository at ROOT (the tests compute them in this process, with writeReplicates). */
  runReplicates?: (jobs: readonly Job[], ctx: ReplicateContext & { dir: string; token: string }) => Promise<void>;
  /**
   * What scripts/v2/launch.ts found before node loaded this file's code, as the
   * CLI passes it: null when this file was started without it. The run refuses
   * (and --time reports) unless it launched the run and found the start's commit
   * with nothing changed (launchProblems). Left out by a call that is not the
   * CLI's (the tests, in their own repositories): not checked then.
   */
  launch?: Launch | null;
  now?: () => Date;
  log?: (line: string) => void;
};

/** The command that starts a calibration through scripts/v2/launch.ts. */
const LAUNCH_COMMAND = "npm run v2:family-calibrate -- --family B|F";

/**
 * The calibration, once (a real run): the refusals before any panel is read
 * (setupRefusals, and the launch's when the CLI passes one), whose commit
 * state, with the protocol's SHA-256 read then, is the run's start, which the
 * record names; the panels, their raw files and
 * the line's reproduction on them; the rules, the code and the protocol
 * compared with the start; the working directory, made by one coordinator only
 * and never removed; the replicates; and the record, written once, only if the
 * rules, the code and the protocol are then still the start's.
 */
export async function runFamilyCalibration(cal: FamilyCalibration, deps: CalibrationDeps = {}): Promise<{ record: CalibrationRecord; outFile: string; dir: string }> {
  const root = deps.root ?? ROOT;
  const cacheRoot = deps.cacheRoot ?? cacheRootOf(root);
  const git = deps.git ?? realGit;
  const log = deps.log ?? ((l: string) => console.log(l));
  const now = deps.now ?? (() => new Date());
  const workers = deps.workers ?? 4;
  if (!Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS) throw new Error(`--workers must be an integer from 1 to ${MAX_WORKERS}`);
  if (!deps.runReplicates && root !== ROOT) throw new Error("calibrate: worker processes read the repository at ROOT; another root needs runReplicates");
  const repoRel = (abs: string) => path.relative(root, abs).split(path.sep).join("/");

  // Once, in A33's order, from a committed tree, on the family line's trials and raw files. The run's start is taken here,
  // before any panel is read: the commit and the protocol. The record and coordinator.json name it, and the rules, the
  // code and the protocol are compared with it once the panels are loaded and again once the replicates are done. It is
  // the code this process loaded when scripts/v2/launch.ts found the same commit, with nothing changed, before node
  // loaded this file (launchProblems); each worker checks it once its own code is loaded (workerStartCheck).
  const pre = setupCheck(cal, { root, git, cacheRoot });
  const launched = deps.launch === undefined ? [] : launchProblems(deps.launch, pre.cs.head, LAUNCH_COMMAND);
  if (pre.refusals.length || launched.length) throw refusing([...pre.refusals, ...launched]);
  const start = pre.cs;
  const rules = calibrationRules(cal);
  const protocolFile = path.join(root, PROTOCOL_REL);
  const protocolSha256 = fileSha(protocolFile);
  const ft = familyTrials(cal, root);
  const line = ft.line!;
  const ids = usedPanels(ft.trials);
  const panels = await (deps.loadPanels ?? loadFamilyPanels)(ft.trials);
  const used = (deps.manifestHashes ?? manifestHashes)(ids.map((id) => panels[id]!));
  // The line must reproduce on these panels before any replicate runs (stepdown.ts's precedent for A21's line).
  const rep = lineReproduction(panels, ft.trials, line);
  const post = [...panelRefusals({ line, trials: ft.trials, panels, used, git }), ...rescoreProblems(panels, ft.trials), ...rep.problems];
  if (post.length || !rep.check) throw refusing(post);
  log(`family ${cal.family}: the reality check on the real panels reproduced its line (${rep.check.draws} draws, G ${rep.check.G})`);
  const inputs = nullInputs(cal, panels, ids);
  printInputs(inputs, log);
  // The panels are loaded and the line reproduced: before the working directory is made, the rules, the code and the
  // protocol must still be the start's. A commit meanwhile may move HEAD, but not change them: the workers, spawned
  // next, load the code as it is then, check it against the start (workerStartCheck), and the record names the start.
  const loaded = treeChanges(start, rules, git, protocolFile, protocolSha256);
  if (loaded.problems.length) throw refusing([`${loadedRefusal(loaded.problems)}; nothing was written, and no working directory was made`]);

  // The working directory: made here, before any replicate, by one coordinator only (mkdir fails when it exists), and
  // never removed, so a second run refuses while it exists (setupRefusals), whether or not this one writes its record.
  const dir = calibrationDir(cal, cacheRoot);
  mkdirSync(path.dirname(dir), { recursive: true });
  try {
    mkdirSync(dir);
  } catch (e) {
    if ((e as { code?: string }).code === "EEXIST") throw refusing([`${repoRel(dir)} appeared after the checks: another family ${cal.family} calibration started (${runInfoText(dir)})`]);
    throw e;
  }
  const info: RunInfo = { family: cal.family, pid: process.pid, startedAt: now().toISOString(), head: start.head, argv: process.argv.slice(1) };
  writeFileSync(path.join(dir, RUN_FILE), `${JSON.stringify(info)}\n`, { flag: "wx" });
  const token = randomBytes(24).toString("hex");
  writeFileSync(path.join(dir, LOCK), lockText(cal, token), { flag: "wx" });
  const jobs = calibrationJobs(cal, workers, dir);
  log(`${jobs.length} workers write to ${repoRel(dir)}`);
  const t0 = Date.now();
  const ctx: ReplicateContext = { cal, panels, trials: ft.trials, inputs, line };
  await (deps.runReplicates ?? ((js) => spawnWorkers(js, { cal, token, dir: repoRel(dir), start: { head: start.head!, protocolSha256 } })))(jobs, { ...ctx, dir, token });
  const seconds = (Date.now() - t0) / 1000;
  const first = cal.firstSeed;
  const reps: Replicate[] = jobs.flatMap((j) => readFileSync(j.file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Replicate)).sort((a, b) => a.seed - b.seed);
  if (reps.length !== cal.replicates || reps.some((r, i) => r.seed !== first + i)) throw new Error("calibration: replicates missing");
  for (const r of reps) checkShape(r, line);

  // The record binds the run's start: the rules, the code and the protocol must still be the start's now.
  const end = treeChanges(start, rules, git, protocolFile, protocolSha256);
  if (end.problems.length) throw refusing([`the rules or the code changed while the replicates ran (${end.problems.slice(0, 8).join("; ")}); nothing was written, and the replicates stay in ${repoRel(dir)}`]);
  const digests: Record<string, string> = {};
  for (const id of ids) digests[id] = panels[id]!.quarantineDigest;
  const out = calibrationRecord(cal, {
    reps,
    line,
    lineSha256: ft.hash!,
    reproduced: { p: finiteOrNull(rep.check.p), pNetSharpe: finiteOrNull(rep.check.pNetSharpe) },
    manifest: used.map((m) => ({ key: m.key, sha256: m.sha256 })),
    quarantineDigests: digests,
    git: { head: start.head, clean: start.ok, headAtEnd: end.head },
    protocolSha256,
    panels: inputs.panels,
    runAt: now().toISOString(),
    seconds,
  });
  const outAbs = path.join(root, cal.outFile);
  writeOnce(outAbs, `${JSON.stringify(out, null, 1)}\n`, cal.outFile);
  const res = out.result;
  log(`done: α*_${cal.family} = ${res.level} (k = ${res.k} of ${res.replicates}; family rejection at the nominal ${cal.alpha}: ${res.familyRejectionAtNominal.toFixed(3)}; at α*: ${res.familyRejectionAtLevel.toFixed(3)}; not finite: ${res.notFinite}); wrote ${cal.outFile}`);
  log(`rule: the line's p ${res.rule.familyP} is ${res.rule.holds ? "at most" : "above"} α*_${cal.family}: ${res.rule.decision}`);
  if (res.tieStepBelowNominal) log(`note: α*_${cal.family} is below ${cal.alpha} because calibratedLevel stepped down past a tie at the ${res.k}th smallest p (${res.kthSmallest}), which is above ${cal.alpha}; α* as computed decides (A23's form, fixed before the run), and result.tieStepBelowNominal records the case`);
  log(`commit ${cal.outFile} now, before family I's grid and the owner's section 6 review (A33's order); ${repoRel(dir)} stays, so the step does not run again`);
  return { record: out, outFile: outAbs, dir };
}

/** --time's exit status: 2 when it reports a refusal or a replicate whose shape is not the line's (a no-go, though nothing failed), else 0. */
export function timeStatus(r: { refusals: readonly string[]; shapeProblem: string | null }): 0 | 2 {
  return r.refusals.length || r.shapeProblem !== null ? 2 : 0;
}

/**
 * --time: the refusals a real run would meet now (reported, not enforced: the
 * ones before any panel is read, the launch's when the CLI passes one, the
 * ones once the panels are loaded, and, as a real run checks before it makes
 * its working directory, a change of the rules, the code or the protocol since
 * this run's own start), the line's
 * reproduction on the real panels, and one replicate at seed 0, which is not a
 * calibration seed and whose p is never shown. Writes nothing and makes no
 * directory. status is the CLI's exit status (timeStatus).
 */
export async function timeFamilyCalibration(cal: FamilyCalibration, deps: Omit<CalibrationDeps, "runReplicates" | "now"> = {}): Promise<{ seconds: number; refusals: string[]; shapeProblem: string | null; status: 0 | 2 }> {
  const root = deps.root ?? ROOT;
  const cacheRoot = deps.cacheRoot ?? cacheRootOf(root);
  const git = deps.git ?? realGit;
  const log = deps.log ?? ((l: string) => console.log(l));
  const workers = deps.workers ?? 4;
  // As a real run: the refusals before any panel is read, the launch's, and the start (the commit state and the
  // protocol's SHA-256).
  const pre = setupCheck(cal, { root, git, cacheRoot });
  const launched = deps.launch === undefined ? [] : launchProblems(deps.launch, pre.cs.head, LAUNCH_COMMAND);
  const rules = calibrationRules(cal);
  const protocolFile = path.join(root, PROTOCOL_REL);
  const protocolSha256 = existsSync(protocolFile) ? fileSha(protocolFile) : "";
  const ft = familyTrials(cal, root);
  if (!ft.line) throw new Error(ft.problems.join("; "));
  const ids = usedPanels(ft.trials);
  const panels = await (deps.loadPanels ?? loadFamilyPanels)(ft.trials);
  // The real-data statistic behind the line, not a replicate's: its p is the line's, committed, and printed only beside
  // the line's in a mismatch.
  const t1 = Date.now();
  const rep = lineReproduction(panels, ft.trials, ft.line);
  log(`  the family's reality check on the real panels ${rep.problems.length ? "does NOT reproduce" : "reproduces"} its line (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
  const used = (deps.manifestHashes ?? manifestHashes)(ids.map((id) => panels[id]!));
  const post = [...panelRefusals({ line: ft.line, trials: ft.trials, panels, used, git }), ...rescoreProblems(panels, ft.trials), ...rep.problems];
  for (const id of ids) {
    const p = panels[id]!;
    log(`  ${id}: ${p.members.length} members, calendar ${p.months[0]}..${p.months[p.months.length - 1]}, explored from ${p.explorationFrom}, averaged ${p.averaged === true}, publication gap ${p.publicationGap ?? 0}`);
  }
  const inputs = nullInputs(cal, panels, ids);
  printInputs(inputs, log);
  // Where a real run checks the tree before its working directory: against a clean start only (a start that is not
  // clean is a refusal above already).
  const loaded = pre.cs.ok ? treeChanges(pre.cs, rules, git, protocolFile, protocolSha256).problems : [];
  const refusals = [...pre.refusals, ...launched, ...post, ...(loaded.length ? [loadedRefusal(loaded)] : [])];
  log(refusals.length ? `a real run would be REFUSED now:\n  ${refusals.join("\n  ")}` : "a real run would not be refused now");
  const r = replicate(cal, panels, ft.trials, 0, inputs);
  // A shape other than the line's stops a real run's workers at their first replicate (writeReplicates): a no-go too.
  let shapeProblem: string | null = null;
  try {
    checkShape(r, ft.line);
  } catch (e) {
    shapeProblem = e instanceof Error ? e.message : String(e);
  }
  log(`TIMING ONLY (seed 0, not a calibration replicate; its p is not shown): ${r.draws} draws, G ${r.G}; the replicate's shape ${shapeProblem === null ? "matches the family line's" : `does NOT match the family line's: ${shapeProblem}`}`);
  log(`  ${r.seconds.toFixed(1)} s; ${cal.replicates} replicates on ${workers} workers take about ${((r.seconds * cal.replicates) / workers / 3600).toFixed(2)} h`);
  return { seconds: r.seconds, refusals, shapeProblem, status: timeStatus({ refusals, shapeProblem }) };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * The CLI, as scripts/v2/launch.ts runs it (npm run v2:family-calibrate):
 * launch is what the launcher found before node loaded this file, null when
 * this file was started without it (a real run then refuses, and --time
 * reports it; a worker, which its coordinator starts with node directly,
 * checks its coordinator's start instead). Its exit status: 0, or (--time
 * reporting a no-go) 2; an error exits with status 1.
 */
export async function cli(argv: string[], launch: Launch | null): Promise<number> {
  const fi = argv.indexOf("--family");
  const name = fi >= 0 ? argv[fi + 1] : undefined;
  if (name !== "B" && name !== "F") throw new Error("--family B or --family F is required");
  const cal = FAMILY_CALIBRATIONS[name];
  const rest = argv.filter((_, i) => i !== fi && i !== fi + 1);
  if (rest[0] === "--worker") {
    if (rest.length !== 4) throw new Error(`unknown arguments ${argv.join(" ")}`);
    await worker(cal, Number(rest[1]), Number(rest[2]), rest[3]);
    return 0;
  }
  const time = rest.includes("--time");
  const wi = rest.indexOf("--workers");
  const workers = wi >= 0 ? Number(rest[wi + 1]) : 4;
  if (rest.some((a, i) => a !== "--time" && a !== "--workers" && rest[i - 1] !== "--workers")) throw new Error(`unknown arguments ${argv.join(" ")}`);
  if (!Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS) throw new Error(`--workers must be an integer from 1 to ${MAX_WORKERS}`);
  const k = Math.floor(cal.alpha * (cal.replicates + 1) + 1e-9);
  console.log(`family ${cal.family} calibration (${cal.amendment}; ${cal.label}): the ${cal.line.trials} trials of its ${cal.gridFile} line; ${cal.replicates} null replicates, seeds ${cal.firstSeed}..${cal.firstSeed + cal.replicates - 1}, stride ${cal.stride}; α* at ${cal.alpha} with k = ${k}`);
  if (time) return (await timeFamilyCalibration(cal, { workers, launch })).status;
  await runFamilyCalibration(cal, { workers, launch });
  return 0;
}

// Started with node directly, not through scripts/v2/launch.ts: a worker, or a run or --time that then refuses.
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
