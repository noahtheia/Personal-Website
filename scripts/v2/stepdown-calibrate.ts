// The null-size calibration of the A21 step-down (research/v2/PROTOCOL.md
// section 10, A21 as corrected by A23 before its run). Run once, before the
// step-down is computed on family A's real trials; its result fixes the
// critical level α* that A21's rule applies to the adjusted p.
//
//   npm run v2:stepdown-calibrate -- --time       time one replicate (seed 0, not a calibration replicate; writes nothing)
//   npm run v2:stepdown-calibrate                 the calibration (writes research/v2/stepdown-calibration.json)
//
// Why: whether the circular-shift draws of section 4 give the step-down its
// nominal level depends on the panels. In stylised nulls with persistent scores
// it rejected 0.14 to 0.26 at a nominal 0.10 (the observed alignment sits at one
// end of the arc of allowed offsets, so its studentised score has heavier tails
// than a draw's). On family A's real shapes a review found the opposite on
// about half the panels: draws far from the observed alignment can score fewer
// forecasts (staggered membership, the A19 gate), so their scores spread more
// and the observed t is compressed. The calibration measures the net effect for the
// family on null panels built like family A's.
//
// A replicate. Every panel family A's trials use keeps its explore-mode shape:
// calendar, exploration members, missing months, inputs (carry, value, the A19
// gate) and the averaging flag. Only the members' excess returns are replaced,
// by a null that no score can forecast:
//
//   r_it = exp(y_it) − 1,   y_it = σ_i · (b · f_t + √(1 − b²) · e_it),
//
// where σ_i is member i's sample sd over its readable exploration months, b²
// is the panel's mean pairwise correlation of those returns (pairs with at
// least 36 common months; clipped to [0, 0.9]), and f_t (one per panel: panels
// are independent of one another) and each e_it are GARCH(1,1) paths,
// x_t = √h_t z_t, h_{t+1} = 0.05 + 0.05 x_t² + 0.90 h_t, h_0 = 1, with
// Student-t(5) innovations z_t of unit variance: fat tails (the process has a
// finite fourth moment, kurtosis about 11), volatility clustering and common
// shocks within a panel, independent of every input. Log returns keep every
// simple return above −100%. Momentum and reversal scores are recomputed from
// the null returns (so they keep their overlapping-window persistence); carry
// and value scores use the real inputs (so they keep theirs). Every path has
// its own random stream (sfc32, seeded from SHA-256 of the panel, the seed and
// the path), so no two paths share draws. Every family A trial of the A21
// family line (110) is scored, the family's reality check is run with the same
// draw rule (A3, stride 1) keeping every trial's BSS on every draw, and the A21
// step-down is computed. The replicate's statistic is the family's studentised
// p (the first adjusted p).
//
// α* (a21.ts calibratedLevel): the smaller of 0.10 and the 40th smallest of
// the 400 replicates' family p values (stepping down past ties so that at most
// 40 are at or below it). Under the null model the real family p is then at or
// below α* with probability at most 40/401. Seeds 1 … 400, fixed here and in
// A23. The file also records, per panel, its trials' observed t across the
// replicates.
//
// Once: the coordinator refuses if the calibration file exists or is
// committed, if the step-down has written anything, unless the rules, the
// ledger, the family lines and the lab's code are committed and unchanged, and
// unless the ledger's family A trials and the raw files are the A21 family
// line's. Its workers run only under it (a token it writes into its own
// temporary directory).

