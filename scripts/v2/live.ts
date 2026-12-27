// The Signals v2 live log's runner (research/v2/PROTOCOL.md amendments A33 (i),
// A35, A37 (d), A41 and A42).
//
//   npm run v2:live              replay the log from the archive on this machine and say what is due
//   npm run v2:live -- --restore the same, first restoring the files the archive lacks from the bucket
//   npm run v2:live -- --daily   the scheduled job: make the attempts that are due, if any
//
// An attempt fetches its files, puts them in the owner's private bucket,
// downloads them again and compares them, computes the forecasts by replay, and
// appends one line to research/v2/live-log.jsonl. The job then commits and pushes
// the log, the manifest and the page's summary (.github/workflows/signals-v2-live.yml).
// With nothing due, --daily only asks the bucket for its settings.
//
// --daily ends with status 1 when an attempt wrote no line, when a request
// failed, or when a month's last day passes without a forecast, so that a
// source that keeps failing is noticed (A42 (a)). A line that was written stands.
//
// SUPABASE_URL and SUPABASE_SECRET_KEY name and open the project (raw-store.ts);
// the FRED key is read by sources/fred.ts alone.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendLine, attemptsOf, newLog, parseLog, type AttemptLine, type LogFile } from "../../lib/v2/live/log.ts";
import { deadlineMonth, dueAttempt, dueAttempts, LIVE_ENTRIES, type Attempt } from "../../lib/v2/live/rules.ts";
import { P13_LIVE_SERIES } from "../../lib/v2/live/store.ts";
import { ROOT, sleep } from "../macro-common.ts";
import { realGit, type Git } from "./explore.ts";
import { fetchToCache, loadArchived, MANIFEST_FILE, V2_CACHE, type FetchDeps, type FetchSpec } from "./fetch-common.ts";
import { liveRecorded, readWorkbook, replayLog } from "./live-replay.ts";
import { buildSummary } from "./live-summary.ts";
import { bucketProblem, each, projectUrl, rawStore, type RawStore, type StoreFetch } from "./raw-store.ts";
import { archivePath, type RecordedFile } from "./recorded.ts";
import { FRED_SOURCE, fredFileName, fredKeyedFetcher, fredLicence, fredObservationsUrl } from "./sources/fred.ts";
import { FRENCH_LICENCE, FRENCH_SOURCE, frenchUrl } from "./sources/french.ts";
import { findMonthlyWorkbookUrl, WB_LICENCE, WB_PAGE_LICENCE, WB_PAGE_URL, WB_SOURCE } from "./sources/worldbank.ts";

export const LOG_FILE = path.join(ROOT, "research", "v2", "live-log.jsonl");
export const SUMMARY_FILE = path.join(ROOT, "data", "signals-v2.json");

/** Entry 2 asks FRED for no further series once its attempt has lasted this long (A42 (c)). */
export const FRED_LIMIT_MS = 10 * 60 * 1000;
/** The longest a request to the bucket may take (A42 (b)). */
const STORE_TIMEOUT_MS = 60 * 1000;

export type LiveDeps = {
  now?: () => Date;
  cacheDir?: string;
  manifestFile?: string;
  logFile?: string;
  summaryFile?: string;
  recorded?: readonly RecordedFile[];
  env?: Readonly<Record<string, string | undefined>>;
  storeFetch?: StoreFetch;
  /** Fetches the World Bank's and French's files; the default is fetchToCache's. */
  fetcher?: FetchDeps["fetcher"];
  /** Fetches a FRED series' canonical file by its keyless URL. */
  fredFetcher?: (url: string) => Promise<Buffer>;
  git?: Git;
  pauseMs?: number;
  log?: (line: string) => void;
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

function writeAtomic(file: string, body: string | Buffer): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, body);
  renameSync(tmp, file);
}

/** The log's text; its opening lines when it does not exist yet. */
export const logText = (file: string, now: Date): string => (existsSync(file) ? readFileSync(file, "utf8") : newLog(now.toISOString()));

