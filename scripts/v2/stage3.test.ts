// Stage 3's runner and the freeze (scripts/v2/stage3.ts, scripts/v2/freeze.ts;
// amendment A36) in a real git repository in a temporary directory: the
// project's own code and protocol, and a ledger, family lines and records made
// by running the lab on synthetic panels. Entries 1, 2 and 5 have a signal
// planted in every member; P8 (entry 3) is noise. Every return is random:
// nothing here reads the cache or a real panel.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { forecast } from "../../lib/v2/lab/forecast.ts";
import { readTrials, specHash } from "../../lib/v2/lab/ledger.ts";
import { explorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import type { Month, Panel, QuarantinedPanel } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { A33_ENTRIES } from "./a33-diagnostics.ts";
import { combinedMain } from "./combined-book.ts";
import { evaluateTrial, panelState, rng, runExploration, type Git, type GridTrial } from "./explore.ts";
import { freezeMain } from "./freeze.ts";
import type { RecordedFile } from "./recorded.ts";
import { CONFIG_REL, runtimeFiles, STAGE3_ENTRIES } from "./stage3-config.ts";
import { centuryCheck, type Stage3PanelId } from "./stage3-inputs.ts";
import { reportProblems, stage3Main, STAGE3_REL, STAGE3_RULES, type MainDeps, type Stage3Report } from "./stage3.ts";

const HOLDOUT = (JSON.parse(readFileSync(path.join(ROOT, "research/v2/holdout.json"), "utf8")) as { panels: Record<string, { heldOut: string[]; explore: string[] }> }).panels;
const N = 7;

const FILES: Record<Stage3PanelId, string> = { P8: "worldbank/CMO-Historical-Data-Monthly.xlsx", P9: "osap/PredictorLSretWide.parquet", P13: "fred/X.csv" };
const MANIFEST: SourceHash[] = Object.values(FILES).map((key) => ({ key, sha256: createHash("sha256").update(key).digest("hex"), bytes: 1, retrievedAt: "2026-12-01T00:00:00.000Z", url: `https://example.org/${key}`, licence: "synthetic terms" }));

/** `plant`: "drift" gives each member a slowly moving mean; "carry" one that moves faster (so that a shifted calendar misses it) and is the carry input; null is noise. */
function raw(id: Stage3PanelId, from: Month, to: Month, seed: number, plant: "drift" | "carry" | null, extra: Partial<Panel> = {}): Panel {
  const months = monthRange(from, to);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const [keep, sd] = plant === "carry" ? [0.85, 0.014] : [0.95, 0.007];
  const walk = () => {
    let x = 0;
    return Float64Array.from(months, () => (x = keep * x + sd * normal()));
  };
  return {
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [{ name: FILES[id], url: `https://example.org/${FILES[id]}`, licence: "synthetic terms" }],
    members: [...HOLDOUT[id].explore.slice(0, N), ...HOLDOUT[id].heldOut.slice(0, N)].sort().map((m, k) => {
      const mean = walk();
      return {
        id: m,
        label: m,
        ...(id === "P9" ? { publicationYear: 1966 + (k % 12) } : {}),
        excess: Float64Array.from(months, (_, t) => (plant ? mean[t] : 0) + 0.03 * normal()),
        inputs: (id === "P13" ? { carry: Float64Array.from(mean, (v) => 0.02 + v), eligible: Float64Array.from(months, () => 1) } : {}) as Record<string, Float64Array>,
      };
    }),
    ...extra,
  };
}
const RAW: Record<Stage3PanelId, Panel> = {
  P8: raw("P8", "1960-02", "1996-12", 8, null, { averaged: true }),
  P9: raw("P9", "1938-01", "1996-12", 9, "drift"),
  P13: raw("P13", "1960-01", "1996-12", 13, "carry", { averaged: true, publicationGap: 2 }),
};
const EXPLORE = Object.fromEntries(Object.entries(RAW).map(([id, p]) => [id, explorePanel(p)])) as Record<Stage3PanelId, ReturnType<typeof explorePanel>>;

const GRID: GridTrial[] = [
  { family: "A", panel: "P8", signal: "rev_12_60", event: "relative", h: 3 },
  { family: "A", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 },
  { family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 1 },
  { family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 3 },
  { family: "F", panel: "P13", signal: "carry", event: "relative", h: 1 },
  { family: "F", panel: "P13", signal: "carry", event: "relative", h: 3 },
  { family: "I", panel: "P9", signal: "mom_1_12", event: "relative", h: 3, blankBefore: "publication-year" },
  { family: "I", panel: "P9", signal: "trend_12", event: "directional", h: 1, blankBefore: "publication-year" },
];

let clock = Date.parse("2026-12-26T00:00:00Z");
const now = () => new Date((clock += 1000));

const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const gitIn = (root: string): Git => (args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] });
const commit = (root: string, message: string) => {
  gitIn(root)(["add", "-A"]);
  gitIn(root)(["commit", "-q", "-m", message]);
};