import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { placeboScorer, zScores, type ForecastSpec } from "../../lib/v2/lab/forecast.ts";
import { familyResults, readTrials, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { realityCheck, type RealityTrial } from "../../lib/v2/lab/reality-check.ts";
import { computeSignal } from "../../lib/v2/lab/signals.ts";
import { studentisedStepDown } from "../../lib/v2/lab/stepdown.ts";
import { assertExplorePanel, loadExplorePanels, manifestHashes, PRE_A24_PANEL_IDS, type ExplorePanel } from "../../lib/v2/panels/index.ts";

/** The panels amendment A21's calibration read when it ran: P1 to P11 (A24's P12 and P13 came later and are not read here). */
const PANEL_IDS = PRE_A24_PANEL_IDS;
import type { PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { A21_GRID, CALIBRATION, CALIBRATION_FILE, calibratedLevel, conditionalSize, familyLineProblems, latestFamilyLine, STEPDOWN_LEDGER, stepDownDone, stepdownFileFor } from "./a21.ts";
import { checkStepDownAgainstHead } from "./stepdown.ts";
import { CODE_PATHS, commitState, committedText, FAMILIES, fileSha, forecastSpecOf, LEDGER, panelState, RULE_FILES, trialReach, uncommittedSources, type FamilyLine } from "./explore.ts";
import { MANIFEST_FILE } from "./fetch-common.ts";

export { CALIBRATION, CALIBRATION_FILE, calibratedLevel } from "./a21.ts";

// ---------------------------------------------------------------------------
// Random streams and the null panels
// ---------------------------------------------------------------------------

/** sfc32 seeded from SHA-256 of `key`: 128 bits of state, one independent stream per key. */
export function stream(key: string): () => number {
  const h = createHash("sha256").update(key).digest();
  let a = h.readUInt32LE(0);
  let b = h.readUInt32LE(4);
  let c = h.readUInt32LE(8);
  let d = h.readUInt32LE(12);
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 16; i++) next();
  return next;
}

/** Standard normals from a uniform stream (Box–Muller). */
export function normals(u: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

/** Sample sd of the finite values (n − 1); NaN with fewer than 2. */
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

/** The panel's common-factor loading b: √(mean pairwise correlation of its members' returns), clipped (see the header). */
export function panelLoading(p: Pick<ExplorePanel, "members">, minCommon: number = CALIBRATION.minCommonMonths, maxB2: number = CALIBRATION.maxLoading2): { b: number; pairs: number; meanCorrelation: number } {
  const xs = p.members.map((m) => m.excess);
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      let n = 0;
      let si = 0;
      let sj = 0;
      for (let t = 0; t < xs[i].length; t++) if (Number.isFinite(xs[i][t]) && Number.isFinite(xs[j][t])) {
        n++;
        si += xs[i][t];
        sj += xs[j][t];
      }
      if (n < minCommon) continue;
      const mi = si / n;
      const mj = sj / n;
      let cij = 0;
      let vi = 0;
      let vj = 0;
      for (let t = 0; t < xs[i].length; t++) if (Number.isFinite(xs[i][t]) && Number.isFinite(xs[j][t])) {
        cij += (xs[i][t] - mi) * (xs[j][t] - mj);
        vi += (xs[i][t] - mi) ** 2;
        vj += (xs[j][t] - mj) ** 2;
      }
      if (!(vi > 0 && vj > 0)) continue;
      sum += cij / Math.sqrt(vi * vj);
      pairs++;
    }
  }
  const meanCorrelation = pairs ? sum / pairs : 0;
  return { b: Math.sqrt(Math.min(maxB2, Math.max(0, meanCorrelation))), pairs, meanCorrelation };
}

/** A GARCH(1,1) path of length T, h_0 = 1, with unit-variance Student-t innovations (see the header). */
export function garchPath(T: number, normal: () => number, g: { omega: number; alpha: number; beta: number } = CALIBRATION.garch, df: number = CALIBRATION.tDf): Float64Array {
  const out = new Float64Array(T);
  const scale = Math.sqrt((df - 2) / df);
  let h = 1;
  for (let t = 0; t < T; t++) {
    let chi = 0;
    for (let k = 0; k < df; k++) chi += normal() ** 2;
    const x = Math.sqrt(h) * (normal() / Math.sqrt(chi / df)) * scale;
    out[t] = x;
    h = g.omega + g.alpha * x * x + g.beta * h;
  }
  return out;
}

