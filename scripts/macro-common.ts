// Shared by the macro tracker fetch scripts (fetch-macro-us.ts,
// fetch-macro-global.ts): fetching with retries, CSV and .xlsx reading
// (no dependencies: the workbook is a zip of XML, read with node:zlib), and
// merging a fresh pull into the previous snapshot so that a source that fails
// keeps its last good series.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { layoutJson } from "./nav-common.ts";
import type { SeriesPoint, SeriesSnapshot, StoredSeries } from "../lib/macro-series.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type GetOpts = { timeout?: number; tries?: number; init?: RequestInit; accept?: string };

async function request(url: string, { timeout = 90000, tries = 3, init, accept = "*/*" }: GetOpts): Promise<Response> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        redirect: "follow",
        signal: AbortSignal.timeout(timeout),
        headers: { "user-agent": UA, accept, ...(init?.headers ?? {}) },
      });
      if (res.ok) return res;
      const body = await res.text();
      last = `${res.status} ${new URL(url).host}${new URL(url).pathname}: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
      if (res.status !== 429 && res.status < 500) break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (i < tries - 1) await sleep(1500 * (i + 1));
  }
  throw new Error(last);
}

export async function getText(url: string, opts: GetOpts = {}): Promise<string> {
  return (await request(url, opts)).text();
}

export async function getBuffer(url: string, opts: GetOpts = {}): Promise<Buffer> {
  return Buffer.from(await (await request(url, opts)).arrayBuffer());
}

/** CSV rows as arrays of strings (quoted fields may hold commas and newlines). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

/** CSV rows as records keyed by the header row. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows = parseCsvRows(text);
  const header = rows[0] ?? [];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((key, i) => [key, r[i] ?? ""])));
}

// ---------------------------------------------------------------------------
// .xlsx
// ---------------------------------------------------------------------------

/** Every file in a zip archive, by name. Stored and deflated entries only (all .xlsx files use these). */
export function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export type Cell = string | number | null;

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? "") n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Each sheet of a workbook as rows of cells (numbers stay numbers; dates are Excel serial numbers). */
export function readXlsx(buf: Buffer): Map<string, Cell[][]> {
  const files = unzip(buf);
  const text = (name: string) => files.get(name)?.toString("utf8") ?? "";
  const shared: string[] = [];
  for (const si of text("xl/sharedStrings.xml").match(/<si>[\s\S]*?<\/si>/g) ?? []) {
    shared.push(decodeXml([...si.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join("")));
  }
  const rels = new Map<string, string>();
  for (const m of text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1];
    const target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) rels.set(id, target.replace(/^\/?xl\//, ""));
  }
  const sheets = new Map<string, Cell[][]>();
  for (const m of text("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)) {
    const name = decodeXml(/name="([^"]+)"/.exec(m[0])?.[1] ?? "");
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1] ?? "";
    const xml = text(`xl/${rels.get(rid) ?? ""}`);
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number(/\br="(\d+)"/.exec(rm[0])?.[1] ?? rows.length + 1) - 1;
      const cells: Cell[] = [];
      for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1];
        const body = cm[2] ?? "";
        const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1] ?? "";
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value: Cell = null;
        if (type === "s" && raw != null) value = shared[Number(raw)] ?? null;
        else if (type === "inlineStr") value = decodeXml([...body.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((x) => x[1]).join(""));
        else if (type === "str" && raw != null) value = decodeXml(raw);
        else if (raw != null && raw !== "") value = Number.isFinite(Number(raw)) ? Number(raw) : decodeXml(raw);
        cells[colIndex(ref)] = value;
      }
      rows[r] = Array.from(cells, (c) => c ?? null);
    }
    sheets.set(name, Array.from(rows, (row) => row ?? []));
  }
  return sheets;
}

/** Excel date serial (1900 system) → "YYYY-MM". */
export function excelMonth(serial: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "2026Q3" → "2026-Q3", "2026M10" → "2026-10"; other dates pass through. */
export function normalizePeriod(period: string): string {
  const q = /^(\d{4})Q([1-4])$/.exec(period);
  if (q) return `${q[1]}-Q${q[2]}`;
  const m = /^(\d{4})M(\d{2})$/.exec(period);
  if (m) return `${m[1]}-${m[2]}`;
  return period;
}

// ---------------------------------------------------------------------------
// Federal Reserve Data Download Program
// ---------------------------------------------------------------------------

export const FED_DDP = "https://www.federalreserve.gov/datadownload/";

/**
 * Series of a DDP CSV package, by series code. With `units: "billions"` the
 * package's multiplier row is applied and values come back in billions; with
 * `"raw"` (rates, indexes, percentages) they come back as published.
 */
export async function ddpPackage(
  rel: string,
  hash: string,
  codes: string[],
  { from = "01/01/2000", units = "billions" }: { from?: string; units?: "billions" | "raw" } = {},
): Promise<Map<string, SeriesPoint[]>> {
  const url = `${FED_DDP}Output.aspx?rel=${rel}&series=${hash}&lastobs=&from=${from}&to=12/31/2099&filetype=csv&label=include&layout=seriescolumn&type=package`;
  // The service answers 200 with an empty body when a request is too large (the
  // 224-series H.4.1 package over more than about ten years, which is why it is
  // not used) and, now and then, under load: retry.
  let rows: string[][] = [];
  let header = -1;
  for (let attempt = 0; attempt < 4 && header < 0; attempt++) {
    if (attempt) await sleep(5000 * attempt);
    rows = parseCsvRows(await getText(url, { timeout: 120000 }));
    header = rows.findIndex((r) => r[0] === "Time Period");
  }
  const multRow = rows.find((r) => /^Multiplier/.test(r[0]));
  if (header < 0) throw new Error(`${rel} package has no data header (${rows.length} rows: ${JSON.stringify(rows.slice(0, 2)).slice(0, 200)})`);
  const out = new Map<string, SeriesPoint[]>();
  for (const code of codes) {
    const col = rows[header].indexOf(code);
    if (col < 0) throw new Error(`${rel} package lacks ${code}`);
    const mult = units === "billions" ? (Number(multRow?.[col] ?? 1) || 1) / 1e9 : 1;
    const points: SeriesPoint[] = [];
    for (const row of rows.slice(header + 1)) {
      const raw = row[col]?.trim();
      const value = Number(raw);
      if (!raw || raw === "ND" || !Number.isFinite(value)) continue;
      points.push([normalizePeriod(row[0]), value * mult]);
    }
    out.set(code, points);
  }
  return out;
}

/** Monthly mean (or last value) of dated observations: "YYYY-MM-DD" → "YYYY-MM". */
export function monthlyFrom(points: SeriesPoint[], how: "mean" | "last" = "mean"): SeriesPoint[] {
  const groups = new Map<string, number[]>();
  for (const [date, value] of [...points].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!Number.isFinite(value)) continue;
    const month = date.slice(0, 7);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month)!.push(value);
  }
  return [...groups.entries()].map(([month, xs]) => [
    month,
    how === "last" ? xs[xs.length - 1] : xs.reduce((a, b) => a + b, 0) / xs.length,
  ]);
}

// ---------------------------------------------------------------------------
// Snapshot merge and write
// ---------------------------------------------------------------------------

export type Fresh = Omit<StoredSeries, "retrievedAt">;

export function readSnapshot(file: string): SeriesSnapshot | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SeriesSnapshot;
  } catch {
    return null;
  }
}

export function cleanPoints(points: SeriesPoint[], digits = 4): SeriesPoint[] {
  const map = new Map<string, number>();
  for (const [date, value] of points) {
    if (Number.isFinite(value)) map.set(date, Number(value.toFixed(digits)));
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

const lastDate = (points: SeriesPoint[]) => (points.length ? points[points.length - 1][0] : "");

/**
 * Fold the series fetched this run into the previous snapshot. A series that
 * failed, came back much shorter, or ends before the stored one keeps its
 * stored copy; `retrievedAt` moves only when the numbers did.
 */
export function mergeSnapshot(
  prev: SeriesSnapshot | null,
  fresh: Map<string, Fresh>,
  expected: string[],
  failures: Map<string, string>,
  now = new Date().toISOString(),
): { snapshot: SeriesSnapshot; refreshed: number; changed: boolean } {
  const series: Record<string, StoredSeries> = {};
  const failed: { id: string; message: string }[] = [];
  let refreshed = 0;
  for (const id of expected) {
    const old = prev?.series[id];
    const got = fresh.get(id);
    if (!got || !got.points.length) {
      if (old) series[id] = old;
      failed.push({ id, message: failures.get(id) ?? "not returned by the source" });
      continue;
    }
    if (old && (lastDate(got.points) < lastDate(old.points) || got.points.length < old.points.length * 0.8)) {
      series[id] = old;
      failed.push({ id, message: `fetched ${got.points.length} points to ${lastDate(got.points)}; kept the stored ${old.points.length} to ${lastDate(old.points)}` });
      continue;
    }
    refreshed += 1;
    const same = old && JSON.stringify(old.points) === JSON.stringify(got.points);
    series[id] = { ...got, retrievedAt: same ? old.retrievedAt : now };
  }
  const changed =
    !prev ||
    JSON.stringify(Object.entries(prev.series).map(([k, s]) => [k, s.points, s.detail])) !==
      JSON.stringify(Object.entries(series).map(([k, s]) => [k, s.points, s.detail])) ||
    JSON.stringify(prev.failures ?? []) !== JSON.stringify(failed);
  return {
    snapshot: {
      generatedAt: changed ? now : prev!.generatedAt,
      series,
      ...(failed.length ? { failures: failed } : {}),
    },
    refreshed,
    changed,
  };
}

/** Points of each series on one line, so a daily refresh is a few-line diff. */
export function writeSnapshot(file: string, snapshot: SeriesSnapshot): void {
  writeFileSync(file, `${layoutJson(snapshot, 3)}\n`);
}

export async function settle<T>(id: string, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 300);
    console.error(`FAIL ${id}: ${message}`);
    return { ok: false, error: message };
  }
}

export function report(snapshot: SeriesSnapshot, expected: string[], refreshed: number): void {
  for (const id of expected) {
    const s = snapshot.series[id];
    const last = s?.points[s.points.length - 1];
    console.log(`${id.padEnd(22)} ${s ? `${s.points[0]?.[0]} → ${last?.[0]}  ${last?.[1]}  n=${s.points.length}` : "—"}`);
  }
  for (const f of snapshot.failures ?? []) console.log(`WARN ${f.id}: ${f.message}`);
  console.log(`Refreshed ${refreshed} of ${expected.length} series.`);
}
