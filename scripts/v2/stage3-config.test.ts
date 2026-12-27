// The frozen method's file (scripts/v2/stage3-config.ts; amendment A36 (h)),
// built from the committed records of this repository, and the changes Stage 3
// must notice in it. No panel is read and nothing is written to research/v2/.

import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { specHash } from "../../lib/v2/lab/ledger.ts";
import { ROOT } from "../macro-common.ts";
import { A33_ENTRIES } from "./a33-diagnostics.ts";
import { buildConfig, codeHashes, configProblems, configText, PROTOCOL_REL, runtimeFiles, STAGE3_ENTRIES, type FrozenConfig } from "./stage3-config.ts";

const AT = { frozenAt: "2026-12-26T00:00:00.000Z", commit: "abc123" };
const CONFIG = buildConfig(ROOT, AT);
const copy = () => JSON.parse(configText(CONFIG)) as FrozenConfig;

/** A copy of what the config is built from, in a scratch directory. */
function scratchTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), "v2-s3-config-"));
  const records = readdirSync(path.join(ROOT, "research/v2")).filter((f) => /\.(json|jsonl|md)$/.test(f) && !/^exploration/.test(f)).map((f) => `research/v2/${f}`);
  for (const f of [...runtimeFiles(STAGE3_ENTRIES, ROOT), "package-lock.json", ...records]) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    copyFileSync(path.join(ROOT, f), path.join(root, f));
  }
  return root;
}

test("the config holds the four entries the owner kept, how each is decided, and the records that admitted them", () => {
  assert.deepEqual(CONFIG.entries.map((e) => [e.entry, e.stage3.decides, e.stage3.reported, e.stage3.multiplier, e.stage3.sameSignDecides]), [
    [1, "held-out", [], 2, true],
    [2, "held-out", [], 2, false],
    [3, "held-out", [], 2, true],
    [5, "pre-1964", ["broad"], 1, true],
  ]);
  for (const e of CONFIG.entries) {
    assert.equal(e.specHash, A33_ENTRIES.find((x) => x.entry === e.entry)!.specHash);
    assert.equal(specHash(e.spec), e.specHash);
    assert.ok(e.selection.p <= e.selection.level && e.exploration.slope.b > 0 && e.exploration.deflation.sharpeVariance > 0);
  }
  assert.deepEqual(CONFIG.entries.map((e) => e.variant?.specHash.slice(0, 12) ?? null), ["dd3e06d1f351", null, null, "fa3cc04f6dc3"]);
  assert.deepEqual(CONFIG.entries.map((e) => e.variant?.memberMonths ?? null), [23159, null, null, 20148]);
  assert.equal(CONFIG.entries[1].label, "post hoc family (A24); provisional (A28) until its Stage 2 calibration, which kept it: binding since A34");
  assert.deepEqual(CONFIG.entries.map((e) => e.selection.level), [0.1, 0.05, 0.1, 0.1]);
  assert.equal(CONFIG.entries[3].selection.p, 31 / 740);
  assert.deepEqual(CONFIG.removed.map((r) => [r.entry, r.specHash.slice(0, 12), r.answer]), [[4, "8383b86cd46d", "yes, remove entry 4 and keep going"]]);
  assert.deepEqual(CONFIG.holm, { level: 0.05, m: 4, bars: [0.0125, 0.05 / 3, 0.025, 0.05] });
  assert.deepEqual(CONFIG.combinedBook.specs.map((s) => s.specHash.slice(0, 12)), ["f8dd60b0952a", "062e46191779"]);
  assert.equal(CONFIG.rawFiles.length, 79);
  assert.ok(Object.values(CONFIG.code).every((h) => /^[0-9a-f]{64}$/.test(h)));
});

test("the code it freezes is what the launcher and Stage 3 load, with package-lock.json, and no test", () => {
  const files = Object.keys(CONFIG.code);
  for (const f of ["package-lock.json", "scripts/v2/launch.ts", "scripts/v2/stage3.ts", "scripts/v2/stage3-score.ts", "lib/v2/lab/confirm.ts", "lib/v2/quarantine.ts", "lib/v2/lab/reality-check.ts", "scripts/macro-common.ts"]) assert.ok(files.includes(f), f);
  assert.ok(files.every((f) => !f.endsWith(".test.ts") && f !== "scripts/v2/freeze.ts"));
  assert.deepEqual(files, [...files].sort());
});

