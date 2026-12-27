// The private copy of the raw files (scripts/v2/raw-store.ts; amendment A37)
// against an in-memory storage API. No request leaves the process and no real
// file is read.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { archivePath, type RecordedFile } from "./recorded.ts";
import { BUCKET, keyHeaders, objectPath, projectUrl, rawStoreMain, resultSet, type StoreFetch } from "./raw-store.ts";

const URL_ = "https://abcd1234.supabase.co";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const file = (source: string, name: string): RecordedFile => ({ source, name, sha256: sha(`${source}/${name}`) });
const FILES = [file("worldbank", "a.xlsx"), file("osap", "b.parquet"), ...Array.from({ length: 9 }, (_, k) => file("fred", `S${k}.v20261222.json`))];

/** A cache whose archive holds these files' bytes (each file's bytes are its label). */
function cacheWith(files: readonly RecordedFile[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-raw-"));
  for (const f of files) {
    mkdirSync(path.dirname(archivePath(f, dir)), { recursive: true });
    writeFileSync(archivePath(f, dir), `${f.source}/${f.name}`);
  }
  return dir;
}

/** The routes the tool uses, with the real API's way of saying "not found". */
function api(o: { bucket?: { public: boolean } | null; objects?: Record<string, string>; spoil?: (at: string, b: string) => string } = {}) {
  const state = { bucket: o.bucket === undefined ? null : o.bucket, objects: new Map(Object.entries(o.objects ?? {})), calls: [] as string[], headers: [] as Record<string, string>[] };
  const json = (status: number, body: object) => new Response(JSON.stringify(body), { status });
  const none = () => json(400, { statusCode: "404", error: "not_found", message: "Object not found" });
  const fetchImpl: StoreFetch = async (url, { method, headers, body }) => {
    const at = url.replace(`${URL_}/storage/v1`, "");
    state.calls.push(`${method} ${at}`);
    state.headers.push(headers);
    if (method === "GET" && at === `/bucket/${BUCKET}`) return state.bucket ? json(200, { id: BUCKET, ...state.bucket }) : none();
    if (method === "POST" && at === "/bucket") {
      state.bucket = { public: (JSON.parse(String(body)) as { public: boolean }).public };
      return json(200, { name: BUCKET });
    }
    const got = /^\/object\/authenticated\/[^/]+\/(.+)$/.exec(at);
    if (method === "GET" && got) return state.objects.has(got[1]) ? new Response(state.objects.get(got[1])) : none();
    const put = new RegExp(`^/object/${BUCKET}/(.+)$`).exec(at);
    if (method === "POST" && put) {
      assert.equal(headers["x-upsert"], "false");
      if (state.objects.has(put[1])) return json(400, { statusCode: "409", error: "Duplicate" });
      const text = Buffer.from(body as Uint8Array).toString();
      state.objects.set(put[1], o.spoil ? o.spoil(put[1], text) : text);
      return json(200, {});
    }
    return json(500, { message: `unexpected ${method} ${at}` });
  };
  return { state, fetchImpl };
}
const run = async (argv: string[], a: ReturnType<typeof api>, cacheDir: string, files = FILES) => {
  const lines: string[] = [];
  const status = await rawStoreMain(argv, { url: URL_, fetchImpl: a.fetchImpl, cacheDir, files, log: (l) => lines.push(l) });
  return { status, text: lines.join("\n") };
};
const all = Object.fromEntries(FILES.map((f) => [objectPath(f), `${f.source}/${f.name}`]));

test("a push creates a private bucket, uploads every file once under its hash and downloads it again; a second push uploads nothing", async () => {
  const a = api();
  const cache = cacheWith(FILES);
  const first = await run(["--push"], a, cache);
  assert.equal(first.status, 0);
  assert.deepEqual(a.state.bucket, { public: false });
  assert.deepEqual(Object.fromEntries(a.state.objects), all);
  assert.match(first.text, /11 uploaded, 0 there already\nthe bucket holds all 11 files, each with its recorded SHA-256/);
  // Each file is asked for before the upload and again after it.
  assert.equal(a.state.calls.filter((c) => c.startsWith("GET /object/")).length, 22);
  a.state.calls.length = 0;
  const second = await run(["--push"], a, cache);
  assert.match(second.text, /0 uploaded, 11 there already/);
  assert.ok(a.state.calls.every((c) => c.startsWith("GET ")));
});

test("nothing is uploaded to a public bucket, or when the archive lacks a file; a check never writes", async () => {
  const open = api({ bucket: { public: true } });
  for (const argv of [["--push"], ["--restore"], []]) await assert.rejects(run(argv, open, cacheWith(FILES)), /is PUBLIC: make it private/);
  assert.equal(open.state.objects.size, 0);
  const a = api();
  await assert.rejects(run(["--push"], a, cacheWith(FILES.slice(1))), /nothing is uploaded: worldbank\/a\.xlsx: it is in neither/);
  assert.deepEqual([a.state.bucket, a.state.calls], [null, []]);
  await assert.rejects(run([], api(), cacheWith(FILES)), /does not exist \(--push creates it, private\)/);
  const partial = api({ bucket: { public: false }, objects: { [objectPath(FILES[0])]: "worldbank/a.xlsx" } });
  const got = await run([], partial, cacheWith(FILES));
  assert.equal(got.status, 1);
  assert.match(got.text, /PROBLEM osap\/b\.parquet: missing[\s\S]*10 of 11 files are missing from the bucket or have other bytes there/);
  assert.ok(partial.state.calls.every((c) => c.startsWith("GET ")));
});

test("an object with other bytes is a problem and is not overwritten; an upload that arrives damaged is noticed", async () => {
  const a = api({ bucket: { public: false }, objects: { ...all, [objectPath(FILES[1])]: "damaged" } });
  const got = await run(["--push"], a, cacheWith(FILES));
  assert.equal(got.status, 1);
  assert.match(got.text, /PROBLEM osap\/b\.parquet: other bytes/);
  assert.equal(a.state.objects.get(objectPath(FILES[1])), "damaged");
  const spoiled = await run(["--push"], api({ spoil: (at, b) => (at === objectPath(FILES[0]) ? b.slice(1) : b) }), cacheWith(FILES));
  assert.equal(spoiled.status, 1);
  assert.match(spoiled.text, /PROBLEM worldbank\/a\.xlsx: other bytes/);
});

test("a restore fills an empty archive, replaces nothing, and refuses bytes that are not the recorded ones", async () => {
  const cache = cacheWith([]);
  const full = api({ bucket: { public: false }, objects: all });
  assert.match((await run(["--restore"], full, cache)).text, /0 of 11 files were in the archive already, 11 restored, 0 not restored/);
  for (const f of FILES) assert.equal(sha(readFileSync(archivePath(f, cache), "utf8")), f.sha256);
  assert.deepEqual(readdirSync(path.join(cache, "osap", "archive")), [`${FILES[1].sha256}.parquet`], "no temporary file is left");
  // An archived copy is left as it is, damaged or not: the archive check reports it.
  writeFileSync(archivePath(FILES[0], cache), "damaged");
  assert.equal((await run(["--restore"], full, cache)).status, 0);
  assert.equal(readFileSync(archivePath(FILES[0], cache), "utf8"), "damaged");
  const empty = cacheWith([]);
  const bad = await run(["--restore"], api({ bucket: { public: false }, objects: { ...all, [objectPath(FILES[1])]: "other", [objectPath(FILES[0])]: "" } }), empty);
  assert.equal(bad.status, 1);
  assert.match(bad.text, /PROBLEM osap\/b\.parquet: the bucket's copy has other bytes[\s\S]*9 restored, 2 not restored/);
  assert.equal(existsSync(archivePath(FILES[1], empty)), false);
});

test("--results keeps the Stage 3 run's files under the hashes its report records, and refuses a report or a file that does not fit", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2-res-"));
  const report = path.join(dir, "stage3.json");
  const names = ["entry-1.json", "entry-1.score.json"];
  writeFileSync(report, JSON.stringify({ cache: { files: names.map((n) => ({ file: n, sha256: sha(n) })) } }));
  const here = path.join(dir, "here");
  mkdirSync(here);
  for (const n of names) writeFileSync(path.join(here, n), n);
  const a = api();
  const go = (argv: string[], at: string) => rawStoreMain(argv, { url: URL_, fetchImpl: a.fetchImpl, results: resultSet(report, at), log: () => {} });
  assert.equal(await go(["--push", "--results"], here), 0);
  assert.deepEqual([...a.state.objects.keys()].sort(), names.map((n) => `stage3/${sha(n)}.json`).sort());
  const elsewhere = path.join(dir, "elsewhere");
  assert.equal(await go(["--restore", "--results"], elsewhere), 0);
  assert.deepEqual(names.map((n) => readFileSync(path.join(elsewhere, n), "utf8")), names);
  writeFileSync(path.join(here, names[1]), "changed");
  await assert.rejects(go(["--results", "--push"], here), /nothing is uploaded: stage3\/entry-1\.score\.json is missing here or has other bytes/);
  writeFileSync(report, JSON.stringify({ cache: { files: [{ file: "../x.json", sha256: sha("x") }] } }));
  assert.throws(() => resultSet(report, here), /not a plain file name/);
});

test("the address and the key: only a project's address is accepted; the key goes in its header, and is left to the proxy when there is none", async () => {
  assert.equal(projectUrl(`${URL_}/`), URL_);
  for (const bad of ["http://abcd1234.supabase.co", "https://abcd1234.supabase.co.example.org", "https://example.org", `${URL_}/rest/v1`]) assert.throws(() => projectUrl(bad), /not a project address/);
  assert.throws(() => projectUrl(undefined), /SUPABASE_URL is not set/);
  assert.deepEqual(keyHeaders(undefined), {});
  assert.deepEqual(keyHeaders("sb_secret_x"), { apikey: "sb_secret_x" });
  assert.deepEqual(keyHeaders("eyJx"), { apikey: "eyJx", authorization: "Bearer eyJx" });
  await assert.rejects(rawStoreMain(["--delete"], { url: URL_ }), /it takes nothing, --push or --restore/);
  // A refusal by the server names the status and never the key.
  const denied: StoreFetch = async () => new Response(JSON.stringify({ statusCode: "403", message: "Unauthorized" }), { status: 400 });
  await assert.rejects(rawStoreMain([], { url: URL_, key: "sb_secret_x", fetchImpl: denied, files: FILES, cacheDir: cacheWith([]), log: () => {} }), (e: Error) => /HTTP 400 .*Unauthorized/.test(e.message) && !e.message.includes("sb_secret_x"));
});