/** The repository up to family H's run: nothing frozen. */
const BASE = (async () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-s3-base-"));
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  const at = (rel: string) => path.join(root, rel);
  const generated = new Set(["research/v2/trials.jsonl", "research/v2/families.jsonl", "research/v2/exploration-5.json"]);
  for (const f of [...runtimeFiles(STAGE3_ENTRIES, ROOT), ...STAGE3_RULES, "package-lock.json", "research/v2/grid-5.json"]) {
    if (generated.has(f)) continue;
    mkdirSync(path.dirname(at(f)), { recursive: true });
    copyFileSync(path.join(ROOT, f), at(f));
  }
  put(".gitignore", ".cache/\n");
  put("research/v2/manifest.json", JSON.stringify({ entries: MANIFEST.map((m) => ({ source: m.key.split("/")[0], name: m.key.split("/")[1], sha256: m.sha256, retrievedAt: m.retrievedAt, url: m.url, licence: m.licence })) }));
  put("research/v2/grid-t.json", JSON.stringify({ trials: GRID }));
  await runExploration({ panels: EXPLORE, grid: GRID, gridFile: "research/v2/grid-t.json", root, ledgerFile: at("research/v2/trials.jsonl"), familiesFile: at("research/v2/families.jsonl"), outFile: at("research/v2/exploration-t.json"), stride: 60, meta: { manifest: MANIFEST }, now });
  // The exploration slopes, as (e)'s diagnostics record them.
  const trials = readTrials(at("research/v2/trials.jsonl"));
  const entries = A33_ENTRIES.map((e) => {
    const { spec } = trials.find((t) => t.specHash === e.specHash)!;
    const p = EXPLORE[spec.panel as Stage3PanelId];
    const T = p.months.length;
    const ev = evaluateTrial(panelState(p), spec);
    return { entry: e.entry, specHash: e.specHash, explorationSlope: { month: p.months[T - 1], b: forecast(ev.scores, p.members.map((m) => m.excess), ev.fspec, p.months).b[T - 1] } };
  });
  put("research/v2/a33-diagnostics.json", JSON.stringify({ entries }));
  gitIn(root)(["init", "-q"]);
  commit(root, "records");
  await combinedMain([], { root, ledgerFile: at("research/v2/trials.jsonl"), familiesFile: at("research/v2/families.jsonl"), outFile: at("research/v2/exploration-5.json"), workDir: at(".cache/v2/grid-5"), git: gitIn(root), loadPanels: async () => EXPLORE, checkHoldout: () => [], manifestHashes: () => MANIFEST, now, log: () => {} });
  commit(root, "family H");
  return root;
})();

type Env = MainDeps & { root: string; outFile: string; workDir: string; git: Git; lines: string[]; confirmed: string[] };
const confirmPanel = (p: Panel): QuarantinedPanel => ({ ...p, mode: "confirm", quarantineDigest: "synthetic", heldOut: [], readableFrom: p.months[0] });

