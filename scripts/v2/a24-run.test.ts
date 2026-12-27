// Amendment A24's one fetch and its --cached report, end to end on synthetic
// bytes in temporary directories (review FET-2): the order of A30's steps, the
// refusals before any request, the checks before the pins, the offline rebuild
// and the A11 terms record from the pinned archive copies. No request is made:
// the fetch is injected and globalThis.fetch throws.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { withA24Holdouts } from "../../lib/v2/panels/a24-holdouts.ts";
import { a24Shape } from "../../lib/v2/panels/a24-shapes.ts";
import { explorePanel, readA24Pins, staleTermsAdvice } from "../../lib/v2/panels/index.ts";
import type { HoldoutRecord } from "../../lib/v2/panels/french.ts";
import { ROOT } from "../macro-common.ts";
import type { Git } from "./explore.ts";
import { fetchToCache, readManifest, type FetchSpec } from "./fetch-common.ts";
import { A24_HOLDOUT_PATHS, runA24Fetch, runA24Report } from "./fetch.ts";
import { AQR_HEADER, AQR_SPECS, AQR_WORKBOOKS } from "./sources/aqr.ts";
import { canonicalBytes, fredSeriesRole, fredSpecs, FRED_V } from "./sources/fred.ts";

(globalThis as { fetch: unknown }).fetch = () => {
  throw new Error("a request was attempted");
};

type Cell = string | number | null;

const MONTH_END = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.1;
}
function sheetRows(opts: { notes?: string[]; header?: string[]; n?: number; seed?: number } = {}): Cell[][] {
  const r = rng(opts.seed ?? 1);
  const rows: Cell[][] = [];
  (opts.notes ?? ["AQR Capital Management, LLC — test", "This file contains monthly self-financing excess returns."]).forEach((t) => rows.push([t]));
  while (rows.length < 17) rows.push([]);
  rows.push([null, "EQUITIES"]);
  rows.push([...(opts.header ?? AQR_HEADER)]);
  for (let k = 0; k < (opts.n ?? 60); k++) {
    const y = 1990 + Math.floor(k / 12);
    const m = (k % 12) + 1;
    rows.push([`${String(m).padStart(2, "0")}/${MONTH_END(y, m)}/${y}`, ...AQR_HEADER.slice(1).map(() => r())]);
  }
  return rows;
}
function xlsx(sheets: Record<string, Cell[][]>): Buffer {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const col = (j: number) => {
    let s = "";
    for (let n = j + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const files: Record<string, string> = {};
  const names = Object.keys(sheets);
  files["xl/workbook.xml"] = `<workbook><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  names.forEach((n, i) => {
    const rows = sheets[n].map((r, ri) => `<row r="${ri + 1}">${r.map((c, j) => (c === null || c === undefined ? "" : typeof c === "number" ? `<c r="${col(j)}${ri + 1}"><v>${c}</v></c>` : `<c r="${col(j)}${ri + 1}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`)).join("")}</row>`);
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`;
  });
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const comp = deflateRawSync(data);
    const nm = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nm.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc32(data), 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nm.length, 28);
    cen.writeUInt32LE(offset, 42);
    parts.push(local, nm, comp);
    central.push(cen, nm);
    offset += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

