// Shared fetch plumbing for the Signals v2 lab (research/v2/PROTOCOL.md section 2).
// Raw files go to the git-ignored .cache/v2/<source>/ (latest copy) and
// .cache/v2/<source>/archive/<sha256><ext> (every distinct version seen, so a
// past run can be reproduced). The committed research/v2/manifest.json records,
// for every distinct version, the source, URL, licence, SHA-256, size and
// retrieval time: a point-in-time record that holds no data. It is append-only:
// a fetch that returns the same bytes as the latest entry, from the same URL and
// under the same recorded licence terms, only updates that entry's lastSeenAt.
// New bytes append a new entry, and so do the same bytes fetched under new
// terms or from a new URL, so the newest entry for a version always carries the
// terms the code states (research/v2/PROTOCOL.md amendment A11: the recorded
// terms for every source are in the manifest).
// Section 2 kept FRED and AQR out of v2. Amendment A24 (PROTOCOL.md section
// 11) admits them on the owner's reported consent, for exactly the requests
// A30 lists: four AQR workbooks (source "aqr") and FRED's series API (source
// "fred", scripts/v2/sources/fred.ts, which alone holds the API key). Every
// other path on those hosts, and either host under another source name, is
// still refused. A URL that carries an API key is refused for every source,
// because the URL is written to the committed manifest.
// Before any request for a source P8 or P9 reads, the archive must hold the
// versions exploration read (scripts/v2/recorded.ts; A33 (h), A35 (e)).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getBuffer, ROOT } from "../macro-common.ts";
import { P8_P9_RECORDED, requireArchived, type RecordedFile } from "./recorded.ts";

export const V2_CACHE = path.join(ROOT, ".cache", "v2");
export const MANIFEST_FILE = path.join(ROOT, "research", "v2", "manifest.json");

export type ManifestEntry = {
  source: string;
  name: string;
  url: string;
  licence: string;
  sha256: string;
  bytes: number;
  retrievedAt: string;
  lastSeenAt: string;
};
export type Manifest = { about: string; entries: ManifestEntry[] };

const ABOUT =
  "Point-in-time record of every distinct raw file the Signals v2 lab fetched (research/v2/PROTOCOL.md). Hashes and metadata only; the files stay in the git-ignored .cache/v2. Append-only.";

const BLOCKED_HOSTS = [/(^|\.)stlouisfed\.org$/i, /(^|\.)aqr\.com$/i];

/** AQR's Data Library path prefix. */
export const AQR_DATA_PATH = "/-/media/AQR/Documents/Insights/Data-Sets/";

/**
 * Amendment A24 (A30): the only requests to a blocked host v2 makes, by
 * source. AQR: the four monthly workbooks A26 and A28 use. FRED: the
 * observations endpoint (the FRED fetcher also calls /fred/series for each
 * series' metadata, through its own host check).
 */
export const A24_ALLOWED: Readonly<Record<string, { host: string; paths: readonly string[] }>> = {
  aqr: {
    host: "www.aqr.com",
    paths: [
      "Betting-Against-Beta-Equity-Factors-Monthly.xlsx",
      "Quality-Minus-Junk-Factors-Monthly.xlsx",
      "The-Devil-in-HMLs-Details-Factors-Monthly.xlsx",
      "Century-of-Factor-Premia-Monthly.xlsx",
    ].map((f) => `${AQR_DATA_PATH}${f}`),
  },
  fred: { host: "api.stlouisfed.org", paths: ["/fred/series/observations"] },
};

/** Why a spec's URL may not be fetched, or null when it may (protocol section 2 and A24). */
export function refusedUrl(spec: Pick<FetchSpec, "source" | "url">): string | null {
  if (/api[_-]?key/i.test(spec.url)) return "the URL carries an API key, and URLs are written to the committed manifest";
  const u = new URL(spec.url);
  if (!BLOCKED_HOSTS.some((re) => re.test(u.hostname))) return null;
  const allow = Object.hasOwn(A24_ALLOWED, spec.source) ? A24_ALLOWED[spec.source] : undefined;
  if (allow && u.protocol === "https:" && u.hostname === allow.host && !u.port && allow.paths.includes(u.pathname)) return null;
  return `${u.hostname}${u.pathname} is not a v2 source (protocol section 2; A24 admits only its declared AQR workbooks and FRED observations)`;
}

