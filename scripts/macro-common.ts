// Shared by the macro tracker fetch scripts (fetch-macro-us.ts,
// fetch-macro-global.ts, fetch-macro-activity.ts, fetch-macro-markets.ts,
// fetch-macro-signals.ts): fetching with retries, CSV, .xlsx and legacy .xls
// reading (no dependencies: an .xlsx is a zip of XML, read with node:zlib; an
// .xls is BIFF8 records in a compound file, read directly), and
// merging a fresh pull into the previous snapshot so that a source that fails
// keeps its last good series.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { createInflateRaw, inflateRawSync } from "node:zlib";
import { layoutJson } from "./nav-common.ts";
import { withSince } from "../lib/data-status.ts";
import type { SeriesPoint, SeriesSnapshot, StoredSeries } from "../lib/macro-series.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Since Dec 21, 2026 Yahoo Finance has answered UA with HTTP 429 (Too Many
// Requests) on every call, from GitHub's runners and elsewhere, while it still
// serves a plain "compatible" string like the miner fetchers'. Yahoo's hosts
// get that string; every other source keeps UA.
export const YAHOO_UA = "Mozilla/5.0 (compatible; Personal-Website/1.0)";

/** The user-agent string to send to a URL: YAHOO_UA for Yahoo's hosts, UA for the rest. */
export function userAgentFor(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return UA;
  }
  return host === "yahoo.com" || host.endsWith(".yahoo.com") ? YAHOO_UA : UA;
}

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
        // Node's fetch otherwise sends "accept-language: *", which the OECD's SDMX API answers with HTTP 500.
        headers: { "user-agent": userAgentFor(url), accept, "accept-language": "en", ...(init?.headers ?? {}) },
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

type ZipEntry = { name: string; method: number; data: Buffer };

