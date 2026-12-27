// Family H: the short list held as one book (research/v2/PROTOCOL.md amendments
// A33 (f) and A34 (c); step 5 of A33's order of Stage 2). Post hoc (A33),
// exploratory and reported only: never short-listed, never in Holm, never a call.
//
//   npm run v2:combined-book -- --dry-run   the checks, the panels' shapes and the whole run on SYNTHETIC panels
//   npm run v2:combined-book                the one real run (through scripts/v2/launch.ts)
//
// The real run, once, from a clean committed tree:
//   1. refuses unless the rules, code, ledgers, grid 5 and the records of steps
//      1 to 3 are committed and unchanged, the protocol has A34, grid 5 is
//      exactly A34 (c)'s two trials, nothing of the step or of a later one
//      exists, and the launcher found this commit before node loaded the code;
//   2. loads P8, P9 and P13 in explore mode (P13 from the pinned bytes) and
//      refuses unless the raw files are the versions the entries ran on;
//   3. re-scores entries 1, 2, 3 and 5: every metric of their ledger lines but
//      dsr must reproduce (a33-diagnostics.ts), or nothing is written;
//   4. rebuilds the four books with their held weights; the P8 and P13 sleeves
//      must be their entries' own books;
//   5. marks its start in the git-ignored cache (grid-5/started.json) and
//      appends the two declaration lines to trials.jsonl;
//   6. computes the book and its capped variant (lib/v2/lab/combined.ts), keeps
//      the monthly series in the cache (owner's answer 4: statistics only are
//      published), appends the two result lines, and writes
//      research/v2/exploration-5.json once, with the series' SHA-256.
// It appends no family line and runs no reality check. There is no --resume: a
// run that stops after step 5 is for an amendment to settle.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  combinedDsr,
  combinedLargestMonth,
  combinedStats,
  combineSleeves,
  COMBINED_NW_LAG,
  sleeveBook,
  sleeveCorrelations,
  sleeveStats,
  type CombinedBook,
  type CombinedStats,
  type EntryHoldings,
  type SleeveBook,
  type SleeveCorrelation,
  type SleeveStats,
} from "../../lib/v2/lab/combined.ts";
import { fieldMismatches } from "../../lib/v2/lab/diagnostics.ts";
import { appendTrial, CAP_MULTIPLE, COMBINED_FAMILY, COMBINED_SIGNALS, combinedDigest, readTrials, sha256, specHash, validateSpec, type Sleeve, type Trial, type TrialInput, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { PROTOCOL_COST_BP, type BookResult } from "../../lib/v2/lab/portfolio.ts";
import { assertExplorePanel, checkHoldoutRecord, loadExplorePanels, manifestHashes, PANEL_IDS, staleTerms, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import type { Month, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { A33_ENTRIES, familyLineRefusals, manifestRefusals, mismatchLines, rebuild, reproduce, seriesOf, writeOnce, type A33Entry, type A33Target } from "./a33-diagnostics.ts";
import { cacheIgnored, GRID5_DIR, GRID5_REL, historyProblem, laterStepProblems, launchProblems } from "./a33-order.ts";
import {
  A24_PINS_REL,
  A33_ORDER_FILES,
  checkFamiliesAgainstHead,
  checkLedgerAgainstHead,
  CODE_PATHS,
  commitState,
  committedText,
  evaluateTrial,
  explorationFileFor,
  FAMILIES,
  fileSha,
  finiteOrNull,
  forecastSpecOf,
  ledgerMetrics,
  LEDGER,
  panelState,
  parseFamilyLines,
  POST_HOC_A33_LABEL,
  realGit,
  RULE_FILES,
  sameNumber,
  syntheticPanel,
  type CommitState,
  type FamilyLine,
  type Git,
} from "./explore.ts";
// A type only, erased when this file is loaded: launch.ts imports this file, never the reverse.
import type { Launch } from "./launch.ts";

/** The entries the owner kept in the section 6 review (A34 (a)): entry 4 is removed. */
export const A34_KEPT: readonly number[] = [1, 2, 3, 5];
/** The heading of the protocol section that records the review and fixes family H's details. */
export const A34_HEADING = "## 14. Amendment after the owner's section 6 review";
/** The records of steps 1 to 3, committed before step 5 runs. */
export const STEP5_ORDER_FILES: readonly string[] = [...A33_ORDER_FILES, "research/v2/exploration-4.json"];
const STARTED = "started.json";
const FINISHED = "finished.json";
const COMMAND = "npm run v2:combined-book";

const repoRel = (root: string, abs: string) => path.relative(root, abs).split(path.sep).join("/");
const panelOrder = (a: PanelId, b: PanelId) => PANEL_IDS.indexOf(a) - PANEL_IDS.indexOf(b);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------
// The two trials
// ---------------------------------------------------------------------------

/** The kept entries, in A33's order. */
export function keptEntries(entries: readonly A33Entry[] = A33_ENTRIES): A33Entry[] {
  return entries.filter((e) => A34_KEPT.includes(e.entry));
}

/** The book's sleeves (A34 (c)): one per panel the kept entries are on, in panel order, each with its entries in A33's order and its panel's protocol cost. */
export function combinedSleeves(entries: readonly A33Entry[] = keptEntries()): Sleeve[] {
  const panels = [...new Set(entries.map((e) => e.panel))].sort(panelOrder);
  return panels.map((panel) => ({ panel, entries: entries.filter((e) => e.panel === panel).map((e) => e.specHash), costBp: PROTOCOL_COST_BP[panel] }));
}

/** Family H's two specs (A34 (c)): the book, then its capped variant. */
export function combinedSpecs(sleeves: readonly Sleeve[] = combinedSleeves()): [TrialSpec, TrialSpec] {
  const spec = (signal: string, extra: TrialSpec["extra"]) => validateSpec({ family: COMBINED_FAMILY, panel: "P9", signal, event: "relative", h: 3, map: "none", costsBp: 0, extra, sleeves: sleeves.map((s) => ({ ...s, entries: [...s.entries] })) });
  return [spec(COMBINED_SIGNALS[0], null), spec(COMBINED_SIGNALS[1], { capMultiple: CAP_MULTIPLE })];
}

const GRID_KEYS = ["family", "panel", "signal", "event", "h", "sleeves", "capMultiple"];

/** The specs of a family H grid file: each trial's fields, with A34 (c)'s map "none" and cost 0 (the sleeves carry theirs). */
export function parseCombinedGrid(raw: unknown): TrialSpec[] {
  const trials = (raw as { trials?: unknown } | null)?.trials;
  if (!Array.isArray(trials) || !trials.length) throw new Error("grid 5: no trials");
  return trials.map((t: unknown, i) => {
    const at = `grid trial ${i + 1}`;
    if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`${at}: not an object`);
    const o = t as Record<string, unknown>;
    const unknown = Object.keys(o).filter((k) => !GRID_KEYS.includes(k));
    if (unknown.length) throw new Error(`${at}: unknown fields ${unknown.join(", ")}`);
    if (o.family !== COMBINED_FAMILY) throw new Error(`${at}: family ${JSON.stringify(o.family)} is not family ${COMBINED_FAMILY}`);
    try {
      return validateSpec({ family: COMBINED_FAMILY, panel: o.panel as PanelId, signal: o.signal as string, event: o.event as TrialSpec["event"], h: o.h as number, map: "none", costsBp: 0, extra: o.capMultiple === undefined ? null : { capMultiple: o.capMultiple as number }, sleeves: o.sleeves as Sleeve[] });
    } catch (e) {
      throw new Error(`${at}: ${errorText(e)}`);
    }
  });
}

/** Why a grid is not A34 (c)'s: exactly combinedSpecs, in order. */
export function gridProblems(specs: readonly TrialSpec[], want: readonly TrialSpec[] = combinedSpecs()): string[] {
  if (specs.length !== want.length) return [`${GRID5_REL} declares ${specs.length} trials, not A34 (c)'s ${want.length}`];
  return want.flatMap((w, i) => (specHash(specs[i]) === specHash(w) ? [] : [`grid trial ${i + 1} (${specs[i].signal}, ${specHash(specs[i]).slice(0, 12)}) is not A34 (c)'s ${w.signal} (${specHash(w).slice(0, 12)})`]));
}

// ---------------------------------------------------------------------------
// Refusals that need no panel
// ---------------------------------------------------------------------------

export type Where = {
  root: string;
  ledgerFile: string;
  familiesFile: string;
  outFile: string;
  /** The run's git-ignored working directory: its marks and the monthly series. */
  workDir: string;
};

export const REAL: Where = { root: ROOT, ledgerFile: LEDGER, familiesFile: FAMILIES, outFile: explorationFileFor(GRID5_REL), workDir: GRID5_DIR };

/** The files the run binds: the rules, P13's pins (A25 R4), grid 5 and the family lines. The ledger is bound too, until the run appends to it. */
const boundFiles = (o: Where) => [...RULE_FILES, A24_PINS_REL, GRID5_REL, repoRel(o.root, o.familiesFile)];

/** Why a real run would refuse, from git and the working tree alone; cs is the run's start. */
export function preflight(o: Where, git: Git = realGit): { refusals: string[]; cs: CommitState; specs: TrialSpec[] } {
  const rel = (abs: string) => repoRel(o.root, abs);
  const refusals: string[] = [];
  const cs = commitState([...boundFiles(o), rel(o.ledgerFile), ...STEP5_ORDER_FILES], CODE_PATHS, git);
  refusals.push(...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules.map((l) => `differs from HEAD: ${l}`), ...cs.dirtyCode.map((l) => `code differs from HEAD: ${l}`), ...(cs.head ? [] : ["no git HEAD"]));
  const protocol = path.join(o.root, "research", "v2", "PROTOCOL.md");
  if (!(existsSync(protocol) ? readFileSync(protocol, "utf8") : "").split("\n").some((l) => l.startsWith(A34_HEADING))) refusals.push(`research/v2/PROTOCOL.md has no "${A34_HEADING}" (step 4, the owner's review, is not recorded)`);
  // Grid 5: exactly A34 (c)'s trials.
  let specs: TrialSpec[] = [];
  const gridAbs = path.join(o.root, GRID5_REL);
  try {
    if (!existsSync(gridAbs)) throw new Error("the file does not exist");
    specs = parseCombinedGrid(JSON.parse(readFileSync(gridAbs, "utf8")));
    refusals.push(...gridProblems(specs));
  } catch (e) {
    refusals.push(`${GRID5_REL}: ${errorText(e)}`);
  }
  // The ledgers: append-only against HEAD, and nothing of family H in them.
  let trials: Trial[] = [];
  let lines: FamilyLine[] = [];
  try {
    checkLedgerAgainstHead(o.ledgerFile, rel(o.ledgerFile), git);
    checkFamiliesAgainstHead(o.familiesFile, rel(o.familiesFile), git);
    trials = readTrials(o.ledgerFile);
    lines = parseFamilyLines(readFileSync(o.familiesFile, "utf8"));
  } catch (e) {
    refusals.push(errorText(e));
  }
  if (trials.some((t) => t.spec.family === COMBINED_FAMILY)) refusals.push(`the ledger holds family ${COMBINED_FAMILY}'s trials: its grid has run or started (each grid runs once)`);
  if (lines.some((l) => l.family === COMBINED_FAMILY)) refusals.push(`families.jsonl holds a family ${COMBINED_FAMILY} line (A33 (f) appends none)`);
  // Once: the report and the working directory.
  const name = rel(o.outFile);
  if (existsSync(o.outFile)) refusals.push(`${name} exists (the grid has run)`);
  else if (committedText(name, git) !== null) refusals.push(`${name} is committed (the grid has run)`);
  else {
    const h = historyProblem(name, git, "it was committed and then removed: the grid has run");
    if (h) refusals.push(h);
  }
  if (existsSync(o.workDir)) refusals.push(`${rel(o.workDir)} exists: a run of the grid started there`);
  if (!cacheIgnored(o.workDir, o.root, git)) refusals.push(`${rel(o.workDir)} is not git-ignored (owner's answer 4: the book's series are not published)`);
  refusals.push(...laterStepProblems(5, "family H's grid (step 5)", { root: o.root, cacheRoot: path.dirname(o.workDir), git, trials, lines }));
  return { refusals, cs, specs };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** The kept entries' ledger lines, as a33-diagnostics.ts re-scores them. Throws when one is missing or is not the entry A33 describes. */
export function keptTargets(ledger: readonly Trial[], entries: readonly A33Entry[] = keptEntries()): A33Target[] {
  const latest = new Map<string, Trial>();
  for (const t of ledger) if (t.metrics) latest.set(t.specHash, t);
  return entries.map((e) => {
    const trial = latest.get(e.specHash);
    if (!trial) throw new Error(`combined: entry ${e.entry} (${e.specHash.slice(0, 12)}) has no result in the ledger`);
    const s = trial.spec;
    const gap = forecastSpecOf(s).gap ?? 0;
    if (s.family !== e.family || s.panel !== e.panel || s.signal !== e.signal || s.event !== e.event || s.h !== e.h || gap !== e.gap) throw new Error(`combined: entry ${e.entry} (${e.specHash.slice(0, 12)}) is not the trial A33 describes`);
    return { trial, roles: [`entry ${e.entry}`], entry: e, audit: false, gap };
  });
}

export type RebuiltEntry = { holdings: EntryHoldings; book: Pick<BookResult, "gross" | "net" | "turnover">; panel: Pick<ExplorePanel, "id" | "months" | "publicationGap"> };

/** The sleeves of family H's book from the entries' rebuilt books, by spec hash. */
export function buildSleeves(sleeves: readonly Sleeve[], books: ReadonlyMap<string, RebuiltEntry>, capMultiple: typeof CAP_MULTIPLE | null): SleeveBook[] {
  return sleeves.map((s) => {
    const parts = s.entries.map((h) => {
      const b = books.get(h);
      if (!b || b.panel.id !== s.panel) throw new Error(`combined: entry ${h.slice(0, 12)} has no book on ${s.panel}`);
      return b;
    });
    return sleeveBook({ panel: s.panel, months: parts[0].panel.months, costBp: s.costBp, scaleLag: parts[0].panel.publicationGap ?? 0, entries: parts.map((b) => b.holdings), capMultiple });
  });
}

/** Why an uncapped sleeve of one entry is not that entry's own book (A34 (c)): its monthly returns and turnover, within sameNumber. */
export function singleSleeveProblems(built: readonly SleeveBook[], sleeves: readonly Sleeve[], books: ReadonlyMap<string, RebuiltEntry>): string[] {
  return built.flatMap((b, i) => {
    if (sleeves[i].entries.length !== 1) return [];
    const own = books.get(sleeves[i].entries[0])!.book;
    const bad = fieldMismatches({ gross: b.gross, net: b.net, turnover: b.turnover }, { gross: own.gross, net: own.net, turnover: own.turnover }, sameNumber);
    return bad.length ? [`${b.panel}'s sleeve is not its entry's book (${bad.slice(0, 3).join(", ")}${bad.length > 3 ? `, ... ${bad.length}` : ""})`] : [];
  });
}

const jsonNumbers = <T>(x: T): T => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "number" ? finiteOrNull(v) : v))) as T;