export type FetchSpec = { source: string; name: string; url: string; licence: string };
/** recorded: the versions the archive must hold before a request (guardedFiles); the default is P8's and P9's for the lab's cache and none for any other. */
export type FetchDeps = { fetcher?: (url: string) => Promise<Buffer>; now?: () => Date; manifestFile?: string; cacheDir?: string; recorded?: readonly RecordedFile[] };

export function readManifest(file = MANIFEST_FILE): Manifest {
  if (!existsSync(file)) return { about: ABOUT, entries: [] };
  const m = JSON.parse(readFileSync(file, "utf8")) as Manifest;
  if (!Array.isArray(m.entries)) throw new Error(`${file}: no entries array`);
  return m;
}

function writeAtomic(file: string, text: string | Buffer): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** Throws unless every entry of `before` is still present, unchanged except lastSeenAt, and in place at the start of `after`. */
export function checkManifestAppendOnly(before: Manifest, after: Manifest): void {
  if (after.entries.length < before.entries.length) throw new Error("manifest: entries removed (append-only)");
  before.entries.forEach((e, i) => {
    const a = after.entries[i];
    const { lastSeenAt: _x, ...e0 } = e;
    const { lastSeenAt: _y, ...a0 } = a ?? ({} as ManifestEntry);
    if (JSON.stringify(e0) !== JSON.stringify(a0)) throw new Error(`manifest: entry ${i} (${e.source}/${e.name}) changed (append-only)`);
  });
}

export type FetchResult = {
  file: string;
  buf: Buffer;
  /** The manifest entry that now records these bytes (the newest one for this source and name). */
  entry: ManifestEntry;
  /** Whether a new manifest entry was appended: new bytes, or the same bytes under new terms or from a new URL. */
  changed: boolean;
  /** Whether the bytes differ from the last version recorded for this source and name (true on a first fetch). */
  newBytes: boolean;
};

/**
 * A33 (h) and A35 (e): the recorded files of a source that the archive must hold
 * before anything of that source is fetched into the cache. For the lab's cache,
 * P8's and P9's (worldbank, french, osap); a test's own cache holds none.
 */
export function guardedFiles(source: string, deps: Pick<FetchDeps, "cacheDir" | "recorded"> = {}): RecordedFile[] {
  const lab = path.resolve(deps.cacheDir ?? V2_CACHE) === V2_CACHE;
  return (deps.recorded ?? (lab ? P8_P9_RECORDED : [])).filter((f) => f.source === source);
}

/**
 * Fetch one file into the cache and record it in the manifest. Returns the
 * bytes, the entry that records them, and whether a new entry was appended
 * (new bytes, or the same bytes with a licence or URL that differs from the
 * last entry's: the record is append-only, so new terms are a new entry).
 * Refused before the request when the archive lacks a recorded file of the
 * source (guardedFiles).
 */
export async function fetchToCache(spec: FetchSpec, deps: FetchDeps = {}): Promise<FetchResult> {
  checkSpec(spec);
  requireArchived(guardedFiles(spec.source, deps), deps.cacheDir ?? V2_CACHE, `fetchToCache: ${spec.source}/${spec.name} is not fetched, because the archive does not hold what exploration read`);
  const buf = await (deps.fetcher ?? ((u: string) => getBuffer(u, { timeout: 180000 })))(spec.url);
  return recordInManifest(spec, buf, deps);
}

function checkSpec(spec: FetchSpec): void {
  const refused = refusedUrl(spec);
  if (refused) throw new Error(`fetchToCache: ${refused}`);
  if (!/^[\w.-]+$/.test(spec.source) || !/^[\w.-]+$/.test(spec.name)) throw new Error(`fetchToCache: bad source or name ${spec.source}/${spec.name}`);
}

