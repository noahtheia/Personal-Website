// Stage 3, the one confirmatory run of the frozen short list
// (research/v2/PROTOCOL.md section 6 and amendments A28, A33 (a) to (d), (f) to
// (h) and (j), A34 (b) and A36). It reads held-out returns, once:
//
//   npm run v2:stage3:check      the reproduction on exploration data, and what a real run would refuse on
//   npm run v2:stage3:dry-run    the whole run on synthetic panels (random returns)
//   npm run v2:stage3 -- --config-hash <SHA-256 of research/v2/config-v2.json>
//
// THE THIRD NEEDS THE OWNER'S APPROVAL, as the freeze before it does (A36).
// npm runs this file through scripts/v2/launch.ts, which reads HEAD before node
// loads any of this code.
//
// The real run:
//   1. refuses unless config-v2.json is committed, has the hash given and is
//      what the committed records and code give (stage3-config.ts
//      configProblems); unless the rules, records, ledgers and code are
//      committed and unchanged; if an earlier run left its mark, its report or
//      a commit of it; if the archive lacks a recorded raw file; if the cache
//      is not git-ignored; or if quarantine.ts does not itself find the frozen
//      file with that hash (A36 (j));
//   2. builds P8, P9 and P13 from the recorded bytes, in explore mode, and
//      stops unless the entries, their variants and the combined books
//      reproduce their ledger lines (A36 (a));
//   3. makes .cache/v2/stage3, the mark of its start, and only then asks
//      lib/v2/quarantine.ts for confirm mode with the frozen hash;
//   4. computes everything (stage3-score.ts), keeping each score as it comes;
//   5. writes research/v2/stage3.json once. An error after step 3 is kept in the
//      cache, and nothing runs again until an amendment says how (A36 (g)).
// It appends nothing to the ledgers and makes no request.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addMonths, monthDiff } from "../../lib/regime/months.ts";
import { checkHoldoutRecord, explorePanel, HOLDOUT_FILE, manifestHashes, staleTerms, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { frozenConfigHash, quarantine } from "../../lib/v2/quarantine.ts";
import type { Member, Month, Panel, QuarantinedPanel } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { manifestRefusals, writeOnce } from "./a33-diagnostics.ts";
import { cacheIgnored, historyProblem, launchProblems } from "./a33-order.ts";
import { stage3Files } from "./archive-check.ts";
import { STEP5_ORDER_FILES } from "./combined-book.ts";
import { A24_PINS_REL, checkFamiliesAgainstHead, checkLedgerAgainstHead, CODE_PATHS, commitState, FAMILIES, LEDGER, realGit, rng, RULE_FILES, type CommitState, type Git } from "./explore.ts";
import { V2_CACHE } from "./fetch-common.ts";
// A type only, erased when this file is loaded: launch.ts imports this file, never the reverse.
import type { Launch } from "./launch.ts";
import { checkArchive, type RecordedFile } from "./recorded.ts";
import { A36_HEADING, buildConfig, CONFIG_REL, configProblems, PROTOCOL_REL, type FrozenConfig } from "./stage3-config.ts";
import { centuryCheck, loadRecordedPanels, readCenturyCheck, STAGE3_PANELS, type CenturyCheck, type Stage3PanelId } from "./stage3-inputs.ts";
import { computeStage3, reproduceExploration, type ReproducedRow, type Save, type Stage3Results } from "./stage3-score.ts";
import { STAGE3_STATUS } from "./stage3-text.ts";

export const STAGE3_REL = "research/v2/stage3.json";
const STARTED = "started.json";
const FINISHED = "finished.json";
const FAILED = "failed.json";
const COMMAND = "npm run v2:stage3 -- --config-hash <hash>";

/** The committed records the run binds beside the config: the rules, P13's pins, the ledgers and every Stage 2 record (exploration-5.json included). */
export const STAGE3_RULES: readonly string[] = [...new Set([...RULE_FILES, A24_PINS_REL, "research/v2/manifest.json", "research/v2/trials.jsonl", "research/v2/families.jsonl", "research/v2/stepdown-2.json", ...STEP5_ORDER_FILES, "research/v2/exploration-5.json"])];

export type Where = {
  root: string;
  outFile: string;
  /** The run's git-ignored working directory: its marks and what it keeps. */
  workDir: string;
  /** The cache whose archive holds the recorded raw files. */
  cacheDir: string;
  /** Tests only: the check that the archive holds them. */
  archive?: typeof checkArchive;
};

export const REAL: Where = { root: ROOT, outFile: path.join(ROOT, STAGE3_REL), workDir: path.join(V2_CACHE, "stage3"), cacheDir: V2_CACHE };

const sha256 = (x: string | Buffer) => createHash("sha256").update(x).digest("hex");
const repoRel = (root: string, abs: string) => path.relative(root, abs).split(path.sep).join("/");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------
// Refusals that need no panel
// ---------------------------------------------------------------------------

/** copied: the recorded raw files that the archive check put into the archive (A35 (e)). */
export type Preflight = { copied: string[]; refusals: string[]; cs: CommitState; config: FrozenConfig | null; configSha256: string | null };

/** What an earlier run left: its report, a commit of it, or its working directory (A36 (g)). */
export function earlierRun(o: Where, git: Git): string[] {
  const rel = repoRel(o.root, o.outFile);
  const out: string[] = [];
  if (existsSync(o.outFile)) out.push(`${rel} exists: Stage 3 has run`);
  const h = historyProblem(rel, git, "Stage 3 has run");
  if (h) out.push(h);
  if (existsSync(o.workDir)) out.push(`${repoRel(o.root, o.workDir)} exists: a run started there, and only an amendment can say how it is completed (A36 (g))`);
  return out;
}

/** Why a real run would refuse, from git, the working tree and the archive alone. */
export function preflight(o: Where, configHash: string | null, git: Git = realGit): Preflight {
  const configFile = path.join(o.root, CONFIG_REL);
  const frozen = existsSync(configFile);
  const cs = commitState([...STAGE3_RULES, ...(frozen ? [CONFIG_REL] : [])], [...CODE_PATHS, "package-lock.json"], git);
  const refusals = [...cs.untracked.map((f) => `not committed: ${f}`), ...cs.dirtyRules.map((l) => `differs from HEAD: ${l}`), ...cs.dirtyCode.map((l) => `code differs from HEAD: ${l}`), ...(cs.head ? [] : ["no git HEAD"])];
  const protocol = path.join(o.root, PROTOCOL_REL);
  if (!(existsSync(protocol) ? readFileSync(protocol, "utf8") : "").split("\n").some((l) => l.startsWith(A36_HEADING))) refusals.push(`${PROTOCOL_REL} has no "${A36_HEADING}"`);
  for (const check of [() => checkLedgerAgainstHead(path.join(o.root, repoRel(ROOT, LEDGER)), repoRel(ROOT, LEDGER), git), () => checkFamiliesAgainstHead(path.join(o.root, repoRel(ROOT, FAMILIES)), repoRel(ROOT, FAMILIES), git)]) {
    try {
      check();
    } catch (error) {
      refusals.push(errorText(error));
    }
  }
  let config: FrozenConfig | null = null;
  let configSha256: string | null = null;
  if (!frozen) refusals.push(`${CONFIG_REL} does not exist: the method is not frozen (step 8, which the owner approves)`);
  else {
    const text = readFileSync(configFile);
    configSha256 = sha256(text);
    if (configHash === null) refusals.push(`the run needs the frozen config's SHA-256 (${COMMAND})`);
    else if (configHash !== configSha256) refusals.push(`${CONFIG_REL} hashes to ${configSha256.slice(0, 12)}, not to the ${configHash.slice(0, 12)} given`);
    try {
      config = JSON.parse(text.toString("utf8")) as FrozenConfig;
      refusals.push(...configProblems(config, o.root));
      git(["merge-base", "--is-ancestor", config.commit, "HEAD"]);
      // The hashes are the working tree's; this ties them to the commit the config names.
      const since = git(["diff", "--name-only", config.commit, "HEAD", "--", ...Object.keys(config.code)]).split("\n").filter(Boolean);
      if (since.length) refusals.push(`${CONFIG_REL} names commit ${config.commit.slice(0, 12)}, but Stage 3's code changed after it (${since.slice(0, 5).join(", ")})`);
    } catch (error) {
      refusals.push(`${CONFIG_REL}: ${errorText(error).split("\n")[0]}`);
    }
  }
  refusals.push(...earlierRun(o, git));
  if (!cacheIgnored(o.workDir, o.root, git)) refusals.push(`${repoRel(o.root, o.workDir)} is not git-ignored (owner's answer 4: the books' series are not published)`);
  const files = stage3Files(path.join(o.root, A24_PINS_REL));
  const archived = (o.archive ?? checkArchive)(files, o.cacheDir);
  const lost = archived.filter((r) => r.status === "problem");
  if (lost.length) refusals.push(`${lost.length} of the ${files.length} recorded raw files are not in the archive (${lost.slice(0, 3).map((r) => `${r.source}/${r.name}: ${r.problem}`).join("; ")}${lost.length > 3 ? "; ..." : ""})`);
  return { copied: archived.filter((r) => r.status === "copied").map((r) => `${r.source}/${r.name}`), refusals, cs, config, configSha256 };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export type Stage3Report = {
  about: string;
  status: string;
  runAt: string;
  git: { head: string | null; clean: boolean };
  config: { file: string; sha256: string; frozenAt: string; commit: string; commitsThatTouchedIt: number };
  protocolSha256: string;
  node: string;
  /** Set on a dry run: the figures are random. */
  synthetic?: true;
  reproduction: ReproducedRow[];
  panels: Record<string, { quarantineDigest: string; calendar: [Month, Month]; members: number }>;
  rawFiles: SourceHash[];
  results: Stage3Results;
  cache: { dir: string; files: { file: string; sha256: string; bytes: number; holds: string }[] };
};

export const STAGE3_ABOUT =
  "Signals v2, Stage 3 (research/v2/PROTOCOL.md section 6 and amendments A28, A33, A34 and A36): the frozen short list scored once on data that no exploration run read. results.verdicts gives each entry's decision; only the scores marked decides enter it, and every other figure is reported beside it and changes nothing. " +
  "Entries 1, 2 and 3 are decided on their panel's held-out members at any date, entry 5 on every P9 member before 1964-01. An entry is confirmed if Holm at 0.05 over the four entries rejects its p' (2p for entries 1 to 3, p for entry 5) and, for entries 1, 3 and 5, its held-out slope has the exploration slope's sign. Books are after each panel's cost per unit of turnover; P9's are before the portfolios' own trading costs. " +
  "Monthly series stay in the git-ignored cache (owner's answer 4); this file records their SHA-256.";

export type RunOptions = Where & {
  config: FrozenConfig;
  configSha256: string;
  start: { head: string | null; clean: boolean; protocolSha256: string; configCommits: number };
  explore: Readonly<Record<Stage3PanelId, ExplorePanel>>;
  /** The confirm-mode panels, asked for only after the run's start is marked. */
  confirm: () => Readonly<Record<Stage3PanelId, QuarantinedPanel>>;
  century: () => CenturyCheck;
  manifest: readonly SourceHash[];
  /** Why the tree is no longer the start's; asked before the start is marked. */
  changed: () => string[];
  synthetic?: true;
  now?: () => Date;
  log?: (line: string) => void;
};

/** Steps 2 to 5 of the header. */
export function runStage3(o: RunOptions): Stage3Report {
  const log = o.log ?? (() => {});
  const now = o.now ?? (() => new Date());
  const reproduction = reproduceExploration(o.explore, o.config);
  const bad = reproduction.filter((r) => !r.ok);
  if (bad.length) throw new Error(`refusing to run: ${bad.length} of ${reproduction.length} exploration results do not reproduce; no held-out return was read and nothing was written (A36 (a)):\n  ${bad.flatMap((r) => r.mismatches.map((m) => `${r.name}: ${m}`)).join("\n  ")}`);
  log(`reproduced ${reproduction.length} ledger lines on exploration data`);
  const moved = o.changed();
  if (moved.length) throw new Error(`refusing to run: the tree changed since the run started (${moved.slice(0, 8).join("; ")}); no held-out return was read and nothing was written`);

  // The start: an exclusive mkdir, so one run only.
  const mark = (extra: object) => `${JSON.stringify({ pid: process.pid, head: o.start.head, config: o.configSha256, at: now().toISOString(), ...extra })}\n`;
  mkdirSync(path.dirname(o.workDir), { recursive: true });
  mkdirSync(o.workDir);
  writeFileSync(path.join(o.workDir, STARTED), mark({}), { flag: "wx" });
  const files: Stage3Report["cache"]["files"] = [];
  const save: Save = (file, text, holds) => {
    writeOnce(path.join(o.workDir, file), text, repoRel(o.root, path.join(o.workDir, file)));
    const kept = { file, sha256: sha256(text), bytes: Buffer.byteLength(text) };
    files.push({ ...kept, holds });
    return kept;
  };
  try {
    const panels = o.confirm();
    for (const id of STAGE3_PANELS) if (panels[id].id !== id || panels[id].mode !== "confirm") throw new Error(`stage 3: ${id} is not in confirm mode`);
    const results = computeStage3({ panels, config: o.config, century: o.century, save, log });
    const report: Stage3Report = {
      about: STAGE3_ABOUT,
      status: o.synthetic ? "SYNTHETIC dry run: every return is random; not a result" : STAGE3_STATUS,
      runAt: now().toISOString(),
      git: { head: o.start.head, clean: o.start.clean },
      config: { file: CONFIG_REL, sha256: o.configSha256, frozenAt: o.config.frozenAt, commit: o.config.commit, commitsThatTouchedIt: o.start.configCommits },
      protocolSha256: o.start.protocolSha256,
      node: process.version,
      ...(o.synthetic ? { synthetic: true as const } : {}),
      reproduction,
      panels: Object.fromEntries(STAGE3_PANELS.map((id) => [id, { quarantineDigest: panels[id].quarantineDigest, calendar: [panels[id].months[0], panels[id].months[panels[id].months.length - 1]] as [Month, Month], members: panels[id].members.length }])),
      rawFiles: [...o.manifest],
      results,
      cache: { dir: repoRel(o.root, o.workDir), files },
    };
    writeOnce(o.outFile, `${JSON.stringify(report, null, 1)}\n`, repoRel(o.root, o.outFile));
    writeFileSync(path.join(o.workDir, FINISHED), mark({ report: sha256(readFileSync(o.outFile)) }), { flag: "wx" });
    return report;
  } catch (error) {
    writeFileSync(path.join(o.workDir, FAILED), mark({ error: error instanceof Error ? (error.stack ?? error.message) : String(error) }), { flag: "wx" });
    throw new Error(`Stage 3 stopped after it had started: ${errorText(error)}. What it computed and the error are in ${repoRel(o.root, o.workDir)}. Nothing may run again until an amendment says how it is completed (A36 (g)).`, { cause: error });
  }
}

// ---------------------------------------------------------------------------
// Synthetic panels (A36 (i))
// ---------------------------------------------------------------------------

/**
 * A synthetic confirm-mode panel: the explore panel's calendar and members, and
 * the held-out ids that holdout.json records, each with the shape (missing
 * months, inputs) of an explored member. P8's and P9's months before 1964 are
 * INVENTED: member k starts k mod 240 months into the calendar. P13 gets none
 * there: A26 records at most one held-out member that early, and a set needs 3.
 * Every return and input is random. No held-out shape is read, and no real value
 * survives.
 */
export function syntheticConfirmPanel(p: ExplorePanel, heldOut: readonly string[], seed: number): QuarantinedPanel {
  const u = rng(seed ^ createHash("sha256").update(`stage3|${p.id}`).digest().readUInt32LE(0));
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const cut = Math.max(0, monthDiff(p.months[0], "1964-01"));
  const early = p.id !== "P13";
  const make = (id: string, shape: Member, k: number): Member => {
    const start = k % 240;
    const has = (v: Float64Array, t: number) => (early && t < cut ? t >= start : Number.isFinite(v[t]));
    return {
      id,
      label: `${id} (SYNTHETIC)`,
      ...(shape.publicationYear === undefined ? {} : { publicationYear: shape.publicationYear }),
      excess: Float64Array.from(shape.excess, (_, t) => (has(shape.excess, t) ? 0.04 * normal() : NaN)),
      inputs: Object.fromEntries(Object.entries(shape.inputs).map(([key, v]) => [key, Float64Array.from(v, (x, t) => (key === "eligible" ? (Number.isFinite(x) ? x : 0) : has(v, t) ? 0.02 + 0.01 * normal() : NaN))])),
    };
  };
  const members = [...p.members.map((m, k) => make(m.id, m, k)), ...heldOut.map((id, k) => make(id, p.members[k % p.members.length], p.members.length + k))];
  const { months, id, basis, sources, averaged, publicationGap } = p;
  return { id, label: `${p.label} (SYNTHETIC)`, months, members, basis, sources, averaged, publicationGap, mode: "confirm", quarantineDigest: sha256(`SYNTHETIC ${id}`), heldOut: [], readableFrom: months[0] };
}

/** A synthetic Fixed income Carry column, 1926-01 to 1963-12. */
function syntheticCentury(seed: number): CenturyCheck {
  const u = rng(seed);
  return centuryCheck(Array.from({ length: 456 }, (_, k) => ({ month: addMonths("1926-01", k), value: 0.01 * (u() - 0.5) })));
}

/** The whole run on synthetic panels, in a scratch directory. Throws unless the report has every line the protocol names. */
export function dryRun(explore: Readonly<Record<Stage3PanelId, ExplorePanel>>, config: FrozenConfig, o: { root: string; scratch?: string; seed?: number; holdoutFile?: string; now?: () => Date; log?: (line: string) => void }): { dir: string; report: Stage3Report } {
  const seed = o.seed ?? 20261226;
  const base = o.scratch ?? tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "v2-stage3-dry-"));
  const recorded = (JSON.parse(readFileSync(o.holdoutFile ?? HOLDOUT_FILE, "utf8")) as { panels: Record<string, { heldOut: string[] }> }).panels;
  const report = runStage3({
    root: o.root,
    outFile: path.join(dir, "stage3.json"),
    workDir: path.join(dir, "stage3"),
    cacheDir: dir,
    config,
    configSha256: "0".repeat(64),
    start: { head: null, clean: false, protocolSha256: "0".repeat(64), configCommits: 0 },
    explore,
    confirm: () => Object.fromEntries(STAGE3_PANELS.map((id) => [id, syntheticConfirmPanel(explore[id], recorded[id].heldOut, seed)])) as Record<Stage3PanelId, QuarantinedPanel>,
    century: () => syntheticCentury(seed),
    manifest: [],
    changed: () => [],
    synthetic: true,
    now: o.now,
    log: o.log,
  });
  const problems = reportProblems(report, config);
  if (problems.length) throw new Error(`dry run: ${problems.join("; ")}`);
  return { dir, report };
}