export type CombinedTrialReport = {
  specHash: string;
  signal: string;
  capMultiple: number | null;
  label: string;
  /** The book over its months; allSleeves over the months in which every sleeve has a return (A34 (c)). */
  book: CombinedStats & { dsr: number };
  /** Each sleeve on its own at full size, with the share of its held member-months the cap cut. */
  sleeves: (SleeveStats & { shareCut: number })[];
  netReturnCorrelations: SleeveCorrelation[];
  /** A33 (d)7: weight is share × the sleeve's held weight; the member's return stays in the cache. */
  largestMonth: { month: Month; gross: number; panel: PanelId | null; member: string | null; series: string | null; weight: number | null; netSharpeWithoutMonth: number } | null;
  series: { file: string; sha256: string; bytes: number; months: number; columns: string[] };
};

export type CombinedReport = {
  about: string;
  status: "exploratory";
  label: string;
  runAt: string;
  gridFile: string;
  gridSha256: string;
  protocolSha256: string;
  git: { head: string | null; clean: boolean };
  /** Section 4: exploratory results carry the trial count. */
  trialCounts: { total: number; familyH: number };
  sleeves: { panel: PanelId; costBp: number; share: number; entries: { entry: number; specHash: string }[] }[];
  quarantineDigest: string;
  panels: Record<string, { quarantineDigest: string; explorationFrom: Month; calendar: [Month, Month]; members: number }>;
  entriesReproduced: { entry: number; specHash: string; largestRelativeDifference: number }[];
  neweyWestLag: number;
  manifest: SourceHash[];
  trials: CombinedTrialReport[];
  cache: { dir: string; files: { file: string; sha256: string; bytes: number; holds: string }[] };
};

