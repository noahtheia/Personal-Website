// scripts/v2/launch.ts: the entry of A33's step 1, 2 and 5 runs and of Stage 3, which reads
// HEAD and the status of the paths holding the code they load and the rules
// they bind before node loads any of the lab's code, and the check a run makes
// of what it found (launchProblems).

import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ROOT } from "../macro-common.ts";
import { GRID5_REL, launchProblems } from "./a33-order.ts";
import { STEP5_ORDER_FILES } from "./combined-book.ts";
import { A24_PINS_REL, CODE_PATHS, FAMILIES, LEDGER, RULE_FILES } from "./explore.ts";
import { B_CALIBRATION, calibrationRules, F_CALIBRATION } from "./family-calibrate.ts";
import { CONFIG_REL, runtimeFiles, STAGE3_ENTRIES } from "./stage3-config.ts";
import { STAGE3_RULES } from "./stage3.ts";
import { LAUNCH_PATHS, LAUNCH_ROOT, LAUNCHED, launchMain, readLaunch, type Launch } from "./launch.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const rel = (abs: string) => path.relative(ROOT, abs).split(path.sep).join("/");
const under = (paths: readonly string[], p: string) => paths.some((l) => p === l || p.startsWith(`${l}/`));
/** The launch-status refusal's list of paths, as launchProblems words it: LAUNCH_PATHS. */
const PATHS_TEXT = `${LAUNCH_PATHS.slice(0, -1).join(", ")} or ${LAUNCH_PATHS[LAUNCH_PATHS.length - 1]}`;

/** A clean environment for git in a temporary repository: none of the caller's GIT_* variables. */
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const gitIn = (root: string) => (args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] });

/**
 * The repository modules a script loads when it runs: its imports, re-exports,
 * side-effect imports and dynamic imports of a literal path, followed from file
 * to file. A type-only import or re-export is erased and loads nothing; node:
 * and package specifiers are not the repository's. So that nothing loads
 * unseen, every loaded file must be one it reads (JSON aside), its every
 * dynamic import must name a literal path (but the launcher's, which loads a
 * launched step, an entry here), and none may load through require.
 */
