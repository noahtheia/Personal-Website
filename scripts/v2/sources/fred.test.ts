import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { P13_MEMBERS, p13SeriesIds } from "../../../lib/v2/panels/a24-members.ts";
import { manifestHashes, staleTerms } from "../../../lib/v2/panels/index.ts";
import { fetchToCache, readManifest } from "../fetch-common.ts";
import {
  canonicalBytes,
  checkSeriesMeta,
  A32_DECISION,
  FRED_OECD_LICENCE,
  FRED_V,
  fredLicence,
  fredFileName,
  fredKeyedFetcher,
  fredObservationsUrl,
  fredSeriesRole,
  fredSpecs,
  loadFredSeries,
  parseCanonical,
  parseObservations,
  p13Holder,
  type FredFetchImpl,
} from "./fred.ts";

// A dummy key: never a real one (A24).
const KEY = "0123456789abcdef0123456789abcdef";
const V = "2026-12-22";
const ID = "IRLTLT01DEM156N";

function meta(id = ID, over: Record<string, unknown> = {}) {
  const { member, measure } = fredSeriesRole(id);
  return {
    realtime_start: "2026-12-30",
    realtime_end: "2026-12-30",
    seriess: [
      {
        id,
        realtime_start: V,
        realtime_end: V,
        title: measure === "IRLT" ? `Interest Rates: Long-Term Government Bond Yields: 10-Year: Main (Including Benchmark) for ${member.name}` : `Interest Rates: 3-Month or 90-Day Rates and Yields: Interbank Rates: Total for ${member.name}`,
        frequency_short: "M",
        units_short: "%",
        seasonal_adjustment_short: "NSA",
        last_updated: "2026-12-15 15:40:54-06",
        notes: `OECD Data Filters: \nREF_AREA: ${member.iso3}\nMEASURE: ${measure}\nUNIT_MEASURE: PA\nACTIVITY: _Z\nADJUSTMENT: _Z\nTRANSFORMATION: _Z\nFREQ: M\n\nAll OECD data should be cited as follows: OECD (year), (dataset name), (data source) DOI or https://data-explorer.oecd.org/. (accessed on (date)).`,
        ...over,
      },
    ],
  };
}

function observations(requestDay = "2026-12-30", values: string[] = ["7.5", ".", "6.25"]) {
  const obs = values.map((value, i) => ({ realtime_start: V, realtime_end: V, date: `1990-0${i + 1}-01`, value }));
  return { realtime_start: V, realtime_end: V, observation_start: "1600-01-01", observation_end: requestDay, units: "lin", count: obs.length, observations: obs };
}

type Call = { url: string; init: RequestInit };

/** A synthetic FRED: answers fred/series and fred/series/observations, recording every call. */
function fakeFred(opts: { metaJson?: unknown; obsJson?: unknown; status?: number; headers?: Record<string, string>; body?: string; throwError?: Error } = {}) {
  const calls: Call[] = [];
  const impl: FredFetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (opts.throwError) throw opts.throwError;
    if (opts.status) return new Response(opts.body ?? "", { status: opts.status, headers: opts.headers });
    const p = new URL(url).pathname;
    const id = new URL(url).searchParams.get("series_id") ?? ID;
    const json = p === "/fred/series" ? (opts.metaJson ?? meta(id)) : (opts.obsJson ?? observations());
    return new Response(JSON.stringify(json), { status: 200 });
  };
  return { calls, impl };
}

const errorOf = async (p: Promise<unknown>): Promise<Error> => {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a rejection");
};