function aqrBytes(seed: number, opts: { badBabSmb?: boolean } = {}): Record<string, Buffer> {
  const main = (w: "bab" | "qmj" | "hmld") => sheetRows({ seed, notes: ["AQR Capital Management, LLC — test", "This file contains monthly self-financing excess returns.", ...(AQR_WORKBOOKS[w].copyright ? [AQR_WORKBOOKS[w].copyright!] : [])] });
  const added = () => sheetRows({ seed: seed + 7 });
  const swapped = [...AQR_HEADER];
  [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  return {
    bab: xlsx({ "BAB Factors": main("bab"), SMB: opts.badBabSmb ? sheetRows({ seed: seed + 7, header: swapped }) : added(), UMD: added(), "HML Devil": added() }),
    qmj: xlsx({ "QMJ Factors": main("qmj"), SMB: added(), UMD: added(), "HML Devil": added() }),
    hmld: xlsx({ "HML Devil": main("hmld"), SMB: added(), UMD: added() }),
    century: xlsx({ "Factor Premia": [["x"]], Notes: [["y"]] }),
  };
}

function fredBytes(spec: { name: string }, tweak = 0): Buffer {
  const id = spec.name.slice(0, spec.name.indexOf(".v"));
  const { member, measure } = fredSeriesRole(id);
  const obs: [string, number | null][] = [];
  for (let y = 1964; y <= 1990; y++) for (let m = 1; m <= 12; m++) {
    const mo = `${y}-${String(m).padStart(2, "0")}`;
    if (mo < "1964-06") continue;
    obs.push([mo, Number((measure === "IRLT" ? 6 : 4) + ((y * 13 + m) % 7) / 10 + tweak).valueOf()]);
  }
  return canonicalBytes({ id, v: FRED_V, refArea: member.iso3, measure, title: "t", obs });
}

async function attempt(sb: { cacheDir: string; manifestFile: string }, aqr: Record<string, Buffer>, fredTweak: Record<string, number> = {}, stopAfterFred = false) {
  for (const spec of fredSpecs()) await fetchToCache(spec, { ...sb, fetcher: async () => fredBytes(spec, fredTweak[spec.name] ?? 0) });
  if (stopAfterFred) return;
  for (const w of ["bab", "qmj", "hmld", "century"] as const) await fetchToCache(AQR_SPECS[w], { ...sb, fetcher: async () => aqr[w] });
}

const HEAD = "c".repeat(40);

/** A fake git: the holdout paths tracked and clean at HEAD; `moved` is what `git diff --name-only <pins commit> HEAD` names. */
function fakeGit(opts: { moved?: string[]; dirty?: string[] } = {}): Git & { calls: string[][] } {
  const calls: string[][] = [];
  const g = ((args: string[]) => {
    calls.push(args);
    if (args[0] === "rev-parse") return `${HEAD}\n`;
    if (args[0] === "ls-files") return A24_HOLDOUT_PATHS.join("\n");
    if (args[0] === "status") return (opts.dirty ?? []).map((d) => ` M ${d}`).join("\n");
    if (args[0] === "diff") return (opts.moved ?? []).join("\n");
    throw new Error(`unexpected git ${args.join(" ")}`);
  }) as Git & { calls: string[][] };
  g.calls = calls;
  return g;
}

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-a24run-"));
  const holdoutFile = path.join(dir, "holdout.json");
  const record = JSON.parse(readFileSync(path.join(ROOT, "research", "v2", "holdout.json"), "utf8")) as HoldoutRecord;
  writeFileSync(holdoutFile, JSON.stringify(withA24Holdouts(record).record));
  return {
    dir,
    paths: {
      cacheDir: path.join(dir, "cache"),
      manifestFile: path.join(dir, "manifest.json"),
      pinsFile: path.join(dir, "a24-pins.json"),
      shapesFile: path.join(dir, "a24-shapes.json"),
      holdoutFile,
    },
  };
}

async function fetchAll(p: { cacheDir: string; manifestFile: string }, aqr: Record<string, Buffer>, fredStart = "1964-06"): Promise<void> {
  for (const spec of fredSpecs()) {
    const buf = fredBytes(spec);
    const c = JSON.parse(buf.toString("utf8"));
    c.obs = c.obs.filter(([m]: [string]) => m >= fredStart);
    await fetchToCache(spec, { ...p, fetcher: async () => canonicalBytes(c) });
  }
  for (const w of ["bab", "qmj", "hmld", "century"] as const) await fetchToCache(AQR_SPECS[w], { ...p, fetcher: async () => aqr[w] });
}