export const COMBINED_ABOUT =
  "Family H (amendments A33 (f) and A34 (c), research/v2/PROTOCOL.md): the short list's kept entries (1, 2, 3 and 5; entry 4 was removed at the owner's section 6 review) held as one book, and a variant that caps each member's weight at 3 times its sleeve's mean absolute weight. Exploration data only (explore mode; no held-out member and no month before the time holdout). EXPLORATORY and reported only: the book was designed after its entries were chosen from these same data, so its figures are in-sample, and family H is never short-listed, never in Holm and never a call. " +
  "Three sleeves (P8 entry 3, P9 entries 1 and 5, P13 entry 2) are each held at one third and never reallocated; the P9 sleeve is the mean of its two entries' held weights, rescaled to 10% on its own trailing returns; the book is not rescaled. Returns are after each panel's cost per unit of turnover and before the P9 portfolios' own trading costs (A17). " +
  "book covers the months in which any sleeve has a return (the others are in cash); book.allSleeves only those in which all three have one. sleeves gives each sleeve at full size over its own months. The ledger's grossSharpe, netSharpe, turnover, dsr and nwT (of the gross return) are book.gross.sharpe, book.net.sharpe, book.meanTurnover, book.dsr and book.gross.nwT. The monthly series are kept in the git-ignored cache (owner's answer 4); this file records their SHA-256.";