/** What A33 (d), (h) and A36 ask of the report that it lacks (empty when nothing). */
export function reportProblems(report: Stage3Report, config: FrozenConfig): string[] {
  const out: string[] = [];
  const { results } = report;
  const need = (ok: boolean, what: string) => {
    if (!ok) out.push(what);
  };
  need(results.verdicts.length === config.holm.m, "a verdict for every entry");
  need(results.scores.filter((s) => s.decides).length === config.holm.m, "one deciding score an entry");
  for (const e of config.entries) {
    const own = results.scores.filter((s) => s.entry === e.entry);
    need(own.filter((s) => !s.variant).length === 1 + e.stage3.reported.length, `entry ${e.entry}'s sets`);
    need(own.filter((s) => s.variant).length === (e.variant ? 1 + e.stage3.reported.length : 0), `entry ${e.entry}'s variant on the same sets`);
    need((results.caveats.find((c) => c.entry === e.entry)?.text.length ?? 0) > 0, `entry ${e.entry}'s caveats`);
  }
  for (const s of results.scores) {
    if (s.notScored !== null) continue;
    need(s.forecast !== null && s.calibration !== null && s.equalCountBins?.length === 10 && s.centreSlope !== null && s.tailSlope !== null && s.slope !== null && s.book !== null && s.costLines !== null && s.series !== null, `${s.key}'s lines of A33 (d)`);
    need(s.placebo.p === null ? s.placebo.note !== null : s.placebo.e !== null && s.placebo.n !== null, `${s.key}'s placebo e and n`);
  }
  need(results.explorationVariants.length === config.entries.filter((e) => e.variant).length, "every variant's exploration result");
  need(results.combinedBook.books.length === config.combinedBook.specs.length, "the combined book and its variant");
  need(results.century.check !== null || results.century.notComputed !== null, "the Century check");
  return out;
}