test("the specs: 74 keyless observation URLs pinned to one vintage, each under its own A32 licence string, with stable cache names", () => {
  const specs = fredSpecs();
  assert.equal(specs.length, 74);
  assert.deepEqual(specs.map((s) => s.name.slice(0, s.name.indexOf(".v"))), p13SeriesIds());
  for (const s of specs) {
    assert.equal(s.source, "fred");
    assert.match(s.name, /^[\w.-]+$/);
    assert.equal(s.name, fredFileName(s.name.slice(0, s.name.indexOf(".v"))));
    const u = new URL(s.url);
    assert.equal(u.hostname, "api.stlouisfed.org");
    assert.equal(u.pathname, "/fred/series/observations");
    assert.equal(u.searchParams.get("realtime_start"), FRED_V);
    assert.equal(u.searchParams.get("realtime_end"), FRED_V);
    assert.ok(![...u.searchParams.keys()].some((k) => /key/i.test(k)), s.url);
    const id = s.name.slice(0, s.name.indexOf(".v"));
    assert.equal(s.licence, fredLicence(id));
    assert.ok(s.licence.startsWith(`${FRED_OECD_LICENCE} `), id);
    assert.ok(s.licence.includes(`("${A32_DECISION}"; A32)`), id);
  }
  assert.match(FRED_OECD_LICENCE, /OECD/);
  assert.match(FRED_OECD_LICENCE, /This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St\. Louis\./);
  assert.match(FRED_OECD_LICENCE, /derived statistics only/);
});

/** A P13 series id from "<ISO3><IR3TIB|IRLTLT>01STM" shorthand, via the member table. */
const fredStyle = (key: string): string => {
  const m = P13_MEMBERS.find((x) => x.iso3 === key.slice(0, 3));
  if (!m) throw new Error(`no P13 member ${key}`);
  return key.includes("IR3TIB") ? m.s3 : m.y10;
};