/**
 * The panel with every member's excess return replaced by the null of the
 * header, on the same readable months; calendar, members, inputs and flags
 * unchanged. Deterministic in (panel id, seed).
 */
export function nullPanel(p: ExplorePanel, seed: number, loading?: number): ExplorePanel {
  const T = p.months.length;
  const b = loading ?? panelLoading(p).b;
  const key = (part: string) => `a21-null|${p.id}|${seed}|${part}`;
  const f = garchPath(T, normals(stream(key("factor"))));
  const members = p.members.map((m) => {
    const sd = sdOf(m.excess);
    const e = garchPath(T, normals(stream(key(`member|${m.id}`))));
    const excess = Float64Array.from(m.excess, (v, t) => (Number.isFinite(v) && Number.isFinite(sd) ? Math.expm1(sd * (b * f[t] + Math.sqrt(1 - b * b) * e[t])) : NaN));
    return { ...m, excess };
  });
  return { ...p, label: `${p.label} (A21 NULL)`, members };
}

// ---------------------------------------------------------------------------
// One replicate
// ---------------------------------------------------------------------------

/** A trial re-scored on BSS only (A21 uses BSS): the same scorer as explore.ts realityTrial, without the book. */
function bssTrial(panel: ExplorePanel, spec: TrialSpec, id: string, cache: Map<string, Float64Array[]>, excess: Float64Array[], from: number): RealityTrial {
  const fspec: ForecastSpec = forecastSpecOf(spec);
  const scores = computeSignal(panel, spec.signal, { cache });
  const z = zScores(scores, fspec);
  const scorer = placeboScorer(z, excess, { ...fspec, zGiven: true }, { from });
  return { id, reach: trialReach(spec), outcomes: excess, rescore: (o) => ({ bss: scorer.score(o).bss, netSharpe: NaN }) };
}

export type Replicate = {
  seed: number;
  familyP: number | null;
  sectionFourP: number;
  draws: number;
  G: number;
  /** Each calendar's length and draw count (they must be the family line's). */
  calendars: { L: number; draws: number }[];
  tested: number;
  top: { panel: string; signal: string; h: number; t: number } | null;
  /** Each tested trial's observed studentised t, by panel (for the per-panel null summary). */
  observedT: Partial<Record<PanelId, number[]>>;
  seconds: number;
};

/** One null replicate: the family's trials on null panels, the reality check (BSS draws kept) and the A21 step-down. */
export function replicate(panels: Partial<Record<PanelId, ExplorePanel>>, specs: readonly { id: string; spec: TrialSpec }[], seed: number, opts?: { stride?: number; loadings?: Partial<Record<PanelId, number>> }): Replicate {
  const t0 = Date.now();
  const used = [...new Set(specs.map((s) => s.spec.panel))];
  const nulls = new Map<PanelId, { panel: ExplorePanel; excess: Float64Array[]; from: number; cache: Map<string, Float64Array[]> }>();
  for (const id of used) {
    const real = panels[id];
    if (!real) throw new Error(`calibrate: panel ${id} is not loaded`);
    const panel = nullPanel(real, seed, opts?.loadings?.[id]);
    const st = panelState(panel);
    nulls.set(id, { panel, excess: st.excess, from: st.from, cache: new Map() });
  }
  const rts = specs.map(({ id, spec }) => {
    const n = nulls.get(spec.panel)!;
    return bssTrial(n.panel, spec, id, n.cache, n.excess, n.from);
  });
  const rc = realityCheck(rts, { stride: opts?.stride ?? CALIBRATION.stride, keepTrialDraws: true });
  const sd = studentisedStepDown(rc.trialDraws!.map((d) => ({ id: d.id, observed: d.observed.bss, draws: d.bss })));
  const first = sd.entries.find((e) => e.rank === 1);
  const spec = first ? specs.find((s) => s.id === first.id)!.spec : null;
  const panelOf = new Map(specs.map((x) => [x.id, x.spec.panel]));
  const observedT: Partial<Record<PanelId, number[]>> = {};
  for (const e of sd.entries) if (e.t !== null) (observedT[panelOf.get(e.id)!] ??= []).push(e.t);
  return {
    seed,
    familyP: sd.familyP,
    sectionFourP: rc.p,
    draws: rc.draws,
    G: rc.G,
    calendars: rc.calendars.map((c) => ({ L: c.L, draws: c.draws })),
    tested: sd.tested,
    top: first && spec ? { panel: spec.panel, signal: spec.signal, h: spec.h, t: first.t! } : null,
    observedT,
    seconds: (Date.now() - t0) / 1000,
  };
}