/** A copy of the base repository; `freeze` also writes and commits its config. */
async function fresh(o: { freeze?: boolean } & MainDeps = {}): Promise<{ env: Env; hash: string }> {
  const { freeze = true, ...deps } = o;
  const root = mkdtempSync(path.join(tmpdir(), "v2-s3-"));
  cpSync(await BASE, root, { recursive: true });
  const git = gitIn(root);
  const lines: string[] = [];
  const confirmed: string[] = [];
  const env: Env = {
    root,
    outFile: path.join(root, STAGE3_REL),
    workDir: path.join(root, ".cache", "v2", "stage3"),
    cacheDir: path.join(root, ".cache", "v2"),
    archive: (files) => files.map((f) => ({ ...f, status: "held" as const, problem: null, bytes: 1 })),
    git,
    loadPanels: async () => RAW,
    confirm: (p) => (confirmed.push(p.id), confirmPanel(p)),
    // quarantine.ts of this checkout looks in this checkout; the test below asks the copy's.
    frozenHash: () => createHash("sha256").update(readFileSync(path.join(root, CONFIG_REL))).digest("hex"),
    century: () => centuryCheck([{ month: "1963-11", value: 0.01 }, { month: "1963-12", value: 0.03 }]),
    checkHoldout: () => [],
    manifestHashes: () => MANIFEST,
    now,
    log: (l) => lines.push(l),
    scratch: path.join(root, ".cache", "scratch"),
    lines,
    confirmed,
    ...deps,
  };
  let hash = "";
  if (freeze) {
    assert.equal(freezeMain(["--write"], env).status, 0);
    commit(root, "freeze");
    hash = createHash("sha256").update(readFileSync(path.join(root, CONFIG_REL))).digest("hex");
  }
  return { env, hash };
}
const launch = (env: Env) => ({ head: env.git(["rev-parse", "HEAD"]).trim(), status: [], error: null });
const ledgers = (root: string) => ["trials.jsonl", "families.jsonl", "stepdown.jsonl"].map((f) => (existsSync(path.join(root, "research/v2", f)) ? readFileSync(path.join(root, "research/v2", f), "utf8") : null));

/** One finished run, shared by the tests that only read it. */
const DONE = (async () => {
  const { env, hash } = await fresh();
  const before = ledgers(env.root);
  const got = await stage3Main(["--config-hash", hash], { ...env, launch: launch(env) });
  return { env, hash, before, got };
})();

test("one run on synthetic panels: the planted entries are confirmed, the noise is not; the report, the cache and the marks; no ledger changes", async () => {
  const { env, hash, before, got } = await DONE;
  assert.equal(got.status, 0);
  const report = JSON.parse(readFileSync(env.outFile, "utf8")) as Stage3Report;
  assert.deepEqual(report.results.confirmed, [1, 2, 5]);
  assert.deepEqual(report.results.verdicts.map((v) => [v.entry, v.verdict]), [[1, "confirmed"], [2, "confirmed"], [3, "not confirmed"], [5, "confirmed"]]);
  assert.equal(report.synthetic, undefined);
  assert.deepEqual(report.config.sha256, hash);
  assert.equal(report.config.commitsThatTouchedIt, 1);
  assert.equal(report.git.head, env.git(["rev-parse", "HEAD"]).trim());
  assert.deepEqual(report.reproduction.map((r) => [r.ok, r.largestRelativeDifference]), Array.from({ length: 8 }, () => [true, 0]));
  assert.deepEqual(report.results.scores.map((s) => s.notScored), [null, null, null, null, null, null, "no month in which 3 of its members have a return", null]);
  assert.deepEqual(ledgers(env.root), before);
  assert.deepEqual(env.confirmed, ["P8", "P9", "P13"]);
  // Every kept file is as the report hashes it, and nothing else is in the cache but the two marks.
  for (const f of report.cache.files) assert.equal(createHash("sha256").update(readFileSync(path.join(env.workDir, f.file))).digest("hex"), f.sha256, f.file);
  assert.deepEqual(readdirSync(env.workDir).sort(), ["finished.json", "started.json", ...report.cache.files.map((f) => f.file)].sort());
  // research/v2 gained the report alone, and git sees nothing of the cache.
  assert.equal(env.git(["status", "--porcelain", "--untracked-files=all"]).trim(), `?? ${STAGE3_REL}`);
  // A33 (g): each variant's exploration result and member-months, beside its entry's.
  const ledger = readTrials(path.join(env.root, "research/v2/trials.jsonl"));
  assert.deepEqual(report.results.explorationVariants.map((v) => v.entry), [1, 5]);
  for (const v of report.results.explorationVariants) {
    const { nForecasts, bss, netSharpe, nwT } = ledger.find((t) => t.specHash === v.variant.specHash && t.metrics)!.metrics!;
    assert.deepEqual(v.variant, { specHash: v.variant.specHash, nForecasts, bss, netSharpe, nwT });
    assert.ok(v.entryResult.nForecasts > nForecasts);
  }
  assert.deepEqual([report.results.atLeastOne.holmRejectsAny, report.results.atLeastOne.anyConfirmed], [true, true]);
  assert.ok(!JSON.stringify(report.results).includes("excessReturn"), "no member's return is published");
});