test("A32: each P13 file's licence names the holder the owner's decision overrides, as research/v2/p13-source-notes.md records it", () => {
  const ids = fredSpecs().map((s) => s.name.slice(0, s.name.indexOf(".v")));
  const by = (terms: string) => ids.filter((id) => p13Holder(id)?.terms === terms).sort();
  // 24 restricted 3-month rates: 16 EURIBOR members, GB, CH, JP, NO, DK, CZ, PL, AU.
  assert.deepEqual(by("restrict reuse"), ["AUTIR3TIB01STM", "BELIR3TIB01STM", "CHEIR3TIB01STM", "CZEIR3TIB01STM", "DEUIR3TIB01STM", "DNKIR3TIB01STM", "ESPIR3TIB01STM", "FINIR3TIB01STM", "FRAIR3TIB01STM", "GBRIR3TIB01STM", "GRCIR3TIB01STM", "IRLIR3TIB01STM", "ITAIR3TIB01STM", "JPNIR3TIB01STM", "LTUIR3TIB01STM", "LUXIR3TIB01STM", "LVAIR3TIB01STM", "NLDIR3TIB01STM", "NORIR3TIB01STM", "POLIR3TIB01STM", "PRTIR3TIB01STM", "SVKIR3TIB01STM", "SVNIR3TIB01STM", "AUSIR3TIB01STM"].map(fredStyle).sort());
  assert.deepEqual(by("unclear"), ["NZLIR3TIB01STM", "KORIR3TIB01STM", "FINIRLTLT01STM"].map(fredStyle).sort());
  assert.deepEqual(by("provider site"), ["ISRIRLTLT01STM", "ISRIR3TIB01STM", "ZAFIRLTLT01STM", "ZAFIR3TIB01STM", "CRIIRLTLT01STM", "CRIIR3TIB01STM"].map(fredStyle).sort());
  assert.equal(ids.filter((id) => p13Holder(id)).length, 33);
  const de = fredLicence(fredStyle("DEUIR3TIB01STM"));
  assert.match(de, /EURIBOR/);
  assert.match(de, /European Money Markets Institute \(EMMI\)/);
  assert.match(de, /restrict reuse\. Used on that decision, without the holder's permission\.$/);
  assert.match(fredLicence(fredStyle("KORIR3TIB01STM")), /are unclear\. Used on that decision, without the holder's permission\.$/);
  assert.match(fredLicence(fredStyle("ISRIRLTLT01STM")), /Bank of Israel as provider of the 10-year government bond yield; its website terms restrict reuse\. Used on that decision, without its consent\.$/);
  const us = fredLicence(fredStyle("USAIR3TIB01STM"));
  assert.equal(p13Holder(fredStyle("USAIR3TIB01STM")), null);
  assert.ok(us.endsWith('; A32).'), us);
  assert.ok(!/Used on that decision|attributes this series/.test(us), us);
  assert.match(fredLicence(fredStyle("ZAFIR3TIB01STM")), /South African Reserve Bank as provider of the 3-month rate; its website terms restrict reuse \(its Quarterly Bulletin allows reproduction with acknowledgement\)\. Used on that decision, without its consent\.$/);
  assert.match(fredLicence(fredStyle("CHEIR3TIB01STM")), /3-month LIBOR from 1989 to March 2022 and the 3-month Swiss Average Rate \(SAR3M\) from March 2022/);
  const holder = (iso3: string) => p13Holder(fredStyle(`${iso3}IR3TIB01STM`))?.holder;
  assert.equal(holder("GBR"), "ICE Benchmark Administration (IBA)");
  assert.equal(holder("JPN"), "JBA TIBOR Administration (JBATA)");
  assert.equal(holder("NOR"), "Norske Finansielle Referanser (NoRe)");
  assert.match(holder("DNK")!, /DFBF/);
  assert.match(holder("CZE")!, /CFBF/);
  assert.match(holder("POL")!, /GPW.*Refinitiv/);
  assert.equal(holder("AUS"), "ASX");
  assert.match(holder("NZL")!, /NZFMA/);
  assert.match(holder("KOR")!, /KOFIA/);
  assert.match(holder("FRA")!, /EMMI/);
  assert.equal(holder("HUN"), undefined);
  assert.throws(() => p13Holder("CANIR3TIB01STM"));
});

test("the key reaches only the two FRED requests, with redirects refused, and never the bytes, the URL recorded or the manifest", async () => {
  const fake = fakeFred();
  const dir = mkdtempSync(path.join(tmpdir(), "v2fred-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const spec = fredSpecs(V).find((s) => s.name.startsWith(ID))!;
  const r = await fetchToCache(spec, { ...sb, fetcher: fredKeyedFetcher({ key: KEY, fetchImpl: fake.impl, pauseMs: 0 }) });
  assert.deepEqual(
    fake.calls.map((c) => new URL(c.url).pathname),
    ["/fred/series", "/fred/series/observations"],
  );
  for (const c of fake.calls) {
    const u = new URL(c.url);
    assert.equal(u.protocol, "https:");
    assert.equal(u.hostname, "api.stlouisfed.org");
    assert.equal(u.searchParams.get("api_key"), KEY);
    assert.equal(c.init.redirect, "error");
  }
  assert.ok(!r.buf.includes(KEY));
  assert.ok(!r.entry.url.includes(KEY));
  assert.ok(!readFileSync(sb.manifestFile, "utf8").includes(KEY));
  for (const f of readdirSync(path.join(sb.cacheDir, "fred"), { recursive: true }) as string[]) {
    const p = path.join(sb.cacheDir, "fred", f);
    if (f.endsWith(".json")) assert.ok(!readFileSync(p).includes(KEY), f);
  }
  assert.equal(readManifest(sb.manifestFile).entries[0].url, fredObservationsUrl(ID, V));
});

test("errors never carry the key: a failed request whose message holds the full keyed URL is redacted", async () => {
  const leaky = new TypeError("fetch failed", { cause: new Error(`connect ECONNRESET https://api.stlouisfed.org/fred/series?series_id=${ID}&api_key=${KEY}`) });
  const fake = fakeFred({ throwError: leaky });
  const e = await errorOf(fredKeyedFetcher({ key: KEY, fetchImpl: fake.impl, pauseMs: 0, tries: 2 })(fredObservationsUrl(ID, V)));
  assert.ok(!e.message.includes(KEY), e.message);
  assert.ok(!String(e.stack).includes(KEY));
  assert.match(e.message, /\[key\]/);
  assert.equal(fake.calls.length, 2, "retried once, to FRED only");
  // An HTTP error body that echoes the key is refused outright.
  const echo = fakeFred({ status: 400, body: `Bad Request. api_key=${KEY} is not registered.` });
  const e2 = await errorOf(fredKeyedFetcher({ key: KEY, fetchImpl: echo.impl, pauseMs: 0 })(fredObservationsUrl(ID, V)));
  assert.ok(!e2.message.includes(KEY));
  assert.match(e2.message, /contained the API key/);
});

test("a redirect is refused without a second request, and response bytes holding the key are refused", async () => {
  const redirect = fakeFred({ status: 301, headers: { location: "https://evil.example/collect" } });
  const e = await errorOf(fredKeyedFetcher({ key: KEY, fetchImpl: redirect.impl, pauseMs: 0 })(fredObservationsUrl(ID, V)));
  assert.match(e.message, /redirect/);
  assert.equal(redirect.calls.length, 1);
  assert.ok(redirect.calls.every((c) => new URL(c.url).hostname === "api.stlouisfed.org"));
  const echo = fakeFred({ obsJson: { ...observations(), note: KEY } });
  const e2 = await errorOf(fredKeyedFetcher({ key: KEY, fetchImpl: echo.impl, pauseMs: 0 })(fredObservationsUrl(ID, V)));
  assert.match(e2.message, /contained the API key/);
});

test("without a key the fetcher throws before any request; it refuses other hosts, paths, unpinned vintages and undeclared series", async () => {
  const fake = fakeFred();
  await assert.rejects(fredKeyedFetcher({ key: "", fetchImpl: fake.impl })(fredObservationsUrl(ID, V)), /FRED_API_KEY is not set/);
  assert.equal(fake.calls.length, 0);
  const f = fredKeyedFetcher({ key: KEY, fetchImpl: fake.impl, pauseMs: 0 });
  await assert.rejects(f(`https://api.stlouisfed.org/fred/series/vintagedates?series_id=${ID}`), /not the observations endpoint/);
  await assert.rejects(f(`https://api.stlouisfed.org/fred/series/observations?series_id=${ID}&file_type=json`), /not pinned to one vintage/);
  await assert.rejects(f(`https://api.stlouisfed.org/fred/series/observations?series_id=${ID}&realtime_start=${V}&realtime_end=2026-12-23`), /not pinned/);
  await assert.rejects(f(fredObservationsUrl("GS10", V)), /not a P13 series/);
  await assert.rejects(f(fredObservationsUrl("BAMLH0A0HYM2", V)), /not a P13 series/);
  assert.equal(fake.calls.length, 0);
});

test("the metadata check refuses a wrong economy, measure, frequency, units, adjustment, vintage or title", () => {
  assert.match(checkSeriesMeta(meta(), ID, V), /^Interest Rates: Long-Term Government Bond Yields: 10-Year/);
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ id: "IRLTLT01FRM156N" }, /metadata is for/],
    [{ realtime_start: "2026-12-23" }, /vintage/],
    [{ frequency_short: "Q" }, /monthly/],
    [{ units_short: "Index" }, /percent/],
    [{ seasonal_adjustment_short: "SA" }, /NSA/],
    [{ notes: meta().seriess[0].notes.replace("REF_AREA: DEU", "REF_AREA: FRA") }, /REF_AREA/],
    [{ notes: meta().seriess[0].notes.replace("MEASURE: IRLT", "MEASURE: IR3TIB") }, /MEASURE/],
    [{ notes: meta().seriess[0].notes.replace("UNIT_MEASURE: PA", "UNIT_MEASURE: IX") }, /percent a year/],
    [{ notes: meta().seriess[0].notes.replace(/All OECD data.*/s, "") }, /citation/],
    [{ title: "Interest Rates: 3-Month or 90-Day Rates and Yields: Interbank Rates: Total for Germany" }, /not the IRLT measure/],
  ];
  for (const [over, re] of bad) assert.throws(() => checkSeriesMeta(meta(ID, over), ID, V), re, JSON.stringify(over).slice(0, 60));
  // The 3-character-code series check their own REF_AREA too.
  assert.doesNotThrow(() => checkSeriesMeta(meta("COLIR3TIB01STM"), "COLIR3TIB01STM", V));
});

test("CRLF notes (IRLTLT01JPM156N's, the only series that uses them) pass the same checks once line endings are normalised", () => {
  const jp = "IRLTLT01JPM156N";
  const crlf = meta(jp).seriess[0].notes.replace(/\n/g, "\r\n");
  assert.match(crlf, /\r\nREF_AREA: JPN\r\n/);
  assert.match(checkSeriesMeta(meta(jp, { notes: crlf }), jp, V), /10-Year/);
  assert.throws(() => checkSeriesMeta(meta(jp, { notes: crlf.replace("REF_AREA: JPN", "REF_AREA: KOR") }), jp, V), /REF_AREA/);
  // A lone CR is a line end too.
  assert.match(checkSeriesMeta(meta(jp, { notes: meta(jp).seriess[0].notes.replace(/\n/g, "\r") }), jp, V), /10-Year/);
});

test("A30 preflight: every series' metadata is checked before any observation is requested; a mismatch stops it, with no key in the error", async () => {
  const ids = ["IRLTLT01DEM156N", "IR3TIB01DEM156N", "IRLTLT01JPM156N"];
  const good = fakeFred();
  const titles = await fredKeyedFetcher({ key: KEY, fetchImpl: good.impl, pauseMs: 0 }).preflight(ids, V);
  assert.equal(titles.length, 3);
  assert.deepEqual(good.calls.map((c) => new URL(c.url).pathname), ["/fred/series", "/fred/series", "/fred/series"]);
  for (const c of good.calls) assert.equal(c.init.redirect, "error");
  const wrong = fakeFred({ metaJson: meta("IRLTLT01DEM156N", { units_short: "Index" }) });
  const e = await errorOf(fredKeyedFetcher({ key: KEY, fetchImpl: wrong.impl, pauseMs: 0 }).preflight(ids, V));
  assert.match(e.message, /not percent/);
  assert.ok(!e.message.includes(KEY));
  assert.equal(wrong.calls.length, 1, "it stops at the first mismatch");
  const none = fakeFred();
  await assert.rejects(fredKeyedFetcher({ key: "", fetchImpl: none.impl }).preflight(ids, V), /FRED_API_KEY is not set/);
  assert.equal(none.calls.length, 0);
  await assert.rejects(fredKeyedFetcher({ key: KEY, fetchImpl: none.impl, pauseMs: 0 }).preflight(["GS10"], V), /not a P13 series/);
  assert.equal(none.calls.length, 0);
});

test("observations: one vintage, monthly dates in order, '.' as missing, plain decimals only", () => {
  assert.deepEqual(parseObservations(observations(), ID, V), [
    ["1990-01", 7.5],
    ["1990-02", null],
    ["1990-03", 6.25],
  ]);
  const o = observations();
  assert.throws(() => parseObservations({ ...o, realtime_end: "2026-12-23" }, ID, V), /vintage/);
  assert.throws(() => parseObservations({ ...o, units: "pch" }, ID, V), /levels/);
  assert.throws(() => parseObservations({ ...o, count: 5 }, ID, V), /one page/);
  assert.throws(() => parseObservations({ ...o, observations: [o.observations[1], o.observations[0], o.observations[2]] }, ID, V), /follows/);
  assert.throws(() => parseObservations({ ...o, observations: [{ ...o.observations[0], date: "1990-01-15" }] , count: 1 }, ID, V), /not a month/);
  assert.throws(() => parseObservations({ ...o, observations: [{ ...o.observations[0], value: "NaN" }], count: 1 }, ID, V), /not a number/);
  assert.throws(() => parseObservations({ ...o, observations: [{ ...o.observations[0], realtime_start: "2020-01-01" }], count: 1 }, ID, V), /another vintage/);
});

test("canonical bytes do not depend on the request day, so a vintage fetched twice is one version", async () => {
  const a = fakeFred({ obsJson: observations("2026-12-30") });
  const b = fakeFred({ obsJson: observations("2027-02-14"), metaJson: { ...meta(), realtime_start: "2027-02-14", realtime_end: "2027-02-14" } });
  const fa = await fredKeyedFetcher({ key: KEY, fetchImpl: a.impl, pauseMs: 0 })(fredObservationsUrl(ID, V));
  const fb = await fredKeyedFetcher({ key: KEY, fetchImpl: b.impl, pauseMs: 0 })(fredObservationsUrl(ID, V));
  assert.ok(fa.equals(fb));
  const c = parseCanonical(fa, ID);
  assert.deepEqual([c.id, c.v, c.refArea, c.measure], [ID, V, "DEU", "IRLT"]);
  assert.ok(canonicalBytes(c).equals(fa));
  assert.throws(() => parseCanonical(Buffer.from(fa.toString().replace('"obs"', ' "obs"')), ID), /canonical/);
  assert.throws(() => parseCanonical(fa, "IRLTLT01FRM156N"), /not its canonical file/);
});

test("loadFredSeries reads pinned versions by SHA-256, and refuses a missing pin", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "v2fred-"));
  const sb = { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "manifest.json") };
  const pins: Record<string, string> = {};
  for (const spec of fredSpecs(V)) {
    const id = spec.name.slice(0, spec.name.indexOf(".v"));
    const fake = fakeFred({ metaJson: meta(id) });
    const r = await fetchToCache(spec, { ...sb, fetcher: fredKeyedFetcher({ key: KEY, fetchImpl: fake.impl, pauseMs: 0 }) });
    pins[spec.name] = r.entry.sha256;
  }
  const { series, sources } = loadFredSeries(pins, { ...sb, v: V });
  assert.equal(series.size, 74);
  assert.equal(sources.length, 74);
  assert.ok(sources.every((s) => s.licence === fredLicence(s.name.slice(s.name.indexOf("/") + 1, s.name.indexOf(".v"))) && !s.url.includes("key")));
  // A11 with A32: the terms check compares each file with its own manifest string; the old single string is stale for every file.
  const panel = { id: "P13" as const, sources };
  assert.deepEqual(staleTerms([panel], manifestHashes([panel], sb)), []);
  const m = JSON.parse(readFileSync(sb.manifestFile, "utf8"));
  writeFileSync(sb.manifestFile, JSON.stringify({ ...m, entries: m.entries.map((e: { licence: string }) => ({ ...e, licence: FRED_OECD_LICENCE })) }));
  assert.equal(staleTerms([panel], manifestHashes([panel], sb)).length, 74);
  const { [fredFileName(ID, V)]: _gone, ...fewer } = pins;
  assert.throws(() => loadFredSeries(fewer, { ...sb, v: V }), /no pin/);
});

