import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  appendTrial,
  canonicalJson,
  checkAppendOnly,
  familyResults,
  GENESIS,
  isRerunNote,
  LEDGER_FILE,
  parseLedger,
  readTrials,
  specFromGrid,
  specHash,
  type TrialInput,
  type TrialSpec,
} from "./ledger.ts";
import { PROTOCOL_COST_BP } from "./portfolio.ts";

// Synthetic metrics only: nothing here is computed from real returns.

const GRID = "research/v2/grid-1.json";
const D1 = createHash("sha256").update("digest-1").digest("hex");
const D2 = createHash("sha256").update("digest-2").digest("hex");
const now = () => new Date("2026-12-22T12:00:00Z");

function tmpLedger(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), "v2-ledger-")), "trials.jsonl");
}

const spec = (over: Partial<TrialSpec> = {}): TrialSpec => ({ family: "A", panel: "P2", signal: "mom_1_12", event: "relative", h: 1, map: "linear", costsBp: 10, extra: null, ...over });

const metrics = (bss = 0.001): NonNullable<TrialInput["metrics"]> => ({
  bss,
  logSkill: 0.0005,
  ic: 0.02,
  brier: 0.249,
  climBrier: 0.25,
  rel: 0.001,
  res: 0.002,
  unc: 0.25,
  nForecasts: 1200,
  months: ["1974-01", "2025-12"],
  grossSharpe: 0.3,
  netSharpe: 0.2,
  turnover: 0.8,
  dsr: NaN,
  nwT: 1.1,
});

const input = (over: Partial<TrialInput> = {}): TrialInput => ({ spec: spec(), quarantineDigest: D1, gridFile: GRID, metrics: metrics(), realityCheck: null, note: "", ...over });

test("the default ledger is research/v2/trials.jsonl", () => {
  assert.equal(path.relative(process.cwd(), LEDGER_FILE), path.join("research", "v2", "trials.jsonl"));
});

test("specHash is the SHA-256 of canonical JSON: key order does not matter, any field change does", () => {
  const a = spec({ extra: { window: ["1974-01", "2025-12"], z: { b: 1, a: 2 } } });
  const b = { extra: { z: { a: 2, b: 1 }, window: ["1974-01", "2025-12"] }, costsBp: 10, map: "linear", h: 1, event: "relative", signal: "mom_1_12", panel: "P2", family: "A" } as TrialSpec;
  assert.equal(specHash(a), specHash(b));
  assert.equal(specHash(a), createHash("sha256").update(canonicalJson(a)).digest("hex"));
  assert.equal(canonicalJson({ b: [1, { d: null, c: "x" }], a: true }), '{"a":true,"b":[1,{"c":"x","d":null}]}');
  for (const over of [{ h: 3 }, { map: "logistic" }, { costsBp: 5 }, { signal: "mom_1_6" }, { extra: { k: 1 } }]) assert.notEqual(specHash(spec(over)), specHash(spec()), JSON.stringify(over));
  assert.throws(() => canonicalJson({ a: NaN }), /non-finite/);
  assert.throws(() => canonicalJson({ a: undefined }), /cannot encode/);
  assert.throws(() => specHash({ ...spec(), more: 1 } as TrialSpec), /spec keys/);
  assert.throws(() => specHash(spec({ h: 0 })), /horizon/);
  assert.throws(() => specHash(spec({ panel: "P12" as TrialSpec["panel"] })), /panel/);
});

test("appendTrial writes one line in append mode; readTrials reads it back with NaN stored as null", () => {
  const file = tmpLedger();
  assert.deepEqual(readTrials(file), []);
  const t1 = appendTrial(input(), { file, now });
  assert.equal(t1.prev, GENESIS);
  assert.equal(t1.runAt, "2026-12-22T12:00:00.000Z");
  assert.equal(t1.specHash, specHash(spec()));
  assert.equal(t1.metrics?.dsr, null);
  const text1 = readFileSync(file, "utf8");
  assert.equal(text1.split("\n").length, 2);
  const t2 = appendTrial(input({ spec: spec({ h: 3 }), realityCheck: { p: 0.3, pNetSharpe: 0.4, draws: 600, familyTrials: 2 } }), { file, now });
  const text2 = readFileSync(file, "utf8");
  assert.ok(text2.startsWith(text1), "earlier bytes untouched");
  assert.equal(t2.prev, createHash("sha256").update(text1.slice(0, -1)).digest("hex"));
  const back = readTrials(file);
  assert.deepEqual(back, [t1, t2]);
  assert.deepEqual(Object.keys(JSON.parse(text1)), ["spec", "specHash", "runAt", "quarantineDigest", "gridFile", "metrics", "realityCheck", "note", "prev"]);
  assert.deepEqual(Object.keys(JSON.parse(text1).metrics), ["bss", "logSkill", "ic", "brier", "climBrier", "rel", "res", "unc", "nForecasts", "months", "grossSharpe", "netSharpe", "turnover", "dsr", "nwT"]);
});

