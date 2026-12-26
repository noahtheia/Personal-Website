// Family H's runner (scripts/v2/combined-book.ts; amendments A33 (f), A34 (c)):
// its two trials, its refusals, one run on synthetic panels in a temporary
// repository, and its dry run. The entries' specs are the real ones (so they
// carry their real spec hashes); every return is random. Nothing here reads the
// cache or a real panel.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../lib/regime/months.ts";
import { combineSleeves, combinedStats } from "../../lib/v2/lab/combined.ts";
import { appendTrial, combinedDigest, readTrials, specHash, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { P8_MEMBERS } from "../../lib/v2/panels/commodities.ts";
import { explorePanel, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { A24_P13_EXPLORE } from "../../lib/v2/quarantine.ts";
import type { Month, Panel, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { A33_ENTRIES } from "./a33-diagnostics.ts";
import { A33_STEPS, GRID5_REL } from "./a33-order.ts";
import { A34_HEADING, A34_KEPT, buildSleeves, combinedMain, combinedSleeves, combinedSpecs, gridProblems, keptEntries, parseCombinedGrid, REAL, STEP5_ORDER_FILES, type CombinedReport, type MainDeps } from "./combined-book.ts";
import { appendFamilyLine, explorationFileFor, parseFamilyLines, rng, runExploration, type Git, type GridTrial } from "./explore.ts";

const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

// ---------------------------------------------------------------- a synthetic repository

function rawPanel(id: PanelId, ids: readonly string[], start: Month, T: number, seed: number, extra: Partial<Panel>, carry = false): ExplorePanel {
  const months = monthRange(start, monthRange(start, "2200-01")[T - 1]);
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return explorePanel({
    id,
    label: `synthetic ${id}`,
    months,
    basis: "synthetic",
    sources: [],
    members: ids.map((m) => ({ id: m, label: m, excess: Float64Array.from(months, () => 0.04 * normal()), inputs: (carry ? { carry: Float64Array.from(months, () => 0.02 + 0.01 * normal()) } : {}) as Record<string, Float64Array> })),
    ...extra,
  });
}

const FILES: Record<string, string> = { P8: "worldbank/CMO-Historical-Data-Monthly.xlsx", P9: "osap/PredictorLSretWide.parquet", P13: "fred/IRLTLT01AUM156N.csv" };
const MANIFEST: SourceHash[] = Object.values(FILES).map((key) => ({ key, sha256: createHash("sha256").update(key).digest("hex"), bytes: 1, retrievedAt: "2026-12-01T00:00:00.000Z", url: `https://example.org/${key}`, licence: "synthetic terms" }));
const manifestJson = JSON.stringify({ entries: MANIFEST.map((m) => ({ source: m.key.split("/")[0], name: m.key.split("/")[1], sha256: m.sha256, retrievedAt: m.retrievedAt, url: m.url, licence: m.licence })) });
const src = (id: string): Panel["sources"] => [{ name: FILES[id], url: `https://example.org/${FILES[id]}`, licence: "synthetic terms" }];

const PANELS: Partial<Record<PanelId, ExplorePanel>> = {
  P8: rawPanel("P8", P8_MEMBERS.map((m) => m.id), "1960-01", 420, 81, { averaged: true, sources: src("P8") }),
  P9: rawPanel("P9", Array.from({ length: 16 }, (_, k) => `anom${String(k + 1).padStart(2, "0")}`), "1960-01", 410, 91, { sources: src("P9") }),
  P13: rawPanel("P13", [...A24_P13_EXPLORE, "FR", "IT", "NL", "ES"], "1964-01", 400, 131, { averaged: true, publicationGap: 2, sources: src("P13") }, true),
};
const GRID: GridTrial[] = [
  { family: "A", panel: "P8", signal: "rev_12_60", event: "relative", h: 3 },
  { family: "A", panel: "P9", signal: "mom_1_12", event: "relative", h: 3 },
  { family: "F", panel: "P13", signal: "carry", event: "relative", h: 3 },
  { family: "B", panel: "P9", signal: "trend_12", event: "directional", h: 1 },
];
/** Grid 5 as A34 (c) declares it. */
const GRID5 = { about: "synthetic", trials: combinedSpecs().map((s) => ({ family: s.family, panel: s.panel, signal: s.signal, event: s.event, h: s.h, sleeves: s.sleeves, ...(s.extra ? { capMultiple: s.extra.capMultiple } : {}) })) };

let clock = Date.parse("2026-12-26T00:00:00Z");
const now = () => new Date((clock += 1000));

const BASE = (async () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-h-base-"));
  const dir = path.join(root, "research", "v2");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "grid-t.json"), JSON.stringify({ trials: GRID }));
  writeFileSync(path.join(dir, "grid-5.json"), JSON.stringify(GRID5));
  writeFileSync(path.join(dir, "PROTOCOL.md"), `# synthetic\n\n${A34_HEADING} (2026-12-26)\n`);
  await runExploration({ panels: PANELS, grid: GRID, gridFile: "research/v2/grid-t.json", root, ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl"), outFile: path.join(dir, "exploration-t.json"), stride: 60, meta: { manifest: MANIFEST }, now });
  return root;
})();

type GitState = { head?: string; untracked?: string[]; dirty?: string[]; committed?: string[]; history?: string[]; ignored?: boolean };

function fakeGit(s: GitState = {}): Git {
  return (args) => {
    switch (args[0]) {
      case "rev-parse":
        return `${s.head ?? "abc123"}\n`;
      case "ls-files":
        return `${args.slice(2).filter((f) => !(s.untracked ?? []).includes(f)).join("\n")}\n`;
      case "status": {
        const paths = args.slice(args.indexOf("--") + 1);
        return (s.dirty ?? []).filter((d) => paths.some((p) => d === p || d.startsWith(`${p}/`))).map((d) => ` M ${d}`).join("\n");
      }
      case "show": {
        const rel = args[1].replace(/^HEAD:/, "");
        if (rel === "research/v2/manifest.json") return manifestJson;
        if ((s.committed ?? []).includes(rel)) return "{}\n";
        throw new Error("fatal: path not in HEAD");
      }
      case "check-ignore":
        if (s.ignored === false) throw new Error("not ignored");
        return "";
      case "log":
        return (s.history ?? []).includes(args[args.length - 1]) ? "abc123\n" : "";
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
}

type Env = MainDeps & { root: string; ledgerFile: string; familiesFile: string; outFile: string; workDir: string; log: (l: string) => void; lines: string[] };

async function fresh(o: MainDeps = {}): Promise<Env> {
  const root = mkdtempSync(path.join(tmpdir(), "v2-h-"));
  cpSync(path.join(await BASE, "research"), path.join(root, "research"), { recursive: true });
  const dir = path.join(root, "research", "v2");
  const lines: string[] = [];
  return { root, ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl"), outFile: path.join(dir, "exploration-5.json"), workDir: path.join(root, "cache-v2", "grid-5"), git: fakeGit(), loadPanels: async () => PANELS, checkHoldout: () => [], manifestHashes: () => MANIFEST, now, lines, log: (l) => lines.push(l), scratch: path.join(root, "scratch"), ...o };
}

// ---------------------------------------------------------------- the two trials

test("the owner kept entries 1, 2, 3 and 5 (A34 (a)); the sleeves and the two specs are A34 (c)'s, by the entries' real spec hashes", () => {
  assert.deepEqual([...A34_KEPT], [1, 2, 3, 5]);
  const protocol = read("research/v2/PROTOCOL.md");
  assert.ok(protocol.split("\n").some((l) => l.startsWith(A34_HEADING)));
  assert.ok(protocol.includes('"yes, remove entry 4 and keep going"'));
  const hash = (n: number) => A33_ENTRIES.find((e) => e.entry === n)!.specHash;
  assert.deepEqual(combinedSleeves(), [
    { panel: "P8", entries: [hash(3)], costBp: 20 },
    { panel: "P9", entries: [hash(1), hash(5)], costBp: 10 },
    { panel: "P13", entries: [hash(2)], costBp: 20 },
  ]);
  const real = new Set(readTrials(path.join(ROOT, "research", "v2", "trials.jsonl")).map((t) => t.specHash));
  for (const e of keptEntries()) assert.ok(real.has(e.specHash), `entry ${e.entry}`);
  const [book, capped] = combinedSpecs();
  assert.deepEqual([book.signal, book.extra, capped.signal, capped.extra], ["combined_book", null, "combined_book_capped", { capMultiple: 3 }]);
  assert.deepEqual(book.sleeves, capped.sleeves);
});

test("grid 5: exactly the two trials, in order; anything else is a problem or refused", () => {
  assert.deepEqual(gridProblems(parseCombinedGrid(GRID5)), []);
  assert.deepEqual(parseCombinedGrid(GRID5).map(specHash), combinedSpecs().map(specHash));
  assert.match(gridProblems(parseCombinedGrid({ trials: [GRID5.trials[0]] })).join(), /declares 1 trials, not A34 \(c\)'s 2/);
  assert.equal(gridProblems(parseCombinedGrid({ trials: [...GRID5.trials].reverse() })).length, 2);
  const entry4 = GRID5.trials.map((t) => ({ ...t, sleeves: t.sleeves!.map((s) => (s.panel === "P9" ? { ...s, entries: [...s.entries, A33_ENTRIES[3].specHash] } : s)) }));
  assert.equal(gridProblems(parseCombinedGrid({ trials: entry4 })).length, 2, "a grid with entry 4 is not A34 (c)'s");
  assert.throws(() => parseCombinedGrid({ trials: [{ ...GRID5.trials[0], family: "I" }] }), /is not family H/);
  assert.throws(() => parseCombinedGrid({ trials: [{ ...GRID5.trials[0], gap: 1 }] }), /unknown fields gap/);
  assert.throws(() => parseCombinedGrid({ trials: [{ ...GRID5.trials[0], capMultiple: 3 }] }), /amendment A34 \(c\)/);
  assert.throws(() => parseCombinedGrid({ trials: [] }), /no trials/);
  // The committed grid file, once it is declared.
  if (existsSync(path.join(ROOT, GRID5_REL))) assert.deepEqual(gridProblems(parseCombinedGrid(JSON.parse(read(GRID5_REL)))), []);
});

test("the real run's files are A34 (c)'s, and step 5 of A33's order names what the run leaves", () => {
  assert.equal(path.relative(ROOT, REAL.outFile), path.join("research", "v2", "exploration-5.json"));
  assert.equal(REAL.outFile, explorationFileFor(GRID5_REL));
  assert.equal(path.relative(ROOT, REAL.workDir), path.join(".cache", "v2", "grid-5"));
  const step = A33_STEPS.find((s) => s.step === 5)!;
  assert.deepEqual([step.records, step.dirs, step.families], [["research/v2/exploration-5.json"], ["grid-5"], ["H"]]);
  assert.deepEqual([...STEP5_ORDER_FILES], ["research/v2/a33-diagnostics.json", "research/v2/b-calibration.json", "research/v2/f-calibration.json", "research/v2/exploration-4.json"]);
});

// ---------------------------------------------------------------- the run

test("one real run on synthetic panels: declarations before results, the report, the cache and the marks; a second run refuses", async () => {
  const env = await fresh();
  const before = readFileSync(env.ledgerFile, "utf8");
  const families = readFileSync(env.familiesFile, "utf8");
  assert.deepEqual(await combinedMain([], env), { status: 0, refusals: [] });
  const text = readFileSync(env.ledgerFile, "utf8");
  assert.ok(text.startsWith(before), "append-only");
  const lines = readTrials(env.ledgerFile).slice(4);
  assert.deepEqual(lines.map((t) => [t.spec.signal, t.metrics !== null, t.gridFile]), [
    ["combined_book", false, GRID5_REL],
    ["combined_book_capped", false, GRID5_REL],
    ["combined_book", true, GRID5_REL],
    ["combined_book_capped", true, GRID5_REL],
  ]);
  const digest = combinedDigest(combinedSleeves(), Object.fromEntries(Object.entries(PANELS).map(([id, p]) => [id, p!.quarantineDigest])));
  for (const t of lines) assert.equal(t.quarantineDigest, digest);
  // No family line, no reality check.
  assert.equal(readFileSync(env.familiesFile, "utf8"), families);
  assert.ok(lines.every((t) => t.realityCheck === null));
  const report = JSON.parse(readFileSync(env.outFile, "utf8")) as CombinedReport;
  assert.deepEqual([report.status, report.label, report.gridFile, report.git, report.trialCounts], ["exploratory", "post hoc (A33)", GRID5_REL, { head: "abc123", clean: true }, { total: 6, familyH: 2 }]);
  assert.equal(report.quarantineDigest, digest);
  assert.deepEqual(report.entriesReproduced.map((e) => e.entry), [1, 2, 3, 5]);
  assert.deepEqual(report.sleeves.map((s) => [s.panel, s.costBp, s.entries.map((e) => e.entry)]), [["P8", 20, [3]], ["P9", 10, [1, 5]], ["P13", 20, [2]]]);
  report.trials.forEach((t, i) => {
    const m = lines[2 + i].metrics!;
    assert.deepEqual([t.specHash, t.signal, t.capMultiple], [lines[2 + i].specHash, lines[2 + i].spec.signal, i ? 3 : null]);
    assert.deepEqual([m.grossSharpe, m.netSharpe, m.turnover, m.dsr, m.nwT], [t.book.gross.sharpe, t.book.net.sharpe, t.book.meanTurnover, t.book.dsr, t.book.gross.nwT]);
    assert.deepEqual([m.bss, m.logSkill, m.ic, m.brier, m.climBrier, m.rel, m.res, m.unc, m.nForecasts, m.months], [null, null, null, null, null, null, null, null, 0, null]);
    assert.ok(t.book.n > 200 && t.book.allSleeves.n > 100 && t.book.allSleeves.n < t.book.n);
    assert.ok(t.book.dsr > 0 && t.book.dsr < 1);
    assert.equal(t.netReturnCorrelations.length, 3);
    // The series stay in the cache; the report has their SHA-256 and no monthly return.
    const file = path.join(env.workDir, t.series.file);
    const body = readFileSync(file, "utf8");
    assert.equal(createHash("sha256").update(body).digest("hex"), t.series.sha256);
    const rows = (JSON.parse(body) as { rows: (string | number | null)[][] }).rows;
    assert.equal(rows.length, t.book.n);
    assert.deepEqual([rows[0][0], rows[rows.length - 1][0]], [t.book.first, t.book.last]);
    const mean = (k: number) => rows.reduce((a, r) => a + (r[k] as number), 0) / rows.length;
    assert.ok(Math.abs(mean(3) - t.book.meanTurnover) < 1e-12);
    for (const r of rows) assert.ok(Math.abs((r[2] as number) - [5, 8, 11].reduce((a, k) => a + ((r[k] as number | null) ?? 0) / 3, 0)) < 1e-12);
    assert.ok(!JSON.stringify(t).includes("excessReturn") && !("x" in (t.largestMonth ?? {})), "the member's return is not published");
  });
  assert.equal(report.trials[0].sleeves.every((s) => s.shareCut === 0), true);
  assert.deepEqual(readdirSync(env.workDir).sort(), ["finished.json", "started.json", ...report.trials.map((t) => t.series.file)].sort());
  // Once.
  const after = readdirSync(path.dirname(env.outFile)).sort();
  await assert.rejects(combinedMain([], env), (e: Error) => /the ledger holds family H's trials/.test(e.message) && /exploration-5\.json exists/.test(e.message) && /grid-5 exists: a run of the grid started there/.test(e.message));
  assert.equal(readFileSync(env.ledgerFile, "utf8"), text);
  assert.deepEqual(readdirSync(path.dirname(env.outFile)).sort(), after);
});

test("the capped variant differs from the book only by the cap: with weights already within it, the two are equal", () => {
  const months = monthRange("2000-01", "2006-12");
  const T = months.length;
  const flat = (v: number) => Float64Array.from({ length: T }, (_, t) => (t < 10 ? 0 : v));
  const u = rng(5);
  const excess = [0, 1].map(() => Float64Array.from({ length: T }, () => 0.05 * (u() - 0.45)));
  const book = { weights: [flat(1), flat(-2)], turnover: Float64Array.from({ length: T }, (_, t) => (t < 10 ? NaN : t === 10 ? 3 : 0)) };
  const hash = "a".repeat(64);
  const books = new Map([[hash, { holdings: { members: ["x", "y"], excess, book }, book, panel: { ...PANELS.P9!, months } }]]) as unknown as Parameters<typeof buildSleeves>[1];
  const [a, b] = [null, 3 as const].map((cap) => combinedStats(combineSleeves(buildSleeves([{ panel: "P9", entries: [hash], costBp: 10 }], books, cap))));
  assert.deepEqual(a, b);
  assert.ok(Number.isFinite(a.net.sharpe));
});

// ---------------------------------------------------------------- refusals

test("a real run refuses, and writes nothing, on: a dirty or uncommitted rule, record, ledger or code; no A34; another grid; a later step; an unignored cache; other raw files; an entry that does not reproduce; no launcher", async () => {
  const cases: [string, (env: Env) => Env | void, RegExp][] = [
    ["code", (e) => ({ ...e, git: fakeGit({ dirty: ["lib/v2/lab/combined.ts"] }) }), /code differs from HEAD: {2}M lib\/v2\/lab\/combined\.ts/],
    ["ledger", (e) => ({ ...e, git: fakeGit({ dirty: ["research/v2/trials.jsonl"] }) }), /differs from HEAD: {2}M research\/v2\/trials\.jsonl/],
    ["grid", (e) => ({ ...e, git: fakeGit({ untracked: [GRID5_REL] }) }), /not committed: research\/v2\/grid-5\.json/],
    ...STEP5_ORDER_FILES.map((f): [string, (env: Env) => Env, RegExp] => [f, (e) => ({ ...e, git: fakeGit({ untracked: [f] }) }), new RegExp(`not committed: ${f.replace(/[./]/g, "\\$&")}`)]),
    ["A34", (e) => writeFileSync(path.join(e.root, "research", "v2", "PROTOCOL.md"), "# synthetic\n"), /step 4, the owner's review, is not recorded/],
    ["no grid", (e) => rmSync(path.join(e.root, GRID5_REL)), /grid-5\.json: the file does not exist/],
    ["another grid", (e) => writeFileSync(path.join(e.root, GRID5_REL), JSON.stringify({ trials: [GRID5.trials[0]] })), /declares 1 trials/],
    ["the freeze", (e) => writeFileSync(path.join(e.root, "research", "v2", "config-v2.json"), "{}\n"), /the freeze \(step 8\) has run or started .*A33's order runs family H's grid \(step 5\) before it/],
    ["the report in history", (e) => ({ ...e, git: fakeGit({ history: ["research/v2/exploration-5.json"] }) }), /exploration-5\.json is in git history/],
    ["the report committed", (e) => ({ ...e, git: fakeGit({ committed: ["research/v2/exploration-5.json"] }) }), /exploration-5\.json is committed/],
    ["a run started", (e) => void mkdirSync(e.workDir, { recursive: true }), /grid-5 exists: a run of the grid started there/],
    ["a family line", (e) => {
      const { prev: _p, ...l } = parseFamilyLines(readFileSync(e.familiesFile, "utf8"))[0];
      appendFamilyLine(e.familiesFile, { ...l, family: "H" });
    }, /families\.jsonl holds a family H line/],
    ["a declaration", (e) => void appendTrial({ spec: combinedSpecs()[0], quarantineDigest: "0".repeat(64), gridFile: GRID5_REL, metrics: null }, { file: e.ledgerFile, root: e.root, now }), /the ledger holds family H's trials/],
    ["the cache", (e) => ({ ...e, git: fakeGit({ ignored: false }) }), /is not git-ignored/],
    ["the launcher", (e) => ({ ...e, launch: null }), /not started through scripts\/v2\/launch\.ts.*npm run v2:combined-book/],
    ["HEAD at launch", (e) => ({ ...e, launch: { head: "def456", status: [], error: null } }), /HEAD moved while the lab's code loaded/],
    ["raw files", (e) => ({ ...e, manifestHashes: () => MANIFEST.map((m) => ({ ...m, sha256: "f".repeat(64) })) }), /restore the recorded bytes/],
  ];
  for (const [what, set, re] of cases) {
    const made = await fresh();
    const env = set(made) ?? made;
    const [ledger, families, dir] = [readFileSync(env.ledgerFile, "utf8"), readFileSync(env.familiesFile, "utf8"), readdirSync(path.dirname(env.outFile)).sort()];
    await assert.rejects(combinedMain([], env), re, what);
    assert.equal(readFileSync(env.ledgerFile, "utf8"), ledger, what);
    assert.equal(readFileSync(env.familiesFile, "utf8"), families, what);
    assert.deepEqual(readdirSync(path.dirname(env.outFile)).sort(), dir, what);
    if (what !== "a run started") assert.equal(existsSync(env.workDir), false, what);
  }
  // An entry whose recorded metrics are not what the panels give.
  const env = await fresh();
  const spoiled = { ...PANELS, P8: { ...PANELS.P8!, members: PANELS.P8!.members.map((m, i) => (i ? m : { ...m, excess: Float64Array.from(m.excess, (v) => v * 1.01) })) } };
  const ledger = readFileSync(env.ledgerFile, "utf8");
  await assert.rejects(combinedMain([], { ...env, loadPanels: async () => spoiled }), /1 of 4 entries do not reproduce their ledger lines; nothing was written/);
  assert.equal(readFileSync(env.ledgerFile, "utf8"), ledger);
  assert.equal(existsSync(env.workDir), false);
  // The tree changed while the panels loaded and the entries were re-scored.
  let head = "abc123";
  const moving = await fresh({ git: (a) => fakeGit({ head })(a) });
  await assert.rejects(combinedMain([], { ...moving, loadPanels: async () => ((head = "def456"), PANELS) }), /the tree changed since the run started \(HEAD moved from abc123 to def456\); nothing was written/);
  assert.equal(existsSync(moving.workDir), false);
  await assert.rejects(combinedMain(["--resume"], await fresh()), /unknown argument --resume/);
});

test("the dry run: the whole run on synthetic panels in a scratch directory, nothing in research/v2; status 2 with the reasons when a real run would refuse", async () => {
  const env = await fresh();
  const dir = path.dirname(env.outFile);
  const before = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(path.join(dir, f), "utf8")]));
  assert.deepEqual(await combinedMain(["--dry-run"], env), { status: 0, refusals: [] });
  assert.deepEqual(Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(path.join(dir, f), "utf8")])), before);
  assert.equal(existsSync(env.workDir), false);
  assert.ok(env.lines.some((l) => /a real run would not be refused now/.test(l)));
  // It prints counts and months only: no Sharpe ratio, not even a synthetic one.
  assert.ok(!env.lines.some((l) => /sharpe|return of|t-stat/i.test(l)));
  const [made] = readdirSync(env.scratch!);
  const lines = readTrials(path.join(env.scratch!, made, "trials.jsonl"));
  assert.equal(lines.length, 8);
  const dirty = await fresh({ git: fakeGit({ dirty: ["scripts/v2/combined-book.ts"] }), launch: null });
  const r = await combinedMain(["--dry-run"], dirty);
  assert.equal(r.status, 2);
  assert.deepEqual(r.refusals.length, 2);
  assert.ok(dirty.lines.some((l) => /a real run would be REFUSED now/.test(l)));
  assert.ok(!existsSync(dirty.outFile));
});

test("types: a report names no field a reader could take for a published return series", () => {
  const spec: TrialSpec = combinedSpecs()[0];
  assert.equal(spec.costsBp, 0);
  assert.ok(!/rows/.test(read("scripts/v2/combined-book.ts").split("export type CombinedTrialReport")[1].split("};")[0]));
});
