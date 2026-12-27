// The live log's runner, end to end, on synthetic files, an in-memory bucket and
// a pretend clock (research/v2/PROTOCOL.md amendments A35 and A41). No request
// leaves the process and no real data file is read.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { appendLine, attemptsOf, parseLog, type AttemptLine, type LogLine } from "../../lib/v2/live/log.ts";
import { dueAttempts } from "../../lib/v2/live/rules.ts";
import { P13_LIVE_SERIES } from "../../lib/v2/live/store.ts";
import { P13_MEMBERS } from "../../lib/v2/panels/a24-members.ts";
import { P8_MEMBERS } from "../../lib/v2/panels/commodities.ts";
import { isHeldOut } from "../../lib/v2/quarantine.ts";
import type { Month } from "../../lib/v2/types.ts";
import { addMonths, monthRange } from "../../lib/regime/months.ts";
import { ROOT, type Cell } from "../macro-common.ts";
import { liveRecorded } from "./live-replay.ts";
import { buildSummary, summaryOf } from "./live-summary.ts";
import { liveMain, type LiveDeps } from "./live.ts";
import { BUCKET, objectPath, type StoreFetch } from "./raw-store.ts";
import { archivePath, type RecordedFile } from "./recorded.ts";
import { canonicalBytes, fredFileName, fredSeriesRole } from "./sources/fred.ts";
import { frenchUrl } from "./sources/french.ts";
import { WB_PAGE_URL } from "./sources/worldbank.ts";

// ---------------------------------------------------------------- synthetic files

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

function zip(files: Record<string, string>): Buffer {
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
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
function xlsx(sheets: Record<string, Cell[][]>): Buffer {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const col = (j: number) => (j < 26 ? "" : String.fromCharCode(64 + Math.floor(j / 26))) + String.fromCharCode(65 + (j % 26));
  const names = Object.keys(sheets);
  const files: Record<string, string> = {
    "xl/workbook.xml": `<workbook><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  };
  names.forEach((n, i) => {
    const rows = sheets[n].map((r, ri) => `<row r="${ri + 1}">${r.map((c, j) => (c == null ? "" : typeof c === "number" ? `<c r="${col(j)}${ri + 1}"><v>${c}</v></c>` : `<c r="${col(j)}${ri + 1}" t="inlineStr"><is><t>${esc(String(c))}</t></is></c>`)).join("")}</row>`);
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`;
  });
  return zip(files);
}

