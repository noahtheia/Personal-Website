// The private copy of the raw files Stage 3 reads, in the owner's Supabase
// project (research/v2/PROTOCOL.md section 17, amendment A37).
//
//   npm run v2:raw-store                 download each file and compare its SHA-256; writes nothing
//   npm run v2:raw-store -- --push       upload what the bucket lacks, then compare
//   npm run v2:raw-store -- --restore    put what the archive on this machine lacks back into it
//
// SUPABASE_URL names the project (https://<ref>.supabase.co). The project's
// secret key comes from SUPABASE_SECRET_KEY or, where that is not set, from the
// environment's network secret for that host, which its proxy adds to each
// request. The key is never printed.
//
// It handles bytes, names and hashes only and parses no file. The bucket must be
// private: v2 publishes derived statistics only (A25 R5). No object is ever
// overwritten or deleted, and no archived file replaced. Exit status 1 when a
// file is missing or has other bytes.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stage3Files } from "./archive-check.ts";
import { V2_CACHE } from "./fetch-common.ts";
import { archivePath, requireArchived, type RecordedFile } from "./recorded.ts";

export const BUCKET = "signals-v2-raw";
const AT_ONCE = 6;

export type StoreFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array | string }) => Promise<Response>;
export type StoreDeps = { url?: string; key?: string; fetchImpl?: StoreFetch; cacheDir?: string; files?: readonly RecordedFile[]; log?: (line: string) => void };

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export const objectPath = (f: RecordedFile): string => `${f.source}/${f.sha256}${path.extname(f.name)}`;
const label = (f: RecordedFile) => `${f.source}/${f.name}`;

/** A Supabase project's API address, without a path. */
export function projectUrl(url: string | undefined): string {
  if (!url) throw new Error("raw store: SUPABASE_URL is not set (https://<ref>.supabase.co)");
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) throw new Error("raw store: SUPABASE_URL is not a project address of the form https://<ref>.supabase.co");
  return url.replace(/\/$/, "");
}

/** The headers that carry the key; none where the environment's proxy adds it. A legacy key is a JWT and also goes in Authorization. */
export const keyHeaders = (key: string | undefined): Record<string, string> => (key ? { apikey: key, ...(key.startsWith("eyJ") ? { authorization: `Bearer ${key}` } : {}) } : {});

export type RawStore = {
  /** null when the bucket does not exist. */
  bucket: () => Promise<{ public: boolean } | null>;
  createBucket: () => Promise<void>;
  /** null when the object does not exist. */
  get: (f: RecordedFile) => Promise<Buffer | null>;
  /** Fails if the object exists. */
  put: (f: RecordedFile, bytes: Buffer) => Promise<void>;
};

export function rawStore(o: { url: string; key?: string; fetchImpl: StoreFetch }): RawStore {
  const base = `${o.url}/storage/v1`;
  const auth = keyHeaders(o.key);
  const call = (method: string, at: string, headers: Record<string, string> = {}, body?: Uint8Array | string) => o.fetchImpl(`${base}${at}`, { method, headers: { ...auth, ...headers }, ...(body === undefined ? {} : { body }) });
  /** The storage API answers a missing thing with HTTP 400 or 404 and says 404 in the body. */
  const missing = (status: number, text: string) => {
    if (status !== 400 && status !== 404) return false;
    try {
      return String((JSON.parse(text) as { statusCode?: unknown }).statusCode) === "404";
    } catch {
      return false;
    }
  };
  const fail = (what: string, status: number, text: string) => new Error(`raw store: ${what}: HTTP ${status} ${text.replace(/\s+/g, " ").slice(0, 200)}`);
  return {
    bucket: async () => {
      const r = await call("GET", `/bucket/${BUCKET}`);
      const text = await r.text();
      if (missing(r.status, text)) return null;
      if (!r.ok) throw fail(`the bucket ${BUCKET}`, r.status, text);
      const b = JSON.parse(text) as { public?: unknown };
      if (typeof b.public !== "boolean") throw new Error(`raw store: the bucket ${BUCKET} does not say whether it is public`);
      return { public: b.public };
    },
    createBucket: async () => {
      const r = await call("POST", "/bucket", { "content-type": "application/json" }, JSON.stringify({ id: BUCKET, name: BUCKET, public: false }));
      if (!r.ok) throw fail(`creating the bucket ${BUCKET}`, r.status, await r.text());
    },
    get: async (f) => {
      const r = await call("GET", `/object/authenticated/${BUCKET}/${objectPath(f)}`);
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      const text = await r.text();
      if (missing(r.status, text)) return null;
      throw fail(label(f), r.status, text);
    },
    put: async (f, bytes) => {
      const r = await call("POST", `/object/${BUCKET}/${objectPath(f)}`, { "content-type": "application/octet-stream", "x-upsert": "false" }, bytes);
      if (!r.ok) throw fail(`uploading ${label(f)}`, r.status, await r.text());
    },
  };
}