test("runA24Fetch: holdouts checked and committed before any request; P12 and P13 built and checked before the pins; the pins once, with the holdout commit", async () => {
  const { paths } = sandbox();
  const git = fakeGit();
  const order: string[] = [];
  const r = await runA24Fetch({
    ...paths,
    git,
    log: (l) => order.push(l.trim().split(" ")[0]),
    fetchAll: async () => {
      assert.ok(git.calls.some((c) => c[0] === "rev-parse"), "the holdout commit is checked before the fetch");
      assert.ok(!existsSync(paths.pinsFile));
      order.push("FETCH");
      await fetchAll(paths, aqrBytes(1));
    },
  });
  assert.ok(order.indexOf("FETCH") > order.findIndex((l) => l === "holdout"), "holdout lines come before the fetch");
  const pins = readA24Pins(paths.pinsFile)!;
  assert.equal(pins.holdoutCommit, HEAD);
  assert.deepEqual(pins.changedSinceEarlierAttempt, []);
  assert.equal(explorePanel(r.report.p13).explorationFrom, "1964-07");
  const shapes = JSON.parse(readFileSync(paths.shapesFile, "utf8"));
  assert.equal(shapes.panels.P13.explorationFrom, "1964-07");
  assert.ok(Array.isArray(shapes.panels.P12.exploreSpan) && !("calendar" in shapes.panels.P12));
  assert.deepEqual(shapes.centurySheets, ["Factor Premia", "Notes"]);

  // A second network fetch is refused before any request.
  let fetched = false;
  await assert.rejects(runA24Fetch({ ...paths, git: fakeGit(), fetchAll: async () => void (fetched = true) }), /A30: the A24 fetch has run/);
  assert.equal(fetched, false);
});

test("runA24Fetch refuses before any request when the holdout record is missing or uncommitted", async () => {
  const { paths } = sandbox();
  let fetched = false;
  const fetchAllFlag = async () => void (fetched = true);
  // The record as it was before A24: no rule.a24, no P12 or P13.
  const record = JSON.parse(readFileSync(paths.holdoutFile, "utf8")) as HoldoutRecord;
  const { a24: _a24, ...rule } = record.rule as Record<string, unknown>;
  const { P12: _p12, P13: _p13, ...panels } = record.panels;
  writeFileSync(paths.holdoutFile, JSON.stringify({ ...record, rule, panels }));
  await assert.rejects(runA24Fetch({ ...paths, git: fakeGit(), fetchAll: fetchAllFlag }), /not recorded/);
  const { paths: p2 } = sandbox();
  await assert.rejects(runA24Fetch({ ...p2, git: fakeGit({ dirty: ["research/v2/holdout.json"] }), fetchAll: fetchAllFlag }), /A25 R2/);
  assert.equal(fetched, false);
});

test("runA24Fetch writes no pins when a check on the fetched bytes fails: a changed sheet header, a P13 window other than 1964-07, an earlier source's file changed", async () => {
  for (const [label, run, want] of [
    ["header", (p: ReturnType<typeof sandbox>["paths"]) => fetchAll(p, aqrBytes(3, { badBabSmb: true })), /header/],
    ["window", (p: ReturnType<typeof sandbox>["paths"]) => fetchAll(p, aqrBytes(1), "1970-01"), /A26/],
    [
      "earlier source",
      async (p: ReturnType<typeof sandbox>["paths"]) => {
        await fetchAll(p, aqrBytes(1));
        mkdirSync(path.join(p.cacheDir, "rba"), { recursive: true });
        writeFileSync(path.join(p.cacheDir, "rba", "new.csv"), "1");
      },
      /changed cached files of earlier sources: rba\/new.csv/,
    ],
  ] as const) {
    const { paths } = sandbox();
    await assert.rejects(runA24Fetch({ ...paths, git: fakeGit(), fetchAll: () => run(paths) }), want, label);
    assert.equal(existsSync(paths.pinsFile), false, label);
  }
});

test("FET-1 in the run: after an interrupted attempt, a changed AQR workbook is pinned and listed in the pins and the shape report; a changed FRED file stops the fetch with no pins", async () => {
  const { paths } = sandbox();
  await attempt(paths, aqrBytes(1)); // an earlier attempt that recorded AQR v1 and stopped before the pins
  await runA24Fetch({ ...paths, git: fakeGit(), fetchAll: () => attempt(paths, aqrBytes(2)) });
  const factorBooks = (["bab", "qmj", "hmld"] as const).map((w) => `aqr/${AQR_WORKBOOKS[w].file}`).sort();
  assert.deepEqual(readA24Pins(paths.pinsFile)!.changedSinceEarlierAttempt, factorBooks);
  assert.deepEqual(JSON.parse(readFileSync(paths.shapesFile, "utf8")).changedSinceEarlierAttempt, factorBooks);

  const { paths: p2 } = sandbox();
  await attempt(p2, aqrBytes(1), {}, true);
  await assert.rejects(runA24Fetch({ ...p2, git: fakeGit(), fetchAll: () => attempt(p2, aqrBytes(1), { [fredSpecs()[0].name]: 0.01 }) }), /FRED files recorded by an earlier attempt changed/);
  assert.equal(existsSync(p2.pinsFile), false);
});