test("a second run refuses: after the report, after only its working directory is left, and after the report was committed and removed", async () => {
  const { env, hash } = await DONE;
  const again = () => stage3Main(["--config-hash", hash], env);
  await assert.rejects(again(), /research\/v2\/stage3\.json exists: Stage 3 has run[\s\S]*\.cache\/v2\/stage3 exists: a run started there/);
  const root = mkdtempSync(path.join(tmpdir(), "v2-s3-again-"));
  cpSync(env.root, root, { recursive: true });
  const moved = { ...env, root, git: gitIn(root), outFile: path.join(root, STAGE3_REL), workDir: path.join(root, ".cache/v2/stage3") };
  rmSync(moved.outFile);
  await assert.rejects(stage3Main(["--config-hash", hash], moved), /a run started there/);
  writeFileSync(moved.outFile, "{}\n");
  commit(root, "report");
  rmSync(moved.outFile);
  rmSync(moved.workDir, { recursive: true });
  commit(root, "removed");
  await assert.rejects(stage3Main(["--config-hash", hash], moved), /stage3\.json is in git history \(Stage 3 has run\)/);
});

test("a real run refuses, asks for no confirm mode and leaves no mark, unless everything it binds is as frozen and committed", async () => {
  const { env, hash } = await fresh();
  const run = (h = hash, deps: MainDeps = {}) => stage3Main(["--config-hash", h], { ...env, launch: launch(env), ...deps });
  const refuses = async (p: Promise<unknown>, want: RegExp) => {
    await assert.rejects(p, want);
    assert.deepEqual([env.confirmed, existsSync(env.workDir), existsSync(env.outFile)], [[], false, false], String(want));
  };
  const edited = async (rel: string, f: (s: string) => string, want: RegExp) => {
    const file = path.join(env.root, rel);
    const was = readFileSync(file, "utf8");
    writeFileSync(file, f(was));
    assert.notEqual(readFileSync(file, "utf8"), was, rel);
    await refuses(run(), want);
    writeFileSync(file, was);
  };
  await refuses(run(hash, { frozenHash: () => null }), /quarantine\.ts does not find config-v2\.json with the hash given/);
  await refuses(run("0".repeat(64)), /config-v2\.json hashes to [0-9a-f]{12}, not to the 000000000000 given/);
  await refuses(stage3Main(["--config-hash", hash], { ...env, launch: null }), /not started through scripts\/v2\/launch\.ts/);
  await refuses(run(hash, { launch: { head: "def456", status: [], error: null } }), /HEAD moved while the lab's code loaded/);
  await edited("lib/v2/lab/metrics.ts", (s) => `${s}\n`, /code differs from HEAD:[\s\S]*not the frozen code: lib\/v2\/lab\/metrics\.ts/);
  await edited("research/v2/trials.jsonl", (s) => s.replace('"h":3', '"h":1'), /differs from HEAD:  M research\/v2\/trials\.jsonl/);
  await edited("research/v2/PROTOCOL.md", (s) => s.replace("## 16. Amendment on Stage 3's details", "## 16. x"), /has no "## 16\. Amendment on Stage 3's details"[\s\S]*no longer begins with the text frozen/);
  await edited("research/v2/holdout.json", (s) => `${s} `, /differs from HEAD:  M research\/v2\/holdout\.json/);
  await edited(CONFIG_REL, (s) => s.replace('"multiplier": 2', '"multiplier": 1'), /differs from HEAD:  M research\/v2\/config-v2\.json[\s\S]*hashes to/);
  await refuses(run(hash, { archive: (files: readonly RecordedFile[]) => files.map((f, k) => ({ ...f, status: k ? ("held" as const) : ("problem" as const), problem: k ? null : "missing", bytes: null })) }), /1 of the 79 recorded raw files are not in the archive \(worldbank\/CMO-Historical-Data-Monthly\.xlsx: missing\)/);
  await refuses(run(hash, { manifestHashes: () => [{ ...MANIFEST[0], sha256: "1".repeat(64) }] }), /not in the committed research\/v2\/manifest\.json/);
  // A panel that no longer gives the ledger's numbers stops it before confirm mode.
  const nudged = { ...RAW, P8: { ...RAW.P8, members: RAW.P8.members.map((m) => ({ ...m, excess: Float64Array.from(m.excess, (v, t) => (t === 200 ? v + 0.01 : v)) })) } };
  await refuses(run(hash, { loadPanels: async () => nudged }), /do not reproduce; no held-out return was read and nothing was written[\s\S]*entry 3:/);
  // The cache must be ignored.
  await edited(".gitignore", () => "", /\.cache\/v2\/stage3 is not git-ignored/);
  // A frozen config changed by a later commit, code changed by one, and a config that names another commit.
  const commitChange = async (rel: string, f: (s: string) => string, want: RegExp, h?: () => string) => {
    const head = env.git(["rev-parse", "HEAD"]).trim();
    const file = path.join(env.root, rel);
    writeFileSync(file, f(readFileSync(file, "utf8")));
    commit(env.root, "later change");
    await refuses(run(h?.() ?? hash), want);
    env.git(["reset", "-q", "--hard", head]);
  };
  const configHash = () => createHash("sha256").update(readFileSync(path.join(env.root, CONFIG_REL))).digest("hex");
  await commitChange(CONFIG_REL, (s) => s.replace('"multiplier": 2', '"multiplier": 1'), /"entries" is not what the committed records give/, configHash);
  await commitChange("lib/v2/lab/forecast.ts", (s) => `${s}\n`, /not the frozen code: lib\/v2\/lab\/forecast\.ts[\s\S]*code changed after it \(lib\/v2\/lab\/forecast\.ts\)/);
  await commitChange(CONFIG_REL, (s) => s.replace(/"commit": "[0-9a-f]{40}"/, `"commit": "${"a".repeat(40)}"`), /config-v2\.json: Command failed: git/, configHash);
  // A protocol that has only grown since the freeze is accepted: the run would start (the fault is thrown at confirm mode).
  const file = path.join(env.root, "research/v2/PROTOCOL.md");
  writeFileSync(file, `${readFileSync(file, "utf8")}\n## 17. Later\n`);
  commit(env.root, "protocol grows");
  await assert.rejects(run(hash, { confirm: () => { throw new Error("reached confirm mode"); } }), /Stage 3 stopped after it had started: reached confirm mode/);
});

test("quarantine.ts finds the frozen file from any directory (A36 (j)): a run started elsewhere used to mark its start and then stop", async () => {
  const { env, hash } = await fresh();
  const ask = (cwd: string) => execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", `import { frozenConfigHash } from ${JSON.stringify(path.join(env.root, "lib/v2/quarantine.ts"))}; console.log(frozenConfigHash());`], { cwd, encoding: "utf8" }).trim();
  assert.deepEqual([ask(env.root), ask(tmpdir())], [hash, hash]);
});

test("an error after the start is kept with what was computed, writes no report, and lets nothing run again; a tree that moves before the start stops the run unmarked", async () => {
  const { env, hash } = await fresh();
  let asked = 0;
  // P13's confirm panel is broken, so entry 1 (P9) is scored and entry 2 stops the run.
  const broken = (p: Panel) => (asked++, p.id === "P13" ? { ...confirmPanel(p), publicationGap: 0 } : confirmPanel(p));
  await assert.rejects(stage3Main(["--config-hash", hash], { ...env, confirm: broken }), /Stage 3 stopped after it had started: stage 3: the entry has gap 3, P13 needs 1[\s\S]*until an amendment/);
  assert.equal(asked, 3);
  assert.equal(existsSync(env.outFile), false);
  const kept = readdirSync(env.workDir).sort();
  assert.ok(kept.includes("entry-1.score.json") && kept.includes("failed.json") && kept.includes("started.json") && !kept.includes("finished.json"), kept.join());
  assert.match(readFileSync(path.join(env.workDir, "failed.json"), "utf8"), /P13 needs 1/);
  await assert.rejects(stage3Main(["--config-hash", hash], env), /a run started there, and only an amendment can say how it is completed/);

  const other = await fresh();
  const load = async () => {
    writeFileSync(path.join(other.env.root, "lib/v2/x.ts"), "export {};\n");
    return RAW;
  };
  await assert.rejects(stage3Main(["--config-hash", other.hash], { ...other.env, loadPanels: load }), /the tree changed since the run started \(code differs from HEAD: \?\? lib\/v2\/x\.ts\)/);
  assert.deepEqual([other.env.confirmed, existsSync(other.env.workDir)], [[], false]);
});

test("the Century check that cannot be computed is reported as such and stops nothing (A36 (f))", async () => {
  const { env, hash } = await fresh({ century: () => { throw new Error("the Century sheet has 0 header rows"); } });
  const { report } = await stage3Main(["--config-hash", hash], env);
  assert.deepEqual(report!.results.century, { check: null, notComputed: "the Century sheet has 0 header rows" });
  assert.deepEqual(report!.results.confirmed, [1, 2, 5]);
});

test("the freeze: a preview writes nothing; it writes once; it refuses on a dirty tree, a config that exists or existed, and after Stage 3 started", async () => {
  const { env } = await fresh({ freeze: false });
  const file = path.join(env.root, CONFIG_REL);
  assert.deepEqual([freezeMain([], env).status, existsSync(file)], [0, false]);
  assert.match(env.lines.join("\n"), /PREVIEW, nothing written\. A freeze would not be refused now; it needs the owner's approval/);
  assert.throws(() => freezeMain(["--yes"], env), /unknown argument --yes/);
  writeFileSync(path.join(env.root, "lib/v2/x.ts"), "export {};\n");
  assert.throws(() => freezeMain(["--write"], env), /refusing to freeze:[\s\S]*lib\/v2\/x\.ts/);
  assert.equal(freezeMain([], env).status, 2);
  rmSync(path.join(env.root, "lib/v2/x.ts"));
  mkdirSync(env.workDir, { recursive: true });
  assert.throws(() => freezeMain(["--write"], env), /a run started there/);
  rmSync(env.workDir, { recursive: true });
  const head = env.git(["rev-parse", "HEAD"]).trim();
  const { config } = freezeMain(["--write"], env);
  assert.equal(config.commit, head);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), JSON.parse(JSON.stringify(config)));
  assert.deepEqual(config.combinedBook.specs.map((s) => specHash(s.spec)), config.combinedBook.specs.map((s) => s.specHash));
  assert.throws(() => freezeMain(["--write"], env), /config-v2\.json exists: the method is already frozen/);
  commit(env.root, "freeze");
  rmSync(file);
  commit(env.root, "unfreeze");
  assert.throws(() => freezeMain(["--write"], env), /config-v2\.json is in git history \(the method was frozen before\)/);
});

