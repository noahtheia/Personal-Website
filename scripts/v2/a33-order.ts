// A33's order of Stage 2 (research/v2/PROTOCOL.md section 13): "After A33's
// commit, each step runs once, from a committed tree, in this order". What shows
// that a step the lab's scripts run has run or started:
// - its record, in the working tree or in HEAD's history (a record that was
//   committed and later removed still shows, on a merged side branch too);
// - its working directory in the git-ignored cache (.cache/v2), which the step
//   makes before it computes anything and never removes, so it outlives
//   git checkout, git stash -u, git clean -f and a reset, none of which removes
//   an ignored file;
// - its family's trials in trials.jsonl or lines in families.jsonl.
// A step refuses once a later step shows (laterStepProblems), and its own script
// refuses once the step itself shows: a33-diagnostics.ts (step 1),
// family-calibrate.ts (step 2), explore.ts for family I's grid (step 3),
// combined-book.ts for family H's (step 5).
// Steps 1, 2 and 5 also refuse unless scripts/v2/launch.ts started them and found,
// before node loaded their code, the commit they start from (launchProblems).

import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../macro-common.ts";
import type { Git } from "./explore.ts";
import { V2_CACHE } from "./fetch-common.ts";
// A type only, erased when the file is loaded: no module of the lab may load launch.ts, which imports the step's script.
import type { Launch } from "./launch.ts";

export type A33Step = {
  step: number;
  name: string;
  /** Repo-relative records the step writes once. */
  records: readonly string[];
  /** Its working directories, relative to the git-ignored cache root (V2_CACHE), made before it computes anything. */
  dirs: readonly string[];
  /** Families whose trials or lines the step appends. */
  families: readonly string[];
};

/** The steps of A33's order that the lab's scripts run, with what each leaves. Steps 4 (the owner's review, A34), 6 and 7 leave nothing these scripts read; step 8 leaves config-v2.json. */
export const A33_STEPS: readonly A33Step[] = [
  { step: 1, name: "(e)'s diagnostics (A33 (e), step 1)", records: ["research/v2/a33-diagnostics.json"], dirs: ["a33"], families: [] },
  { step: 2, name: "B's calibration (A33 (b), step 2)", records: ["research/v2/b-calibration.json"], dirs: ["b-calibration"], families: [] },
  { step: 2, name: "F's calibration (A28, step 2)", records: ["research/v2/f-calibration.json"], dirs: ["f-calibration"], families: [] },
  { step: 3, name: "family I's grid (A33 (g), step 3)", records: ["research/v2/exploration-4.json"], dirs: ["grid-4"], families: ["I"] },
  { step: 5, name: "family H's grid (A33 (f), step 5)", records: ["research/v2/exploration-5.json"], dirs: ["grid-5"], families: ["H"] },
  { step: 8, name: "the freeze (step 8)", records: ["research/v2/config-v2.json"], dirs: [], families: [] },
];

/** Family I's grid (step 3): the one grid file it runs from, its working directory, the marks a real run leaves there, and the lock a run holds while it runs. */
export const GRID4_REL = "research/v2/grid-4.json";
export const GRID4_DIR = path.join(V2_CACHE, "grid-4");
export const GRID4_STARTED = "started.json";
export const GRID4_FINISHED = "finished.json";
export const GRID4_RUNNING = "running.json";

/** Family H's grid (step 5): the one grid file it runs from and its working directory. */
export const GRID5_REL = "research/v2/grid-5.json";
export const GRID5_DIR = path.join(V2_CACHE, "grid-5");

const repoRel = (root: string, abs: string) => path.relative(root, abs).split(path.sep).join("/");

/**
 * Whether a commit in HEAD's history touched the file (it was committed, even if
 * later removed). --full-history: git log's default simplification follows only
 * the parent a merge is TREESAME to, so a file added and removed on a side
 * branch that was later merged would not show. Throws when git cannot tell.
 */