// ---------------------------------------------------------------------------
// The CLI
// ---------------------------------------------------------------------------

export type MainDeps = Partial<Where> & {
  git?: Git;
  loadPanels?: (files: readonly RecordedFile[], cacheDir: string) => Promise<Record<Stage3PanelId, Panel>>;
  /** Tests only: the real run asks lib/v2/quarantine.ts, which reads the frozen file itself. */
  confirm?: (panel: Panel, configHash: string) => QuarantinedPanel;
  /** Tests only: the frozen file's hash as quarantine.ts finds it, which confirm mode will need. */
  frozenHash?: () => string | null;
  century?: (files: readonly RecordedFile[], cacheDir: string) => CenturyCheck;
  manifestHashes?: (panels: readonly ExplorePanel[]) => SourceHash[];
  checkHoldout?: (panels: Partial<Record<Stage3PanelId, ExplorePanel>>) => string[];
  holdoutFile?: string;
  launch?: Launch | null;
  scratch?: string;
  now?: () => Date;
  log?: (line: string) => void;
};

type Mode = "check" | "dry-run" | "run";

function parseArgs(argv: readonly string[]): { mode: Mode; configHash: string | null } {
  const usage = "stage 3 takes --check, --dry-run or --config-hash <SHA-256>, one of them";
  if (argv.length === 1 && argv[0] === "--check") return { mode: "check", configHash: null };
  if (argv.length === 1 && argv[0] === "--dry-run") return { mode: "dry-run", configHash: null };
  if (argv.length === 2 && argv[0] === "--config-hash" && /^[0-9a-f]{64}$/.test(argv[1])) return { mode: "run", configHash: argv[1] };
  throw new Error(usage);
}