const cacheAbout = `Family H, ${POST_HOC_A33_LABEL}, exploratory. Kept in the git-ignored cache under owner's answer 4 (v2 publishes only statistics of its books, R5); research/v2/exploration-5.json records this file's SHA-256. Not for publication.`;

type Computed = { spec: TrialSpec; hash: string; book: CombinedBook; stats: CombinedStats; dsr: number };

/** Both books, their statistics and their DSRs over the two trials. */
export function computeCombined(specs: readonly TrialSpec[], books: ReadonlyMap<string, RebuiltEntry>): Computed[] {
  const parts = specs.map((spec) => {
    const book = combineSleeves(buildSleeves(spec.sleeves!, books, spec.extra === null ? null : CAP_MULTIPLE));
    return { spec, hash: specHash(spec), book, stats: combinedStats(book) };
  });
  const dsr = combinedDsr(parts.map((p) => p.stats));
  return parts.map((p, i) => ({ ...p, dsr: dsr[i] }));
}

/** A family H line's metrics (A33 (f)): no forecast, so every accuracy field is null. */
export function combinedMetrics(c: Pick<Computed, "stats" | "dsr">): NonNullable<TrialInput["metrics"]> {
  return { bss: null, logSkill: null, ic: null, brier: null, climBrier: null, rel: null, res: null, unc: null, nForecasts: 0, months: null, grossSharpe: c.stats.gross.sharpe, netSharpe: c.stats.net.sharpe, turnover: c.stats.meanTurnover, dsr: c.dsr, nwT: c.stats.gross.nwT };
}