function runtimeImports(entry: string): string[] {
  const seen = new Set<string>();
  const todo = [path.join(ROOT, entry)];
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    assert.ok(existsSync(file), `${rel(file)} is imported but does not exist`);
    seen.add(file);
    if (file.endsWith(".json")) continue;
    assert.match(file, /\.(?:ts|mts|cts|js|mjs|cjs)$/, `${rel(file)} is loaded, and the scan cannot read it`);
    const src = readFileSync(file, "utf8");
    // A statement starts a line or follows a semicolon.
    const statics = [...src.matchAll(/(?:^|;)[ \t]*(?:import|export)\b(?![ \t]+type\b)[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    const sideEffects = [...src.matchAll(/(?:^|;)[ \t]*import\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    const dynamics = [...src.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
    const computed = file === path.join(HERE, "launch.ts") ? 1 : 0;
    assert.equal(src.match(/\bimport\s*\(/g)?.length ?? 0, dynamics.length + computed, `${rel(file)} imports a computed path`);
    assert.doesNotMatch(src, /\b(?:require\s*\(|createRequire\b|getBuiltinModule\b)/, `${rel(file)} loads through require`);
    for (const s of [...statics, ...sideEffects, ...dynamics]) if (s.startsWith(".")) todo.push(path.resolve(path.dirname(file), s));
  }
  return [...seen].map(rel).sort();
}

test("the launcher's root is the lab's, and the paths whose status it reads cover every rule file and code path steps 1, 2 and 5 and Stage 3 bind", () => {
  assert.equal(LAUNCH_ROOT, ROOT);
  assert.deepEqual([...LAUNCH_PATHS], ["lib", "scripts", "research/v2"]);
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
    // Step 5: grid 5 and the records of steps 1 to 3.
    GRID5_REL,
    ...STEP5_ORDER_FILES,
    // Stage 3: its rules and the frozen config.
    ...STAGE3_RULES,
    CONFIG_REL,
    "research/v2/PROTOCOL.md",
  ];
  for (const p of bound) assert.ok(under(LAUNCH_PATHS, p), `${p} is under ${LAUNCH_PATHS.join(", ")}`);
  // And nothing outside the lab: no path names the repository root, the cache or the untracked .claude/ directory.
  for (const l of LAUNCH_PATHS as readonly string[]) assert.ok(l.length > 0 && !l.startsWith(".") && !l.includes(".."), l);
});

test("every repository module the launched steps and grid 4 load is under CODE_PATHS, which every commit check, the workers' start check and a record's clean cover, and under the launcher's paths", () => {
  const loaded = new Map<string, string[]>();
  for (const entry of ["scripts/v2/launch.ts", ...LAUNCHED, "scripts/v2/explore.ts"]) {
    for (const p of runtimeImports(entry)) loaded.set(p, [...(loaded.get(p) ?? []), entry]);
  }
  // Not vacuous: the scripts load the lab's modules, and scripts/macro-common.ts loads two modules outside lib/v2,
  // lib/regime and scripts/v2.
  for (const p of ["scripts/v2/a33-diagnostics.ts", "scripts/v2/family-calibrate.ts", "scripts/v2/a33-order.ts", "lib/v2/lab/ledger.ts", "scripts/macro-common.ts", "scripts/nav-common.ts", "lib/data-status.ts"]) {
    assert.ok(loaded.has(p), `${p} is loaded`);
  }
  for (const [p, by] of loaded) {
    assert.ok(under(CODE_PATHS, p), `${p} (loaded by ${by.join(", ")}) is not under CODE_PATHS`);
    assert.ok(under(LAUNCH_PATHS, p), `${p} (loaded by ${by.join(", ")}) is not under LAUNCH_PATHS`);
  }
  // A type-only import loads nothing: no lab module loads launch.ts.
  for (const entry of LAUNCHED) assert.ok(!runtimeImports(entry).includes("scripts/v2/launch.ts"), entry);
  // The files config-v2.json freezes are the ones this scan finds.
  assert.deepEqual(runtimeFiles(STAGE3_ENTRIES, ROOT), [...new Set(STAGE3_ENTRIES.flatMap(runtimeImports))].sort());
});

test("npm runs steps 1, 2 and 5 and Stage 3 through the launcher, which starts only them; each exports the cli it calls", async () => {
  const scripts = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts as Record<string, string>;
  assert.equal(scripts["v2:a33-diagnostics"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts");
  assert.equal(scripts["v2:a33-diagnostics:check"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/a33-diagnostics.ts --check");
  assert.equal(scripts["v2:family-calibrate"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/family-calibrate.ts");
  assert.equal(scripts["v2:combined-book"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/combined-book.ts");
  assert.equal(scripts["v2:stage3"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/stage3.ts");
  assert.equal(scripts["v2:stage3:check"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/stage3.ts --check");
  assert.equal(scripts["v2:stage3:dry-run"], "node --experimental-strip-types scripts/v2/launch.ts scripts/v2/stage3.ts --dry-run");
  assert.deepEqual([...LAUNCHED], ["scripts/v2/a33-diagnostics.ts", "scripts/v2/family-calibrate.ts", "scripts/v2/combined-book.ts", "scripts/v2/stage3.ts"]);
  for (const s of LAUNCHED) {
    const mod = (await import(path.join(ROOT, s))) as { cli?: unknown };
    assert.equal(typeof mod.cli, "function", s);
  }
  // Nothing else: another script, a path outside the lab, or none.
  for (const argv of [["scripts/v2/explore.ts"], ["scripts/v2/../v2/stepdown.ts"], ["/etc/passwd"], []]) {
    await assert.rejects(launchMain(argv), /^Error: launch: the script must be one of scripts\/v2\/a33-diagnostics\.ts, scripts\/v2\/family-calibrate\.ts, scripts\/v2\/combined-book\.ts, scripts\/v2\/stage3\.ts \(got /, JSON.stringify(argv));
  }
});

test("readLaunch reads HEAD, then the status of lib, scripts and research/v2 (path-limited, untracked files included); a git that cannot tell is an error, not a launch, and the error carries Node's line and git's", () => {
  const calls: string[][] = [];
  const fake = (args: string[]) => {
    calls.push(args);
    return args[0] === "rev-parse" ? "abc123\n" : " M scripts/v2/x.ts\n?? research/v2/y.json\n";
  };
  assert.deepEqual(readLaunch(fake), { head: "abc123", status: [" M scripts/v2/x.ts", "?? research/v2/y.json"], error: null });
  assert.deepEqual(calls, [
    ["rev-parse", "--verify", "HEAD"],
    ["status", "--porcelain", "--untracked-files=all", "--", "lib", "scripts", "research/v2"],
  ]);
  // As execFileSync throws: Node's line, then git's stderr.
  assert.deepEqual(
    readLaunch(() => {
      throw new Error("Command failed: git rev-parse --verify HEAD\nfatal: not a git repository (or any of the parent directories): .git\n");
    }),
    { head: null, status: [], error: "Command failed: git rev-parse --verify HEAD: fatal: not a git repository (or any of the parent directories): .git" },
  );
  assert.deepEqual(
    readLaunch(() => {
      throw new Error("spawnSync git ENOENT");
    }),
    { head: null, status: [], error: "spawnSync git ENOENT" },
  );
  assert.deepEqual(readLaunch((args) => (args[0] === "rev-parse" ? "\n" : "")), { head: null, status: [], error: "git rev-parse printed no commit" });
});

test("readLaunch in a real repository: HEAD's commit; a change or an untracked file under lib, scripts or research/v2 shows, one elsewhere (an untracked .claude/, a note at the root) does not; an empty repository is an error with git's message", () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-launch-"));
  const git = gitIn(root);
  for (const f of ["scripts/v2/x.ts", "scripts/nav-common.ts", "research/v2/PROTOCOL.md", "lib/v2/q.ts", "lib/data-status.ts", "README.md"]) {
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
  writeFileSync(path.join(root, "scripts", "nav-common.ts"), "changed\n");
  writeFileSync(path.join(root, "lib", "data-status.ts"), "changed\n");
  writeFileSync(path.join(root, "research", "v2", "new.json"), "{}\n");
  assert.deepEqual(readLaunch(git), { head, status: [" M lib/data-status.ts", " M scripts/nav-common.ts", " M scripts/v2/x.ts", "?? research/v2/new.json"], error: null });
  // No commit yet: an error, with git's own line.
  const empty = mkdtempSync(path.join(tmpdir(), "v2-launch-empty-"));
  execFileSync("git", ["init", "-q"], { cwd: empty, env: gitEnv() });
  const none = readLaunch((args) => execFileSync("git", args, { cwd: empty, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }));
  assert.equal(none.head, null);
  assert.match(none.error ?? "", /^Command failed: git rev-parse --verify HEAD: fatal: /);
});

test("launchProblems: no launch; git unreadable; HEAD moved while the code loaded; a change at launch; none when the launcher found the start's commit with nothing changed", () => {
  const found: Launch = { head: "abc123", status: [], error: null };
  assert.equal(PATHS_TEXT, "lib, scripts or research/v2");
  assert.deepEqual(launchProblems(found, "abc123", "npm run x"), []);
  assert.deepEqual(launchProblems(null, "abc123", "npm run x"), ["it was not started through scripts/v2/launch.ts, which reads HEAD before node loads the lab's code (start it with npm run x)"]);
  assert.deepEqual(launchProblems({ head: null, status: [], error: "boom" }, "abc123", "npm run x"), ["the launcher could not read HEAD and the status (boom)"]);
  assert.deepEqual(launchProblems({ ...found, head: "def456" }, "abc123", "npm run x"), ["HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)"]);
  assert.deepEqual(launchProblems(found, null, "npm run x"), ["HEAD moved while the lab's code loaded (the launcher found abc123, the run started from null)"]);
  const many = Array.from({ length: 10 }, (_, i) => `?? scripts/v2/f${i}.ts`);
  assert.deepEqual(launchProblems({ ...found, head: "def456", status: many }, "abc123", "npm run x"), [
    "HEAD moved while the lab's code loaded (the launcher found def456, the run started from abc123)",
    `${PATHS_TEXT} had a change or an untracked file when the run was launched (${many.slice(0, 8).join("; ")})`,
  ]);
});

test("static guard: the launcher imports only node's modules, in any import form, and reads the launch once, before its one dynamic import, which loads the script; no module of the lab imports it but for its type", () => {
  const src = readFileSync(path.join(HERE, "launch.ts"), "utf8");
  // Every static import (named, default, side-effect; either quote) and every dynamic import.
  const specs = [...src.matchAll(/^\s*import\b(?!\s*\()[^;]*?["']([^"']+)["']/gm)].map((m) => m[1]);
  assert.deepEqual(specs, ["node:child_process", "node:path", "node:url"]);
  // Every `from` in the file, re-exports included, however spaced; no require; one dynamic import.
  assert.deepEqual([...src.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]), ["node:child_process", "node:path", "node:url"]);
  assert.doesNotMatch(src, /\b(?:require|createRequire|getBuiltinModule)\b/);
  assert.equal(src.match(/\bimport\s*\(/g)?.length, 1);
  const main = src.slice(src.indexOf("export async function launchMain("));
  const readAt = main.indexOf("const launch = readLaunch();");
  const importAt = main.indexOf("await import(");
  assert.ok(readAt > 0 && importAt > readAt, "readLaunch() before the script's import");
  assert.equal(src.match(/\breadLaunch\b/g)?.length, 2, "readLaunch is defined once and called once");
  assert.match(main, /^ {2}return mod\.cli\(\[\.\.\.rest\], launch\);$/m);
  // A lab module that imported launch.ts at run time would load it, and with it the step's script, inside the run:
  // only `import type`, which is erased, may name it.
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".ts") && !d.name.endsWith(".test.ts") ? [path.join(dir, d.name)] : []));
  for (const f of [...files(path.join(ROOT, "scripts", "v2")), ...files(path.join(ROOT, "lib", "v2")), ...files(path.join(ROOT, "lib", "regime"))]) {
    if (f === path.join(HERE, "launch.ts")) continue;
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/^\s*(import|export)\b[^;]*?["']([^"']*launch(?:\.ts)?)["'];?$/gm)) {
      assert.match(m[0].trim(), /^import type \{[^}]*\} from "\.\/launch\.ts";$/, `${rel(f)}: ${m[0]}`);
    }
    assert.doesNotMatch(text, /import\s*\(\s*["'][^"']*launch(?:\.ts)?["']\s*\)/, rel(f));
  }
});

test("in a real process: the launcher runs the step's cli with the arguments after the script and the launch it read before loading it (HEAD, and the status of lib, scripts and research/v2), and exits with the cli's status", () => {
  // A repository with the launcher and a stand-in step that prints what its cli got.
  const root = mkdtempSync(path.join(tmpdir(), "v2-launch-run-"));
  const git = gitIn(root);
  mkdirSync(path.join(root, "scripts", "v2"), { recursive: true });
  mkdirSync(path.join(root, "research", "v2"), { recursive: true });
  copyFileSync(path.join(HERE, "launch.ts"), path.join(root, "scripts", "v2", "launch.ts"));
  writeFileSync(
    path.join(root, "scripts", "v2", "a33-diagnostics.ts"),
    'export async function cli(argv: string[], launch: unknown): Promise<number> {\n  console.log(JSON.stringify({ argv, launch }));\n  return argv.includes("--three") ? 3 : 0;\n}\n',
  );
  writeFileSync(path.join(root, "research", "v2", "PROTOCOL.md"), "p\n");
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "c"]);
  const head = git(["rev-parse", "HEAD"]).trim();
  const run = (args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(root, "scripts", "v2", "launch.ts"), ...args], { cwd: root, encoding: "utf8", env: gitEnv(), timeout: 60000 });
  const clean = run(["scripts/v2/a33-diagnostics.ts", "--check"]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout), { argv: ["--check"], launch: { head, status: [], error: null } });
  // An untracked file under lib and a change under research/v2: the launch carries both; the cli's status is the exit status.
  mkdirSync(path.join(root, "lib"), { recursive: true });
  writeFileSync(path.join(root, "lib", "x.ts"), "export {};\n");
  writeFileSync(path.join(root, "research", "v2", "PROTOCOL.md"), "changed\n");
  const dirty = run(["scripts/v2/a33-diagnostics.ts", "--three"]);
  assert.equal(dirty.status, 3, dirty.stderr);
  assert.deepEqual(JSON.parse(dirty.stdout), { argv: ["--three"], launch: { head, status: [" M research/v2/PROTOCOL.md", "?? lib/x.ts"], error: null } });
});

test("in a real process: the launcher imports the lab's step and runs its cli with the arguments after the script, exiting with its status (an error: 1); it reads nothing from the panels to do so", () => {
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
  const step5 = run(["scripts/v2/combined-book.ts", "--bogus"]);
  assert.deepEqual([step5.status, step5.stdout, step5.stderr], [1, "", "unknown argument --bogus\n"]);
  const stage3 = run(["scripts/v2/stage3.ts"]);
  assert.deepEqual([stage3.status, stage3.stdout, stage3.stderr], [1, "", "stage 3 takes --check, --dry-run or --config-hash <SHA-256>, one of them\n"]);
  // Not a launched script: refused before anything is read.
  const other = run(["scripts/v2/explore.ts", "--dry-run"]);
  assert.deepEqual([other.status, other.stderr], [1, "launch: the script must be one of scripts/v2/a33-diagnostics.ts, scripts/v2/family-calibrate.ts, scripts/v2/combined-book.ts, scripts/v2/stage3.ts (got scripts/v2/explore.ts)\n"]);
});