/** A zip archive's entries, still compressed. Stored and deflated entries only. */
function zipEntries(buf: Buffer): ZipEntry[] {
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
  const out: ZipEntry[] = [];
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
    out.push({ name, method, data: buf.subarray(start, start + size) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Every file in a zip archive, by name. Stored and deflated entries only (all .xlsx files use these). */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const e of zipEntries(buf)) {
    if (e.method === 0) out.set(e.name, e.data);
    else if (e.method === 8) out.set(e.name, inflateRawSync(e.data));
  }
  return out;
}

/** A zip archive's files by name, each inflated only when asked for (so a part that is never asked for is never decompressed). Stored and deflated entries only. */
function zipReader(buf: Buffer): (name: string) => Buffer | undefined {
  const entries = new Map(zipEntries(buf).map((e) => [e.name, e] as const));
  return (name) => {
    const e = entries.get(name);
    if (!e) return undefined;
    if (e.method === 0) return e.data;
    if (e.method === 8) return inflateRawSync(e.data);
    return undefined;
  };
}

/** One zip entry's bytes in chunks, inflated as they are read, for entries too large to hold at once. */
async function* zipEntryChunks(e: ZipEntry): AsyncGenerator<Buffer> {
  if (e.method === 0) {
    for (let i = 0; i < e.data.length; i += 1 << 20) yield e.data.subarray(i, i + (1 << 20));
    return;
  }
  if (e.method !== 8) throw new Error(`${e.name}: unsupported zip method ${e.method}`);
  for await (const chunk of Readable.from([e.data]).pipe(createInflateRaw({ chunkSize: 1 << 20 }))) yield chunk as Buffer;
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

/** A workbook's sheet names, in order, from xl/workbook.xml only: no worksheet part is decoded. */
/** Whether a workbook uses the 1904 date system (workbookPr date1904), in which a date's serial counts from 1904-01-01. */
export function xlsxDate1904(buf: Buffer): boolean {
  const xml = zipReader(buf)("xl/workbook.xml")?.toString("utf8") ?? "";
  const pr = /<workbookPr\b[^>]*>/.exec(xml)?.[0] ?? "";
  return /\bdate1904="(1|true)"/.test(pr);
}

export function xlsxSheetNames(buf: Buffer): string[] {
  const xml = zipReader(buf)("xl/workbook.xml")?.toString("utf8") ?? "";
  return [...xml.matchAll(/<sheet\b[^>]*>/g)].map((m) => decodeXml(/name="([^"]+)"/.exec(m[0])?.[1] ?? ""));
}

/**
 * Each sheet of a workbook as rows of cells (numbers stay numbers; dates are
 * Excel serial numbers). With opts.sheets, only those sheets are decoded (the
 * others' worksheet parts are never read); a named sheet the workbook lacks is
 * left out of the result.
 */
export function readXlsx(buf: Buffer, opts: { sheets?: readonly string[] } = {}): Map<string, Cell[][]> {
  const file = zipReader(buf);
  const text = (name: string) => file(name)?.toString("utf8") ?? "";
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
    if (opts.sheets && !opts.sheets.includes(name)) continue;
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

// ---------------------------------------------------------------------------
// .xls (BIFF8 in a compound file), for sources that still publish the old format
// ---------------------------------------------------------------------------

const END_OF_CHAIN = 0xfffffffe;

/** The named stream of an OLE compound file ("Workbook" in an .xls). */
function compoundStream(buf: Buffer, wanted: string[]): Buffer {
  if (buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) throw new Error("not an .xls (compound file) workbook");
  const sectorSize = 1 << buf.readUInt16LE(0x1e);
  const miniSize = 1 << buf.readUInt16LE(0x20);
  const cutoff = buf.readUInt32LE(0x38);
  const at = (n: number) => (n + 1) * sectorSize;
  // The FAT's own sectors: 109 listed in the header, the rest in a DIFAT chain.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = buf.readUInt32LE(0x4c + i * 4);
    if (n < END_OF_CHAIN - 3) fatSectors.push(n);
  }
  for (let d = buf.readUInt32LE(0x44), guard = 0; d < END_OF_CHAIN - 3 && guard < 1e5; guard++) {
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) {
      const n = buf.readUInt32LE(at(d) + i * 4);
      if (n < END_OF_CHAIN - 3) fatSectors.push(n);
    }
    d = buf.readUInt32LE(at(d) + per * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) for (let i = 0; i < sectorSize / 4; i++) fat.push(buf.readUInt32LE(at(s) + i * 4));
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let n = start; n < END_OF_CHAIN - 3 && out.length <= table.length; n = table[n]) out.push(n);
    return out;
  };
  const read = (start: number) => Buffer.concat(chain(start, fat).map((n) => buf.subarray(at(n), at(n) + sectorSize)));
  const dir = read(buf.readUInt32LE(0x30));
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const len = dir.readUInt16LE(p + 0x40);
    entries.push({
      name: dir.subarray(p, p + Math.max(0, len - 2)).toString("utf16le"),
      type: dir[p + 0x42],
      start: dir.readUInt32LE(p + 0x74),
      size: dir.readUInt32LE(p + 0x78),
    });
  }
  const entry = entries.find((e) => e.type === 2 && wanted.includes(e.name));
  if (!entry) throw new Error(`.xls has no ${wanted.join("/")} stream`);
  if (entry.size >= cutoff) return read(entry.start).subarray(0, entry.size);
  // Small streams live in the mini stream, addressed through the mini FAT.
  const root = entries.find((e) => e.type === 5)!;
  const mini = read(root.start);
  const miniFat: number[] = [];
  const mf = read(buf.readUInt32LE(0x3c));
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readUInt32LE(i));
  return Buffer.concat(chain(entry.start, miniFat).map((n) => mini.subarray(n * miniSize, (n + 1) * miniSize))).subarray(0, entry.size);
}

function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = rk >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return rk & 1 ? v / 100 : v;
}

/** An XLUnicodeString inside one record: u16 count, flags byte, then 8- or 16-bit characters. */
function recordString(data: Buffer, p: number, countBytes: 1 | 2): string {
  const cch = countBytes === 2 ? data.readUInt16LE(p) : data[p];
  const flags = data[p + countBytes];
  const start = p + countBytes + 1;
  return flags & 1 ? data.subarray(start, start + cch * 2).toString("utf16le") : data.subarray(start, start + cch).toString("latin1");
}