/** Tries f up to three times, waiting longer each time (A42 (b)). */
async function thrice<T>(pauseMs: number, f: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f();
    } catch (error) {
      if (i === 3) throw error;
      await sleep(pauseMs * 5 * i);
    }
  }
}

/** The distinct files a replay reads. */
export function neededFiles(recorded: readonly RecordedFile[], attempts: readonly AttemptLine[]): RecordedFile[] {
  const seen = new Set<string>();
  return [...recorded, ...attempts.flatMap((a) => a.files)].filter((f) => {
    const k = `${f.source}/${f.sha256}${path.extname(f.name)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The bucket's copy of a file, which must hash as recorded; null when the bucket says it has none. */
const getWhole = (store: RawStore, f: RecordedFile, pauseMs: number): Promise<Buffer | null> =>
  thrice(pauseMs, async () => {
    const b = await store.get(f);
    if (b && sha256(b) !== f.sha256) throw new Error("the bucket's copy has other bytes");
    return b;
  });

/** Puts what the archive lacks back from the bucket; every file must then hash as recorded. Returns how many it restored. */
export async function restoreFiles(store: RawStore, files: readonly RecordedFile[], cacheDir: string, pauseMs: number): Promise<number> {
  const restored = await each(files, async (f) => {
    const at = archivePath(f, cacheDir);
    const here = existsSync(at);
    if (!here) {
      const got = await getWhole(store, f, pauseMs).catch((error) => {
        throw new Error(`live: ${f.source}/${f.name}: ${text(error)}`);
      });
      if (!got) throw new Error(`live: ${f.source}/${f.name}: neither the archive nor the bucket has it`);
      writeAtomic(at, got);
    }
    loadArchived(f.source, f.name, f.sha256, cacheDir);
    return !here;
  });
  return restored.filter(Boolean).length;
}

/** Puts an attempt's files in the bucket and compares what the bucket then gives (A41 (i)). */
export async function keepFiles(store: RawStore, files: readonly RecordedFile[], cacheDir: string, pauseMs: number): Promise<void> {
  await each(files, async (f) => {
    const bytes = loadArchived(f.source, f.name, f.sha256, cacheDir);
    try {
      if (await getWhole(store, f, pauseMs)) return;
      // When the answer to an upload that arrived is lost, the next try is refused as a duplicate: what the bucket then gives decides.
      const refused = await thrice(pauseMs, () => store.put(f, bytes)).then(() => null, (error: unknown) => error);
      if (!(await getWhole(store, f, pauseMs))) throw refused ?? new Error("it is not there after the upload");
    } catch (error) {
      throw new Error(`live: ${f.source}/${f.name} is not in the bucket: ${text(error)}`);
    }
  });
}

type Fetched = { files: LogFile[]; problems: string[]; isRun: boolean; /** A request failed, or gave something that could not be read (A42 (a)). */ failed: boolean };

/** Entry 3's requests (A35 (b)): the page, the workbook it links and, once that has month t, French's file. */
async function fetchCommodity(a: Attempt, fetch1: (s: FetchSpec) => Promise<{ file: LogFile; buf: Buffer }>, pause: () => Promise<void>): Promise<Fetched> {
  const out: Fetched = { files: [], problems: [], isRun: false, failed: false };
  const t = a.formation;
  try {
    const page = await fetch1({ source: WB_SOURCE, name: `commodity-markets.live-${t}.html`, url: WB_PAGE_URL, licence: WB_PAGE_LICENCE });
    out.files.push(page.file);
    await pause();
    const wb = await fetch1({ source: WB_SOURCE, name: `CMO-Historical-Data-Monthly.live-${t}.xlsx`, url: findMonthlyWorkbookUrl(page.buf.toString("utf8")), licence: WB_LICENCE });
    out.files.push(wb.file);
    const { months } = readWorkbook(wb.buf);
    out.isRun = months.includes(t);
    if (!out.isRun) {
      out.problems.push(`the workbook ends in ${months[months.length - 1]}`);
      return out;
    }
  } catch (error) {
    out.failed = true;
    out.problems.push(text(error));
    return out;
  }
  await pause();
  try {
    out.files.push((await fetch1({ source: FRENCH_SOURCE, name: `F-F_Research_Data_Factors_CSV.live-${t}.zip`, url: frenchUrl("ff3"), licence: FRENCH_LICENCE })).file);
  } catch (error) {
    out.failed = true;
    out.problems.push(`no T-bill file: ${text(error)}`);
  }
  return out;
}

/** Entry 2's requests (A35 (c)): the 40 series at the vintage of the day, none started after FRED_LIMIT_MS. */
async function fetchBonds(a: Attempt, fetch1: (s: FetchSpec) => Promise<{ file: LogFile; buf: Buffer }>, now: () => Date): Promise<Fetched> {
  const out: Fetched = { files: [], problems: [], isRun: false, failed: false };
  const from = now().getTime();
  for (const id of P13_LIVE_SERIES) {
    if (now().getTime() - from >= FRED_LIMIT_MS) {
      out.failed = true;
      out.problems.push(`${id}: not asked for, the attempt had lasted ${FRED_LIMIT_MS / 60000} minutes`);
      continue;
    }
    try {
      out.files.push((await fetch1({ source: FRED_SOURCE, name: fredFileName(id, a.date), url: fredObservationsUrl(id, a.date), licence: fredLicence(id) })).file);
    } catch (error) {
      out.failed = true;
      out.problems.push(`${id}: ${text(error)}`);
    }
  }
  out.isRun = a.lastDay || out.files.length === P13_LIVE_SERIES.length;
  return out;
}

const describe = (a: Attempt) => `entry ${a.entry}, formation ${a.formation} (deadline: end of ${deadlineMonth({ issueLag: a.entry === 3 ? 1 : 2 }, a.formation)})`;

export async function liveMain(argv: readonly string[], deps: LiveDeps = {}): Promise<number> {
  const mode = argv.length === 0 ? "check" : argv.length === 1 && (argv[0] === "--restore" || argv[0] === "--daily") ? argv[0].slice(2) : null;
  if (!mode) throw new Error("live: it takes nothing, --restore or --daily");
  const say = deps.log ?? ((l: string) => console.log(l));
  const now = deps.now ?? (() => new Date());
  const env = deps.env ?? process.env;
  const cacheDir = deps.cacheDir ?? V2_CACHE;
  const logFile = deps.logFile ?? LOG_FILE;
  const summaryFile = deps.summaryFile ?? SUMMARY_FILE;
  const git = deps.git ?? realGit;
  const pauseMs = deps.pauseMs ?? 3000;
  const pause = async () => {
    if (pauseMs > 0) await sleep(pauseMs);
  };

  let log = logText(logFile, now());
  const attempts = attemptsOf(parseLog(log));
  const due = dueAttempts(now(), attempts);
  say(`the log has ${attempts.length} attempt${attempts.length === 1 ? "" : "s"}, ${attempts.filter((a) => a.run).length} of them runs; due now: ${due.length ? due.map(describe).join("; ") : "nothing"}`);

  const store = () => rawStore({ url: projectUrl(env.SUPABASE_URL), key: env.SUPABASE_SECRET_KEY, fetchImpl: deps.storeFetch ?? ((u, init) => fetch(u, { ...(init as RequestInit), signal: AbortSignal.timeout(STORE_TIMEOUT_MS) })) });
  const openBucket = async () => {
    const s = store();
    const problem = bucketProblem(await thrice(pauseMs, () => s.bucket()));
    if (problem) throw new Error(`live: ${problem}`);
    return s;
  };
  if (mode === "daily" && !due.length) {
    if (env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) {
      await openBucket();
      say("the bucket is there and private");
    } else say("SUPABASE_URL or SUPABASE_SECRET_KEY is not set: the first run, on or after 2027-02-01, needs both");
    return 0;
  }

  const recorded = deps.recorded ?? liveRecorded();
  const needed = neededFiles(recorded, attempts);
  const load = (f: LogFile) => loadArchived(f.source, f.name, f.sha256, cacheDir);
  if (mode === "check") {
    const missing = needed.filter((f) => !existsSync(archivePath(f, cacheDir)));
    if (missing.length) {
      say(`the archive on this machine lacks ${missing.length} of the ${needed.length} files a replay reads (--restore gets them from the bucket)`);
      return 1;
    }
  } else {
    if (mode === "daily") {
      const unset = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", ...(due.some((a) => a.entry === 2) && !deps.fredFetcher ? [["FRED", "API", "KEY"].join("_")] : [])].filter((k) => !env[k]);
      if (unset.length) throw new Error(`live: an attempt is due and ${unset.join(" and ")} ${unset.length === 1 ? "is" : "are"} not set (repository secrets, A41 (j))`);
      // A35 (g): the code that runs is committed, and so is the log it adds to.
      const changed = git(["status", "--porcelain", "--untracked-files=no"]).trim();
      if (changed) throw new Error(`live: the working tree differs from its commit, so no attempt is made:\n${changed}`);
    }
    say(`${await restoreFiles(await openBucket(), needed, cacheDir, pauseMs)} of ${needed.length} files restored from the bucket`);
  }

  let replay = replayLog(attempts, recorded, load);
  say(`the replay gives every logged run (${needed.length} files)`);
  if (mode !== "daily") return 0;

  const bucket = store();
  const commit = git(["rev-parse", "HEAD"]).trim();
  const fetchDeps: FetchDeps = { cacheDir, manifestFile: deps.manifestFile ?? MANIFEST_FILE, now };
  const fetchWith = (fetcher: FetchDeps["fetcher"]) => async (spec: FetchSpec) => {
    const r = await fetchToCache(spec, { ...fetchDeps, fetcher });
    return { file: { source: spec.source, name: spec.name, sha256: r.entry.sha256 }, buf: r.buf };
  };
  let failed = 0;
  for (const planned of due) {
    // The time again: the entry before this one may have taken long (A42 (c)).
    const a = dueAttempt(LIVE_ENTRIES[planned.entry], now(), attemptsOf(parseLog(log)));
    if (!a) {
      failed++;
      say(`no attempt for ${describe(planned)}: it is ${now().toISOString()}, too late`);
      continue;
    }
    const at = now().toISOString();
    say(`attempt: ${describe(a)}`);
    try {
      const got = a.entry === 3 ? await fetchCommodity(a, fetchWith(deps.fetcher), pause) : await fetchBonds(a, fetchWith(deps.fredFetcher ?? fredKeyedFetcher()), now);
      await keepFiles(bucket, got.files, cacheDir, pauseMs);
      const { run, problems } = replay.apply({ entry: a.entry, formation: a.formation, files: got.files, isRun: got.isRun });
      const line: Omit<AttemptLine, "prev"> = { kind: "attempt", entry: a.entry, formation: a.formation, at, commit, files: got.files, problems: [...new Set([...got.problems, ...problems])], run };
      log = appendLine(log, line);
      writeAtomic(logFile, log);
      writeAtomic(summaryFile, buildSummary(parseLog(log)));
      for (const p of line.problems) say(`  ${p}`);
      say(run ? `  the month's run: ${Object.keys(run.forecast?.p ?? {}).length} forecasts, state ${run.state}` : `  not the month's run; ${a.lastDay ? "it was the last day" : "the next attempt is tomorrow at the earliest"}`);
      const missed = a.lastDay && !run?.forecast;
      if (missed) say(`  NO FORECAST for ${a.formation}: the month is missed`);
      if (got.failed) say("  a request failed: the line stands, and the job ends as failed so that someone looks");
      if (missed || got.failed) failed++;
    } catch (error) {
      failed++;
      say(`  FAILED, no line written: ${text(error)}`);
      // The failed attempt may have reached the stores: the next one starts from the log again.
      replay = replayLog(attemptsOf(parseLog(log)), recorded, load);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  liveMain(process.argv.slice(2))
    .then((status) => {
      process.exitCode = status;
    })
    .catch((error) => {
      console.error(text(error));
      process.exitCode = 1;
    });
}
