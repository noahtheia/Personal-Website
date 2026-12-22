// The studentised step-down reality check of amendment A21
// (research/v2/PROTOCOL.md section 10), for family A after the second
// exploration run. Made after seeing that run's results: everything it writes
// says so. It is reported beside the family's section 4 reality check, never
// in its place.
//
//   npm run v2:stepdown -- --dry-run     synthetic check, writes nothing to research/v2
//   npm run v2:stepdown                  the one real computation
//
// What the real computation does, in order; it writes nothing unless every
// check passes:
//   1. refuses unless the rules, the lab's code, the ledger, families.jsonl,
//      the grid's report and the manifest are committed and unchanged from
//      HEAD, and unless stepdown.jsonl holds no line for the same family line
//      (A21 runs once);
//   2. takes the family's latest line in families.jsonl, which must be from
//      the given grid, and its trials, which must be the family's trials in the
//      ledger, in ledger order;
//   3. re-scores every trial on the explore-mode panels (the same exploration
//      data every run reads: no trial is added to trials.jsonl and none is run
//      as a new trial) and checks each against its ledger line and the grid's
//      report;
//   4. reruns the family's reality check with the same draws (the stride of
//      the family line), keeping each trial's score on every draw, and checks
//      that it reproduces the family line exactly: p, p on net Sharpe, draws,
//      finite draws, G, calendars and the observed best;
//   5. computes the studentised step-down (lib/v2/lab/stepdown.ts) on BSS,
//      which A21 uses, and on net Sharpe, which is reported only;
//   6. appends one line to research/v2/stepdown.jsonl (append-only,
//      hash-chained) and writes the report research/v2/stepdown-N.json for
//      grid-N.json: derived statistics only, with the short list under A21
//      beside section 1's.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { familyResults, GENESIS, readTrials, sha256 } from "../../lib/v2/lab/ledger.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { MIN_FINITE_DRAWS, studentisedStepDown, type StepDownEntry, type StepDownResult } from "../../lib/v2/lab/stepdown.ts";
import { assertExplorePanel, checkHoldoutRecord, loadExplorePanels, manifestHashes, PANEL_IDS, staleTerms, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import type { EventKind, Month, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import {
  checkFamiliesAgainstHead,
  checkIdentity,
  checkLedgerAgainstHead,
  CODE_PATHS,
  commitState,
  committedText,
  evaluateTrial,
  explorationFileFor,
  FAMILIES,
  fileSha,
  finiteOrNull,
  LEDGER,
  MAX_PER_FAMILY,
  MAX_SHORTLIST,
  NOT_CONFIRMED_FAMILIES,
  panelState,
  parseFamilyLines,
  parseGrid,
  realityTrial,
  RULE_FILES,
  runExploration,
  sameNumber,
  SELECTION_P,
  shortlistStatus,
  syntheticPanel,
  uncommittedSources,
  type ExplorationReport,
  type FamilyLine,
  type Git,
  type PanelState,
  type TrialEval,
} from "./explore.ts";
import { MANIFEST_FILE } from "./fetch-common.ts";

/** The families A21 covers: family A only (protocol section 10). */
export const A21_FAMILIES: readonly string[] = ["A"];
export const A21_LABEL = "post hoc: amendment A21, written after seeing the second exploration run's results; reported beside the section 4 reality check, never in its place";
export const STEPDOWN_LEDGER = path.join(ROOT, "research", "v2", "stepdown.jsonl");
export const DEFAULT_GRID = "research/v2/grid-2.json";

/** The report for grid-N.json: research/v2/stepdown-N.json (stepdown-<name>.json otherwise). */
export function stepdownFileFor(gridRel: string): string {
  const base = path.basename(gridRel, ".json");
  const n = /^grid-(\d+)$/.exec(base);
  return path.join(ROOT, "research", "v2", n ? `stepdown-${n[1]}.json` : `stepdown-${base}.json`);
}

// ---------------------------------------------------------------------------
// The step-down ledger (append-only, hash-chained)
// ---------------------------------------------------------------------------

type EntryOut = Pick<StepDownEntry, "status" | "observed" | "mean" | "sd" | "finiteDraws" | "t" | "rank" | "pAdjusted"> & { trial: string };

export type StepDownLine = {
  amendment: "A21";
  label: string;
  family: string;
  gridFile: string;
  /** SHA-256 of the families.jsonl line whose reality check this reproduces. */
  familyLine: string;
  runAt: string;
  git: { head: string | null; clean: boolean } | null;
  protocolSha256: string | null;
  trials: number;
  draws: number;
  stride: number;
  G: number;
  minFiniteDraws: number;
  /** The family line's p values, reproduced before the step-down was computed. */
  reproduced: { p: number | null; pNetSharpe: number | null };
  /** BSS: used by A21. Net Sharpe: reported only. Entries in ledger order. */
  bss: { familyP: number | null; tested: number; entries: EntryOut[] };
  netSharpe: { familyP: number | null; tested: number; entries: EntryOut[] };
  manifest: { key: string; sha256: string }[];
  prev: string;
};

export function parseStepDownLines(text: string): StepDownLine[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) throw new Error("stepdown: the last line is incomplete");
  let prev = GENESIS;
  return text
    .slice(0, -1)
    .split("\n")
    .map((line, i) => {
      const o = JSON.parse(line) as StepDownLine;
      if (o.prev !== prev) throw new Error(`stepdown: line ${i + 1}: prev does not match (edited, reordered or truncated)`);
      if (o.amendment !== "A21" || typeof o.familyLine !== "string") throw new Error(`stepdown: line ${i + 1}: not a step-down line`);
      prev = sha256(line);
      return o;
    });
}

export function appendStepDownLine(file: string, line: Omit<StepDownLine, "prev">): StepDownLine {
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = parseStepDownLines(before);
  if (lines.some((l) => l.familyLine === line.familyLine)) throw new Error(`${path.basename(file)} already holds the step-down for this family line (amendment A21 runs once)`);
  const prev = lines.length ? sha256(before.slice(0, -1).split("\n").pop() as string) : GENESIS;
  const full: StepDownLine = { ...line, prev };
  const text = JSON.stringify(full);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${text}\n`, { flag: "a" });
  if (readFileSync(file, "utf8") !== `${before}${text}\n`) throw new Error(`${file} changed while appending (single writer only)`);
  return full;
}

/** Throws unless the working step-down ledger is valid and is the committed one with whole lines appended. */
export function checkStepDownAgainstHead(file: string, rel: string, git?: Git): { lines: number } {
  const working = existsSync(file) ? readFileSync(file, "utf8") : "";
  const head = committedText(rel, git);
  if (head !== null && !working.startsWith(head)) throw new Error(`${rel}: a committed line was changed or removed (append-only)`);
  return { lines: parseStepDownLines(working).length };
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

type StepDownSummary = { t: number | null; rank: number | null; pAdjusted: number | null; status: StepDownEntry["status"] };

export type StepDownReport = {
  about: string;
  status: "exploratory, post hoc (amendment A21)";
  label: string;
  runAt: string;
  family: string;
  gridFile: string;
  familyLine: string;
  git: { head: string | null; clean: boolean } | null;
  protocolSha256: string | null;
  sectionFour: { p: number | null; pNetSharpe: number | null; draws: number; G: number; trials: number };
  stepDown: { familyP: number | null; familyPNetSharpe: number | null; tested: number; minFiniteDraws: number; alpha: number };
  /** The family's trials, by their BSS step-down rank (tested first). */
  trials: {
    specHash: string;
    gridFile: string | null;
    panel: PanelId;
    signal: string;
    event: EventKind;
    h: number;
    bss: number;
    netSharpe: number;
    dsr: number;
    bssStepDown: StepDownSummary & { mean: number | null; sd: number | null };
    netSharpeStepDown: StepDownSummary;
    /** BSS > 0, net Sharpe > 0 and the BSS step-down's adjusted p ≤ 0.10 (amendment A21). */
    meetsA21: boolean;
  }[];
  /** Section 1's short list, as the grid's report gives it. */
  shortlistByRule: ExplorationReport["shortlistByRule"];
  /**
   * The short list with A21: section 1's eligible trials and the family's
   * trials that meet A21, ranked by BSS (ties by deflated Sharpe), at most 2
   * per family and 8 in all. basis says which rule admits each entry.
   */
  shortlistWithA21: (ExplorationReport["shortlistByRule"][number] & { basis: "section 1" | "A21 (post hoc)"; pAdjusted: number | null })[];
};

const summary = (e: StepDownEntry): StepDownSummary => ({ t: e.t, rank: e.rank, pAdjusted: e.pAdjusted, status: e.status });
const entryOut = (e: StepDownEntry): EntryOut => ({ trial: e.id, status: e.status, observed: e.observed, mean: e.mean, sd: e.sd, finiteDraws: e.finiteDraws, t: e.t, rank: e.rank, pAdjusted: e.pAdjusted });

// ---------------------------------------------------------------------------
// The computation
// ---------------------------------------------------------------------------

export type StepDownOptions = {
  panels: Partial<Record<PanelId, ExplorePanel>>;
  family: string;
  gridFile: string;
  ledgerFile: string;
  familiesFile: string;
  /** The grid's report (exploration-N.json). */
  explorationFile: string;
  stepdownFile: string;
  outFile: string;
  meta?: { git: { head: string | null; clean: boolean } | null; protocolSha256: string | null };
  minFiniteDraws?: number;
  now?: () => Date;
  log?: (line: string) => void;
};

export type StepDownRun = { line: StepDownLine; report: StepDownReport; bss: StepDownResult; netSharpe: StepDownResult; seconds: number };

/** The family's latest families.jsonl line and its raw text; throws unless it is from gridFile. */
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

export async function runStepDown(o: StepDownOptions): Promise<StepDownRun> {
  const log = o.log ?? (() => {});
  const now = o.now ?? (() => new Date());
  const minFinite = o.minFiniteDraws ?? MIN_FINITE_DRAWS;
  const { line: fam, hash } = latestFamilyLine(o.familiesFile, o.family, o.gridFile);
  if (existsSync(o.stepdownFile) && parseStepDownLines(readFileSync(o.stepdownFile, "utf8")).some((l) => l.familyLine === hash)) {
    throw new Error(`stepdown: ${path.basename(o.stepdownFile)} already holds the step-down for family ${o.family}'s line from ${o.gridFile}; amendment A21 runs once`);
  }

  // The family's trials: the ledger's, in ledger order, as the family line lists them.
  const ledger = readTrials(o.ledgerFile);
  const results = familyResults(ledger, o.family);
  if (JSON.stringify(results.map((t) => t.specHash)) !== JSON.stringify(fam.trials)) throw new Error(`stepdown: family ${o.family}'s trials in the ledger are not the ones its latest line checked`);
  const report = JSON.parse(readFileSync(o.explorationFile, "utf8")) as ExplorationReport;
  if (report.gridFile !== o.gridFile) throw new Error(`stepdown: ${path.basename(o.explorationFile)} is the report of ${report.gridFile}, not ${o.gridFile}`);
  if (JSON.stringify(report.families[o.family]?.realityCheck) !== JSON.stringify(fam.realityCheck)) throw new Error(`stepdown: ${path.basename(o.explorationFile)}'s family ${o.family} reality check is not the family line's`);
  const byHash = new Map(report.trials.map((t) => [t.specHash, t]));

  // Re-score every trial and check it against the ledger and the report.
  const states = new Map<PanelId, PanelState>();
  const stateOf = (id: PanelId): PanelState => {
    let st = states.get(id);
    if (!st) {
      const p = o.panels[id];
      if (!p) throw new Error(`stepdown: panel ${id} is not loaded`);
      st = panelState(p);
      states.set(id, st);
    }
    return st;
  };
  const evals: TrialEval[] = results.map((t) => {
    const st = stateOf(t.spec.panel);
    if (t.quarantineDigest !== st.panel.quarantineDigest || fam.quarantineDigests[t.spec.panel] !== st.panel.quarantineDigest) throw new Error(`stepdown: trial ${t.specHash.slice(0, 12)} was run under another quarantine digest`);
    const ev = evaluateTrial(st, t.spec);
    const rep = byHash.get(t.specHash);
    const same = sameNumber(t.metrics!.bss ?? NaN, ev.forecast.bss) && sameNumber(t.metrics!.netSharpe ?? NaN, ev.book.netSharpe);
    if (!same || !rep || !sameNumber(rep.forecast.bss, ev.forecast.bss) || !sameNumber(rep.book.netSharpe, ev.book.netSharpe)) {
      throw new Error(`stepdown: trial ${t.specHash.slice(0, 12)} (${t.spec.panel}/${t.spec.signal}/h${t.spec.h}) re-scored differs from its ledger line or the report (did the data change?); nothing was written`);
    }
    return ev;
  });
  log(`${evals.length} family ${o.family} trials re-scored and matched their ledger lines and ${path.basename(o.explorationFile)}`);

  // The family's reality check, same draws, every trial's draws kept; it must reproduce the family line.
  const rts = evals.map((ev) => realityTrial(stateOf(ev.spec.panel), ev));
  for (const rt of rts) checkIdentity(rt);
  const t0 = Date.now();
  let shown = -1;
  const rc = realityCheck(rts, {
    stride: fam.realityCheck.stride,
    keepTrialDraws: true,
    onDraw: (k, D) => {
      const pct = Math.floor((100 * (k + 1)) / D);
      if (pct >= shown + 10 || k === D - 1) {
        shown = pct;
        log(`  family ${o.family}: draw ${k + 1}/${D}`);
      }
    },
  });
  const seconds = (Date.now() - t0) / 1000;
  const panelOf = new Map(evals.map((ev) => [ev.specHash, ev.spec.panel]));
  const calendars = rc.calendars.map((c) => {
    const st = stateOf(panelOf.get(c.trials[0])!);
    return { panel: st.panel.id, window: [st.panel.months[c.window[0]], st.panel.months[c.window[1]]] as [Month, Month], L: c.L, draws: c.draws };
  });
  const f = fam.realityCheck;
  const ob = fam.observedBest;
  const num = (a: number | null, b: number) => (a === null ? Number.isNaN(b) : sameNumber(a, b));
  const mismatches = [
    !num(f.p, rc.p) && `p ${rc.p} vs ${f.p}`,
    !num(f.pNetSharpe, rc.pNetSharpe) && `p on net Sharpe ${rc.pNetSharpe} vs ${f.pNetSharpe}`,
    f.draws !== rc.draws && `draws ${rc.draws} vs ${f.draws}`,
    JSON.stringify(f.finiteDraws) !== JSON.stringify(rc.finiteDraws) && "finite draws",
    f.G !== rc.G && `G ${rc.G} vs ${f.G}`,
    JSON.stringify(f.calendars) !== JSON.stringify(calendars) && "calendars",
    !(num(ob.bss, rc.observed.bss) && ob.bssTrial === rc.observed.bssTrial && num(ob.netSharpe, rc.observed.netSharpe) && ob.netSharpeTrial === rc.observed.netSharpeTrial) && "observed best",
  ].filter(Boolean);
  if (mismatches.length) throw new Error(`stepdown: the reality check does not reproduce family ${o.family}'s line (${mismatches.join("; ")}); nothing was written`);
  const kept = rc.trialDraws!;
  for (let k = 0; k < rc.draws; k++) {
    let mb = -Infinity;
    for (const d of kept) if (Number.isFinite(d.bss[k]) && d.bss[k] > mb) mb = d.bss[k];
    if (!(Number.isFinite(mb) ? mb === rc.drawMax.bss[k] : Number.isNaN(rc.drawMax.bss[k]))) throw new Error(`stepdown: the kept draws do not give the family's maximum on draw ${k + 1}`);
  }
  log(`family ${o.family}: the reality check reproduced its line (p ${f.p}, ${rc.draws} draws, G ${rc.G}) in ${seconds.toFixed(1)} s`);

  // The step-down: BSS (A21) and net Sharpe (reported only).
  const bss = studentisedStepDown(kept.map((d) => ({ id: d.id, observed: d.observed.bss, draws: d.bss })), { minFiniteDraws: minFinite });
  const net = studentisedStepDown(kept.map((d) => ({ id: d.id, observed: d.observed.netSharpe, draws: d.netSharpe })), { minFiniteDraws: minFinite });
  const bssOf = new Map(bss.entries.map((e) => [e.id, e]));
  const netOf = new Map(net.entries.map((e) => [e.id, e]));

  // The report and the short list with A21.
  const trials: StepDownReport["trials"] = evals.map((ev) => {
    const rep = byHash.get(ev.specHash)!;
    const b = bssOf.get(ev.specHash)!;
    const pAdj = b.pAdjusted;
    return {
      specHash: ev.specHash,
      gridFile: rep.gridFile,
      panel: ev.spec.panel,
      signal: ev.spec.signal,
      event: ev.spec.event,
      h: ev.spec.h,
      bss: rep.forecast.bss,
      netSharpe: rep.book.netSharpe,
      dsr: rep.book.dsr,
      bssStepDown: { ...summary(b), mean: b.mean, sd: b.sd },
      netSharpeStepDown: summary(netOf.get(ev.specHash)!),
      meetsA21: rep.forecast.bss > 0 && rep.book.netSharpe > 0 && pAdj !== null && pAdj <= SELECTION_P && !NOT_CONFIRMED_FAMILIES.includes(o.family),
    };
  });
  trials.sort((a, b) => (a.bssStepDown.rank ?? Infinity) - (b.bssStepDown.rank ?? Infinity));
  type Candidate = StepDownReport["shortlistWithA21"][number];
  const candidates: Candidate[] = [];
  for (const t of report.trials) {
    if (t.selection.eligible) {
      candidates.push({ specHash: t.specHash, gridFile: t.gridFile, family: t.family, panel: t.panel, signal: t.signal, event: t.event, h: t.h, bss: t.forecast.bss, dsr: t.book.dsr, familyPStatus: t.selection.familyPStatus, ...shortlistStatus(t.family), basis: "section 1", pAdjusted: null });
    } else if (t.family === o.family) {
      const a = trials.find((x) => x.specHash === t.specHash)!;
      if (a.meetsA21) candidates.push({ specHash: t.specHash, gridFile: t.gridFile, family: t.family, panel: t.panel, signal: t.signal, event: t.event, h: t.h, bss: t.forecast.bss, dsr: t.book.dsr, familyPStatus: t.selection.familyPStatus, ...shortlistStatus(t.family), basis: "A21 (post hoc)", pAdjusted: a.bssStepDown.pAdjusted });
    }
  }
  candidates.sort((a, b) => b.bss - a.bss || (b.dsr || 0) - (a.dsr || 0));
  const perFamily = new Map<string, number>();
  const shortlistWithA21: Candidate[] = [];
  for (const c of candidates) {
    if (shortlistWithA21.length >= MAX_SHORTLIST) break;
    const n = perFamily.get(c.family) ?? 0;
    if (n >= MAX_PER_FAMILY) continue;
    perFamily.set(c.family, n + 1);
    shortlistWithA21.push(c);
  }

  const runAt = now().toISOString();
  const line = appendStepDownLine(o.stepdownFile, {
    amendment: "A21",
    label: A21_LABEL,
    family: o.family,
    gridFile: o.gridFile,
    familyLine: hash,
    runAt,
    git: o.meta?.git ?? null,
    protocolSha256: o.meta?.protocolSha256 ?? null,
    trials: evals.length,
    draws: rc.draws,
    stride: f.stride,
    G: rc.G,
    minFiniteDraws: minFinite,
    reproduced: { p: finiteOrNull(rc.p), pNetSharpe: finiteOrNull(rc.pNetSharpe) },
    bss: { familyP: bss.familyP, tested: bss.tested, entries: bss.entries.map(entryOut) },
    netSharpe: { familyP: net.familyP, tested: net.tested, entries: net.entries.map(entryOut) },
    manifest: fam.manifest,
  });
  const out: StepDownReport = {
    about: `EXPLORATORY and POST HOC. Amendment A21 (research/v2/PROTOCOL.md section 10) was written after the second exploration run's results were seen. It adds a studentised step-down reality check for family ${o.family} (each trial standardised by the mean and sd of its own placebo draws; the Westfall–Young max-T step-down, as in Romano and Wolf 2005), computed once on the same trials and draws as the family's section 4 reality check in research/v2/families.jsonl, which it first reproduced exactly. Section 4's p (sectionFour.p) stays the pre-registered result and is reported beside this one. A trial meets A21 when its BSS > 0, its net Sharpe > 0 and its BSS step-down adjusted p ≤ 0.10. shortlistWithA21 ranks section 1's eligible trials and those that meet A21 by BSS, at most 2 per family and 8 in all; an entry whose basis is "A21 (post hoc)" carries that label into Stage 2 and Stage 3. The net Sharpe step-down is reported only. Derived statistics only, on exploration data. Not confirmatory: the short list is reviewed by the owner and confirmed, once, on the holdouts in Stage 3.`,
    status: "exploratory, post hoc (amendment A21)",
    label: `Post hoc (A21): studentised step-down over family ${o.family}'s ${evals.length} trials`,
    runAt,
    family: o.family,
    gridFile: o.gridFile,
    familyLine: hash,
    git: o.meta?.git ?? null,
    protocolSha256: o.meta?.protocolSha256 ?? null,
    sectionFour: { p: f.p, pNetSharpe: f.pNetSharpe, draws: f.draws, G: f.G, trials: evals.length },
    stepDown: { familyP: bss.familyP, familyPNetSharpe: net.familyP, tested: bss.tested, minFiniteDraws: minFinite, alpha: SELECTION_P },
    trials,
    shortlistByRule: report.shortlistByRule,
    shortlistWithA21,
  };
  mkdirSync(path.dirname(o.outFile), { recursive: true });
  const tmp = `${o.outFile}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(out, null, 1)}\n`);
  renameSync(tmp, o.outFile);
  log(`wrote ${o.outFile}: family ${o.family} step-down p ${bss.familyP}, ${trials.filter((t) => t.meetsA21).length} trials meet A21, short list with A21: ${shortlistWithA21.length}`);
  return { line, report: out, bss, netSharpe: net, seconds };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