test("duplicates of specHash + quarantineDigest are refused unless the note says rerun with a reason", () => {
  const file = tmpLedger();
  appendTrial(input(), { file, now });
  const size = statSync(file).size;
  assert.throws(() => appendTrial(input(), { file, now }), /already in the ledger/);
  assert.throws(() => appendTrial(input({ note: "rerun:" }), { file, now }), /already in the ledger/);
  assert.throws(() => appendTrial(input({ note: "rerun: x" }), { file, now }), /already in the ledger/);
  assert.throws(() => appendTrial(input({ note: "fixed a bug, rerun: the climatology" }), { file, now }), /already in the ledger/);
  // the same spec built with keys in another order is the same trial
  const reordered = { extra: null, costsBp: 10, map: "linear", h: 1, event: "relative", signal: "mom_1_12", panel: "P2", family: "A" } as TrialSpec;
  assert.throws(() => appendTrial(input({ spec: reordered }), { file, now }), /already in the ledger/);
  assert.equal(statSync(file).size, size, "a refused append writes nothing");
  appendTrial(input({ note: "rerun: the cost model double-counted turnover" }), { file, now });
  appendTrial(input({ quarantineDigest: D2 }), { file, now }); // another quarantine digest is another trial
  assert.equal(readTrials(file).length, 3);
  assert.ok(isRerunNote("rerun: data refresh adds 2026-11"));
  assert.ok(!isRerunNote("rerun"));
});

test("a trial outside the grid must be declared (metrics null) before its result; a grid trial must be in the grid", () => {
  const file = tmpLedger();
  const later = spec({ signal: "mom_1_9" });
  assert.throws(() => appendTrial(input({ spec: later }), { file, now }), /does not declare/);
  assert.throws(() => appendTrial(input({ spec: later, gridFile: null }), { file, now }), /not declared/);
  appendTrial(input({ spec: later, gridFile: null, metrics: null, note: "nine-month momentum, between the grid's 6 and 12" }), { file, now });
  assert.throws(() => appendTrial(input({ spec: later, gridFile: null, metrics: null }), { file, now }), /already declared/);
  assert.throws(() => appendTrial(input({ spec: later, gridFile: null, metrics: null, realityCheck: { p: 0.5, draws: 10, familyTrials: 1 } }), { file, now }), /already declared|declaration has no reality check/);
  appendTrial(input({ spec: later, gridFile: null }), { file, now });
  assert.throws(() => appendTrial(input({ spec: later, gridFile: null }), { file, now }), /already in the ledger/);
  assert.throws(() => appendTrial(input({ gridFile: "../grid-1.json" }), { file, now }), /repo-relative/);
  assert.throws(() => appendTrial(input({ gridFile: "research/v2/grid-9.json" }), { file, now }), /not found/);
  const ts = readTrials(file);
  assert.equal(ts.length, 2);
  assert.equal(ts[0].metrics, null);
  assert.deepEqual(familyResults(ts, "A"), [ts[1]], "declarations are not results");
});

test("bad inputs are refused: months inside the time holdout, bad digests, bad metrics, multi-line notes", () => {
  const file = tmpLedger();
  assert.throws(() => appendTrial(input({ metrics: { ...metrics(), months: ["1963-12", "2025-12"] } }), { file, now }), /time holdout/);
  assert.throws(() => appendTrial(input({ metrics: { ...metrics(), months: ["2025-12", "1974-01"] } }), { file, now }), /first, last/);
  assert.throws(() => appendTrial(input({ metrics: { ...metrics(), months: null } }), { file, now }), /need their months/);
  assert.throws(() => appendTrial(input({ metrics: { ...metrics(), nForecasts: 1.5 } }), { file, now }), /nForecasts/);
  assert.throws(() => appendTrial(input({ metrics: { ...metrics(), sharpe: 1 } as unknown as TrialInput["metrics"] }), { file, now }), /unknown metrics/);
  assert.throws(() => appendTrial(input({ quarantineDigest: "abc" }), { file, now }), /quarantineDigest/);
  assert.throws(() => appendTrial(input({ note: "two\nlines" }), { file, now }), /one line/);
  assert.throws(() => appendTrial(input({ realityCheck: { p: 0, draws: 5, familyTrials: 1 } }), { file, now }), /realityCheck.p/);
  assert.throws(() => appendTrial(input({ realityCheck: { p: 0.5, draws: 5, familyTrials: 0 } }), { file, now }), /familyTrials/);
  assert.ok(!existsSync(file), "nothing was written");
});

test("checkAppendOnly: appends pass; an edit, a deletion, a reorder or a truncation is refused", () => {
  const file = tmpLedger();
  appendTrial(input(), { file, now });
  const one = readFileSync(file, "utf8");
  appendTrial(input({ spec: spec({ h: 3 }) }), { file, now });
  appendTrial(input({ spec: spec({ signal: "mom_1_6" }) }), { file, now });
  const three = readFileSync(file, "utf8");
  checkAppendOnly("", three);
  checkAppendOnly(one, three);
  checkAppendOnly(three, three);
  const lines = three.slice(0, -1).split("\n");
  const edited = three.replace('"bss":0.001', '"bss":0.002');
  assert.throws(() => checkAppendOnly(one, edited), /line 1 changed/);
  assert.throws(() => checkAppendOnly(three, `${[lines[0], lines[2]].join("\n")}\n`), /line 2 changed/);
  assert.throws(() => checkAppendOnly(three, `${[lines[1], lines[0], lines[2]].join("\n")}\n`), /line 1 changed/);
  assert.throws(() => checkAppendOnly(three, three.slice(0, -1)), /changed or removed/);
  assert.throws(() => checkAppendOnly(one, `${three}{"partial":`), /incomplete|not JSON/);
});

