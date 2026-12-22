import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkManifestAppendOnly, fetchToCache, readManifest } from "./fetch-common.ts";

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2fetch-"));
  return { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
}

const spec = { source: "fed", name: "h10.zip", url: "https://www.federalreserve.gov/releases/h10/data/FRB_h10_xml.zip", licence: "public domain" };

test("a first fetch writes the latest copy, an archive copy keyed by hash, and one manifest entry", async () => {
  const sb = sandbox();
  const r = await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v1"), now: () => new Date("2026-12-22T00:00:00Z") });
  assert.equal(r.changed, true);
  assert.equal(readFileSync(r.file, "utf8"), "v1");
  assert.ok(existsSync(path.join(sb.cacheDir, "fed", "archive", `${r.entry.sha256}.zip`)));
  const m = readManifest(sb.manifestFile);
  assert.equal(m.entries.length, 1);
  assert.equal(m.entries[0].bytes, 2);
  assert.equal(m.entries[0].retrievedAt, "2026-12-22T00:00:00.000Z");
});

test("the same bytes again only update lastSeenAt; new bytes append a new entry and keep the old archive copy", async () => {
  const sb = sandbox();
  const t = (s: string) => () => new Date(s);
  const a = await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v1"), now: t("2026-12-22T00:00:00Z") });
  const b = await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v1"), now: t("2026-12-23T00:00:00Z") });
  assert.equal(b.changed, false);
  let m = readManifest(sb.manifestFile);
  assert.equal(m.entries.length, 1);
  assert.equal(m.entries[0].lastSeenAt, "2026-12-23T00:00:00.000Z");
  assert.equal(m.entries[0].retrievedAt, "2026-12-22T00:00:00.000Z");
  const c = await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v2"), now: t("2026-12-24T00:00:00Z") });
  assert.equal(c.changed, true);
  m = readManifest(sb.manifestFile);
  assert.equal(m.entries.length, 2);
  assert.ok(existsSync(path.join(sb.cacheDir, "fed", "archive", `${a.entry.sha256}.zip`)));
  assert.equal(readFileSync(c.file, "utf8"), "v2");
});

test("FRED and AQR hosts are refused (protocol section 2)", async () => {
  const sb = sandbox();
  for (const url of ["https://api.stlouisfed.org/fred/series/observations?series_id=DGS10", "https://fred.stlouisfed.org/graph/fredgraph.csv?id=X", "https://www.aqr.com/-/media/x.xlsx"]) {
    await assert.rejects(fetchToCache({ ...spec, url }, { ...sb, fetcher: async () => Buffer.from("x") }), /not a v2 source/);
  }
});

test("names that could escape the cache directory are refused", async () => {
  const sb = sandbox();
  await assert.rejects(fetchToCache({ ...spec, name: "../x.zip" }, { ...sb, fetcher: async () => Buffer.from("x") }), /bad source or name/);
});

test("the append-only check catches a removed or edited entry", () => {
  const e = { source: "s", name: "n", url: "u", licence: "l", sha256: "a", bytes: 1, retrievedAt: "t", lastSeenAt: "t" };
  const before = { about: "", entries: [e] };
  assert.doesNotThrow(() => checkManifestAppendOnly(before, { about: "", entries: [{ ...e, lastSeenAt: "t2" }, { ...e, sha256: "b" }] }));
  assert.throws(() => checkManifestAppendOnly(before, { about: "", entries: [] }), /removed/);
  assert.throws(() => checkManifestAppendOnly(before, { about: "", entries: [{ ...e, sha256: "z" }] }), /changed/);
});
