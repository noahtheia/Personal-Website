import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { A24_SOURCE_MODULES, SOURCE_MODULES } from "../../lib/v2/panels/index.ts";
import { ROOT } from "../macro-common.ts";
import type { ManifestEntry } from "./fetch-common.ts";
import type { Git } from "./explore.ts";
import { A24_HOLDOUT_PATHS, a24HoldoutCommit, a24PinsFromCache, a24PriorShas, cacheSnapshot, checkA24Rerun, DEFAULT_MODULES, earlierCacheDirs, parseFetchArgs, snapshotChanges } from "./fetch.ts";
import { AQR_WORKBOOKS } from "./sources/aqr.ts";
import { FRED_V, fredSpecs } from "./sources/fred.ts";

test("fetch arguments: --cached, --only <list> or --only=<list>; anything else is refused rather than read as a full fetch", () => {
  assert.deepEqual(parseFetchArgs([]), { cached: false, only: undefined });
  assert.deepEqual(parseFetchArgs(["--cached"]), { cached: true, only: undefined });
  assert.deepEqual(parseFetchArgs(["--only", "osap,bis"]), { cached: false, only: ["osap", "bis"] });
  assert.deepEqual(parseFetchArgs(["--only=bis"]), { cached: false, only: ["bis"] });
  assert.throws(() => parseFetchArgs(["--only=bis,nope"]), /comma-separated list/);
  assert.throws(() => parseFetchArgs(["--only"]), /comma-separated list/);
  assert.throws(() => parseFetchArgs(["--only", "bis", "--only", "osap"]), /twice/);
  assert.throws(() => parseFetchArgs(["--onyl", "bis"]), /unknown argument --onyl/);
  assert.throws(() => parseFetchArgs(["bis"]), /unknown argument bis/);
  assert.throws(() => parseFetchArgs(["--cached", "--only", "bis"]), /exclude each other/);
  assert.deepEqual(parseFetchArgs(["--cached", "--only", "aqr,fred"]), { cached: true, only: ["aqr", "fred"] }, "FET-2: A24's report from the pinned bytes");
  assert.throws(() => parseFetchArgs(["--cached", "--only", "aqr"]), /together and alone/);
});

test("A30: A24's modules are fetched together and alone, FRED before AQR; a fetch that names none leaves them out", () => {
  assert.deepEqual([...A24_SOURCE_MODULES], ["fred", "aqr"]);
  assert.deepEqual(SOURCE_MODULES.slice(-2), ["fred", "aqr"], "fetchAllSources runs FRED (with its metadata preflight) before AQR");
  assert.deepEqual([...DEFAULT_MODULES], ["french", "fed", "rates", "worldbank", "osap", "bis"]);
  assert.deepEqual(parseFetchArgs(["--only", "fred,aqr"]), { cached: false, only: ["fred", "aqr"] });
  assert.deepEqual(parseFetchArgs(["--only=aqr,fred"]), { cached: false, only: ["aqr", "fred"] });
  for (const bad of ["aqr", "fred", "fred,aqr,bis", "fred,fred", "fred,aqr,aqr"]) assert.throws(() => parseFetchArgs(["--only", bad]), /together and alone/, bad);
});

test("A30: every earlier cache directory is snapshotted, by source not module (FET-4: rates writes boe and others), with its archive listing; any change is named", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2fetch-"));
  for (const [f, text] of [
    ["french/a.csv", "1"],
    ["bis/b.csv", "2"],
    ["bis/archive/x.csv", "3"],
    ["boe/gilt.csv", "9"],
    ["aqr/c.xlsx", "4"],
    ["fred/d.json", "4"],
  ]) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  const dirs = earlierCacheDirs(dir);
  assert.deepEqual(dirs, ["bis", "boe", "french"], "A24's aqr and fred are left out; boe, which the rates module writes, is in");
  const before = cacheSnapshot(dirs, dir);
  assert.deepEqual([...before.keys()].sort(), ["bis/archive/x.csv", "bis/b.csv", "boe/gilt.csv", "french/a.csv"]);
  writeFileSync(path.join(dir, "aqr/c.xlsx"), "5");
  writeFileSync(path.join(dir, "fred/d.json"), "5");
  assert.deepEqual(snapshotChanges(before, cacheSnapshot(dirs, dir)), [], "A24 files are not earlier sources' cached files");
  writeFileSync(path.join(dir, "boe/gilt.csv"), "10");
  writeFileSync(path.join(dir, "bis/archive/y.csv"), "6");
  writeFileSync(path.join(dir, "bis/b.csv"), "7");
  writeFileSync(path.join(dir, "french/new.csv"), "8");
  assert.deepEqual(snapshotChanges(before, cacheSnapshot(dirs, dir)), ["bis/archive/y.csv", "bis/b.csv", "boe/gilt.csv", "french/new.csv"]);
  assert.deepEqual(earlierCacheDirs(path.join(dir, "none")), []);
});