export type RunOptions = Where & {
  panels: Partial<Record<PanelId, ExplorePanel>>;
  specs: readonly TrialSpec[];
  /** The run's start, taken before any panel was read. */
  start: { head: string | null; clean: boolean; protocolSha256: string; gridSha256: string };
  /** Why the tree is no longer the start's (empty when it is); asked before anything is written. */
  changed: () => string[];
  manifest: readonly SourceHash[];
  entries?: readonly A33Entry[];
  now?: () => Date;
  log?: (line: string) => void;
};

/** Steps 3 to 6 of the header, on the panels given. */
export function runCombined(o: RunOptions): CombinedReport {
  const log = o.log ?? (() => {});
  const now = o.now ?? (() => new Date());
  const rel = (abs: string) => repoRel(o.root, abs);
  const entries = o.entries ?? keptEntries();
  const sleeves = o.specs[0].sleeves!;

  // 3. The entries reproduce their ledger lines.
  const ledger = readTrials(o.ledgerFile);
  const targets = keptTargets(ledger, entries);
  const repro = reproduce(o.panels, targets);
  if (!repro.ok) throw new Error(`refusing to run: ${repro.rows.filter((r) => !r.ok).length} of ${repro.rows.length} entries do not reproduce their ledger lines; nothing was written:\n  ${mismatchLines(repro).join("\n  ")}`);
  log(`re-scored entries ${entries.map((e) => e.entry).join(", ")}: each reproduces every metric its ledger line records except dsr`);

  // 4. Their books, with held weights; a sleeve of one entry is that entry's book.
  const books = new Map<string, RebuiltEntry>();
  for (const t of targets) {
    const st = repro.states.get(t.trial.spec.panel)!;
    const { book } = rebuild(st, repro.evals.get(t.trial.specHash)!);
    books.set(t.trial.specHash, { book, panel: st.panel, holdings: { members: st.panel.members.map((m) => m.id), excess: st.excess, book } });
  }
  const single = singleSleeveProblems(
    buildSleeves(
      sleeves.filter((s) => s.entries.length === 1),
      books,
      null,
    ),
    sleeves.filter((s) => s.entries.length === 1),
    books,
  );
  if (single.length) throw new Error(`refusing to run: ${single.join("; ")}; nothing was written`);
  log(`rebuilt ${books.size} books; each sleeve of one entry is that entry's own book`);
  const moved = o.changed();
  if (moved.length) throw new Error(`refusing to run: the tree changed since the run started (${moved.slice(0, 8).join("; ")}); nothing was written`);

  // 5. The start's mark (an exclusive mkdir: one run only), then the declarations.
  const mark = (extra: object) => `${JSON.stringify({ pid: process.pid, head: o.start.head, at: now().toISOString(), ...extra })}\n`;
  mkdirSync(path.dirname(o.workDir), { recursive: true });
  mkdirSync(o.workDir);
  writeFileSync(path.join(o.workDir, STARTED), mark({}), { flag: "wx" });
  const digests: Partial<Record<PanelId, string>> = Object.fromEntries(sleeves.map((s) => [s.panel, o.panels[s.panel]!.quarantineDigest]));
  const quarantineDigest = combinedDigest(sleeves, digests);
  const line = { quarantineDigest, gridFile: GRID5_REL };
  const where = { file: o.ledgerFile, root: o.root };
  for (const spec of o.specs) appendTrial({ spec, ...line, metrics: null, note: `declared before its run (${GRID5_REL}; amendment A34 (c))`, runAt: now().toISOString() }, where);
  log(`declared family ${COMBINED_FAMILY}'s ${o.specs.length} trials in ${rel(o.ledgerFile)}`);

  // 6. The books, the cache, the results and the report.
  const computed = computeCombined(o.specs, books);
  const files: { file: string; text: string; holds: string }[] = [];
  const trials = computed.map((c): CombinedTrialReport => {
    const { book } = c;
    const columns = ["month", "gross", "net", "turnover", ...book.sleeves.flatMap((b) => [`${b.panel}.gross`, `${b.panel}.net`, `${b.panel}.turnover`])];
    const at = (b: SleeveBook, m: Month) => b.months.indexOf(m);
    const rows = book.months.map((m, k) => [m, book.gross[k], book.net[k], book.turnover[k], ...book.sleeves.flatMap((b) => (at(b, m) < 1 || !Number.isFinite(b.gross[at(b, m)]) ? [null, null, null] : [b.gross[at(b, m)], b.net[at(b, m)], b.turnover[at(b, m) - 1]]))]);
    const top = combinedLargestMonth(book);
    const file = `${c.spec.signal}-${c.hash.slice(0, 12)}.json`;
    const text = `${JSON.stringify({ about: cacheAbout, label: POST_HOC_A33_LABEL, specHash: c.hash, columns, turnover: "turnover in month s's row is that of the trade at the end of s - 1, whose cost month s's net return pays; the book's columns are the sum of share × the sleeves' (null: the sleeve is in cash)", rows, largestMonth: top })}\n`;
    files.push({ file, text, holds: `the ${c.spec.signal} book's monthly gross and net returns and turnover, each sleeve's, and the largest month's member return` });
    const capMultiple = c.spec.extra === null ? null : CAP_MULTIPLE;
    return {
      specHash: c.hash,
      signal: c.spec.signal,
      capMultiple,
      label: POST_HOC_A33_LABEL,
      book: { ...c.stats, dsr: c.dsr },
      sleeves: book.sleeves.map((b) => ({ ...sleeveStats(b), shareCut: b.held ? b.cut / b.held : 0 })),
      netReturnCorrelations: sleeveCorrelations(book.sleeves),
      largestMonth: top && { month: top.month, gross: top.gross, panel: top.top?.panel ?? null, member: top.top?.id ?? null, series: top.top ? seriesOf(top.top.panel, top.top.id) : null, weight: top.top?.weight ?? null, netSharpeWithoutMonth: top.netSharpeWithoutMonth },
      series: { file, sha256: sha256(text), bytes: Buffer.byteLength(text), months: rows.length, columns },
    };
  });
  for (const f of files) {
    const abs = path.join(o.workDir, f.file);
    writeOnce(abs, f.text, rel(abs));
    if (fileSha(abs) !== sha256(f.text)) throw new Error(`combined: ${f.file} does not read back as written`);
  }
  for (const c of computed) appendTrial({ spec: c.spec, ...line, metrics: combinedMetrics(c), note: `exploration run (${GRID5_REL})`, runAt: now().toISOString() }, where);
  const after = readTrials(o.ledgerFile);
  const report: CombinedReport = {
    about: COMBINED_ABOUT,
    status: "exploratory",
    label: POST_HOC_A33_LABEL,
    runAt: now().toISOString(),
    gridFile: GRID5_REL,
    gridSha256: o.start.gridSha256,
    protocolSha256: o.start.protocolSha256,
    git: { head: o.start.head, clean: o.start.clean },
    trialCounts: { total: new Set(after.filter((t) => t.metrics).map((t) => t.specHash)).size, familyH: computed.length },
    sleeves: sleeves.map((s) => ({ panel: s.panel, costBp: s.costBp, share: 1 / sleeves.length, entries: s.entries.map((h) => ({ entry: entries.find((e) => e.specHash === h)!.entry, specHash: h })) })),
    quarantineDigest,
    panels: Object.fromEntries(
      sleeves.map(({ panel }) => {
        const p = o.panels[panel]!;
        return [panel, { quarantineDigest: p.quarantineDigest, explorationFrom: p.explorationFrom, calendar: [p.months[0], p.months[p.months.length - 1]] as [Month, Month], members: p.members.length }];
      }),
    ),
    entriesReproduced: repro.rows.map((r) => ({ entry: r.target.entry!.entry, specHash: r.target.trial.specHash, largestRelativeDifference: r.maxRelDiff })),
    neweyWestLag: COMBINED_NW_LAG,
    manifest: [...o.manifest],
    trials: jsonNumbers(trials),
    cache: { dir: rel(o.workDir), files: files.map((f) => ({ file: f.file, sha256: sha256(f.text), bytes: Buffer.byteLength(f.text), holds: f.holds })) },
  };
  writeOnce(o.outFile, `${JSON.stringify(report, null, 1)}\n`, rel(o.outFile));
  writeFileSync(path.join(o.workDir, FINISHED), mark({ appended: 2 * o.specs.length }), { flag: "wx" });
  log(`appended ${o.specs.length} results to ${rel(o.ledgerFile)}; wrote ${files.length} series to ${rel(o.workDir)} (git-ignored) and ${rel(o.outFile)}`);
  return report;
}