/**
 * Per panel, over the replicates: the mean of t² of its trials' observed
 * studentised t (about 1 if the observed alignment were exchangeable with the
 * draws), the 95th percentile of those t, and the share of replicates in which
 * one of its trials ranks first. Shows where the family's critical value comes
 * from and which panels it leaves little room for.
 */
export function panelSummary(reps: readonly Pick<Replicate, "observedT" | "top">[]): Record<string, { trials: number; meanT2: number; p95T: number; maxT: number; shareTop: number }> {
  const out: Record<string, { trials: number; meanT2: number; p95T: number; maxT: number; shareTop: number }> = {};
  const ids = [...new Set(reps.flatMap((r) => Object.keys(r.observedT)))].sort();
  for (const id of ids) {
    const ts = reps.flatMap((r) => r.observedT[id as PanelId] ?? []).sort((a, b) => a - b);
    const per = reps.length ? (reps[0].observedT[id as PanelId]?.length ?? 0) : 0;
    out[id] = {
      trials: per,
      meanT2: ts.reduce((s, x) => s + x * x, 0) / Math.max(1, ts.length),
      p95T: ts.length ? ts[Math.min(ts.length - 1, Math.floor(0.95 * ts.length))] : NaN,
      maxT: ts.length ? ts[ts.length - 1] : NaN,
      shareTop: reps.filter((r) => r.top?.panel === id).length / Math.max(1, reps.length),
    };
  }
  return out;
}

/** The calibration file's content (what stepdown.ts's calibrationProblems checks). */
export function calibrationRecord(o: {
  reps: readonly Replicate[];
  familyLine: string;
  trialIds: string[];
  manifest: { key: string; sha256: string }[];
  git: { head: string | null; clean: boolean };
  protocolSha256: string;
  loadings: Record<string, { b: number; meanCorrelation: number; pairs: number }>;
  runAt: string;
  seconds: number;
}) {
  const R = o.reps.length;
  const cal = calibratedLevel(o.reps.map((r) => r.familyP));
  const s4 = o.reps.filter((r) => r.sectionFourP <= CALIBRATION.alpha).length;
  return {
    about:
      "The null-size calibration of amendment A21's studentised step-down, as corrected by A23 (research/v2/PROTOCOL.md section 10), computed once before the step-down was computed on family A's real trials. Each replicate replaces every family A panel's exploration-member excess returns with a log-return GARCH(1,1) Student-t(5) null with a common factor within each panel (scripts/v2/stepdown-calibrate.ts), keeps every other shape, scores the A21 family line's 110 trials, runs the section 4 reality check with every trial's BSS draws kept, and computes the step-down. result.level is α*, the critical level A21's rule applies to the adjusted p: the smaller of 0.10 and the k-th smallest replicate family p (k = 40 of 400), so that under the null model the real family p is at or below it with probability at most k/(R+1). panels summarises, per panel, its trials' observed studentised t across the replicates (mean t² is about 1 if the observed alignment is exchangeable with the draws). SYNTHETIC: no real excess return enters a replicate except through each member's sd and each panel's mean correlation; the real inputs (carry, value, and A19's gate, which uses spot volatility) and the missing months are kept. α* is calibrated for the family p under a complete null in this model only.",
    runAt: o.runAt,
    git: o.git,
    protocolSha256: o.protocolSha256,
    config: CALIBRATION,
    familyLine: o.familyLine,
    trials: o.trialIds.length,
    trialIds: o.trialIds,
    manifest: o.manifest,
    loadings: o.loadings,
    result: {
      level: cal.level,
      nominal: CALIBRATION.alpha,
      k: cal.k,
      familyRejectionAtNominal: cal.rejectingAtNominal / R,
      familyRejectionAtLevel: cal.rejectingAtLevel / R,
      sizeAtLevel: { unconditionalAtMost: cal.k / (R + 1), conditionalIfOversized: conditionalSize(cal.k, R) },
      sectionFourRejectionAtNominal: s4 / R,
      draws: o.reps[0]?.draws ?? 0,
      seconds: o.seconds,
    },
    panels: panelSummary(o.reps),
    replicates: o.reps.map((r) => ({ seed: r.seed, familyP: r.familyP, sectionFourP: r.sectionFourP, draws: r.draws, tested: r.tested, top: r.top })),
  };
}