/** The shared string table, which may run across CONTINUE records. */
function sharedStrings(parts: Buffer[]): string[] {
  const data = Buffer.concat(parts);
  const bounds = new Set<number>();
  for (let i = 0, off = 0; i < parts.length - 1; i++) bounds.add((off += parts[i].length));
  const out: string[] = [];
  const unique = data.readUInt32LE(4);
  let p = 8;
  for (let n = 0; n < unique && p < data.length; n++) {
    const cch = data.readUInt16LE(p);
    let flags = data[p + 2];
    p += 3;
    const runs = flags & 8 ? data.readUInt16LE(p) : 0;
    if (flags & 8) p += 2;
    const ext = flags & 4 ? data.readUInt32LE(p) : 0;
    if (flags & 4) p += 4;
    let s = "";
    for (let c = 0; c < cch; c++) {
      // Characters that spill into a CONTINUE record restate the width flag first.
      if (bounds.has(p)) flags = data[p++];
      if (flags & 1) {
        s += String.fromCharCode(data.readUInt16LE(p));
        p += 2;
      } else s += String.fromCharCode(data[p++]);
    }
    p += runs * 4 + ext;
    out.push(s);
  }
  return out;
}

/** Each sheet of an .xls workbook as rows of cells, like readXlsx (numbers stay numbers; no formats). */
export function readXls(buf: Buffer): Map<string, Cell[][]> {
  const wb = compoundStream(buf, ["Workbook", "Book"]);
  const records = (from: number, onRecord: (type: number, data: Buffer) => boolean | void) => {
    for (let p = from; p + 4 <= wb.length; ) {
      const type = wb.readUInt16LE(p);
      const len = wb.readUInt16LE(p + 2);
      const data = wb.subarray(p + 4, p + 4 + len);
      p += 4 + len;
      if (onRecord(type, data) === false) break;
    }
  };
  const sheetsAt: { name: string; pos: number }[] = [];
  let sstParts: Buffer[] | null = null;
  let sst: string[] = [];
  records(0, (type, data) => {
    // CONTINUE records directly after the SST belong to it.
    if (sstParts && type === 0x003c) {
      sstParts.push(data);
      return;
    }
    if (sstParts) {
      sst = sharedStrings(sstParts);
      sstParts = null;
    }
    if (type === 0x0085 && data[5] === 0) sheetsAt.push({ pos: data.readUInt32LE(0), name: recordString(data, 6, 1) });
    else if (type === 0x00fc) sstParts = [data];
    else if (type === 0x000a) return false;
  });
  if (sstParts) sst = sharedStrings(sstParts);
  const sheets = new Map<string, Cell[][]>();
  for (const { name, pos } of sheetsAt) {
    const rows: Cell[][] = [];
    const put = (r: number, c: number, v: Cell) => {
      (rows[r] ??= [])[c] = v;
    };
    let pendingFormula: [number, number] | null = null;
    records(pos, (type, data) => {
      switch (type) {
        case 0x0203:
          put(data.readUInt16LE(0), data.readUInt16LE(2), data.readDoubleLE(6));
          break;
        case 0x027e:
          put(data.readUInt16LE(0), data.readUInt16LE(2), rkValue(data.readUInt32LE(6)));
          break;
        case 0x00bd: {
          const row = data.readUInt16LE(0);
          const first = data.readUInt16LE(2);
          for (let i = 0; 4 + i * 6 + 6 <= data.length - 2; i++) put(row, first + i, rkValue(data.readUInt32LE(4 + i * 6 + 2)));
          break;
        }
        case 0x00fd:
          put(data.readUInt16LE(0), data.readUInt16LE(2), sst[data.readUInt32LE(6)] ?? null);
          break;
        case 0x0204:
          put(data.readUInt16LE(0), data.readUInt16LE(2), recordString(data, 6, 2));
          break;
        case 0x0006: {
          const row = data.readUInt16LE(0);
          const col = data.readUInt16LE(2);
          if (data.readUInt16LE(12) !== 0xffff) put(row, col, data.readDoubleLE(6));
          else if (data[6] === 0) pendingFormula = [row, col];
          break;
        }
        case 0x0207:
          if (pendingFormula) put(pendingFormula[0], pendingFormula[1], recordString(data, 0, 2));
          pendingFormula = null;
          break;
        case 0x000a:
          return false;
      }
    });
    sheets.set(name, Array.from(rows, (row) => Array.from(row ?? [], (c) => c ?? null)));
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
// Federal Reserve Board release data
// ---------------------------------------------------------------------------

// The Board is retiring its Data Download Program (preformatted packages end on
// March 31, 2027; the pages go on July 1, 2027). Each release keeps a
// full-history XML file on its landing page, with the same series codes, which
// is what is read here. Keyless; FRED's API, the Board's suggested
// replacement, needs one.

export const FED_BOARD = "https://www.federalreserve.gov/";

/** Each release's landing page and its XML file, relative to FED_BOARD. */
export const FED_RELEASES: Record<string, { page: string; xml: string }> = {
  G17: { page: "releases/g17/", xml: "releases/g17/data/FRB_g17_xml.zip" },
  G19: { page: "releases/g19/", xml: "releases/g19/data/FRB_g19_xml.zip" },
  CHGDEL: { page: "releases/chargeoff/", xml: "releases/chargeoff/data/FRB_CHGDEL_xml.zip" },
  H41: { page: "releases/h41/", xml: "releases/h41/data/FRB_h41_xml.zip" },
  H6: { page: "releases/h6/", xml: "releases/h6/data/FRB_h6_xml.zip" },
  H8: { page: "releases/h8/", xml: "releases/h8/data/FRB_h8_xml.zip" },
  H10: { page: "releases/h10/", xml: "releases/h10/data/FRB_h10_xml.zip" },
  H15: { page: "releases/h15/", xml: "releases/h15/data/FRB_h15_xml.zip" },
  Z1: { page: "releases/z1/", xml: "releases/z1/data/FRB_Z1_xml.zip" },
  SLOOS: { page: "data/sloos.htm", xml: "releases/sloos/data/FRB_SLOOS_xml.zip" },
};

/** A release's landing page, for source lines. */
export function fedReleasePage(rel: string): string {
  const r = FED_RELEASES[rel];
  if (!r) throw new Error(`unknown Fed release ${rel}`);
  return FED_BOARD + r.page;
}

export type FedObs = { freq: string; unitMult: number; obs: [string, number][] };

function xmlAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

/**
 * Pull the named series out of a release's SDMX XML, read in chunks so that
 * files larger than a string can hold (Z.1's is over 600 MB) never sit in
 * memory whole. Observations come back as published: dated by period end,
 * unscaled, with "ND" (no data) and blank values dropped.
 */
export async function fedXmlSeries(chunks: AsyncIterable<Buffer>, codes: string[]): Promise<Map<string, FedObs>> {
  const wanted = new Set(codes);
  const out = new Map<string, FedObs>();
  let text = "";
  let current: FedObs | null = null;
  for await (const chunk of chunks) {
    // latin1 never splits a character across chunks; everything read here is ASCII.
    text += chunk.toString("latin1");
    let pos = 0;
    for (;;) {
      if (current) {
        const end = text.indexOf("</kf:Series>", pos);
        // Without the closing tag yet, read up to the last complete observation and keep the rest.
        const lastObs = text.lastIndexOf("/>");
        const stop = end >= 0 ? end : lastObs >= 0 ? lastObs + 2 : pos;
        if (stop > pos) {
          for (const m of text.slice(pos, stop).matchAll(/<frb:Obs ([^>]*?)\/>/g)) {
            const a = xmlAttrs(m[1]);
            const v = Number(a.OBS_VALUE);
            if (a.OBS_STATUS === "ND" || a.OBS_VALUE === undefined || a.OBS_VALUE === "" || !Number.isFinite(v) || !a.TIME_PERIOD) continue;
            current.obs.push([a.TIME_PERIOD, v]);
          }
          pos = stop;
        }
        if (end < 0) break;
        current = null;
        pos = end + "</kf:Series>".length;
        if (out.size === wanted.size) break;
      }
      const open = text.indexOf("<kf:Series ", pos);
      if (open < 0) {
        pos = Math.max(pos, text.length - 16);
        break;
      }
      const close = text.indexOf(">", open);
      if (close < 0) {
        pos = open;
        break;
      }
      const a = xmlAttrs(text.slice(open, close));
      pos = close + 1;
      if (a.SERIES_NAME && wanted.has(a.SERIES_NAME) && !text.slice(open, close).endsWith("/")) {
        current = { freq: a.FREQ ?? "", unitMult: Number(a.UNIT_MULT ?? 1) || 1, obs: [] };
        out.set(a.SERIES_NAME, current);
      }
    }
    text = text.slice(pos);
    if (!current && out.size === wanted.size) break;
  }
  return out;
}

/** "YYYY-MM-DD" at period end → the stored period: monthly "YYYY-MM", quarterly "YYYY-Qn", otherwise the date. */
export function fedPeriod(date: string, freq: string): string {
  if (freq === "129") return date.slice(0, 7);
  if (freq === "162") return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
  return date;
}

const fedZips = new Map<string, Promise<Buffer>>();

/**
 * Series from a Board release's XML file, by series code, with the same
 * contract the DDP packages had: values in billions when `units` is
 * "billions" (the release's unit multiplier applied), as published when
 * "raw"; periods from `from` (YYYY-MM-DD) on.
 */
export async function fedRelease(
  rel: string,
  codes: string[],
  { from = "2000-01-01", units = "billions" }: { from?: string; units?: "billions" | "raw" } = {},
): Promise<Map<string, SeriesPoint[]>> {
  const r = FED_RELEASES[rel];
  if (!r) throw new Error(`unknown Fed release ${rel}`);
  const url = FED_BOARD + r.xml;
  if (!fedZips.has(url)) fedZips.set(url, getBuffer(url, { timeout: 300000 }));
  let zip: Buffer;
  try {
    zip = await fedZips.get(url)!;
  } catch (err) {
    fedZips.delete(url);
    throw err;
  }
  const entry = zipEntries(zip).find((e) => /_data\.xml$/i.test(e.name));
  if (!entry) throw new Error(`${rel} XML zip has no data file`);
  const found = await fedXmlSeries(zipEntryChunks(entry), codes);
  const out = new Map<string, SeriesPoint[]>();
  for (const code of codes) {
    const s = found.get(code);
    if (!s || !s.obs.length) throw new Error(`${rel} XML lacks ${code}`);
    const mult = units === "billions" ? s.unitMult / 1e9 : 1;
    out.set(
      code,
      s.obs.filter(([d]) => d >= from).map(([d, v]) => [fedPeriod(d, s.freq), v * mult] as SeriesPoint),
    );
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
 * stored copy; `retrievedAt` moves only when the numbers did. Each failure
 * keeps the `since` of an unbroken run of failures, for scripts/check-data.ts.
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
  const recorded = withSince(failed, prev?.failures, now);
  const changed =
    !prev ||
    JSON.stringify(Object.entries(prev.series).map(([k, s]) => [k, s.points, s.detail])) !==
      JSON.stringify(Object.entries(series).map(([k, s]) => [k, s.points, s.detail])) ||
    JSON.stringify(prev.failures ?? []) !== JSON.stringify(recorded);
  return {
    snapshot: {
      generatedAt: changed ? now : prev!.generatedAt,
      series,
      ...(recorded.length ? { failures: recorded } : {}),
    },
    refreshed,
    changed,
  };
}

/**
 * One series from several fetches of it: points by date, a later list
 * overriding an earlier one on the same date. Used to lay a refreshed recent
 * window over the stored history it does not re-fetch.
 */
export function splicePoints(...lists: SeriesPoint[][]): SeriesPoint[] {
  const byDate = new Map<string, number>();
  for (const list of lists) for (const [date, value] of list) byDate.set(date, value);
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

export type HistoryWindow = { start: number; end: number; codes: string[] };

/**
 * Requests for a source that serves at most `span` years per request and
 * `perQuery` series at a time (the BLS API): the last `span` years of every
 * series, which picks up revisions, plus each series' history from `since` up
 * to where its stored copy begins. Once the history is stored, only the recent
 * window is fetched.
 */
export function historyPlan(
  series: { code: string; since: number }[],
  storedFrom: Map<string, number | null>,
  end: number,
  span: number,
  perQuery: number,
): HistoryWindow[] {
  const recentStart = end - span + 1;
  const need = series.map((s) => {
    const stored = storedFrom.get(s.code) ?? null;
    const to = Math.min(stored == null ? recentStart - 1 : stored - 1, recentStart - 1);
    return { code: s.code, from: s.since, to };
  });
  const windows: HistoryWindow[] = [];
  const batch = (start: number, stop: number, codes: string[]) => {
    for (let i = 0; i < codes.length; i += perQuery) windows.push({ start, end: stop, codes: codes.slice(i, i + perQuery) });
  };
  const old = need.filter((n) => n.from <= n.to);
  if (old.length) {
    const first = Math.min(...old.map((n) => n.from));
    for (let y = first; y < recentStart; y += span) {
      const stop = Math.min(y + span - 1, recentStart - 1);
      batch(y, stop, old.filter((n) => n.from <= stop && n.to >= y).map((n) => n.code));
    }
  }
  batch(recentStart, end, series.map((s) => s.code));
  return windows.filter((w) => w.codes.length);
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