/** The CLI. Its status: 0; 1 when the reproduction fails; 2 when a check or a dry run finds that a real run would be refused. A refused real run throws (status 1). */
export async function stage3Main(argv: readonly string[], deps: MainDeps = {}): Promise<{ status: 0 | 1 | 2; refusals: string[]; report: Stage3Report | null }> {
  const { mode, configHash } = parseArgs(argv);
  const git = deps.git ?? realGit;
  const log = deps.log ?? ((l: string) => console.log(l));
  const o: Where = { root: deps.root ?? REAL.root, outFile: deps.outFile ?? REAL.outFile, workDir: deps.workDir ?? REAL.workDir, cacheDir: deps.cacheDir ?? REAL.cacheDir, archive: deps.archive };
  log(`Stage 3 of signals v2${mode === "run" ? "" : mode === "check" ? ": CHECK on exploration data; no result is written and no held-out return is used" : ": DRY RUN on random returns; nothing is written to research/v2/"}`);
  const pre = preflight(o, configHash, git);
  // A preview has no hash to give.
  const refusals = [...pre.refusals.filter((r) => mode === "run" || !r.startsWith("the run needs the frozen config's SHA-256")), ...(deps.launch === undefined ? [] : launchProblems(deps.launch, pre.cs.head, COMMAND))];
  for (const f of pre.copied) log(`  copied ${f} into the archive (A35 (e))`);
  // Confirm mode is asked for only after the run's start is marked, so what it needs is checked here (A36 (j)).
  if (mode === "run" && (deps.frozenHash ?? frozenConfigHash)() !== configHash) refusals.push("lib/v2/quarantine.ts does not find config-v2.json with the hash given, so confirm mode would be refused after the start (A36 (j))");
  const refuse = (why: readonly string[]) => new Error(`refusing to run Stage 3:\n  ${why.join("\n  ")}`);
  if (mode === "run" && refusals.length) throw refuse(refusals);
  // Before the freeze a preview uses the config the records give now.
  const config = mode === "run" ? pre.config! : buildConfig(o.root, { frozenAt: (deps.now ?? (() => new Date()))().toISOString(), commit: pre.cs.head ?? "" });

  const raw = await (deps.loadPanels ?? ((files, cacheDir) => loadRecordedPanels(files, { cacheDir })))(config.rawFiles, o.cacheDir);
  const explore = Object.fromEntries(STAGE3_PANELS.map((id) => [id, explorePanel(raw[id])])) as Record<Stage3PanelId, ExplorePanel>;
  for (const l of (deps.checkHoldout ?? checkHoldoutRecord)(explore)) log(`holdout ${l}`);
  const loaded = STAGE3_PANELS.map((id) => explore[id]);
  const manifest = (deps.manifestHashes ?? ((ps) => manifestHashes(ps, { cacheDir: o.cacheDir })))(loaded);
  const data = manifestRefusals(manifest, staleTerms(loaded, manifest), git);
  if (mode === "run" && data.length) throw refuse(data);
  refusals.push(...data);

  if (mode === "run") {
    const protocol = path.join(o.root, PROTOCOL_REL);
    const start = { head: pre.cs.head, clean: pre.cs.ok, protocolSha256: sha256(readFileSync(protocol)), configCommits: git(["log", "--full-history", "--format=%H", "--", CONFIG_REL]).split("\n").filter(Boolean).length };
    const changed = () => {
      const again = preflight(o, configHash, git);
      return [...(again.cs.head !== start.head ? [`HEAD moved from ${start.head} to ${again.cs.head}`] : []), ...again.refusals];
    };
    const confirmOne = deps.confirm ?? ((p: Panel, hash: string) => quarantine(p, "confirm", hash));
    const report = runStage3({
      ...o,
      config,
      configSha256: pre.configSha256!,
      start,
      explore,
      confirm: () => Object.fromEntries(STAGE3_PANELS.map((id) => [id, confirmOne(raw[id], configHash!)])) as Record<Stage3PanelId, QuarantinedPanel>,
      century: () => (deps.century ?? ((files, cacheDir) => readCenturyCheck(files, { cacheDir })))(config.rawFiles, o.cacheDir),
      manifest,
      changed,
      now: deps.now,
      log,
    });
    log(`done: ${report.results.confirmed.length ? `confirmed entries ${report.results.confirmed.join(", ")}` : "no entry was confirmed"}; commit ${repoRel(o.root, o.outFile)} whatever it says`);
    return { status: 0, refusals: [], report };
  }

  for (const p of loaded) log(`  ${p.id} explore: ${p.members.length} members, calendar ${p.months[0]}..${p.months[p.months.length - 1]}, readable from ${p.explorationFrom}`);
  let report: Stage3Report | null = null;
  let failed = false;
  if (mode === "check") {
    const rows = reproduceExploration(explore, config);
    for (const r of rows) {
      log(`  ${r.name} ${r.specHash.slice(0, 12)}: ${r.ok ? "reproduces" : "DOES NOT REPRODUCE"}, largest relative difference ${r.largestRelativeDifference}`);
      for (const m of r.mismatches) log(`    ${m}`);
    }
    failed = rows.some((r) => !r.ok);
  } else {
    const dry = dryRun(explore, config, { root: o.root, scratch: deps.scratch, holdoutFile: deps.holdoutFile, now: deps.now, log: (l) => log(`  ${l}`) });
    report = dry.report;
    log(`  the report has every line the protocol names; written to ${dry.dir}`);
  }
  log(refusals.length ? `a real run would be REFUSED now:\n  ${refusals.join("\n  ")}` : "a real run would not be refused now");
  return { status: failed ? 1 : refusals.length ? 2 : 0, refusals, report };
}

/** The CLI as scripts/v2/launch.ts runs it. */
export async function cli(argv: string[], launch: Launch | null): Promise<number> {
  return (await stage3Main(argv, { launch })).status;
}

// Started with node directly, not through scripts/v2/launch.ts: a real run then refuses.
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