// ---------------------------------------------------------------------------
// CLI: the coordinator and its workers
// ---------------------------------------------------------------------------

const TOKEN_ENV = "V2_A21_CALIBRATION_TOKEN";
const LOCK = "coordinator.lock";
const MAX_WORKERS = 16;

/** Throws unless a replicate's draws, G and calendars are the family line's. */
export function checkReplicateShape(r: Pick<Replicate, "seed" | "draws" | "G" | "calendars">, line: Pick<FamilyLine, "realityCheck">): void {
  const rc = line.realityCheck;
  const want = JSON.stringify(rc.calendars.map((c) => ({ L: c.L, draws: c.draws })));
  if (r.draws !== rc.draws || r.G !== rc.G || JSON.stringify(r.calendars) !== want) throw new Error(`calibrate: replicate ${r.seed} has ${r.draws} draws, G ${r.G} or calendars that are not the family line's (${rc.draws} draws, G ${rc.G})`);
}

/** Family A's trials in the ledger: they must be the A21 family line's, in its order. */
function familySpecs(): { id: string; spec: TrialSpec }[] {
  const specs = familyResults(readTrials(LEDGER), CALIBRATION.family).map((t) => ({ id: t.specHash, spec: t.spec }));
  const { line, hash } = latestFamilyLine(FAMILIES, CALIBRATION.family, A21_GRID);
  const problems = familyLineProblems(line, hash);
  if (problems.length) throw new Error(`calibrate: family ${CALIBRATION.family}'s latest line is not the one A21 names (${problems.join("; ")})`);
  if (JSON.stringify(specs.map((s) => s.id)) !== JSON.stringify(line.trials)) throw new Error("calibrate: the ledger's family A trials are not the A21 family line's");
  return specs;
}

async function loadUsed(specs: readonly { spec: TrialSpec }[]): Promise<Partial<Record<PanelId, ExplorePanel>>> {
  const all = (await loadExplorePanels({ panels: PANEL_IDS })) as Record<PanelId, ExplorePanel>;
  const out: Partial<Record<PanelId, ExplorePanel>> = {};
  for (const id of new Set(specs.map((s) => s.spec.panel))) {
    assertExplorePanel(all[id]);
    out[id] = all[id];
  }
  return out;
}