// ---------------------------------------------------------------------------
// The dry run and the CLI
// ---------------------------------------------------------------------------

/**
 * The whole run on SYNTHETIC panels with the explore-mode shapes
 * (syntheticPanel: no real value survives), in a scratch directory: a scratch
 * ledger is seeded with the kept entries scored on them, and runCombined runs
 * as the real run does. Throws unless the ledger, the report and the cache are
 * as A34 (c) says.
 */
export function dryRun(panels: Partial<Record<PanelId, ExplorePanel>>, specs: readonly TrialSpec[], o: { root: string; ledgerFile: string; scratch?: string; seed?: number; entries?: readonly A33Entry[]; now?: () => Date; log?: (line: string) => void }): { dir: string; report: CombinedReport } {
  const log = o.log ?? (() => {});
  const base = o.scratch ?? tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "v2-combined-dry-"));
  const synth: Partial<Record<PanelId, ExplorePanel>> = {};
  for (const { panel } of specs[0].sleeves!) synth[panel] = syntheticPanel(panels[panel]!, o.seed ?? 20261226);
  const where: Where = { root: o.root, ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl"), outFile: path.join(dir, "exploration-5.json"), workDir: path.join(dir, "grid-5") };
  const targets = keptTargets(readTrials(o.ledgerFile), o.entries);
  for (const { trial } of targets) {
    const ev = evaluateTrial(panelState(synth[trial.spec.panel]!), trial.spec);
    appendTrial({ spec: trial.spec, quarantineDigest: synth[trial.spec.panel]!.quarantineDigest, gridFile: trial.gridFile, metrics: ledgerMetrics(ev, NaN), note: "SYNTHETIC dry-run seed: not a result" }, { file: where.ledgerFile, root: o.root, now: o.now });
  }
  const report = runCombined({ ...where, panels: synth, specs, start: { head: null, clean: false, protocolSha256: "0".repeat(64), gridSha256: "0".repeat(64) }, changed: () => [], manifest: [], entries: o.entries, now: o.now, log: (l) => log(`  ${l}`) });
  const lines = readTrials(where.ledgerFile).slice(targets.length);
  const kinds = lines.map((t) => `${t.spec.signal}${t.metrics ? " result" : " declared"}`);
  const want = [...specs.map((s) => `${s.signal} declared`), ...specs.map((s) => `${s.signal} result`)];
  if (JSON.stringify(kinds) !== JSON.stringify(want)) throw new Error(`dry run: the ledger got ${kinds.join(", ")}, not ${want.join(", ")}`);
  if (existsSync(where.familiesFile)) throw new Error("dry run: a family line was written");
  for (const t of report.trials) {
    if (!(t.book.n > 0) || t.sleeves.length !== specs[0].sleeves!.length || t.sleeves.some((s) => !(s.n > 0))) throw new Error(`dry run: ${t.signal} has a sleeve or a book without returns`);
    if (fileSha(path.join(where.workDir, t.series.file)) !== t.series.sha256) throw new Error(`dry run: ${t.series.file} is not the file the report records`);
  }
  return { dir, report };
}