type Args = { family: string; grid: string; dryRun: boolean; stride: number; scratch: string | null };

export function parseStepDownArgs(argv: readonly string[]): Args {
  const a: Args = { family: "A", grid: DEFAULT_GRID, dryRun: false, stride: 20, scratch: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${x} needs a value`);
      return v;
    };
    if (x === "--family") a.family = val();
    else if (x === "--grid") a.grid = val();
    else if (x === "--dry-run") a.dryRun = true;
    else if (x === "--stride") a.stride = Number(val());
    else if (x === "--scratch") a.scratch = val();
    else throw new Error(`unknown argument ${x}`);
  }
  if (!a.dryRun && (argv.includes("--stride") || argv.includes("--scratch"))) throw new Error("--stride and --scratch are for --dry-run only (the real computation uses the family line's draws)");
  if (!Number.isInteger(a.stride) || a.stride < 1) throw new Error("--stride must be a positive integer");
  if (!A21_FAMILIES.includes(a.family)) throw new Error(`amendment A21 covers family ${A21_FAMILIES.join(", ")} only, not ${a.family}`);
  return a;
}

async function main(argv: string[]): Promise<void> {
  const args = parseStepDownArgs(argv);
  const gridAbs = path.resolve(ROOT, args.grid);
  const gridRel = path.relative(ROOT, gridAbs).split(path.sep).join("/");
  if (gridRel.startsWith("..") || path.isAbsolute(gridRel)) throw new Error(`the grid file must be inside the repository (${args.grid})`);
  const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");
  const exploration = explorationFileFor(gridRel);
  const outFile = stepdownFileFor(gridRel);
  console.log(`amendment A21 (${A21_LABEL})`);
  console.log(`family ${args.family}, the reality check of its latest line from ${gridRel}; report ${rel(outFile)}`);

  const committed = [...RULE_FILES, gridRel, rel(exploration), rel(LEDGER), rel(FAMILIES)];
  const cs = commitState(committed, CODE_PATHS);
  const problems = [...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules.map((l) => `differs from HEAD: ${l}`), ...cs.dirtyCode.map((l) => `code differs from HEAD: ${l}`), ...(cs.head ? [] : ["no git HEAD"])];
  if (problems.length) {
    if (!args.dryRun) throw new Error(`refusing to run: the rules, the code, the ledger, the family lines and the grid's report must be committed and unchanged from HEAD:\n  ${problems.join("\n  ")}`);
    console.log(`commit state: a real computation would be REFUSED now (${problems.length} problems):\n  ${problems.slice(0, 12).join("\n  ")}`);
  } else console.log(`commit state: rules, code, ledger, family lines and report committed at ${cs.head}`);
  const lc = checkLedgerAgainstHead(LEDGER, rel(LEDGER));
  const fc = checkFamiliesAgainstHead(FAMILIES, rel(FAMILIES));
  const sc = checkStepDownAgainstHead(STEPDOWN_LEDGER, rel(STEPDOWN_LEDGER));
  console.log(`ledger ${lc.lines} lines; families ${fc.lines} lines; ${rel(STEPDOWN_LEDGER)} ${sc.lines} lines`);

  const panels = await loadExplorePanels();
  for (const id of PANEL_IDS) assertExplorePanel(panels[id]);
  for (const l of checkHoldoutRecord(panels)) console.log(`holdout ${l}`);
  const manifest: SourceHash[] = manifestHashes(PANEL_IDS.map((id) => panels[id]));
  const notCommitted = uncommittedSources(manifest, rel(MANIFEST_FILE));
  const stale = staleTerms(PANEL_IDS.map((id) => panels[id]), manifest);
  for (const msg of [notCommitted.length && `${notCommitted.length} raw file versions used are not in the committed manifest`, stale.length && `${stale.length} raw files record licence terms that differ from the code's`].filter(Boolean) as string[]) {
    if (!args.dryRun) throw new Error(`refusing to run: ${msg}`);
    console.log(`manifest: a real computation would be REFUSED now: ${msg}`);
  }
  const meta = { git: { head: cs.head, clean: cs.ok }, protocolSha256: fileSha(path.join(ROOT, "research", "v2", "PROTOCOL.md")) };

  if (!args.dryRun) {
    const { line: fam } = latestFamilyLine(FAMILIES, args.family, gridRel);
    const manifestNow = manifest.map((m) => ({ key: m.key, sha256: m.sha256 }));
    if (JSON.stringify(manifestNow) !== JSON.stringify(fam.manifest)) throw new Error("refusing to run: the raw files the panels read are not the versions the family line recorded");
    const r = await runStepDown({ panels, family: args.family, gridFile: gridRel, ledgerFile: LEDGER, familiesFile: FAMILIES, explorationFile: exploration, stepdownFile: STEPDOWN_LEDGER, outFile, meta, log: (l) => console.log(l) });
    console.log(`done: step-down family p ${r.bss.familyP} (section 4's p ${r.report.sectionFour.p}); ${r.report.trials.filter((t) => t.meetsA21).length} trials meet A21; POST HOC results in ${rel(outFile)}`);
    return;
  }

  // Dry run: the whole path on SYNTHETIC panels with the real shapes, in a scratch directory.
  const base = args.scratch ? path.resolve(args.scratch) : tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "v2-stepdown-dry-"));
  const synth = {} as Record<PanelId, ExplorePanel>;
  for (const id of PANEL_IDS) synth[id] = syntheticPanel(panels[id], 20261222);
  const files = { ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl") };
  const grids = [...new Set(readTrials(LEDGER).filter((t) => t.metrics && t.spec.family === args.family && t.gridFile).map((t) => t.gridFile as string))];
  if (!grids.includes(gridRel)) throw new Error(`dry run: the ledger has no family ${args.family} trial from ${gridRel}`);
  console.log(`\nSYNTHETIC check (random returns on the real shapes; stride ${args.stride}) in ${dir}`);
  for (const g of grids) {
    const grid = parseGrid(JSON.parse(readFileSync(path.join(ROOT, g), "utf8")));
    await runExploration({ panels: synth, grid, gridFile: g, root: ROOT, ...files, outFile: path.join(dir, path.basename(explorationFileFor(g))), stride: args.stride, meta: { label: "SYNTHETIC dry run: not results" } });
    console.log(`  ran ${g} (${grid.length} trials) on the synthetic panels`);
  }
  const opts: StepDownOptions = {
    panels: synth,
    family: args.family,
    gridFile: gridRel,
    ...files,
    explorationFile: path.join(dir, path.basename(exploration)),
    stepdownFile: path.join(dir, "stepdown.jsonl"),
    outFile: path.join(dir, path.basename(outFile)),
    meta,
  };
  const r = await runStepDown({ ...opts, log: (l) => console.log(`  ${l}`) });
  const famLine = latestFamilyLine(files.familiesFile, args.family, gridRel).line;
  const fullDraws = Math.max(...famLine.realityCheck.calendars.map((c) => c.L - famLine.realityCheck.G - 1));
  console.log(`  step-down (SYNTHETIC, not results): family p ${r.bss.familyP}, ${r.bss.tested} of ${r.report.trials.length} trials tested, ${r.report.trials.filter((t) => t.meetsA21).length} meet A21; ${r.line.bss.entries.length} entries in the step-down line`);
  let refused = false;
  try {
    await runStepDown(opts);
  } catch (e) {
    refused = /runs once/.test((e as Error).message);
  }
  if (!refused) throw new Error("dry run: a second computation for the same family line was not refused");
  console.log("  a second computation for the same family line is refused (A21 runs once)");
  console.log(`  the real computation has about ${fullDraws} draws: about ${((r.seconds / Math.max(1, r.line.draws)) * fullDraws / 60).toFixed(1)} min`);
  console.log("\ndry run complete: nothing was written to research/v2/");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
