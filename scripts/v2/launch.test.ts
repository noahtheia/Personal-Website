// scripts/v2/launch.ts: the entry of A33's step 1 and step 2 runs, which reads
// HEAD and the status of the paths they bind before node loads any of the
// lab's code, and the check a run makes of what it found (launchProblems).

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ROOT } from "../macro-common.ts";
import { launchProblems } from "./a33-order.ts";
import { A24_PINS_REL, CODE_PATHS, FAMILIES, LEDGER, RULE_FILES } from "./explore.ts";
import { B_CALIBRATION, calibrationRules, F_CALIBRATION } from "./family-calibrate.ts";
import { LAUNCH_PATHS, LAUNCH_ROOT, LAUNCHED, launchMain, readLaunch, type Launch } from "./launch.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");

test("the launcher's root is the lab's, and the paths whose status it reads cover every rule file and code path step 1 and step 2 bind", () => {
  assert.equal(LAUNCH_ROOT, ROOT);
  const covered = (p: string) => LAUNCH_PATHS.some((l) => p === l || p.startsWith(`${l}/`));
  const bound = [
    ...CODE_PATHS,
    // Step 1 (a33-diagnostics.ts's rules): RULE_FILES, the A24 pins, the ledger and the family lines.
    ...RULE_FILES,
    A24_PINS_REL,
    rel(LEDGER),
    rel(FAMILIES),
    // Step 2: each family's rules (with (e)'s diagnostics, its grid and, for F, the A24 pins).
    ...calibrationRules(B_CALIBRATION),
    ...calibrationRules(F_CALIBRATION),
    "research/v2/PROTOCOL.md",
  ];
  for (const p of bound) assert.ok(covered(p), `${p} is under ${LAUNCH_PATHS.join(", ")}`);
  // And nothing outside the lab: no path names the repository root, the cache or the untracked .claude/ directory.
  for (const l of LAUNCH_PATHS as readonly string[]) assert.ok(l.length > 0 && !l.startsWith(".") && !l.includes(".."), l);
});

