// The entry of the once-only runs that bind a commit before reading any panel
// (research/v2/PROTOCOL.md sections 13, 14 and 16): npm runs step 1's
// diagnostics, step 2's calibrations, step 5's combined book and Stage 3
// through this file.
//
//   npm run v2:a33-diagnostics:check       node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts --check
//   npm run v2:a33-diagnostics             node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts
//   npm run v2:family-calibrate -- --family B|F [--time] [--workers N]
//                                          node --experimental-strip-types scripts/v2/launch.ts scripts/v2/family-calibrate.ts --family B|F ...
//   npm run v2:combined-book [-- --dry-run]  node --experimental-strip-types scripts/v2/launch.ts scripts/v2/combined-book.ts
//   npm run v2:stage3:check | :dry-run     node --experimental-strip-types scripts/v2/launch.ts scripts/v2/stage3.ts --check | --dry-run
//   npm run v2:stage3 -- --config-hash H   node --experimental-strip-types scripts/v2/launch.ts scripts/v2/stage3.ts --config-hash H
//
// Node reads every module a script imports before any of the script's code
// runs. A run that read HEAD itself would read it only once the lab's code was
// loaded, so a commit landing in between (the run's first quarter second or
// so) would be the commit its record names although the code loaded before it
// computed the record. This file imports only node's modules. It reads HEAD
// and the status of lib, scripts and research/v2 (LAUNCH_PATHS: every module
// those runs load and every rule file they bind) first, and only then imports
// the step's script and runs its cli with what it found. The
// script refuses a real run unless HEAD, when the run takes its start, is still
// the commit found here and nothing under those paths was changed or untracked
// here (launchProblems in a33-order.ts): the code node loaded is then the
// commit the record names. A real run started without this file refuses too;
// a preview (--check, --time, --dry-run) reports the same refusals. Not seen: a change
// made and undone while node loads the script (a fraction of a second), and a
// change to this file itself, which reads HEAD and computes nothing else.
//
// The exit status is the script's: 0; 2 when a preview reports a no-go; 1 on
// an error, a refusal of a real run included.

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What the launcher found before node loaded any of the lab's code: HEAD, and the status lines of LAUNCH_PATHS (git status --porcelain, untracked files included); error when git could not tell. */
export type Launch = { head: string | null; status: string[]; error: string | null };

/** The scripts it starts, from the repository root. */
export const LAUNCHED = ["scripts/v2/a33-diagnostics.ts", "scripts/v2/family-calibrate.ts", "scripts/v2/combined-book.ts", "scripts/v2/stage3.ts"] as const;

/**
 * The paths whose status it reads: lib and scripts, which hold every module the
 * runs it starts load (explore.ts's CODE_PATHS), and research/v2, which holds
 * the rule files and records they bind. A test checks that they cover both.
 */
export const LAUNCH_PATHS = ["lib", "scripts", "research/v2"] as const;

/** The repository root, two levels above this file (scripts/macro-common.ts's ROOT, which this file must not import). */
export const LAUNCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

type GitRun = (args: string[]) => string;

const gitAt =
  (root: string): GitRun =>
  (args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** HEAD and the status of LAUNCH_PATHS, read with git (path-limited, so nothing outside them, such as an untracked .claude/, counts). */
export function readLaunch(git: GitRun = gitAt(LAUNCH_ROOT)): Launch {
  try {
    const head = git(["rev-parse", "--verify", "HEAD"]).trim();
    const status = git(["status", "--porcelain", "--untracked-files=all", "--", ...LAUNCH_PATHS])
      .split("\n")
      .map((l) => l.trimEnd())
      .filter(Boolean);
    return head ? { head, status, error: null } : { head: null, status, error: "git rev-parse printed no commit" };
  } catch (e) {
    // Node's first line ("Command failed: git ..." or "spawnSync git ENOENT"), then git's own first line, if any.
    const lines = (e instanceof Error ? e.message : String(e)).split("\n").map((l) => l.trim()).filter(Boolean);
    return { head: null, status: [], error: lines.slice(0, 2).join(": ") || "git failed" };
  }
}

/** A launched script's cli: its exit status. */
type Cli = (argv: string[], launch: Launch | null) => Promise<number>;

/** The launch: the script (one of LAUNCHED), then its arguments. Reads the launch before the script, and so any of the lab's code, is loaded. */
export async function launchMain(argv: readonly string[]): Promise<number> {
  const [script, ...rest] = argv;
  const rel = script === undefined ? "" : path.relative(LAUNCH_ROOT, path.resolve(LAUNCH_ROOT, script)).split(path.sep).join("/");
  if (!(LAUNCHED as readonly string[]).includes(rel)) throw new Error(`launch: the script must be one of ${LAUNCHED.join(", ")} (got ${script ?? "none"})`);
  const launch = readLaunch();
  const mod = (await import(pathToFileURL(path.join(LAUNCH_ROOT, rel)).href)) as { cli?: Cli };
  if (typeof mod.cli !== "function") throw new Error(`launch: ${rel} exports no cli`);
  return mod.cli([...rest], launch);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  launchMain(process.argv.slice(2))
    .then((status) => {
      process.exitCode = status;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
