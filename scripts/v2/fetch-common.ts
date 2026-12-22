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
// No v2 series is fetched from FRED (its terms forbid storing or caching FRED
// content) or from AQR (its terms forbid publishing information from its site
// without written consent).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getBuffer, ROOT } from "../macro-common.ts";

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

export type FetchSpec = { source: string; name: string; url: string; licence: string };
export type FetchDeps = { fetcher?: (url: string) => Promise<Buffer>; now?: () => Date; manifestFile?: string; cacheDir?: string };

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
 * Fetch one file into the cache and record it in the manifest. Returns the
 * bytes, the entry that records them, and whether a new entry was appended
 * (new bytes, or the same bytes with a licence or URL that differs from the
 * last entry's: the record is append-only, so new terms are a new entry).
 */
export async function fetchToCache(spec: FetchSpec, deps: FetchDeps = {}): Promise<FetchResult> {
  const host = new URL(spec.url).hostname;
  if (BLOCKED_HOSTS.some((re) => re.test(host))) throw new Error(`fetchToCache: ${host} is not a v2 source (protocol section 2: no FRED, no AQR)`);
  if (!/^[\w.-]+$/.test(spec.source) || !/^[\w.-]+$/.test(spec.name)) throw new Error(`fetchToCache: bad source or name ${spec.source}/${spec.name}`);
  const cacheDir = deps.cacheDir ?? V2_CACHE;
  const manifestFile = deps.manifestFile ?? MANIFEST_FILE;
  const now = (deps.now ?? (() => new Date()))().toISOString();
  const buf = await (deps.fetcher ?? ((u: string) => getBuffer(u, { timeout: 180000 })))(spec.url);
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
