// Download the regime engine's raw inputs into .cache/regime/<source>/
// (git-ignored; never committed): FRED and ALFRED (FRED_API_KEY), the Ken
// French Data Library, Goyal's predictor data, AQR's Century of Factor
// Premia, Shiller's ie_data.xls, the Bank of England's gold fix and Yahoo
// Finance bars. Each source keeps a manifest.json ({ fetchedAt, lastObs,
// sha256, ttlHours, url } plus one entry per item) and is refetched only after
// its TTL (French also when its Last-Modified header changes). A source that
// fails keeps its previous files. lib/regime/sources.ts parses everything,
// both here (to validate a download before it replaces the cached copy) and
// in loadRegimeInputs().
//
// Run: node --experimental-strip-types scripts/fetch-regime-inputs.ts [--force] [--only=fred,yahoo] [--cache=<dir>]
// Exit code 0 unless every source attempted failed.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { UA, getBuffer, getText, readXls, readXlsx, sleep } from "./macro-common.ts";
import * as S from "../lib/regime/sources.ts";
import type { MonthlySeries } from "../lib/regime/types.ts";

type Status = "fetched" | "cached" | "failed" | "skipped";
type Result = { source: S.SourceId; id: string; status: Status; firstObs: string; lastObs: string; rows: number; seconds: number; message: string };
type Got = {
  data: Buffer;
  firstObs: string;
  lastObs: string;
  rows: number;
  url: string;
  lastModified?: string;
  note?: string;
  /** Digest to record instead of the file's own (Yahoo: see yahooStableKey); an unchanged digest keeps the cached file. */
  sha256?: string;
};
type ItemSpec = {
  id: string;
  /** Download and validate; `cachedFile` is the current copy when there is one (ALFRED updates it incrementally). */
  download: (prev: S.ItemManifest | undefined, cachedFile: string | undefined) => Promise<Got>;
  /** Within the TTL: true when the source changed anyway (French: Last-Modified). */
  revalidate?: (prev: S.ItemManifest) => Promise<boolean>;
};

const args = process.argv.slice(2);
const FORCE = args.includes("--force");
const ONLY = args.find((a) => a.startsWith("--only="))?.slice(7).split(",").map((s) => s.trim()).filter(Boolean);
const CACHE = path.resolve(args.find((a) => a.startsWith("--cache="))?.slice(8) ?? S.REGIME_CACHE);
const KEY = process.env.FRED_API_KEY?.trim() ?? "";

for (const s of ONLY ?? []) if (!(S.SOURCES as readonly string[]).includes(s)) throw new Error(`--only: unknown source ${s} (sources: ${S.SOURCES.join(", ")})`);

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const redact = (s: string) => (KEY ? s.split(KEY).join("***") : s);
/** One line, key redacted; Node's bare "fetch failed" gets its cause (ENOTFOUND, a timeout, ...). */
function errorText(e: unknown): string {
  let s = e instanceof Error ? e.message : String(e);
  const cause = e instanceof Error ? (e.cause as { code?: string; message?: string } | undefined) : undefined;
  const why = cause?.code ?? cause?.message;
  if (why && !s.includes(why)) s += ` (${why})`;
  return redact(s.split("\n")[0]).slice(0, 240);
}

function writeAtomic(file: string, data: Buffer | string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

const span = (s: MonthlySeries) => {
  const x = S.seriesSpan(s);
  if (!x.first || !x.last) throw new Error("no values");
  return { firstObs: x.first, lastObs: x.last, rows: x.n };
};

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

/** GET with retries, returning the body and its Last-Modified header. */
async function getWithMeta(url: string, timeout = 120000): Promise<{ buf: Buffer; lastModified?: string }> {
  let last = "request failed";
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeout), headers: { "user-agent": UA, accept: "*/*", "accept-language": "en" } });
      if (res.ok) return { buf: Buffer.from(await res.arrayBuffer()), lastModified: res.headers.get("last-modified") ?? undefined };
      last = `${res.status} ${new URL(url).host}${new URL(url).pathname}`;
      if (res.status !== 429 && res.status < 500) break;
    } catch (error) {
      last = errorText(error);
    }
    if (i < 2) await sleep(1500 * (i + 1));
  }
  throw new Error(last);
}