test("A25 R4 pins from the cache: the four AQR workbooks and the 74 FRED files at V; a missing file is refused", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2pins-"));
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  mkdirSync(path.join(dir, "aqr"), { recursive: true });
  mkdirSync(path.join(dir, "fred"), { recursive: true });
  for (const w of Object.values(AQR_WORKBOOKS)) writeFileSync(path.join(dir, "aqr", w.file), w.file);
  assert.throws(() => a24PinsFromCache(dir), /is not cached/);
  for (const s of fredSpecs()) writeFileSync(path.join(dir, "fred", s.name), s.name);
  const pins = a24PinsFromCache(dir);
  assert.equal(pins.fredVintage, FRED_V);
  assert.equal(Object.keys(pins.aqr).length, 4);
  assert.equal(Object.keys(pins.fred).length, 74);
  for (const [n, h] of Object.entries(pins.fred)) assert.equal(h, sha(n));
});

test("FEA-02: a re-run after an interrupted fetch must reproduce FRED's bytes; AQR changes are reported, not refused", () => {
  const fredName = fredSpecs()[0].name;
  const aqrName = AQR_WORKBOOKS.bab.file;
  const entry = (source: string, name: string, sha256: string): ManifestEntry => ({ source, name, url: "https://x.invalid/", licence: "t", sha256, bytes: 1, retrievedAt: "2026-12-23T00:00:00Z", lastSeenAt: "2026-12-23T00:00:00Z" });
  const prior = a24PriorShas([entry("fred", fredName, "a".repeat(64)), entry("aqr", aqrName, "b".repeat(64)), entry("bis", "x.csv", "c".repeat(64))]);
  assert.deepEqual([...prior.keys()].sort(), [`aqr/${aqrName}`, `fred/${fredName}`]);
  assert.deepEqual(checkA24Rerun(prior, { aqr: { [aqrName]: "b".repeat(64) }, fred: { [fredName]: "a".repeat(64) } }), []);
  assert.deepEqual(checkA24Rerun(prior, { aqr: { [aqrName]: "d".repeat(64) }, fred: { [fredName]: "a".repeat(64) } }), [`aqr/${aqrName}`]);
  assert.throws(() => checkA24Rerun(prior, { aqr: {}, fred: { [fredName]: "e".repeat(64) } }), /FRED files recorded by an earlier attempt changed/);
  assert.deepEqual(checkA24Rerun(new Map(), { aqr: { [aqrName]: "d".repeat(64) }, fred: { [fredName]: "e".repeat(64) } }), [], "a first fetch has nothing to compare");
});

test("FET-1: every SHA-256 an earlier attempt recorded counts, not only the latest: a stopped FRED re-run keeps stopping, and an earlier AQR version is still reported", () => {
  const fredName = fredSpecs()[0].name;
  const aqrName = AQR_WORKBOOKS.qmj.file;
  const entry = (source: string, name: string, sha256: string): ManifestEntry => ({ source, name, url: "https://x.invalid/", licence: "t", sha256, bytes: 1, retrievedAt: "2026-12-23T00:00:00Z", lastSeenAt: "2026-12-23T00:00:00Z" });
  // Attempt 1 recorded A (FRED) and v1 (AQR); attempt 2 recorded B and v2, then stopped. Attempt 3 fetches B and v2 again.
  const prior = a24PriorShas([entry("fred", fredName, "a".repeat(64)), entry("aqr", aqrName, "1".repeat(64)), entry("fred", fredName, "b".repeat(64)), entry("aqr", aqrName, "2".repeat(64))]);
  assert.deepEqual([...prior.get(`fred/${fredName}`)!].sort(), ["a".repeat(64), "b".repeat(64)]);
  assert.throws(() => checkA24Rerun(prior, { aqr: { [aqrName]: "2".repeat(64) }, fred: { [fredName]: "b".repeat(64) } }), /FRED files recorded by an earlier attempt changed/);
  assert.deepEqual(checkA24Rerun(prior, { aqr: { [aqrName]: "2".repeat(64) }, fred: {} }), [`aqr/${aqrName}`]);
  const same = a24PriorShas([entry("fred", fredName, "a".repeat(64)), entry("fred", fredName, "a".repeat(64))]);
  assert.deepEqual(checkA24Rerun(same, { aqr: {}, fred: { [fredName]: "a".repeat(64) } }), [], "the same bytes twice is a reproduction");
});