/** fn over the items, a few at a time, in order. */
async function each<T, R>(items: readonly T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const k = next++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

export type StoreRow = { file: RecordedFile; status: "same" | "missing" | "other bytes"; bytes: number };

/** What the bucket holds of each file, by downloading and hashing it. */
export const compareStore = (store: RawStore, files: readonly RecordedFile[]): Promise<StoreRow[]> =>
  each(files, async (file) => {
    const got = await store.get(file);
    return { file, status: got === null ? "missing" : sha256(got) === file.sha256 ? "same" : "other bytes", bytes: got?.length ?? 0 };
  });

/** Why the bucket cannot be used, or null. */
export function bucketProblem(b: { public: boolean } | null): string | null {
  if (!b) return `the bucket ${BUCKET} does not exist (--push creates it, private)`;
  return b.public ? `the bucket ${BUCKET} is PUBLIC: make it private, because these files may not be published (A25 R5, A37)` : null;
}

export async function rawStoreMain(argv: readonly string[], deps: StoreDeps = {}): Promise<number> {
  const mode = argv.length === 0 ? "check" : argv.length === 1 && (argv[0] === "--push" || argv[0] === "--restore") ? argv[0].slice(2) : null;
  if (!mode) throw new Error("raw store: it takes nothing, --push or --restore");
  const log = deps.log ?? ((l: string) => console.log(l));
  const files = deps.files ?? stage3Files();
  const cacheDir = deps.cacheDir ?? V2_CACHE;
  const store = rawStore({ url: projectUrl(deps.url ?? process.env.SUPABASE_URL), key: deps.key ?? process.env.SUPABASE_SECRET_KEY, fetchImpl: deps.fetchImpl ?? ((u, init) => fetch(u, init as RequestInit)) });

  if (mode === "push") {
    requireArchived(files, cacheDir, "raw store: nothing is uploaded");
    if ((await store.bucket()) === null) {
      await store.createBucket();
      log(`created the bucket ${BUCKET}`);
    }
  }
  const problem = bucketProblem(await store.bucket());
  if (problem) throw new Error(`raw store: ${problem}`);
  log(`the bucket ${BUCKET} is private`);

  if (mode === "restore") {
    const lacking = files.filter((f) => !existsSync(archivePath(f, cacheDir)));
    const restored = await each(lacking, async (f) => {
      const got = await store.get(f);
      if (!got || sha256(got) !== f.sha256) return `  PROBLEM ${label(f)}: ${got ? "the bucket's copy has other bytes" : "the bucket has no copy"}`;
      const file = archivePath(f, cacheDir);
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      writeFileSync(tmp, got);
      renameSync(tmp, file);
      return null;
    });
    for (const l of restored) if (l) log(l);
    const bad = restored.filter(Boolean).length;
    log(`${files.length - lacking.length} of ${files.length} files were in the archive already, ${lacking.length - bad} restored, ${bad} not restored; npm run v2:archive-check checks them all`);
    return bad ? 1 : 0;
  }

  let rows = await compareStore(store, files);
  if (mode === "push") {
    const missing = rows.filter((r) => r.status === "missing").map((r) => r.file);
    await each(missing, (f) => store.put(f, readFileSync(archivePath(f, cacheDir))));
    log(`${missing.length} uploaded, ${rows.length - missing.length} there already`);
    // Downloaded again, so what is compared is what the bucket now gives.
    if (missing.length) rows = await compareStore(store, files);
  }
  const bad = rows.filter((r) => r.status !== "same");
  for (const r of bad) log(`  PROBLEM ${label(r.file)}: ${r.status}`);
  log(bad.length ? `${bad.length} of ${rows.length} files are missing from the bucket or have other bytes there` : `the bucket holds all ${rows.length} files, each with its recorded SHA-256 (${rows.reduce((s, r) => s + r.bytes, 0)} bytes)`);
  return bad.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  rawStoreMain(process.argv.slice(2))
    .then((status) => {
      process.exitCode = status;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