export function inHistory(rel: string, git: Git): boolean {
  return git(["log", "-1", "--full-history", "--format=%H", "--", rel]).trim() !== "";
}

/** inHistory as a refusal (null when the file was never committed); a git that cannot tell is a refusal too. */
export function historyProblem(rel: string, git: Git, why: string): string | null {
  try {
    return inHistory(rel, git) ? `${rel} is in git history (${why})` : null;
  } catch (e) {
    return `git cannot tell whether ${rel} was ever committed (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`;
  }
}

/** Whether git would ignore a file in the directory (a directory outside the repository cannot be committed at all). */
export function cacheIgnored(dir: string, root: string, git: Git, probe = "series.json"): boolean {
  const rel = repoRel(root, dir);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return true;
  try {
    git(["check-ignore", "-q", "--", `${rel}/${probe}`]);
    return true;
  } catch {
    return false;
  }
}

export type StepState = {
  root: string;
  /** The git-ignored cache root the steps' working directories are in (V2_CACHE for the real runs). */
  cacheRoot: string;
  git: Git;
  /** The ledger's trials and families.jsonl's lines, as the caller read them. */
  trials: readonly { spec: { family: string } }[];
  lines: readonly { family: string }[];
};

/** The cache root of a repository root: V2_CACHE for ROOT. */
export function cacheRootOf(root: string): string {
  return path.join(root, path.relative(ROOT, V2_CACHE));
}

/** What shows that the step has run or started (empty when nothing does). */
export function stepEvidence(s: A33Step, o: StepState): string[] {
  const out: string[] = [];
  for (const r of s.records) {
    if (existsSync(path.join(o.root, r))) out.push(`${r} exists`);
    else {
      const h = historyProblem(r, o.git, "it was committed");
      if (h) out.push(h);
    }
  }
  for (const d of s.dirs) {
    const abs = path.join(o.cacheRoot, d);
    if (existsSync(abs)) out.push(`its working directory ${repoRel(o.root, abs)} exists`);
  }
  for (const f of s.families) {
    if (o.trials.some((t) => t.spec.family === f)) out.push("the ledger holds its trials");
    if (o.lines.some((l) => l.family === f)) out.push("families.jsonl holds its line");
  }
  return out;
}

/**
 * Why a run's launch does not bind the code node loaded to the commit the run
 * starts from (empty when it does): the run was not started through
 * scripts/v2/launch.ts (launch null; `command` is the one that starts it), the
 * launcher could not read git, HEAD at the run's start (startHead) is not the
 * commit the launcher found before node loaded the run's code, or something
 * under lib, scripts or research/v2 (launch.ts's LAUNCH_PATHS: every module a
 * run loads and every rule file it binds) was changed or untracked when it was
 * launched.
 */
export function launchProblems(launch: Launch | null, startHead: string | null, command: string): string[] {
  if (launch === null) return [`it was not started through scripts/v2/launch.ts, which reads HEAD before node loads the lab's code (start it with ${command})`];
  if (launch.error !== null) return [`the launcher could not read HEAD and the status (${launch.error})`];
  return [
    ...(launch.head !== startHead ? [`HEAD moved while the lab's code loaded (the launcher found ${launch.head}, the run started from ${startHead})`] : []),
    ...(launch.status.length ? [`lib, scripts or research/v2 had a change or an untracked file when the run was launched (${launch.status.slice(0, 8).join("; ")})`] : []),
  ];
}

/** A33's order: each step after `after` that has run or started, as a refusal of the step that is about to run (`self`, as the message names it). */
export function laterStepProblems(after: number, self: string, o: StepState): string[] {
  return A33_STEPS.filter((s) => s.step > after).flatMap((s) => {
    const where = stepEvidence(s, o);
    return where.length ? [`${s.name} has run or started (${where.join("; ")}): A33's order runs ${self} before it`] : [];
  });
}