test("QRT-2: the A24 fetch needs P12's and P13's record, rule and declared ids committed and unchanged from HEAD; it returns HEAD for the pins", () => {
  const head = "f".repeat(40);
  const fake = (opts: { tracked?: string[]; dirty?: string[]; head?: string | null }): Git => (args) => {
    if (args[0] === "rev-parse") {
      if (opts.head === null) throw new Error("no HEAD");
      return `${opts.head ?? head}\n`;
    }
    if (args[0] === "ls-files") return (opts.tracked ?? [...A24_HOLDOUT_PATHS]).join("\n");
    if (args[0] === "status") {
      const paths = args.slice(args.indexOf("--") + 1);
      return (opts.dirty ?? []).filter((d) => paths.includes(d)).map((d) => ` M ${d}`).join("\n");
    }
    throw new Error(`unexpected git ${args.join(" ")}`);
  };
  assert.equal(a24HoldoutCommit(fake({})), head);
  assert.deepEqual([...A24_HOLDOUT_PATHS], ["research/v2/holdout.json", "lib/v2/quarantine.ts", "lib/v2/panels/a24-members.ts", "lib/v2/panels/a24-holdouts.ts"]);
  assert.throws(() => a24HoldoutCommit(fake({ dirty: ["research/v2/holdout.json"] })), /differs from HEAD: +M research\/v2\/holdout.json/);
  assert.throws(() => a24HoldoutCommit(fake({ tracked: A24_HOLDOUT_PATHS.filter((p) => p !== "lib/v2/quarantine.ts") })), /not committed: lib\/v2\/quarantine.ts/);
  assert.throws(() => a24HoldoutCommit(fake({ head: null })), /no git HEAD/);
  assert.throws(() => a24HoldoutCommit(fake({ head: "abc" })), /not a commit/);
});

test("FET-7: every 'npm run v2:fetch…' command the v2 code names parses, with its package.json script's own arguments first", () => {
  const scripts = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts as Record<string, string>;
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
    });
  let n = 0;
  for (const f of [...walk(path.join(ROOT, "scripts", "v2")), ...walk(path.join(ROOT, "lib", "v2"))]) {
    for (const m of readFileSync(f, "utf8").matchAll(/npm run (v2:fetch(?::\w+)?)((?: -- (?:--only[= ][\w,]+|--[\w-]+)(?: (?:--only[= ][\w,]+|--[\w-]+))*)?)/g)) {
      const words = (scripts[m[1]] ?? "").split(/\s+/);
      assert.ok(words.includes("scripts/v2/fetch.ts"), `${path.relative(ROOT, f)}: npm run ${m[1]} is not fetch.ts`);
      const argv = [...words.slice(words.indexOf("scripts/v2/fetch.ts") + 1), ...(m[2] ?? "").replace(/^ -- /, "").split(/\s+/).filter(Boolean)];
      assert.doesNotThrow(() => parseFetchArgs(argv), `${path.relative(ROOT, f)}: npm run ${m[1]}${m[2] ?? ""}`);
      n++;
    }
  }
  assert.ok(n >= 10, `${n} commands found`);
  assert.deepEqual(parseFetchArgs(["--only", "fred,aqr", "--cached"]), { cached: true, only: ["fred", "aqr"] }, "npm run v2:fetch:fred -- --cached");
});