test("the hash chain: readTrials and appendTrial refuse a ledger edited in place", () => {
  const file = tmpLedger();
  appendTrial(input(), { file, now });
  appendTrial(input({ spec: spec({ h: 3 }) }), { file, now });
  const good = readFileSync(file, "utf8");
  const cases: [string, string, RegExp][] = [
    ["a metric edited", good.replace('"bss":0.001', '"bss":0.002'), /prev does not match line 1/],
    ["a spec edited", good.replace('"signal":"mom_1_12","event":"relative","h":3', '"signal":"mom_1_12","event":"relative","h":6'), /specHash does not match/],
    ["the first line deleted", `${good.split("\n")[1]}\n`, /line 1: prev does not match/],
    ["lines swapped", `${good.split("\n")[1]}\n${good.split("\n")[0]}\n`, /prev does not match/],
    ["reformatted", good.replace('"note":""', '"note": ""'), /not in the form appendTrial writes/],
    ["no final newline", good.slice(0, -1), /incomplete/],
  ];
  for (const [what, text, re] of cases) {
    assert.throws(() => parseLedger(text), re, what);
    writeFileSync(file, text);
    assert.throws(() => readTrials(file), re, what);
    assert.throws(() => appendTrial(input({ spec: spec({ signal: "mom_1_3" }) }), { file, now }), re, what);
  }
});

test("specFromGrid fills the linear map and the protocol's costs; familyResults keeps the latest result per spec", () => {
  const grid = JSON.parse(readFileSync(path.join(process.cwd(), GRID), "utf8")) as { trials: Parameters<typeof specFromGrid>[0][] };
  const specs = grid.trials.map((g) => specFromGrid(g));
  assert.equal(new Set(specs.map(specHash)).size, grid.trials.length, "every grid trial has its own hash");
  assert.equal(specs.find((s) => s.panel === "P3")?.costsBp, 5);
  assert.equal(specs.find((s) => s.panel === "P6")?.costsBp, 20);
  assert.equal(specs.find((s) => s.panel === "P7")?.costsBp, PROTOCOL_COST_BP.P7);
  assert.deepEqual(specFromGrid(grid.trials[0], { map: "logistic" }).map, "logistic");

  const file = tmpLedger();
  const a = specs.filter((s) => s.family === "A").slice(0, 3);
  for (const s of a) appendTrial(input({ spec: s, metrics: metrics(0.001) }), { file, now });
  const b = specs.find((s) => s.family === "B")!;
  appendTrial(input({ spec: b }), { file, now });
  const rerun = appendTrial(input({ spec: a[1], metrics: metrics(-0.002), note: "rerun: corrected the h = 3 overlap" }), { file, now });
  const fam = familyResults(readTrials(file), "A");
  assert.deepEqual(
    fam.map((t) => t.specHash),
    a.map(specHash),
  );
  assert.deepEqual(fam[1], rerun);
  assert.equal(familyResults(readTrials(file), "B").length, 1);
});

test("A5: a directional result line may carry bhNetSharpe (optional and additive); lines with and without it read back unchanged", () => {
  const file = tmpLedger();
  const dir = spec({ family: "B", signal: "trend_12", event: "directional", extra: { crossSectional: false, zStandardise: "own-expanding-36" } });
  appendTrial(input(), { file, now });
  const t = appendTrial(input({ spec: dir, metrics: { ...metrics(), bhNetSharpe: 0.41 } }), { file, now });
  assert.equal(t.metrics!.bhNetSharpe, 0.41);
  appendTrial(input({ spec: { ...dir, h: 3 }, metrics: { ...metrics(), bhNetSharpe: NaN } }), { file, now });
  const text = readFileSync(file, "utf8");
  const lines = parseLedger(text);
  assert.ok(!("bhNetSharpe" in lines[0].metrics!), "a relative line has no such key");
  assert.equal(lines[1].metrics!.bhNetSharpe, 0.41);
  assert.equal(lines[2].metrics!.bhNetSharpe, null, "NaN is stored as null");
  // It is stored after the fixed metrics, so the line keeps their order.
  assert.match(text.split("\n")[1], /"nwT":1\.1,"bhNetSharpe":0\.41\}/);
  assert.throws(() => appendTrial(input({ spec: { ...dir, h: 6 }, metrics: { ...metrics(), bhNetSharpe: "high" } as unknown as TrialInput["metrics"] }), { file, now }), /bhNetSharpe must be a number or null/);
});