/** A number in (0, 1) that depends only on its arguments. */
function noise(a: number, b: number): number {
  let t = Math.imul((a * 73856093) ^ (b * 19349663) ^ 0x9e3779b9, 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
}
const WB_FROM: Month = "1985-01";
const levels = new Map<number, number[]>();
/** Series i's price k months after WB_FROM, the same in every workbook. */
function price(i: number, k: number): number {
  const v = levels.get(i) ?? [100];
  levels.set(i, v);
  while (v.length <= k) v.push(v[v.length - 1] * Math.exp((0.03 + 0.001 * i) * 2 * (noise(i + 1, v.length) - 0.5)));
  return v[k];
}
const workbook = (to: Month, blank: readonly string[] = []): Buffer =>
  xlsx({
    "Monthly Prices": [
      ["World Bank Commodity Price Data (synthetic)"],
      ["Updated on January 05, 2027"],
      [null, ...P8_MEMBERS.map((m) => m.series)],
      [null, ...P8_MEMBERS.map(() => "($/mt)")],
      ...monthRange(WB_FROM, to).map((m, k): Cell[] => [m.replace("-", "M"), ...P8_MEMBERS.map((x, i) => (m === to && blank.includes(x.id) ? "…" : price(i, k)))]),
    ],
    "Index Weights": P8_MEMBERS.map((m): Cell[] => [m.weight, 2.5]),
  });
const french = (to: Month): Buffer =>
  zip({ "F-F_Research_Data_Factors.csv": ["Synthetic", "", ",Mkt-RF,SMB,HML,RF", ...monthRange(WB_FROM, to).map((m) => `${m.replace("-", "")},0.10,0.10,0.10,0.20`), ""].join("\r\n") });
const fred = (id: string, v: string, to: Month): Buffer => {
  const { member, measure } = fredSeriesRole(id);
  const i = P13_LIVE_SERIES.indexOf(id);
  return canonicalBytes({ id, v, refArea: member.iso3, measure, title: "synthetic", obs: monthRange("1985-01", to).map((m, k): [Month, number] => [m, Number((4 + (measure === "IRLT" ? 1 : 0) + Math.sin(k / 9 + i) + noise(i + 100, k)).toFixed(4))]) });
};

// ---------------------------------------------------------------- the world around the runner

const PAGE = '<a href="https://thedocs.worldbank.org/en/doc/abc/related/CMO-Historical-Data-Monthly.xlsx">Monthly prices</a>';
const ENV = { SUPABASE_URL: "https://abcd1234.supabase.co", SUPABASE_SECRET_KEY: "k" };

type World = { deps: LiveDeps; objects: Map<string, Buffer>; calls: string[]; requests: string[]; lines: string[]; logFile: string; summaryFile: string; cacheDir: string; set: (o: Partial<Src>) => void; at: (iso: string) => void };
type Src = { workbook: () => Buffer; french: () => Buffer; fred: (id: string, v: string) => Buffer; public: boolean; spoil: (at: string) => boolean; status: string };

const RECORDED = [
  { source: "worldbank", name: "CMO-Historical-Data-Monthly.xlsx", bytes: workbook("2026-11") },
  { source: "french", name: "F-F_Research_Data_Factors_CSV.zip", bytes: french("2026-10") },
  ...P13_LIVE_SERIES.map((id) => ({ source: "fred", name: fredFileName(id), bytes: fred(id, "2026-12-22", "2026-11") })),
].map((f) => ({ ...f, sha256: sha(f.bytes) }));
const recorded: RecordedFile[] = RECORDED.map(({ source, name, sha256 }) => ({ source, name, sha256 }));

/** A fresh checkout: an empty archive, a bucket with the recorded files, and sources that answer as `set` says. */
function world(): World {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-live-"));
  const objects = new Map(RECORDED.map((f) => [objectPath(f), f.bytes]));
  const calls: string[] = [];
  const requests: string[] = [];
  const lines: string[] = [];
  let clock = new Date("2026-12-28T18:37:00Z");
  const src: Src = { workbook: () => workbook("2026-12"), french: () => french("2026-11"), fred: (id, v) => fred(id, v, "2027-01"), public: false, spoil: () => false, status: "" };
  const json = (status: number, body: object) => new Response(JSON.stringify(body), { status });
  const none = () => json(400, { statusCode: "404", error: "not_found" });
  const storeFetch: StoreFetch = async (url, { method, body }) => {
    const at = url.replace(`${ENV.SUPABASE_URL}/storage/v1`, "");
    calls.push(`${method} ${at}`);
    if (at === `/bucket/${BUCKET}`) return json(200, { id: BUCKET, public: src.public });
    const key = at.split(`/${BUCKET}/`)[1];
    if (method === "GET") {
      const o = objects.get(key);
      return o ? new Response(new Uint8Array(src.spoil(key) ? Buffer.concat([o, Buffer.from("x")]) : o)) : none();
    }
    if (objects.has(key)) return json(400, { statusCode: "409", error: "Duplicate" });
    objects.set(key, Buffer.from(body as Uint8Array));
    return json(200, {});
  };
  const cacheDir = path.join(dir, "cache");
  const logFile = path.join(dir, "live-log.jsonl");
  const summaryFile = path.join(dir, "signals-v2.json");
  const deps: LiveDeps = {
    now: () => clock,
    cacheDir,
    manifestFile: path.join(dir, "manifest.json"),
    logFile,
    summaryFile,
    recorded,
    env: ENV,
    storeFetch,
    fetcher: async (url) => {
      requests.push(url);
      if (url === WB_PAGE_URL) return Buffer.from(PAGE);
      if (url === frenchUrl("ff3")) return src.french();
      if (url.endsWith("/CMO-Historical-Data-Monthly.xlsx")) return src.workbook();
      throw new Error(`unexpected request ${url}`);
    },
    fredFetcher: async (url) => {
      const q = new URL(url).searchParams;
      requests.push(q.get("series_id")!);
      return src.fred(q.get("series_id")!, q.get("realtime_start")!);
    },
    git: (args) => (args[0] === "rev-parse" ? "c0ffee\n" : src.status),
    pauseMs: 0,
    log: (l) => lines.push(l),
  };
  return { deps, objects, calls, requests, lines, logFile, summaryFile, cacheDir, set: (o) => Object.assign(src, o), at: (iso) => { clock = new Date(iso); } };
}
const daily = (w: World, o: LiveDeps = {}) => liveMain(["--daily"], { ...w.deps, ...o });
const attempts = (w: World): AttemptLine[] => (existsSync(w.logFile) ? attemptsOf(parseLog(readFileSync(w.logFile, "utf8"))) : []);
const fail = (what: string) => () => {
  throw new Error(what);
};

// ---------------------------------------------------------------- tests

test("with nothing due the job asks the bucket for its settings, requests no data and writes nothing", async () => {
  const w = world();
  assert.equal(await daily(w), 0);
  w.at("2027-01-31T18:37:00Z");
  assert.equal(await daily(w), 0);
  assert.deepEqual(w.calls, [`GET /bucket/${BUCKET}`, `GET /bucket/${BUCKET}`]);
  assert.deepEqual([w.requests.length, existsSync(w.logFile), existsSync(w.cacheDir)], [0, false, false]);
  // Without the secrets it says so and does not fail before an attempt is due.
  assert.equal(await daily(w, { env: {} }), 0);
  assert.match(w.lines.at(-1)!, /needs both/);
  // A public bucket fails the job.
  w.set({ public: true });
  await assert.rejects(daily(w), /is PUBLIC/);
});

test("when an attempt is due, a missing secret, a changed tree or a public bucket stops it before any data request", async () => {
  const w = world();
  w.at("2027-02-01T18:37:00Z");
  await assert.rejects(daily(w, { env: { SUPABASE_URL: ENV.SUPABASE_URL } }), /SUPABASE_SECRET_KEY is not set/);
  await assert.rejects(daily(w, { env: {} }), /SUPABASE_URL and SUPABASE_SECRET_KEY are not set/);
  w.at("2027-03-31T18:37:00Z");
  await assert.rejects(daily(w, { fredFetcher: undefined }), new RegExp(`${["FRED", "API", "KEY"].join("_")} is not set`));
  w.set({ status: " M lib/v2/live/engine.ts\n" });
  await assert.rejects(daily(w), /differs from its commit/);
  w.set({ status: "", public: true });
  await assert.rejects(daily(w), /is PUBLIC/);
  assert.equal(w.requests.length, 0);
  assert.equal(existsSync(w.logFile), false);
});

test("the log fills in as A41 says, from the first attempt to scored forecasts, and replays from the bucket alone", async () => {
  const w = world();

  // 1 February: the workbook does not have January yet. The attempt is logged and is not the run.
  w.at("2027-02-01T18:37:00Z");
  assert.equal(await daily(w), 0);
  assert.deepEqual([attempts(w).length, attempts(w)[0].run, attempts(w)[0].problems], [1, null, ["the workbook ends in 2026-12"]]);
  assert.deepEqual(attempts(w)[0].files.map((f) => f.name), ["commodity-markets.live-2027-01.html", "CMO-Historical-Data-Monthly.live-2027-01.xlsx"]);
  assert.ok(!w.requests.includes(frenchUrl("ff3")), "French's file is fetched only for the run");
  assert.ok(attempts(w)[0].files.every((f) => w.objects.has(objectPath(f))));

  // The same day again: nothing.
  const before = w.requests.length;
  assert.equal(await daily(w), 0);
  assert.equal(w.requests.length, before);

  // 4 February: January is there, gold's price is not, and French's file fails. The run stands without it.
  w.at("2027-02-04T18:37:00Z");
  w.set({ workbook: () => workbook("2027-01", ["gold"]), french: fail("HTTP 503") });
  assert.equal(await daily(w), 1, "a failed request ends the job as failed, with the line kept (A42 (a))");
  const jan = attempts(w)[1];
  assert.ok(jan.run?.forecast);
  assert.deepEqual([jan.formation, jan.commit, jan.run.state, jan.run.without], ["2027-01", "c0ffee", "tilt", ["gold"]]);
  assert.match(jan.problems.join(), /no T-bill file: HTTP 503/);
  assert.equal(Object.keys(jan.run.forecast.p).length, 25);
  assert.ok(Object.keys(jan.run.forecast.p).every((id) => !isHeldOut("P8", id)));
  assert.equal(Object.keys(jan.run.fullPanel!.forecast!.p).length, 39);
  assert.ok([...Object.values(jan.run.forecast.p), jan.run.forecast.clim].every((p) => p >= 0.02 && p <= 0.98));
  assert.deepEqual([jan.run.record.liveMonths, jan.run.record.scoredMonths, jan.run.record.brier, jan.run.record.netSharpe], [1, 0, null, null]);

  // The month has its run: no more requests in February.
  w.at("2027-02-05T18:37:00Z");
  const done = w.requests.length;
  assert.equal(await daily(w), 0);
  assert.equal(w.requests.length, done);

  // Entry 2's first formation, on March's last three days: one series fails on the 29th and the 30th is skipped, so the 31st is the run.
  w.at("2027-03-10T18:37:00Z");
  w.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01") });
  assert.equal(await daily(w), 0);
  const broken = P13_LIVE_SERIES[7];
  w.set({ fred: (id, v) => (id === broken ? fail("HTTP 500")() : fred(id, v, "2027-01")) });
  w.at("2027-03-29T18:37:00Z");
  assert.equal(await daily(w), 1);
  assert.deepEqual([attempts(w).at(-1)!.entry, attempts(w).at(-1)!.run, attempts(w).at(-1)!.files.length], [2, null, 39]);
  w.at("2027-03-31T18:37:00Z");
  assert.equal(await daily(w), 1);
  const bonds = attempts(w).at(-1)!;
  assert.ok(bonds.run?.forecast);
  assert.deepEqual([bonds.entry, bonds.formation, bonds.run.state, bonds.run.fullPanel], [2, "2027-01", "not confirmed at Stage 3", null]);
  const inEuro = P13_MEMBERS.filter((x) => x.euroFrom && !isHeldOut("P13", x.cc)).map((x) => x.cc);
  assert.deepEqual([...bonds.run.without].sort(), [fredSeriesRole(broken).member.cc, ...inEuro].sort(), "no forecast for the member whose series failed, nor for those that joined the euro");
  assert.ok(Object.keys(bonds.run.forecast.p).every((id) => !isHeldOut("P13", id)));
  assert.ok(w.requests.every((r) => r.startsWith("http") || P13_LIVE_SERIES.includes(r)), "no held-out series is requested");

  // Entry 3 month by month: January's outcome needs the returns of March to May, and May's T-bill rate comes in July.
  w.set({ fred: (id, v) => fred(id, v, addMonths(v.slice(0, 7), -2)) });
  for (const m of ["2027-04", "2027-05", "2027-06"]) {
    w.at(`${m}-10T18:37:00Z`);
    w.set({ workbook: () => workbook(addMonths(m, -1)), french: () => french(addMonths(m, -2)) });
    assert.equal(await daily(w), 0);
    assert.deepEqual([attempts(w).at(-1)!.formation, attempts(w).at(-1)!.run!.outcomes], [addMonths(m, -1), []]);
  }
  w.at("2027-07-10T18:37:00Z");
  w.set({ workbook: () => workbook("2027-06"), french: () => french("2027-05") });
  assert.equal(await daily(w), 0);
  const july = attempts(w).at(-1)!.run!;
  assert.deepEqual(july.outcomes.map((o) => o.formation), ["2027-01"]);
  // The outcomes and the score, worked out from the synthetic prices: gold is scored for no forecast.
  const k = (m: Month) => monthRange(WB_FROM, m).length - 1;
  const grown = P8_MEMBERS.map((x, i) => ({ id: x.id, r: ["2027-03", "2027-04", "2027-05"].reduce((s, m) => s + Math.log1p(price(i, k(m)) / price(i, k(m) - 1) - 1 - 0.002), 0) })).filter((x) => !isHeldOut("P8", x.id));
  const simple = grown.map((x) => ({ id: x.id, r: Math.expm1(x.r) }));
  const mean = simple.reduce((s, x) => s + x.r, 0) / simple.length;
  const y = new Map(simple.map((x) => [x.id, x.r > mean ? 1 : 0]));
  assert.equal(Object.keys(july.outcomes[0].y).length, 25);
  for (const [id, got] of Object.entries(july.outcomes[0].y)) assert.equal(got, y.get(id), id);
  const p = jan.run.forecast.p;
  const brier = Object.keys(p).reduce((s, id) => s + (p[id] - y.get(id)!) ** 2, 0) / 25;
  assert.ok(Math.abs(july.record.brier! - brier) < 1e-12);
  assert.deepEqual([july.record.liveMonths, july.record.scoredMonths, july.record.forecasts], [6, 1, 25]);

  // The page's file is the builder's output for this log, and shows the newest forecasts.
  const log = parseLog(readFileSync(w.logFile, "utf8"));
  assert.equal(readFileSync(w.summaryFile, "utf8"), buildSummary(log));
  const live = summaryOf(log).entries.find((e) => e.entry === 3)!.live!;
  assert.deepEqual([live.latest!.formation, live.latest!.members.length, live.record.liveMonths, live.state], ["2027-06", 26, 6, "tilt"]);
  assert.ok(live.latest!.members.every((m, i, a) => !i || a[i - 1].p >= m.p));

  // A fresh machine: the archive comes back from the bucket and the replay agrees; without --restore it says what is missing.
  rmSync(w.cacheDir, { recursive: true });
  assert.equal(await liveMain([], w.deps), 1);
  assert.match(w.lines.at(-1)!, /lacks \d+ of the \d+ files/);
  assert.equal(await liveMain(["--restore"], w.deps), 0);
  assert.equal(await liveMain([], w.deps), 0);
  assert.match(w.lines.at(-1)!, /the replay gives every logged run/);

  // One altered probability, in a log whose chain is otherwise whole, stops everything.
  const text = readFileSync(w.logFile, "utf8");
  let forged = "";
  for (const { prev: _prev, ...l } of parseLog(text)) {
    const line = structuredClone(l) as Omit<LogLine, "prev">;
    if (line.kind === "attempt" && (line as AttemptLine).formation === "2027-03") (line as AttemptLine).run!.forecast!.p.maize += 1e-6;
    forged = appendLine(forged, line as Omit<AttemptLine, "prev">);
  }
  writeFileSync(w.logFile, forged);
  await assert.rejects(liveMain([], w.deps), /entry 3 for 2027-03 \(\/forecast\/p\/maize/);
  w.at("2027-08-10T18:37:00Z");
  const asked = w.requests.length;
  await assert.rejects(daily(w), /nothing is issued/);
  assert.deepEqual([w.requests.length, readFileSync(w.logFile, "utf8") === forged], [asked, true]);
});

test("a file the bucket does not give back whole leaves no line, and the other entry's attempt still runs", async () => {
  const w = world();
  w.at("2027-03-31T18:37:00Z");
  w.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01"), spoil: (at) => at.startsWith("worldbank/") && !RECORDED.some((f) => objectPath(f) === at) });
  assert.equal(await daily(w), 1);
  assert.match(w.lines.join("\n"), /FAILED, no line written: live: worldbank\/commodity-markets\.live-2027-02\.html is not in the bucket: .*other bytes/);
  assert.deepEqual(attempts(w).map((a) => [a.entry, a.run !== null]), [[2, true]]);
  // The next month's run is computed as if the failed attempt had never been.
  w.set({ spoil: () => false, workbook: () => workbook("2027-03"), french: () => french("2027-02") });
  w.at("2027-04-10T18:37:00Z");
  assert.equal(await daily(w), 0);
  assert.deepEqual(attempts(w).map((a) => [a.entry, a.formation]), [[2, "2027-01"], [3, "2027-03"]]);
});

test("a recorded file with other bytes, here or in the bucket, stops the run", async () => {
  const w = world();
  w.at("2027-02-04T18:37:00Z");
  w.objects.set(objectPath(recorded[1]), Buffer.from("not the file"));
  await assert.rejects(daily(w), /french\/F-F_Research_Data_Factors_CSV\.zip: the bucket's copy has other bytes/);
  w.objects.delete(objectPath(recorded[1]));
  await assert.rejects(daily(w), /neither the archive nor the bucket/);
  mkdirSync(path.dirname(archivePath(recorded[1], w.cacheDir)), { recursive: true });
  writeFileSync(archivePath(recorded[1], w.cacheDir), "not the file");
  await assert.rejects(daily(w), /hashes to/);
  assert.equal(w.requests.length, 0);
});

test("a source that keeps failing fails the job every day, and so does a month that ends without a forecast (A42 (a))", async () => {
  // The World Bank's page is refused on two days: each attempt is logged and each job fails.
  const w = world();
  const refused: LiveDeps = { fetcher: async () => fail("HTTP 403")() };
  for (const d of ["2027-02-10", "2027-02-11"]) {
    w.at(`${d}T18:37:00Z`);
    assert.equal(await daily(w, refused), 1);
  }
  assert.deepEqual(attempts(w).map((a) => [a.run, a.problems]), [[null, ["HTTP 403"]], [null, ["HTTP 403"]]]);
  // A workbook that is only late does not fail the job, except on the month's last day.
  w.at("2027-02-27T18:37:00Z");
  assert.equal(await daily(w), 0);
  w.at("2027-02-28T18:37:00Z");
  assert.equal(await daily(w), 1);
  assert.match(w.lines.join("\n"), /NO FORECAST for 2027-01/);

  // Every FRED series fails on the last day: the line is the run, without a forecast, and the job fails.
  const b = world();
  b.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01"), fred: fail("HTTP 400") });
  b.at("2027-03-31T18:37:00Z");
  assert.equal(await daily(b), 1);
  const last = attempts(b).at(-1)!;
  assert.deepEqual([last.entry, last.files.length, last.run!.forecast], [2, 0, null]);
  assert.ok(P13_LIVE_SERIES.every((id) => last.problems.includes(`${id}: HTTP 400`)));
  assert.match(b.lines.join("\n"), /NO FORECAST for 2027-01/);
});

test("a rate that an earlier attempt's file carried counts on the last day, when its own request fails (A42 (d))", async () => {
  const w = world();
  w.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01") });
  w.at("2027-03-10T18:37:00Z");
  assert.equal(await daily(w), 0);
  const us = P13_LIVE_SERIES.filter((id) => fredSeriesRole(id).member.cc === "US");
  assert.equal(us.length, 2);
  // The 29th has the US series and lacks another; the 31st lacks a US one.
  w.set({ fred: (id, v) => (id === P13_LIVE_SERIES.find((x) => !us.includes(x)) ? fail("HTTP 500")() : fred(id, v, "2027-01")) });
  w.at("2027-03-29T18:37:00Z");
  assert.equal(await daily(w), 1);
  w.set({ fred: (id, v) => (id === us[0] ? fail("HTTP 500")() : fred(id, v, "2027-01")) });
  w.at("2027-03-31T18:37:00Z");
  assert.equal(await daily(w), 1);
  const run = attempts(w).at(-1)!.run!;
  assert.ok(run.forecast!.p.US > 0);
  assert.ok(!run.without.includes("US"));
});

test("a slow day: no attempt starts from 23:00 on the last day, and FRED is not asked for more after 10 minutes (A42 (c))", async () => {
  // Entry 3's requests take from 22:50 to 23:05, so entry 2's attempt does not start.
  const w = world();
  w.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01") });
  w.at("2027-03-31T22:50:00Z");
  const { fetcher, fredFetcher } = w.deps;
  assert.equal(await daily(w, { fetcher: async (url) => { if (url === frenchUrl("ff3")) w.at("2027-03-31T23:05:00Z"); return fetcher!(url); } }), 1);
  assert.deepEqual(attempts(w).map((a) => a.entry), [3]);
  assert.match(w.lines.join("\n"), /no attempt for entry 2, formation 2027-01.*too late/);

  // Each FRED series takes a minute: ten are asked for, and the rest are named as missing.
  const s = world();
  s.set({ workbook: () => workbook("2027-02"), french: () => french("2027-01") });
  s.at("2027-03-31T18:37:00Z");
  let asked = 0;
  assert.equal(await daily(s, { fredFetcher: async (url) => { s.at(new Date(Date.parse("2027-03-31T18:37:00Z") + ++asked * 60000).toISOString()); return fredFetcher!(url); } }), 1);
  assert.equal(asked, 10);
  assert.equal(attempts(s).at(-1)!.files.length, 10);
  assert.equal(attempts(s).at(-1)!.problems.filter((p) => /not asked for, the attempt had lasted 10 minutes/.test(p)).length, 30);
});

test("a bucket request that fails twice is tried a third time, for a restore as for the settings; a fourth is not made (A42 (b))", async () => {
  const flaky = (w: World, times: number, on: (url: string) => boolean): StoreFetch => {
    const seen = new Map<string, number>();
    return async (url, init) => {
      const n = (seen.get(url) ?? 0) + 1;
      seen.set(url, n);
      return on(url) && n <= times ? new Response("bad gateway", { status: 502 }) : w.deps.storeFetch!(url, init);
    };
  };
  const w = world();
  w.at("2027-02-01T18:37:00Z");
  assert.equal(await daily(w, { storeFetch: flaky(w, 2, () => true) }), 0);
  assert.equal(attempts(w).length, 1);
  // An upload that arrives although its answer is lost counts once the bucket gives the file back.
  const u = world();
  u.at("2027-02-01T18:37:00Z");
  assert.equal(await daily(u, { storeFetch: async (url, init) => { const r = await u.deps.storeFetch!(url, init); return init.method === "POST" ? new Response("gateway timeout", { status: 504 }) : r; } }), 0);
  assert.equal(attempts(u).length, 1);
  const x = world();
  x.at("2027-02-01T18:37:00Z");
  await assert.rejects(daily(x, { storeFetch: flaky(x, 3, (u) => u.endsWith(objectPath(recorded[0]))) }));
  assert.equal(attempts(x).length, 0);
});

test("however late GitHub starts the job, by the same time each run, three runs a day fall in entry 2's window (A43)", () => {
  const cron = readFileSync(path.join(ROOT, ".github", "workflows", "signals-v2-live.yml"), "utf8").match(/cron: "(\d+) \*\/(\d+) \* \* \*"/)!;
  const [minute, every] = cron.slice(1).map(Number);
  for (let late = 0; late < 24 * 60; late += 5) {
    for (const day of ["2027-03-29", "2027-03-30", "2027-03-31", "2028-02-27", "2028-02-29"]) {
      const starts = Array.from({ length: 48 / every }, (_, i) => new Date(Date.parse(`${day}T00:00:00Z`) + ((i * every - 24) * 60 + minute + late) * 60000));
      assert.ok(starts.filter((at) => at.toISOString().startsWith(day) && dueAttempts(at, []).some((a) => a.entry === 2)).length >= 3, `${day}, ${late} minutes late`);
    }
  }
});

test("only the flags it knows are taken", async () => {
  for (const argv of [["--attempt"], ["--daily", "--restore"], ["--force"]]) await assert.rejects(liveMain(argv, world().deps), /takes nothing/);
});

test("the recorded files are P8's two and the explored bond members' 40, as pinned", () => {
  const files = liveRecorded();
  assert.deepEqual(files.map((f) => f.source).filter((s) => s !== "fred"), ["worldbank", "french"]);
  assert.deepEqual(files.filter((f) => f.source === "fred").map((f) => f.name), P13_LIVE_SERIES.map((id) => fredFileName(id)));
  assert.ok(files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)));
});

test("the committed summary is the builder's output for the committed log", () => {
  const log = parseLog(readFileSync(path.join(ROOT, "research", "v2", "live-log.jsonl"), "utf8"));
  assert.equal(readFileSync(path.join(ROOT, "data", "signals-v2.json"), "utf8"), buildSummary(log), "run npm run v2:live-summary");
});