async function lastModified(url: string): Promise<string | null> {
  const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": UA } });
  return res.ok ? res.headers.get("last-modified") : null;
}

/** FRED/ALFRED JSON. The key goes only to api.stlouisfed.org and never into a message, file or log. */
async function fredJson(url: string): Promise<unknown> {
  const u = new URL(url);
  if (u.host !== "api.stlouisfed.org") throw new Error(`refusing to send the FRED key to ${u.host}`);
  u.searchParams.set("api_key", KEY);
  try {
    return JSON.parse(await getText(u.toString(), { timeout: 120000 }));
  } catch (error) {
    throw new Error(errorText(error));
  }
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

function fredItems(): ItemSpec[] {
  return [...S.FRED_MONTHLY, ...S.FRED_DAILY].map((id) => ({
    id,
    download: async () => {
      const url = `${S.FRED_API}?series_id=${id}&file_type=json`;
      const obs = S.parseFredObservations(await fredJson(url));
      const valid = obs.filter((o) => Number.isFinite(o.value));
      if (valid.length < 24) throw new Error(`${id}: only ${valid.length} observations`);
      return { data: Buffer.from(JSON.stringify(S.fredToCache(id, obs))), firstObs: valid[0].date, lastObs: valid[valid.length - 1].date, rows: obs.length, url };
    },
  }));
}

function alfredItems(): ItemSpec[] {
  return S.ALFRED_IDS.map((id) => ({
    id,
    download: async (_prev, cachedFile) => {
      const cached = cachedFile && !FORCE ? S.alfredFromCache(JSON.parse(readFileSync(cachedFile, "utf8")) as S.AlfredCacheFile) : [];
      let rows: S.AlfredRow[];
      let note: string;
      if (cached.length) {
        const from = S.alfredIncrementalStart(cached);
        const fresh = await S.fetchAlfredPages((offset) => fredJson(S.alfredUrl(id, from, offset)));
        rows = S.mergeAlfred(cached, fresh, from);
        note = `incremental from ${from}: ${fresh.length} rows`;
      } else {
        rows = await S.fetchAlfredPages((offset) => fredJson(S.alfredUrl(id, S.ALFRED_REALTIME_START, offset)));
        note = "full download";
      }
      const problems = S.checkAlfred(rows);
      if (problems.length) throw new Error(`${id}: ${problems.length} bad real-time periods, e.g. ${problems[0]}`);
      const vintages = S.alfredVintages(rows);
      const latest = span(S.asOf(rows, S.RT_OPEN));
      return {
        data: Buffer.from(JSON.stringify(S.alfredToCache(id, rows))),
        firstObs: rows[0].obs,
        lastObs: latest.lastObs,
        rows: rows.length,
        url: S.alfredUrl(id, S.ALFRED_REALTIME_START, 0),
        note: `${note}; ${vintages.length} vintages ${vintages[0]}..${vintages[vintages.length - 1]}`,
      };
    },
  }));
}

function frenchItems(): ItemSpec[] {
  const check: Record<S.FrenchFileId, (buf: Buffer) => { firstObs: string; lastObs: string; rows: number }> = {
    factors: (b) => span(S.parseFrenchFactors(S.frenchZipText(b)).mkt),
    daily: (b) => {
      const d = S.parseFrenchDaily(S.frenchZipText(b));
      if (!d.dates.length) throw new Error("no daily rows");
      return { firstObs: d.dates[0], lastObs: d.dates[d.dates.length - 1], rows: d.dates.length };
    },
    ind12: (b) => span(S.parseFrenchInd12(S.frenchZipText(b)).NoDur),
    intl: (b) => span(S.parseFrenchIntl(S.frenchZipText(b, /^Ind_all\.Dat$/i))),
    devExUs: (b) => span(S.parseFrenchDevExUs(S.frenchZipText(b))),
  };
  return (Object.keys(S.FRENCH_FILES) as S.FrenchFileId[]).map((id) => {
    const url = S.FRENCH_BASE + S.FRENCH_FILES[id];
    return {
      id,
      revalidate: async (prev) => {
        const lm = await lastModified(url);
        return lm != null && lm !== prev.lastModified;
      },
      download: async () => {
        const { buf, lastModified: lm } = await getWithMeta(url);
        const vintage = id === "intl" ? null : S.frenchVintage(S.frenchZipText(buf));
        return { data: buf, ...check[id](buf), url, lastModified: lm, note: vintage ? `built from the ${vintage} database` : undefined };
      },
    };
  });
}

function goyalItems(): ItemSpec[] {
  return [
    {
      id: "monthly",
      download: async (prev) => {
        let id: string | null = null;
        let note = "";
        try {
          id = S.goyalSheetId(await getText(S.GOYAL_PAGE));
        } catch (error) {
          note = `page unreadable (${errorText(error)}); `;
        }
        if (!id && prev) {
          id = /spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(prev.url)?.[1] ?? null;
          if (id) note += "data link not found on the page; reused the previous sheet id";
        }
        if (!id) throw new Error(`${note}no "All data" spreadsheet link on ${S.GOYAL_PAGE}`);
        const url = S.goyalExportUrl(id);
        const buf = await getBuffer(url, { timeout: 120000 });
        const g = S.parseGoyal(readXlsx(buf));
        const a = span(g.corpr);
        const b = span(g.ltr);
        return { data: buf, firstObs: a.firstObs < b.firstObs ? a.firstObs : b.firstObs, lastObs: a.lastObs < b.lastObs ? a.lastObs : b.lastObs, rows: a.rows, url, note: note || `sheet ${id}` };
      },
    },
  ];
}

function aqrItems(): ItemSpec[] {
  return [
    {
      id: "monthly",
      download: async () => {
        const { buf, lastModified: lm } = await getWithMeta(S.AQR_URL);
        return { data: buf, ...span(S.parseAqr(readXlsx(buf))), url: S.AQR_URL, lastModified: lm, note: `column "${S.AQR_COLUMN}"` };
      },
    },
  ];
}

function shillerItems(): ItemSpec[] {
  return [
    {
      id: "monthly",
      download: async () => {
        const link = S.shillerLink(await getText(S.SHILLER_PAGE));
        if (!link) throw new Error(`no ie_data.xls link on ${S.SHILLER_PAGE}`);
        const { buf, lastModified: lm } = await getWithMeta(link);
        const sh = S.parseShiller(readXls(buf));
        const e = S.seriesSpan(sh.e);
        const excluded = [
          sh.excluded.p.length ? `P ${sh.excluded.p.join(", ")} excluded (partial month)` : "",
          sh.excluded.cpi.length ? `CPI ${sh.excluded.cpi.join(", ")} excluded (estimated)` : "",
        ].filter(Boolean);
        return { data: buf, ...span(sh.p), url: link, lastModified: lm, note: [`E to ${e.last}`, ...excluded, ...sh.notes].join("; ") };
      },
    },
  ];
}

function boeItems(): ItemSpec[] {
  return [
    {
      id: S.BOE_CODE,
      download: async () => {
        const text = await getText(S.BOE_URL);
        return { data: Buffer.from(text), ...span(S.parseBoe(text)), url: S.BOE_URL };
      },
    },
  ];
}

function yahooItems(): ItemSpec[] {
  const item = (ticker: string, interval: "1mo" | "1d", from: string, field: S.YahooField): ItemSpec => ({
    id: ticker,
    download: async () => {
      const fetchedAt = new Date();
      const url = S.yahooUrl(ticker, interval, from, fetchedAt.getTime());
      const parsed = S.parseYahooChart(JSON.parse(await getText(url)), interval, fetchedAt);
      const { bars, dropped, timezone, dividends, splits } = parsed;
      if (bars.length < 24) throw new Error(`${ticker}: only ${bars.length} bars`);
      const file: S.YahooCacheFile = { ticker, interval, field, timezone, bars, dividends, splits };
      const today = S.zonedDate(fetchedAt.getTime(), timezone);
      return {
        data: Buffer.from(JSON.stringify(file)),
        firstObs: interval === "1mo" ? bars[0][0].slice(0, 7) : bars[0][0],
        lastObs: interval === "1mo" ? bars[bars.length - 1][0].slice(0, 7) : bars[bars.length - 1][0],
        rows: bars.length,
        url,
        sha256: sha256(S.yahooStableKey(parsed)),
        note: `${field}${dropped ? `; dropped ${dropped} incomplete bar(s) ${interval === "1mo" ? `in ${today.slice(0, 7)}` : `dated ${today} or later`}` : ""}`,
      };
    },
  });
  return [
    ...S.YAHOO_MONTHLY.map((t) => item(t, "1mo", S.YAHOO_MONTHLY_FROM, "adjclose")),
    ...(Object.keys(S.YAHOO_DAILY) as S.YahooDailyTicker[]).map((t) => item(t, "1d", S.YAHOO_DAILY[t].from, S.YAHOO_DAILY[t].field)),
  ];
}

const SPECS: Record<S.SourceId, { items: () => ItemSpec[]; concurrency: number; pause: number; needsKey?: boolean }> = {
  fred: { items: fredItems, concurrency: 4, pause: 0, needsKey: true },
  alfred: { items: alfredItems, concurrency: 3, pause: 0, needsKey: true },
  french: { items: frenchItems, concurrency: 5, pause: 0 },
  goyal: { items: goyalItems, concurrency: 1, pause: 0 },
  aqr: { items: aqrItems, concurrency: 1, pause: 0 },
  shiller: { items: shillerItems, concurrency: 1, pause: 0 },
  boe: { items: boeItems, concurrency: 1, pause: 0 },
  yahoo: { items: yahooItems, concurrency: 2, pause: 250 },
};

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function sourceSummary(source: S.SourceId, items: Record<string, S.ItemManifest>): S.SourceManifest {
  const list = Object.entries(items).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const ttl = S.TTL_HOURS[source];
  return {
    source,
    fetchedAt: list.reduce((m, [, e]) => (e.fetchedAt > m ? e.fetchedAt : m), ""),
    lastObs: list.reduce((m, [, e]) => (e.lastObs > m ? e.lastObs : m), ""),
    sha256: sha256(list.map(([id, e]) => `${id}:${e.sha256}\n`).join("")),
    ttlHours: Number.isFinite(ttl) ? ttl : null,
    url: S.SOURCE_URL[source],
    items: Object.fromEntries(list),
  };
}

async function pool<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (next < xs.length) {
        const i = next++;
        out[i] = await fn(xs[i]);
      }
    }),
  );
  return out;
}