export type MainDeps = Partial<Where> & {
  git?: Git;
  loadPanels?: (ids: readonly PanelId[]) => Promise<Partial<Record<PanelId, ExplorePanel>>>;
  checkHoldout?: (panels: Partial<Record<PanelId, ExplorePanel>>) => string[];
  manifestHashes?: (panels: readonly ExplorePanel[]) => SourceHash[];
  entries?: readonly A33Entry[];
  /** As a33-diagnostics.ts: null when the file was started without the launcher; left out by the tests' calls. */
  launch?: Launch | null;
  scratch?: string;
  now?: () => Date;
  log?: (line: string) => void;
};

/** The CLI. Its status: 0; 2 when a dry run finds that a real run would be refused. A refused real run throws (status 1). */
export async function combinedMain(argv: readonly string[], deps: MainDeps = {}): Promise<{ status: 0 | 2; refusals: string[] }> {
  const bad = argv.filter((x) => x !== "--dry-run");
  if (bad.length) throw new Error(`unknown argument ${bad.join(" ")}`);
  const dry = argv.includes("--dry-run");
  const git = deps.git ?? realGit;
  const log = deps.log ?? ((l: string) => console.log(l));
  const o: Where = { root: deps.root ?? REAL.root, ledgerFile: deps.ledgerFile ?? REAL.ledgerFile, familiesFile: deps.familiesFile ?? REAL.familiesFile, outFile: deps.outFile ?? REAL.outFile, workDir: deps.workDir ?? REAL.workDir };
  log(`family ${COMBINED_FAMILY}, the combined book (amendments A33 (f), A34 (c)), ${POST_HOC_A33_LABEL}, exploratory${dry ? ": DRY RUN, nothing is written to research/v2/" : ""}`);
  const protocol = path.join(o.root, "research", "v2", "PROTOCOL.md");
  const grid = path.join(o.root, GRID5_REL);
  const pre = preflight(o, git);
  const refusals = [...pre.refusals, ...(deps.launch === undefined ? [] : launchProblems(deps.launch, pre.cs.head, COMMAND))];
  const refuse = (why: readonly string[]) => new Error(`refusing to run family ${COMBINED_FAMILY}'s grid:\n  ${why.join("\n  ")}`);
  if (refusals.length && !dry) throw refuse(refusals);
  const shaOf = (f: string) => (existsSync(f) ? fileSha(f) : "");
  const start = { head: pre.cs.head, clean: pre.cs.ok, protocolSha256: shaOf(protocol), gridSha256: shaOf(grid) };
  const specs = pre.specs.length ? pre.specs : combinedSpecs(combinedSleeves(deps.entries));

  const ids = specs[0].sleeves!.map((s) => s.panel);
  const panels = await (deps.loadPanels ?? ((panelIds: readonly PanelId[]) => loadExplorePanels({ panels: panelIds })))(ids);
  const loaded = ids.map((id) => panels[id]!);
  for (const p of loaded) assertExplorePanel(p);
  for (const l of (deps.checkHoldout ?? checkHoldoutRecord)(panels)) log(`holdout ${l}`);
  const manifest = (deps.manifestHashes ?? manifestHashes)(loaded);
  const data = [...manifestRefusals(manifest, staleTerms(loaded, manifest), git), ...familyLineRefusals(keptTargets(readTrials(o.ledgerFile), deps.entries), panels, manifest, o.familiesFile)];
  if (data.length && !dry) throw refuse(data);
  const all = [...refusals, ...data];
  if (!dry) {
    // The tree the run binds: HEAD, the rules, the code and grid 5 as the preflight found them (the ledger is the run's own from here on).
    const changed = () => {
      const now = commitState([...boundFiles(o), ...STEP5_ORDER_FILES], CODE_PATHS, git);
      return [
        ...(now.head !== start.head ? [`HEAD moved from ${start.head} to ${now.head}`] : []),
        ...now.untracked.map((f) => `not committed: ${f}`),
        ...[...now.dirtyRules, ...now.dirtyCode].map((l) => `differs from HEAD: ${l}`),
        ...(shaOf(protocol) === start.protocolSha256 && shaOf(grid) === start.gridSha256 ? [] : ["the protocol or grid 5 is not the one the run started from"]),
      ];
    };
    runCombined({ ...o, panels, specs, start, changed, manifest, entries: deps.entries, now: deps.now, log });
    log(`done: EXPLORATORY, ${POST_HOC_A33_LABEL}; commit ${repoRel(o.root, o.outFile)} and ${repoRel(o.root, o.ledgerFile)}`);
    return { status: 0, refusals: [] };
  }
  for (const p of loaded) log(`  ${p.id} explore: ${p.members.length} members, calendar ${p.months[0]}..${p.months[p.months.length - 1]}, readable from ${p.explorationFrom}, digest ${p.quarantineDigest.slice(0, 12)}`);
  for (const s of specs) log(`  trial ${s.signal} ${specHash(s).slice(0, 12)}: ${s.sleeves!.map((x) => `${x.panel} (${x.entries.map((h) => h.slice(0, 12)).join(" + ")}, ${x.costBp} bp)`).join(", ")}${s.extra ? `, cap ${CAP_MULTIPLE} × mean |weight|` : ""}`);
  log(`  digest ${combinedDigest(specs[0].sleeves!, Object.fromEntries(loaded.map((p) => [p.id, p.quarantineDigest])))}`);
  log("SYNTHETIC run (random returns and inputs on the real shapes; not results)");
  const { dir, report } = dryRun(panels, specs, { root: o.root, ledgerFile: o.ledgerFile, scratch: deps.scratch, entries: deps.entries, now: deps.now, log });
  for (const t of report.trials) log(`  ${t.signal}: ${t.book.n} months ${t.book.first}..${t.book.last}, ${t.book.allSleeves.n} with every sleeve; sleeves ${t.sleeves.map((s) => `${s.panel} ${s.n}`).join(", ")}`);
  log(`  written to ${dir}`);
  log(all.length ? `a real run would be REFUSED now:\n  ${all.join("\n  ")}` : "a real run would not be refused now");
  return { status: all.length ? 2 : 0, refusals: all };
}

/** The CLI as scripts/v2/launch.ts runs it. */
export async function cli(argv: string[], launch: Launch | null): Promise<number> {
  return (await combinedMain(argv, { launch })).status;
}

// Started with node directly, not through scripts/v2/launch.ts: a real run then refuses, and --dry-run reports it.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2), null)
    .then((status) => {
      process.exitCode = status;
    })
    .catch((error) => {
      console.error(errorText(error));
      process.exit(1);
    });
}