test("the check and the dry run need no freeze, ask for no confirm mode and leave research/v2 and the marks alone; they say what a real run would refuse on", async () => {
  const { env } = await fresh({ freeze: false });
  // Two held-out members beyond the synthetic panels' own would only add time: a holdout record of N a panel.
  const holdoutFile = path.join(env.root, ".cache", "holdout.json");
  mkdirSync(path.dirname(holdoutFile), { recursive: true });
  writeFileSync(holdoutFile, JSON.stringify({ panels: Object.fromEntries(Object.entries(HOLDOUT).map(([id, h]) => [id, { heldOut: h.heldOut.slice(0, N) }])) }));
  const check = await stage3Main(["--check"], env);
  assert.deepEqual([check.status, check.report], [2, null]);
  assert.equal(env.lines.filter((l) => /: reproduces, largest relative difference 0$/.test(l)).length, 8);
  assert.deepEqual(check.refusals, [`${CONFIG_REL} does not exist: the method is not frozen (step 8, which the owner approves)`]);
  const dry = await stage3Main(["--dry-run"], { ...env, holdoutFile });
  assert.equal(dry.status, 2);
  assert.equal(dry.report!.synthetic, true);
  assert.match(dry.report!.status, /^SYNTHETIC dry run: every return is random/);
  assert.deepEqual(reportProblems(dry.report!, freezeMain([], env).config), []);
  assert.deepEqual(env.confirmed, []);
  assert.deepEqual([existsSync(env.workDir), existsSync(env.outFile)], [false, false]);
  assert.equal(env.git(["status", "--porcelain", "--untracked-files=all"]).trim(), "");
  // The dry run's panels: held-out ids with borrowed shapes; no real value survives.
  assert.deepEqual(dry.report!.results.scores[0].members, { set: N, explored: 0, heldOut: N, withReturns: N, leftOut: [] });
  // A check on panels that do not reproduce has status 1.
  const wrong = await stage3Main(["--check"], { ...env, loadPanels: async () => ({ ...RAW, P9: { ...RAW.P9, members: RAW.P9.members.map((m) => ({ ...m, excess: Float64Array.from(m.excess, (v) => v * 1.001 + 1e-4) })) } }) });
  assert.equal(wrong.status, 1);
  for (const argv of [[], ["--config-hash"], ["--config-hash", "abc"], ["--dry-run", "--check"], ["--run"]]) await assert.rejects(stage3Main(argv, env), /stage 3 takes --check, --dry-run or --config-hash/);
});