test("static guard (A24): no tracked v2 file but this module and its test names the FRED key variable or the key parameter", () => {
  const files = execFileSync("git", ["ls-files", "lib/v2", "scripts/v2", "research/v2"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const allowed = new Set(["scripts/v2/sources/fred.ts", "scripts/v2/sources/fred.test.ts"]);
  const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "lib/v2", "scripts/v2", "research/v2"], { encoding: "utf8" }).split("\n").filter(Boolean);
  for (const f of [...files, ...untracked]) {
    if (allowed.has(f)) continue;
    const text = readFileSync(f, "utf8");
    assert.ok(!text.includes("FRED_API_KEY"), `${f} names FRED_API_KEY`);
    // fetch-common's test plants keyed URLs to check they are refused; nothing else may hold the parameter.
    if (f !== "scripts/v2/fetch-common.test.ts") assert.ok(!/api_key/.test(text), `${f} holds api_key`);
  }
});

test("static guard (A30): only the v2:fetch:fred script loads .env.local for a v2 script, and it fetches A24's two modules only", () => {
  const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
  for (const [name, cmd] of Object.entries(scripts)) {
    if (/--env-file/.test(cmd) && /scripts\/v2\//.test(cmd)) assert.equal(name, "v2:fetch:fred", `${name} loads .env.local for a v2 script`);
  }
  assert.equal(scripts["v2:fetch:fred"], "node --experimental-strip-types --env-file=.env.local scripts/v2/fetch.ts --only fred,aqr");
});