test("npm runs step 1 and step 2 through the launcher, which starts only them; each exports the cli it calls", async () => {
  const scripts = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts as Record<string, string>;
  assert.equal(scripts["v2:a33-diagnostics"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts");
  assert.equal(scripts["v2:a33-diagnostics:check"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts --check");
  assert.equal(scripts["v2:family-calibrate"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/family-calibrate.ts");
  assert.deepEqual([...LAUNCHED], ["scripts/v2/a33-diagnostics.ts", "scripts/v2/family-calibrate.ts"]);
  for (const s of LAUNCHED) {
    const mod = (await import(path.join(ROOT, s))) as { cli?: unknown };
    assert.equal(typeof mod.cli, "function", s);
  }
  // Nothing else: another script, a path outside the lab, or none.
  for (const argv of [["scripts/v2/explore.ts"], ["scripts/v2/../v2/stepdown.ts"], ["/etc/passwd"], []]) {
    await assert.rejects(launchMain(argv), /^Error: launch: the script must be one of scripts\/v2\/a33-diagnostics\.ts, scripts\/v2\/family-calibrate\.ts \(got /, JSON.stringify(argv));
  }
});

test("readLaunch reads HEAD, then the status of the paths a run binds (path-limited, untracked files included); a git that cannot tell is an error, not a launch", () => {
  const calls: string[][] = [];
  const fake = (args: string[]) => {
    calls.push(args);
    return args[0] === "rev-parse" ? "abc123\n" : " M scripts/v2/x.ts\n?? research/v2/y.json\n";
  };
  assert.deepEqual(readLaunch(fake), { head: "abc123", status: [" M scripts/v2/x.ts", "?? research/v2/y.json"], error: null });
  assert.deepEqual(calls, [
    ["rev-parse", "--verify", "HEAD"],
    ["status", "--porcelain", "--untracked-files=all", "--", ...LAUNCH_PATHS],
  ]);
  assert.deepEqual(
    readLaunch(() => {
      throw new Error("fatal: not a git repository (or any of the parent directories): .git\nmore");
    }),
    { head: null, status: [], error: "fatal: not a git repository (or any of the parent directories): .git" },
  );
  assert.deepEqual(readLaunch((args) => (args[0] === "rev-parse" ? "\n" : "")), { head: null, status: [], error: "git rev-parse printed no commit" });
});

test("readLaunch in a real repository: HEAD's commit; a change or an untracked file under the bound paths shows, one elsewhere (an untracked .claude/, a note at the root) does not", () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-launch-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
  const git = (args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  for (const f of ["scripts/v2/x.ts", "research/v2/PROTOCOL.md", "lib/v2/q.ts", "README.md"]) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), `${f}\n`);
  }
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "c"]);
  const head = git(["rev-parse", "HEAD"]).trim();
  mkdirSync(path.join(root, ".claude", "worktrees", "w"), { recursive: true });
  writeFileSync(path.join(root, ".claude", "worktrees", "w", "f"), "x\n");
  writeFileSync(path.join(root, "notes.md"), "x\n");
  writeFileSync(path.join(root, "README.md"), "changed\n");
  assert.deepEqual(readLaunch(git), { head, status: [], error: null });
  writeFileSync(path.join(root, "scripts", "v2", "x.ts"), "changed\n");
  writeFileSync(path.join(root, "research", "v2", "new.json"), "{}\n");
  assert.deepEqual(readLaunch(git), { head, status: [" M scripts/v2/x.ts", "?? research/v2/new.json"], error: null });
  // No commit yet: an error.
  const empty = mkdtempSync(path.join(tmpdir(), "v2-launch-empty-"));
  execFileSync("git", ["init", "-q"], { cwd: empty, env });
  const none = readLaunch((args) => execFileSync("git", args, { cwd: empty, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }));
  assert.equal(none.head, null);
  assert.ok(none.error !== null && none.error.length > 0);
});

test("launchProblems: no launch; git unreadable; HEAD moved while the code loaded; a change at launch; none when the launcher found the start's commit with nothing changed", () => {
  const found: Launch = { head: "abc123", status: [], error: null };
  assert.deepEqual(launchProblems(found, "abc123", "npm run x"), []);
  assert.deepEqual(launchProblems(null, "abc123", "npm run x"), ["it was not started through scripts/v2/launch.ts, which reads HEAD before node loads the lab's code (start it with npm run x)"]);
  assert.deepEqual(launchProblems({ head: null, status: [], error: "boom" }, "abc123", "npm run x"), ["the launcher could not read HEAD and the status (boom)"]);
  assert.deepEqual(launchProblems({ ...found, head: "def456" }, "abc123", "npm run x"), ["HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)"]);
  assert.deepEqual(launchProblems(found, null, "npm run x"), ["HEAD moved while the lab's code loaded (the launcher found abc123, the run started from null)"]);
  const many = Array.from({ length: 10 }, (_, i) => `?? scripts/v2/f${i}.ts`);
  assert.deepEqual(launchProblems({ ...found, head: "def456", status: many }, "abc123", "npm run x"), [
    "HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)",
    `lib/v2, lib/regime, scripts/v2, scripts/macro-common.ts or research/v2 had a change or an untracked file when the run was launched (${many.slice(0, 8).join("; ")})`,
  ]);
});

test("static guard: the launcher imports only node's modules and reads the launch before it imports the script; no module of the lab imports it but for its type", () => {
  const src = readFileSync(path.join(HERE, "launch.ts"), "utf8");
  const imports = [...src.matchAll(/^import [^;]* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["node:child_process", "node:path", "node:url"]);
  assert.doesNotMatch(src, /^import\s*\(|^export [^;]* from /m);
  const main = src.slice(src.indexOf("export async function launchMain("));
  const readAt = main.indexOf("const launch = readLaunch();");
  const importAt = main.indexOf("await import(");
  assert.ok(readAt > 0 && importAt > readAt, "readLaunch() before the script's import");
  assert.equal(main.match(/await import\(/g)?.length, 1);
  // A lab module that imported launch.ts at run time would load it, and with it the step's script, inside the run:
  // only `import type`, which is erased, may name it.
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".ts") && !d.name.endsWith(".test.ts") ? [path.join(dir, d.name)] : []));
  for (const f of [...files(path.join(ROOT, "scripts", "v2")), ...files(path.join(ROOT, "lib", "v2")), ...files(path.join(ROOT, "lib", "regime"))]) {
    if (f === path.join(HERE, "launch.ts")) continue;
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/^(import|export)\b[^;]*?["']([^"']*launch(?:\.ts)?)["'];?$/gm)) {
      assert.match(m[0], /^import type \{[^}]*\} from "\.\/launch\.ts";$/, `${rel(f)}: ${m[0]}`);
    }
    assert.doesNotMatch(text, /import\(\s*["'][^"']*launch(?:\.ts)?["']\s*\)/, rel(f));
  }
});

test("in a real process: the launcher imports the step's script and runs its cli with the arguments after the script, exiting with its status (an error: 1); it reads nothing from the panels to do so", () => {
  const run = (args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(HERE, "launch.ts"), ...args], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  // The calibration's own argument errors, raised by its cli (so the launcher loaded it and passed the arguments).
  const noFamily = run(["scripts/v2/family-calibrate.ts", "--family", "X"]);
  assert.deepEqual([noFamily.status, noFamily.stderr], [1, "--family B or --family F is required\n"]);
  const bogus = run(["scripts/v2/family-calibrate.ts", "--family", "B", "--bogus"]);
  assert.deepEqual([bogus.status, bogus.stderr], [1, "unknown arguments --family B --bogus\n"]);
  const step1 = run(["scripts/v2/a33-diagnostics.ts", "--bogus"]);
  assert.equal(step1.status, 1);
  assert.match(step1.stdout, /^$/);
  assert.equal(step1.stderr, "unknown argument --bogus\n");
  // Not a launched script.
  const other = run(["scripts/v2/explore.ts", "--dry-run"]);
  assert.deepEqual([other.status, other.stderr], [1, "launch: the script must be one of scripts/v2/a33-diagnostics.ts, scripts/v2/family-calibrate.ts (got scripts/v2/explore.ts)\n"]);
});