/**
 * The second half of fetchToCache, for bytes already held (no request): the
 * archive copy, the latest copy and the manifest entry, appended when the
 * bytes, licence or URL differ from the last entry's. A24's report path uses
 * it to record new licence terms from a pinned archive copy (amendment A11).
 */
export function recordInManifest(spec: FetchSpec, buf: Buffer, deps: Omit<FetchDeps, "fetcher"> = {}): FetchResult {
  checkSpec(spec);
  const cacheDir = deps.cacheDir ?? V2_CACHE;
  const manifestFile = deps.manifestFile ?? MANIFEST_FILE;
  const now = (deps.now ?? (() => new Date()))().toISOString();
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const file = path.join(cacheDir, spec.source, spec.name);
  const ext = path.extname(spec.name);
  const archive = path.join(cacheDir, spec.source, "archive", `${sha256}${ext}`);
  if (!existsSync(archive)) writeAtomic(archive, buf);
  writeAtomic(file, buf);

  const before = readManifest(manifestFile);
  const after: Manifest = { about: before.about || ABOUT, entries: before.entries.map((e) => ({ ...e })) };
  let last = -1;
  for (let i = after.entries.length - 1; i >= 0; i--) {
    if (after.entries[i].source === spec.source && after.entries[i].name === spec.name) {
      last = i;
      break;
    }
  }
  const prior = last < 0 ? null : after.entries[last];
  const newBytes = !prior || prior.sha256 !== sha256;
  const changed = newBytes || prior.licence !== spec.licence || prior.url !== spec.url;
  let entry: ManifestEntry;
  if (changed) {
    entry = { source: spec.source, name: spec.name, url: spec.url, licence: spec.licence, sha256, bytes: buf.length, retrievedAt: now, lastSeenAt: now };
    after.entries.push(entry);
  } else {
    after.entries[last].lastSeenAt = now;
    entry = after.entries[last];
  }
  checkManifestAppendOnly(before, after);
  writeAtomic(manifestFile, `${JSON.stringify(after, null, 1)}\n`);
  return { file, buf, entry, changed, newBytes };
}

/** A fetch result for a log line: "new version", "same bytes, new terms or URL recorded" or "unchanged". */
export function fetchNote(r: Pick<FetchResult, "changed" | "newBytes">): string {
  if (r.newBytes) return "new version";
  return r.changed ? "same bytes, new terms or URL recorded" : "unchanged";
}

/** The cached copy of a source's file, or null when it was never fetched. */
export function cached(source: string, name: string, cacheDir = V2_CACHE): Buffer | null {
  const file = path.join(cacheDir, source, name);
  return existsSync(file) ? readFileSync(file) : null;
}

/**
 * A source file's archived copy with the given SHA-256 (A25, R4: grid 3, any
 * re-scoring and Stage 3 read pinned bytes, not the latest copy). Re-hashes
 * the bytes; throws when the copy is missing or differs.
 */
export function loadArchived(source: string, name: string, sha256: string, cacheDir = V2_CACHE): Buffer {
  if (!/^[\w.-]+$/.test(source) || !/^[\w.-]+$/.test(name)) throw new Error(`loadArchived: bad source or name ${source}/${name}`);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`loadArchived: ${source}/${name}: ${sha256} is not a SHA-256`);
  const file = path.join(cacheDir, source, "archive", `${sha256}${path.extname(name)}`);
  if (!existsSync(file)) throw new Error(`loadArchived: no archived copy of ${source}/${name} with SHA-256 ${sha256.slice(0, 12)}`);
  const buf = readFileSync(file);
  const got = createHash("sha256").update(buf).digest("hex");
  if (got !== sha256) throw new Error(`loadArchived: ${source}/${name}: the archived copy hashes to ${got.slice(0, 12)}, not ${sha256.slice(0, 12)}`);
  return buf;
}