async function worker(from: number, to: number, outFile: string): Promise<void> {
  // Only under the coordinator: its token, its directory, seeds within the calibration's.
  const dir = path.dirname(path.resolve(outFile));
  const token = process.env[TOKEN_ENV];
  const lock = path.join(dir, LOCK);
  if (!token || !existsSync(lock) || readFileSync(lock, "utf8") !== token) throw new Error("calibrate: a worker runs only under the calibration's coordinator");
  const first = CALIBRATION.firstSeed;
  const last = first + CALIBRATION.replicates - 1;
  if (!(Number.isInteger(from) && Number.isInteger(to) && first <= from && from <= to && to <= last)) throw new Error(`calibrate: worker seeds ${from}..${to} are outside ${first}..${last}`);
  const specs = familySpecs();
  const { line } = latestFamilyLine(FAMILIES, CALIBRATION.family, A21_GRID);
  const panels = await loadUsed(specs);
  const loadings: Partial<Record<PanelId, number>> = {};
  for (const id of Object.keys(panels) as PanelId[]) loadings[id] = panelLoading(panels[id]!).b;
  const lines: string[] = [];
  for (let seed = from; seed <= to; seed++) {
    const r = replicate(panels, specs, seed, { loadings });
    checkReplicateShape(r, line);
    lines.push(JSON.stringify(r));
    writeFileSync(outFile, `${lines.join("\n")}\n`);
    console.log(`worker ${from}-${to}: seed ${seed} done in ${r.seconds.toFixed(0)} s`);
  }
}