test("runA24Report rebuilds the report from the pinned archive copies with no request, and refuses when P12's or P13's record moved since the pins' holdout commit", async () => {
  const { paths } = sandbox();
  const first = await runA24Fetch({ ...paths, git: fakeGit(), fetchAll: () => fetchAll(paths, aqrBytes(1)) });
  const shapes = readFileSync(paths.shapesFile, "utf8");
  for (const spec of fredSpecs()) unlinkSync(path.join(paths.cacheDir, "fred", spec.name));
  for (const w of Object.values(AQR_WORKBOOKS)) unlinkSync(path.join(paths.cacheDir, "aqr", w.file));
  const again = runA24Report({ ...paths, git: fakeGit() });
  assert.deepEqual(again.recorded, []);
  assert.deepEqual(again.report.agreement, first.report.agreement);
  assert.deepEqual(a24Shape(explorePanel(again.report.p12)), a24Shape(explorePanel(first.report.p12)));
  assert.deepEqual(a24Shape(explorePanel(again.report.p13)), a24Shape(explorePanel(first.report.p13)));
  assert.equal(readFileSync(paths.shapesFile, "utf8"), shapes);
  const git = fakeGit({ moved: ["research/v2/holdout.json"] });
  assert.throws(() => runA24Report({ ...paths, git }), /changed since the pins' holdout commit/);
  assert.deepEqual(git.calls.find((c) => c[0] === "diff"), ["diff", "--name-only", HEAD, "HEAD", "--", ...A24_HOLDOUT_PATHS]);
});

test("A11 for A24's files: new licence terms are recorded from the pinned archive copy as the same bytes with new terms, with no request; the advice names this path", async () => {
  const { paths } = sandbox();
  await runA24Fetch({ ...paths, git: fakeGit(), fetchAll: () => fetchAll(paths, aqrBytes(1)) });
  // The manifest records older terms for one FRED file and one AQR workbook.
  const m = JSON.parse(readFileSync(paths.manifestFile, "utf8"));
  const fredName = fredSpecs()[3].name;
  for (const e of m.entries) if (e.name === fredName || e.name === AQR_WORKBOOKS.qmj.file) e.licence = "older terms";
  writeFileSync(paths.manifestFile, JSON.stringify(m));
  const n0 = readManifest(paths.manifestFile).entries.length;
  const r = runA24Report({ ...paths, git: fakeGit() });
  assert.deepEqual(r.recorded.sort(), [`aqr/${AQR_WORKBOOKS.qmj.file}`, `fred/${fredName}`].sort());
  const entries = readManifest(paths.manifestFile).entries;
  assert.equal(entries.length, n0 + 2);
  const pins = readA24Pins(paths.pinsFile)!;
  const added = entries.slice(n0);
  for (const e of added) {
    const spec: FetchSpec = e.source === "aqr" ? AQR_SPECS.qmj : fredSpecs().find((s) => s.name === fredName)!;
    assert.equal(e.licence, spec.licence);
    assert.equal(e.sha256, e.source === "aqr" ? pins.aqr[e.name] : pins.fred[e.name], "same bytes");
  }
  assert.deepEqual(runA24Report({ ...paths, git: fakeGit() }).recorded, [], "recorded once");
  assert.match(staleTermsAdvice([`aqr/${AQR_WORKBOOKS.qmj.file} (P12): x`, "bis/y.csv (P10): z"]), /npm run v2:fetch records .*1 pre-A24 file; npm run v2:fetch:fred -- --cached records them for the 1 A24 file/);
  assert.doesNotMatch(staleTermsAdvice([`fred/${fredName} (P13): x`]), /npm run v2:fetch records/);
});