async function runSource(source: S.SourceId): Promise<Result[]> {
  const dir = path.join(CACHE, source);
  const manifest = S.readManifest(CACHE, source);
  const items: Record<string, S.ItemManifest> = { ...(manifest?.items ?? {}) };
  const spec = SPECS[source];
  const ttl = S.TTL_HOURS[source];

  if (spec.needsKey && !KEY) {
    return S.sourceItems(source).map((id) => {
      const prev = items[id];
      return {
        source,
        id,
        status: "skipped" as const,
        firstObs: prev?.firstObs ?? "",
        lastObs: prev?.lastObs ?? "",
        rows: prev?.rows ?? 0,
        seconds: 0,
        message: `FRED_API_KEY not set${prev ? "; kept the cached copy" : ""}; the official month will be held downstream`,
      };
    });
  }

  const results = await pool(spec.items(), spec.concurrency, async (item): Promise<Result> => {
    const t0 = performance.now();
    const prev = items[item.id];
    const file = path.join(dir, S.cacheFile(source, item.id));
    const have = prev != null && existsSync(file);
    const done = (status: Status, e: S.ItemManifest | undefined, message: string): Result => ({
      source,
      id: item.id,
      status,
      firstObs: e?.firstObs ?? "",
      lastObs: e?.lastObs ?? "",
      rows: e?.rows ?? 0,
      seconds: (performance.now() - t0) / 1000,
      message,
    });
    if (have && !FORCE && (Date.now() - Date.parse(prev.fetchedAt)) / 3.6e6 < ttl) {
      let changed = false;
      let note = "";
      if (item.revalidate) {
        try {
          changed = await item.revalidate(prev);
        } catch (error) {
          note = `Last-Modified check failed: ${errorText(error)}`;
        }
      }
      if (!changed) return done("cached", prev, note || `age ${((Date.now() - Date.parse(prev.fetchedAt)) / 3.6e6).toFixed(1)} h`);
    }
    try {
      const got = await item.download(have ? prev : undefined, have ? file : undefined);
      const sum = got.sha256 ?? sha256(got.data);
      const unchanged = have && prev.sha256 === sum;
      // A download that ends earlier than the cached copy is a truncated or broken file, unless it is the
      // very same content (then only the reading of it changed, e.g. a partial month now left out).
      if (have && !unchanged && got.lastObs < prev.lastObs) throw new Error(`download ends ${got.lastObs}, before the cached ${prev.lastObs}`);
      if (!(unchanged && got.sha256)) writeAtomic(file, got.data);
      const entry: S.ItemManifest = {
        file: S.cacheFile(source, item.id),
        fetchedAt: new Date().toISOString(),
        firstObs: got.firstObs,
        lastObs: got.lastObs,
        rows: got.rows,
        sha256: sum,
        url: got.url,
        ...(got.lastModified ? { lastModified: got.lastModified } : {}),
        ...(got.note ? { note: got.note } : {}),
      };
      items[item.id] = entry;
      return done("fetched", entry, [unchanged ? "unchanged" : "", got.note ?? ""].filter(Boolean).join("; "));
    } catch (error) {
      return done("failed", prev, `${errorText(error)}${prev ? " (kept the cached copy)" : ""}`);
    } finally {
      if (spec.pause) await sleep(spec.pause);
    }
  });
  if (Object.keys(items).length) writeAtomic(path.join(dir, "manifest.json"), `${JSON.stringify(sourceSummary(source, items), null, 2)}\n`);
  return results;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const sources = S.SOURCES.filter((s) => !ONLY || ONLY.includes(s));
  if (!KEY && sources.some((s) => SPECS[s].needsKey)) {
    console.warn("FRED_API_KEY is not set: FRED and ALFRED are skipped. Without them the official month is held (fail closed).");
  }
  console.log(`Regime inputs → ${path.relative(process.cwd(), CACHE) || CACHE}${FORCE ? " (--force)" : ""}`);
  const all = (await Promise.all(sources.map((s) => runSource(s)))).flat();

  const head = ["item", "status", "first obs", "last obs", "rows", "sec", "note"];
  const table = all.map((r) => [`${r.source}/${r.id}`, r.status, r.firstObs, r.lastObs, String(r.rows), r.seconds.toFixed(1), r.message]);
  const widths = head.map((h, j) => Math.max(h.length, ...table.slice().map((row) => (j < 6 ? row[j].length : 0))));
  const line = (row: string[]) => row.map((c, j) => (j < 6 ? (j === 4 || j === 5 ? c.padStart(widths[j]) : c.padEnd(widths[j])) : c)).join("  ");
  console.log(line(head));
  for (const row of table) console.log(line(row));

  const count = (s: Status) => all.filter((r) => r.status === s).length;
  const elapsed = (performance.now() - t0) / 1000;
  console.log(`\n${count("fetched")} fetched, ${count("cached")} cached, ${count("failed")} failed, ${count("skipped")} skipped in ${elapsed.toFixed(1)} s.`);
  const attempted = sources.filter((s) => all.some((r) => r.source === s && r.status !== "skipped"));
  const dead = attempted.filter((s) => all.filter((r) => r.source === s).every((r) => r.status === "failed"));
  for (const s of dead) console.error(`FAILED source: ${s}`);
  if (attempted.length && dead.length === attempted.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(errorText(error));
  process.exit(1);
});
