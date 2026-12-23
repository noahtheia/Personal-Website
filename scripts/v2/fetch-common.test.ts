import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkManifestAppendOnly, fetchNote, fetchToCache, loadArchived, readManifest, refusedUrl } from "./fetch-common.ts";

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

test("the same bytes under new licence terms or from a new URL append a new entry, so the newest entry carries the code's terms (amendment A11)", async () => {
  const sb = sandbox();
  const t = (s: string) => () => new Date(s);
  const bytes = async () => Buffer.from("v1");
  const a = await fetchToCache({ ...spec, licence: "OLD terms" }, { ...sb, fetcher: bytes, now: t("2026-12-22T00:00:00Z") });
  assert.equal(fetchNote(a), "new version");
  const b = await fetchToCache({ ...spec, licence: "NEW terms" }, { ...sb, fetcher: bytes, now: t("2026-12-23T00:00:00Z") });
  assert.deepEqual([b.changed, b.newBytes, fetchNote(b)], [true, false, "same bytes, new terms or URL recorded"]);
  assert.equal(b.entry.licence, "NEW terms");
  assert.equal(b.entry.sha256, a.entry.sha256);
  let m = readManifest(sb.manifestFile);
  assert.deepEqual(
    m.entries.map((e) => [e.licence, e.retrievedAt]),
    [
      ["OLD terms", "2026-12-22T00:00:00.000Z"],
      ["NEW terms", "2026-12-23T00:00:00.000Z"],
    ],
  );
  // The old entry is kept as it was (append-only).
  assert.equal(m.entries[0].lastSeenAt, "2026-12-22T00:00:00.000Z");
  // Same bytes, same terms, same URL: only lastSeenAt moves.
  const c = await fetchToCache({ ...spec, licence: "NEW terms" }, { ...sb, fetcher: bytes, now: t("2026-12-24T00:00:00Z") });
  assert.deepEqual([c.changed, c.newBytes, fetchNote(c)], [false, false, "unchanged"]);
  m = readManifest(sb.manifestFile);
  assert.equal(m.entries.length, 2);
  assert.equal(m.entries[1].lastSeenAt, "2026-12-24T00:00:00.000Z");
  // A new URL for the same bytes is recorded too.
  const d = await fetchToCache({ ...spec, licence: "NEW terms", url: `${spec.url}?moved=1` }, { ...sb, fetcher: bytes, now: t("2026-12-25T00:00:00Z") });
  assert.deepEqual([d.changed, d.newBytes], [true, false]);
  m = readManifest(sb.manifestFile);
  assert.equal(m.entries.length, 3);
  assert.equal(m.entries[2].url, `${spec.url}?moved=1`);
});

test("FRED and AQR hosts are refused except for A24's declared requests under their own source names (protocol section 2, A24, A30)", async () => {
  const sb = sandbox();
  const ok = async () => Buffer.from("x");
  const BAB = "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Betting-Against-Beta-Equity-Factors-Monthly.xlsx";
  const OBS = "https://api.stlouisfed.org/fred/series/observations?series_id=IRLTLT01DEM156N&realtime_start=2026-12-23&realtime_end=2026-12-23&file_type=json";
  const refused: [string, string][] = [
    // Another source name may not use either host.
    ["fed", OBS],
    ["fed", BAB],
    // Other FRED hosts and paths.
    ["fred", "https://fred.stlouisfed.org/graph/fredgraph.csv?id=X"],
    ["fred", "https://alfred.stlouisfed.org/series?seid=X"],
    ["fred", "https://api.stlouisfed.org/fred/series/vintagedates?series_id=X"],
    ["fred", "https://api.stlouisfed.org/fred/category/series?category_id=1"],
    ["fred", "http://api.stlouisfed.org/fred/series/observations?series_id=X"],
    ["fred", "https://api.stlouisfed.org:8443/fred/series/observations?series_id=X"],
    // Another AQR path, or an AQR workbook under the FRED source.
    ["aqr", "https://www.aqr.com/-/media/x.xlsx"],
    ["aqr", "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Betting-Against-Beta-Equity-Factors-Daily.xlsx"],
    ["aqr", "https://aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Betting-Against-Beta-Equity-Factors-Monthly.xlsx"],
    ["fred", BAB],
    ["aqr", OBS],
  ];
  for (const [source, url] of refused) {
    assert.ok(refusedUrl({ source, url }), `${source} ${url}`);
    await assert.rejects(fetchToCache({ ...spec, source, url }, { ...sb, fetcher: ok }), /not a v2 source/, `${source} ${url}`);
  }
  for (const [source, url] of [
    ["aqr", BAB],
    ["aqr", "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Quality-Minus-Junk-Factors-Monthly.xlsx"],
    ["aqr", "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/The-Devil-in-HMLs-Details-Factors-Monthly.xlsx"],
    ["aqr", "https://www.aqr.com/-/media/AQR/Documents/Insights/Data-Sets/Century-of-Factor-Premia-Monthly.xlsx"],
    ["fred", OBS],
  ]) {
    assert.equal(refusedUrl({ source, url }), null, url);
    const r = await fetchToCache({ ...spec, source, name: "x.bin", url }, { ...sb, fetcher: ok });
    assert.equal(r.entry.url, url);
  }
});

test("a URL that carries an API key is refused for every source, because URLs are written to the committed manifest", async () => {
  const sb = sandbox();
  for (const url of [
    "https://api.stlouisfed.org/fred/series/observations?series_id=X&api_key=abc",
    "https://api.stlouisfed.org/fred/series/observations?API_KEY=abc&series_id=X",
    "https://www.federalreserve.gov/x.zip?apikey=abc",
    "https://example.org/x?api-key=abc",
  ]) {
    await assert.rejects(fetchToCache({ ...spec, source: "fred", url }, { ...sb, fetcher: async () => Buffer.from("x") }), /API key/, url);
  }
});

test("loadArchived reads a pinned version by SHA-256 and refuses a missing or altered copy (A25, R4)", async () => {
  const sb = sandbox();
  const a = await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v1") });
  await fetchToCache(spec, { ...sb, fetcher: async () => Buffer.from("v2") });
  // The latest copy is v2, but the pin reads v1.
  assert.equal(loadArchived("fed", "h10.zip", a.entry.sha256, sb.cacheDir).toString(), "v1");
  assert.throws(() => loadArchived("fed", "h10.zip", "0".repeat(64), sb.cacheDir), /no archived copy/);
  assert.throws(() => loadArchived("fed", "h10.zip", "abc", sb.cacheDir), /not a SHA-256/);
  assert.throws(() => loadArchived("fed", "../h10.zip", a.entry.sha256, sb.cacheDir), /bad source or name/);
  writeFileSync(path.join(sb.cacheDir, "fed", "archive", `${a.entry.sha256}.zip`), "tampered");
  assert.throws(() => loadArchived("fed", "h10.zip", a.entry.sha256, sb.cacheDir), /hashes to/);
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