test("a file read back is accepted; any other value in it, a missing key or an added one is named", () => {
  assert.deepEqual(configProblems(copy(), ROOT), []);
  const change = (f: (c: FrozenConfig) => void) => {
    const c = copy();
    f(c);
    return configProblems(c, ROOT).join("; ");
  };
  assert.match(change((c) => (c.entries[0].stage3.multiplier = 1)), /"entries" is not what the committed records give/);
  assert.match(change((c) => (c.entries[3].exploration.slope.b *= -1)), /"entries"/);
  assert.match(change((c) => (c.holm.bars[0] = 0.05)), /"holm"/);
  assert.match(change((c) => c.rawFiles.pop()), /"rawFiles"/);
  assert.match(change((c) => (c.removed = [])), /"removed"/);
  assert.match(change((c) => (c.predictions = { ...c.predictions, about: "x" } as never)), /"predictions"/);
  assert.match(change((c) => delete (c as Partial<FrozenConfig>).combinedBook), /"combinedBook"/);
  assert.match(change((c) => ((c as Record<string, unknown>).extra = 1)), /"extra"/);
  assert.match(change((c) => (c.code["lib/v2/quarantine.ts"] = "0".repeat(64))), /not the frozen code: lib\/v2\/quarantine\.ts/);
  assert.match(change((c) => (c.protocol.sha256 = "0".repeat(64))), /no longer begins with the text frozen/);
});

test("after the freeze the protocol may only grow, and no frozen code or record may change", () => {
  const root = scratchTree();
  const frozen = JSON.parse(configText(buildConfig(root, AT))) as FrozenConfig;
  assert.deepEqual(configProblems(frozen, root), []);
  const edit = (rel: string, f: (s: string) => string, want: RegExp | null) => {
    const file = path.join(root, rel);
    const was = readFileSync(file, "utf8");
    writeFileSync(file, f(was));
    const got = configProblems(frozen, root);
    writeFileSync(file, was);
    if (want) assert.match(got.join("; "), want, rel);
    else assert.deepEqual(got, [], rel);
  };
  edit(PROTOCOL_REL, (s) => `${s}\n## 17. A later amendment\n`, null);
  edit(PROTOCOL_REL, (s) => s.replace("Holm", "holm"), /no longer begins with/);
  edit(PROTOCOL_REL, (s) => s.slice(0, -5), /no longer begins with/);
  edit("lib/v2/lab/metrics.ts", (s) => `${s}\n`, /not the frozen code: lib\/v2\/lab\/metrics\.ts/);
  edit("package-lock.json", (s) => `${s}\n`, /not the frozen code: package-lock\.json/);
  edit("research/v2/a24-pins.json", (s) => s.replace(/("COLIR3TIB01STM\.v20261222\.json": ")[0-9a-f]{64}/, `$1${"0".repeat(64)}`), /"rawFiles" is not/);
  edit("research/v2/b-calibration.json", (s) => s.replace(/"holds": true/, '"holds": false'), /cannot be rebuilt.*does not keep entry 5/);
  edit("research/v2/trials.jsonl", (s) => s.split("\n").slice(0, 40).join("\n") + "\n", /cannot be rebuilt/);
  assert.deepEqual(configProblems(frozen, root), []);
});

test("the scan of what a file loads: static, re-exported, side-effect and dynamic imports are followed, types are not; what it cannot follow is an error", () => {
  const root = mkdtempSync(path.join(tmpdir(), "v2-s3-scan-"));
  const put = (f: string, s: string) => writeFileSync(path.join(root, f), s);
  put("a.ts", 'import { b } from "./b.ts";\nimport type { T } from "./type-only.ts";\nimport "./side.ts";\nexport { c } from "./c.ts";\nimport fs from "node:fs";\n// import("./comment.ts")\nconst d = () => import("./d.ts");\nconsole.log(b, fs, d);\n');
  put("b.ts", 'import {\n  x,\n} from "./x.json";\nexport const b = x;\n');
  for (const f of ["side.ts", "c.ts", "d.ts"]) put(f, "export const c = 1;\n");
  put("x.json", "{}");
  assert.deepEqual(runtimeFiles(["a.ts"], root), ["a.ts", "b.ts", "c.ts", "d.ts", "side.ts", "x.json"]);
  put("c.ts", "export const c = (p: string) => import(p);\n");
  assert.throws(() => runtimeFiles(["a.ts"], root), /c\.ts imports a computed path/);
  put("c.ts", 'const c = require("./d.ts");\n');
  assert.throws(() => runtimeFiles(["a.ts"], root), /c\.ts loads through require/);
  put("c.ts", 'import { q } from "./gone.ts";\nexport const c = q;\n');
  assert.throws(() => runtimeFiles(["a.ts"], root), /gone\.ts is imported but does not exist/);
  assert.equal(Object.keys(codeHashes(ROOT)).length, Object.keys(CONFIG.code).length);
});