function runWorker(script: string, from: number, to: number, outFile: string, token: string, children: ChildProcess[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", script, "--worker", String(from), String(to), outFile], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, [TOKEN_ENV]: token } });
    children.push(child);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${from}-${to} exited with ${code}`))));
  });
}

async function main(argv: string[]): Promise<void> {
  if (argv[0] === "--worker") return worker(Number(argv[1]), Number(argv[2]), argv[3]);
  const time = argv.includes("--time");
  const workersArg = argv.indexOf("--workers");
  const workers = workersArg >= 0 ? Number(argv[workersArg + 1]) : 4;
  if (argv.some((a, i) => a !== "--time" && a !== "--workers" && argv[i - 1] !== "--workers")) throw new Error(`unknown arguments ${argv.join(" ")}`);
  if (!Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS) throw new Error(`--workers must be an integer from 1 to ${MAX_WORKERS}`);
  const specs = familySpecs();
  console.log(`A21 calibration (A23): family ${CALIBRATION.family}, the ${specs.length} trials of the A21 family line; ${CALIBRATION.replicates} null replicates, seeds ${CALIBRATION.firstSeed}..${CALIBRATION.firstSeed + CALIBRATION.replicates - 1}, stride ${CALIBRATION.stride}`);
  if (time) {
    const panels = await loadUsed(specs);
    for (const id of Object.keys(panels) as PanelId[]) {
      const l = panelLoading(panels[id]!);
      console.log(`  ${id}: loading b ${l.b.toFixed(3)} (mean pairwise correlation ${l.meanCorrelation.toFixed(3)} over ${l.pairs} pairs)`);
    }
    const r = replicate(panels, specs, 0);
    console.log(`TIMING ONLY (seed 0, not a calibration replicate; its p is not shown): ${r.draws} draws, ${r.tested} trials tested, ${r.seconds.toFixed(0)} s; ${CALIBRATION.replicates} replicates on ${workers} workers take about ${((r.seconds * CALIBRATION.replicates) / workers / 3600).toFixed(1)} h`);
    return;
  }

  // Once, in order, from a committed tree, on the A21 family line's trials and raw files.
  const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");
  const refusals: string[] = [];
  if (existsSync(CALIBRATION_FILE)) refusals.push(`${rel(CALIBRATION_FILE)} exists`);
  if (committedText(rel(CALIBRATION_FILE)) !== null) refusals.push(`${rel(CALIBRATION_FILE)} is committed`);
  const outFile = stepdownFileFor(A21_GRID);
  const sc = checkStepDownAgainstHead(STEPDOWN_LEDGER, rel(STEPDOWN_LEDGER));
  refusals.push(...stepDownDone({ stepdownLines: sc.lines, outFile, outFileCommitted: committedText(rel(outFile)) !== null }).map((x) => `the step-down has run: ${x}`));
  const cs = commitState([...RULE_FILES, rel(LEDGER), rel(FAMILIES), A21_GRID], CODE_PATHS);
  if (!cs.ok || !cs.head) refusals.push(`the rules, the ledger, the family lines and the lab's code must be committed and unchanged from HEAD (${[...cs.untracked, ...cs.dirtyRules, ...cs.dirtyCode].slice(0, 8).join("; ")})`);
  const all = (await loadExplorePanels({ panels: PANEL_IDS })) as Record<PanelId, ExplorePanel>;
  for (const id of PANEL_IDS) assertExplorePanel(all[id]);
  const hashes = manifestHashes(PANEL_IDS.map((id) => all[id]));
  const manifest = hashes.map((m) => ({ key: m.key, sha256: m.sha256 }));
  if (uncommittedSources(hashes, rel(MANIFEST_FILE)).length) refusals.push("raw file versions the panels read are not in the committed manifest");
  const { line: fam, hash } = latestFamilyLine(FAMILIES, CALIBRATION.family, A21_GRID);
  if (JSON.stringify(manifest) !== JSON.stringify(fam.manifest)) refusals.push("the raw files the panels read are not the versions the A21 family line recorded");
  if (refusals.length) throw new Error(`refusing to run the calibration:\n  ${refusals.join("\n  ")}`);

  const panels = await loadUsed(specs);
  const loadings: Record<string, { b: number; meanCorrelation: number; pairs: number }> = {};
  for (const id of Object.keys(panels) as PanelId[]) loadings[id] = panelLoading(panels[id]!);
  const dir = mkdtempSync(path.join(tmpdir(), "v2-a21-calibration-"));
  const token = randomBytes(24).toString("hex");
  writeFileSync(path.join(dir, LOCK), token);
  const script = fileURLToPath(import.meta.url);
  const first = CALIBRATION.firstSeed;
  const last = first + CALIBRATION.replicates - 1;
  const per = Math.ceil(CALIBRATION.replicates / workers);
  const t0 = Date.now();
  const jobs: { from: number; to: number; file: string }[] = [];
  for (let w = 0; w < workers; w++) {
    const from = first + w * per;
    const to = Math.min(last, from + per - 1);
    if (from <= to) jobs.push({ from, to, file: path.join(dir, `worker-${w}.jsonl`) });
  }
  console.log(`${jobs.length} workers write to ${dir}`);
  const children: ChildProcess[] = [];
  try {
    await Promise.all(jobs.map((j) => runWorker(script, j.from, j.to, j.file, token, children)));
  } catch (e) {
    for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
    throw e;
  }
  const reps: Replicate[] = jobs.flatMap((j) => readFileSync(j.file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Replicate)).sort((a, b) => a.seed - b.seed);
  if (reps.length !== CALIBRATION.replicates || reps.some((r, i) => r.seed !== first + i)) throw new Error("calibration: replicates missing");
  for (const r of reps) checkReplicateShape(r, fam);
  const out = calibrationRecord({
    reps,
    familyLine: hash,
    trialIds: specs.map((x) => x.id),
    manifest,
    git: { head: cs.head, clean: cs.ok },
    protocolSha256: fileSha(path.join(ROOT, "research", "v2", "PROTOCOL.md")),
    loadings,
    runAt: new Date().toISOString(),
    seconds: (Date.now() - t0) / 1000,
  });
  if (existsSync(CALIBRATION_FILE)) throw new Error(`${rel(CALIBRATION_FILE)} appeared while the calibration ran; nothing written`);
  const tmp = `${CALIBRATION_FILE}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(out, null, 1)}\n`);
  renameSync(tmp, CALIBRATION_FILE);
  rmSync(dir, { recursive: true, force: true });
  const res = out.result;
  console.log(`done: α* = ${res.level} (family rejection at the nominal 0.10: ${res.familyRejectionAtNominal.toFixed(3)}; at α*: ${res.familyRejectionAtLevel.toFixed(3)}; section 4 at 0.10: ${res.sectionFourRejectionAtNominal.toFixed(3)}); wrote ${rel(CALIBRATION_FILE)}`);
  console.log(`commit ${rel(CALIBRATION_FILE)} now, before the step-down runs`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
