import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ROOT } from "../macro-common.ts";
import { archiveCheckMain, archiveLines, stage3Files } from "./archive-check.ts";
import { fetchToCache, guardedFiles, loadArchived, MANIFEST_FILE, readManifest, V2_CACHE } from "./fetch-common.ts";
import { archivePath, CENTURY_NAME, checkRecordedFile, P8_P9_RECORDED, pinnedStage3Files, requireArchived, type RecordedFile } from "./recorded.ts";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const recorded = (source: string, name: string, bytes: string): RecordedFile => ({ source, name, sha256: sha(bytes) });

function cacheWith(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "v2recorded-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

test("P8's and P9's recorded files are the versions every exploration report cites, and the manifest records each", () => {
  const cited = new Map<string, Set<string>>();
  for (const n of [2, 4, 5]) {
    const { manifest } = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", `exploration-${n}.json`), "utf8")) as { manifest: { key: string; sha256: string }[] };
    for (const e of manifest) cited.set(e.key, (cited.get(e.key) ?? new Set()).add(e.sha256));
  }
  const entries = readManifest(MANIFEST_FILE).entries;
  for (const f of P8_P9_RECORDED) {
    assert.deepEqual([...(cited.get(`${f.source}/${f.name}`) ?? [])], [f.sha256], `${f.source}/${f.name}`);
    assert.ok(entries.some((e) => e.source === f.source && e.name === f.name && e.sha256 === f.sha256), `${f.name} is in the manifest`);
  }
  // The files exploration-5.json cites for P8 and P9 (its other 74 are P13's) are exactly these four.
  const five = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", "exploration-5.json"), "utf8")) as { manifest: { key: string }[] };
  assert.deepEqual(five.manifest.map((e) => e.key).filter((k) => !k.startsWith("fred/")).sort(), P8_P9_RECORDED.map((f) => `${f.source}/${f.name}`).sort());
});

test("the files Stage 3 reads: the four, the 74 pinned FRED files and the Century workbook, and no other AQR workbook", () => {
  const files = stage3Files();
  assert.equal(files.length, 79);
  assert.deepEqual(files.filter((f) => f.source === "aqr").map((f) => f.name), [CENTURY_NAME]);
  assert.equal(files.filter((f) => f.source === "fred").length, 74);
  assert.equal(new Set(files.map((f) => `${f.source}/${f.name}`)).size, 79);
  assert.throws(() => pinnedStage3Files({ aqr: {}, fred: {} }), /no pin for Century/);
});

test("the check holds an archived version, copies one only the cache has, and reports the rest without replacing anything", () => {
  const f = recorded("french", "x.zip", "recorded");
  const at = (dir: string) => archivePath(f, dir);

  const held = cacheWith({ [`french/archive/${f.sha256}.zip`]: "recorded", "french/x.zip": "newer" });
  assert.deepEqual(checkRecordedFile(f, held), { ...f, status: "held", problem: null, bytes: 8 });

  const copied = cacheWith({ "french/x.zip": "recorded" });
  assert.equal(checkRecordedFile(f, copied).status, "copied");
  assert.equal(readFileSync(at(copied), "utf8"), "recorded");
  assert.deepEqual(readdirSync(path.join(copied, "french", "archive")), [`${f.sha256}.zip`], "no temporary file is left");
  assert.equal(checkRecordedFile(f, copied).status, "held", "a second check finds it");
  assert.equal(loadArchived("french", "x.zip", f.sha256, copied).toString(), "recorded", "where loadArchived reads it");

  const wrong = cacheWith({ [`french/archive/${f.sha256}.zip`]: "damaged", "french/x.zip": "recorded" });
  const w = checkRecordedFile(f, wrong);
  assert.equal(w.status, "problem");
  assert.match(w.problem!, /archived copy hashes to/);
  assert.equal(readFileSync(at(wrong), "utf8"), "damaged", "a damaged copy is reported, not replaced");

  const other = cacheWith({ "french/x.zip": "newer" });
  assert.match(checkRecordedFile(f, other).problem!, /not in the archive, and the cached copy is another version/);
  assert.equal(existsSync(at(other)), false, "another version is never archived under the recorded hash");

  assert.match(checkRecordedFile(f, cacheWith({})).problem!, /neither the archive nor the cache/);
  assert.throws(() => requireArchived([f], cacheWith({}), "why"), /^Error: why: french\/x\.zip: it is in neither.*A33 \(h\), A35 \(e\)/);
  assert.throws(() => checkRecordedFile({ ...f, name: "../x.zip" }, held), /bad source or name/);
  assert.throws(() => checkRecordedFile({ ...f, sha256: "abc" }, held), /not a SHA-256/);
});

test("fetchToCache refuses before the request when the archive lacks a recorded file of that source, and archives it first when the cache has it", async () => {
  const f = recorded("french", "x.zip", "recorded");
  const spec = { source: "french", name: "x.zip", url: "https://mba.tuck.dartmouth.edu/x.zip", licence: "terms" };
  let requests = 0;
  const fetcher = async () => (requests++, Buffer.from("newer"));

  const lost = cacheWith({ "french/x.zip": "newer" });
  const manifestFile = path.join(lost, "manifest.json");
  await assert.rejects(fetchToCache(spec, { cacheDir: lost, manifestFile, recorded: [f], fetcher }), /is not fetched, because the archive does not hold/);
  assert.equal(requests, 0, "no request was made");
  assert.equal(existsSync(manifestFile), false);
  // Any file of the source is refused, a live one included; another source is not.
  await assert.rejects(fetchToCache({ ...spec, name: "x.live-2027-02.zip" }, { cacheDir: lost, manifestFile, recorded: [f], fetcher }), /does not hold/);
  await fetchToCache({ ...spec, source: "bis" }, { cacheDir: lost, manifestFile, recorded: [f], fetcher });
  assert.equal(requests, 1);

  const only = cacheWith({ "french/x.zip": "recorded" });
  await fetchToCache(spec, { cacheDir: only, manifestFile: path.join(only, "manifest.json"), recorded: [f], fetcher });
  assert.equal(readFileSync(path.join(only, "french", "x.zip"), "utf8"), "newer", "the latest copy is overwritten");
  assert.equal(loadArchived("french", "x.zip", f.sha256, only).toString(), "recorded", "the recorded version was archived before the request");
});

test("the guard is on by default for the lab's cache, for every file of P8's and P9's sources, and off for a test's cache", () => {
  assert.deepEqual(guardedFiles("worldbank").map((f) => f.name), ["CMO-Historical-Data-Monthly.xlsx"]);
  assert.deepEqual(guardedFiles("french", { cacheDir: V2_CACHE }).map((f) => f.name), ["F-F_Research_Data_Factors_CSV.zip"]);
  assert.deepEqual(guardedFiles("osap", { cacheDir: `${V2_CACHE}/` }).length, 2, "however the lab's cache path is written");
  assert.deepEqual(guardedFiles("bis"), []);
  assert.deepEqual(guardedFiles("french", { cacheDir: path.join(tmpdir(), "x") }), []);
});

test("the command reports each source, exits 1 when a file is missing and takes no argument", () => {
  const lines: string[] = [];
  assert.equal(archiveCheckMain([], { cacheDir: cacheWith({}), log: (l) => lines.push(l) }), 1);
  assert.match(lines[lines.length - 1], /79 of 79 recorded files are not in the archive: Stage 3 would refuse/);
  assert.ok(lines.includes("fred: 74 recorded files, 0 held, 0 copied now, 74 missing or wrong, 0 bytes"));
  const f = recorded("osap", "a.csv", "abc");
  assert.deepEqual(archiveLines([checkRecordedFile(f, cacheWith({ "osap/a.csv": "abc" }))]), ["osap: 1 recorded file, 0 held, 1 copied now, 0 missing or wrong, 3 bytes", `  copied into the archive: osap/a.csv ${f.sha256.slice(0, 12)}`]);
  assert.throws(() => archiveCheckMain(["--fix"]), /unknown argument --fix/);
});
