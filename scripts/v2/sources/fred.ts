// FRED (Federal Reserve Bank of St. Louis) for the Signals v2 lab: the OECD's
// monthly 10-year government bond yields and 3-month rates behind panel P13
// (research/v2/PROTOCOL.md section 11, amendments A24 to A27). The panel is
// assembled by lib/v2/panels/oecdbonds.ts.
//
// Source: the FRED API, 74 series (lib/v2/panels/a24-members.ts P13_MEMBERS),
// all owned by the OECD (Main Economic Indicators; FRED's notes print the OECD
// filters REF_AREA and MEASURE IRLT or IR3TIB). Each series is a monthly
// average, in percent a year, not seasonally adjusted. For every series the
// fetcher calls fred/series (metadata) and fred/series/observations, both
// pinned to one vintage date V (realtime_start = realtime_end = FRED_V, A25 R4),
// checks the metadata, and stores a canonical JSON with no request-day field:
// {"id","v","refArea","measure","title","obs":[["YYYY-MM", value | null], …]}.
// So the same vintage fetched on another day has the same bytes.
//
// The API key (A24): FRED's API takes it only as a URL query parameter. In v2
// only this file reads process.env.FRED_API_KEY, loaded from the git-ignored
// .env.local by `npm run v2:fetch:fred` (node --env-file). The fetcher adds it
// only to https requests to api.stlouisfed.org on the two paths above, sends
// them with redirects refused, redacts it from every error, refuses response
// bytes that contain it, and throws before any request when it is absent. The
// URL recorded in the manifest is keyless (fetch-common refuses one with a key).
//
// Terms: FRED's terms under the site owner's reported consent (A22, A24); the
// OECD's terms for the OECD's data, used on the owner's direction of
// 2026-12-22 ("yes, use all datasets from aqr and fred"; A24); derived
// statistics only (A25 R5).
//
// Run: npm run v2:fetch:fred (A24's one fetch of FRED and AQR together; prints spans and counts only).

import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { P13_MEMBERS, p13SeriesIds, type P13Member } from "../../../lib/v2/panels/a24-members.ts";
import type { Month } from "../../../lib/v2/types.ts";
import { sleep } from "../../macro-common.ts";
import { cached, fetchNote, fetchToCache, loadArchived, MANIFEST_FILE, readManifest, V2_CACHE, type FetchDeps, type FetchSpec } from "../fetch-common.ts";

export const FRED_SOURCE = "fred";
export const FRED_HOST = "api.stlouisfed.org";
const FRED_PATHS = ["/fred/series", "/fred/series/observations"] as const;
/**
 * A25 R4: the vintage date every request is pinned to. Fixed in the code
 * commit and no later than the fetch day (FRED's day is US Central time, so
 * a date one day behind UTC is always available).
 */
export const FRED_V = "2026-12-22";

export const FRED_NOTICE = "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.";
export const OECD_CITATION = "OECD (2026), Main Economic Indicators (Interest rates: long-term government bond yields, 10-year; 3-month rates), accessed via FRED, Federal Reserve Bank of St. Louis";
/** The licence string recorded with every P13 file in the manifest (A11, A24). */
export const FRED_OECD_LICENCE = `OECD data, redistributed by FRED. OECD Terms and Conditions (the OECD site refused automated reads on 2026-12-23; wording as archived on 2023-10-08: "You can extract from, download, copy, adapt, print, distribute, share and embed Data for any purpose, even for commercial use. You must give appropriate credit to the OECD", and "Data may be subject to restrictions beyond the scope of these Terms and Conditions, either because specific terms apply to those Data or because third parties may have ownership interests"); FRED terms under the site owner's reported consent (amendments A22, A24); used on the site owner's direction of 2026-12-22 ("yes, use all datasets from aqr and fred"; A24); derived statistics only. Cite: ${OECD_CITATION}. ${FRED_NOTICE}`;

/** The observations URL for a series at vintage v: keyless, as recorded in the manifest. */
export function fredObservationsUrl(id: string, v = FRED_V): string {
  return `https://${FRED_HOST}/fred/series/observations?series_id=${encodeURIComponent(id)}&realtime_start=${v}&realtime_end=${v}&file_type=json`;
}

/** The series metadata URL at vintage v: keyless. */
export function fredSeriesUrl(id: string, v = FRED_V): string {
  return `https://${FRED_HOST}/fred/series?series_id=${encodeURIComponent(id)}&realtime_start=${v}&realtime_end=${v}&file_type=json`;
}

/** The cache name of a series' canonical file at vintage v (fetch-common requires [\w.-]+). */
export const fredFileName = (id: string, v = FRED_V): string => `${id}.v${v.replaceAll("-", "")}.json`;

/** One FetchSpec per P13 series, sorted by id. */
export function fredSpecs(v = FRED_V): FetchSpec[] {
  return p13SeriesIds().map((id) => ({ source: FRED_SOURCE, name: fredFileName(id, v), url: fredObservationsUrl(id, v), licence: FRED_OECD_LICENCE }));
}

/** The P13 member and measure a FRED id belongs to; throws for any id P13 does not declare. */
export function fredSeriesRole(id: string): { member: P13Member; measure: "IRLT" | "IR3TIB" } {
  for (const m of P13_MEMBERS) {
    if (m.y10 === id) return { member: m, measure: "IRLT" };
    if (m.s3 === id) return { member: m, measure: "IR3TIB" };
  }
  throw new Error(`fred: ${id} is not a P13 series`);
}

const TITLE_PREFIX = {
  IRLT: "Interest Rates: Long-Term Government Bond Yields: 10-Year",
  IR3TIB: "Interest Rates: 3-Month or 90-Day Rates and Yields",
} as const;

// ---------------------------------------------------------------------------
// Canonical form
// ---------------------------------------------------------------------------

export type FredCanonical = { id: string; v: string; refArea: string; measure: "IRLT" | "IR3TIB"; title: string; obs: [Month, number | null][] };

type SeriesMeta = { id?: unknown; realtime_start?: unknown; realtime_end?: unknown; title?: unknown; frequency_short?: unknown; units_short?: unknown; seasonal_adjustment_short?: unknown; notes?: unknown };

/** Checks fred/series metadata against the declared series (A26): id, vintage, monthly, percent, not seasonally adjusted, the OECD's REF_AREA and MEASURE, and the title's measure. Returns the title. */
export function checkSeriesMeta(json: unknown, id: string, v: string): string {
  const seriess = (json as { seriess?: SeriesMeta[] })?.seriess;
  if (!Array.isArray(seriess) || seriess.length !== 1) throw new Error(`fred: ${id}: the metadata response has no single series`);
  const s = seriess[0];
  const { member, measure } = fredSeriesRole(id);
  const fail = (what: string) => new Error(`fred: ${id}: ${what}`);
  if (s.id !== id) throw fail(`metadata is for ${String(s.id)}`);
  if (s.realtime_start !== v || s.realtime_end !== v) throw fail(`metadata vintage ${String(s.realtime_start)}..${String(s.realtime_end)}, not ${v}`);
  if (s.frequency_short !== "M") throw fail(`frequency ${String(s.frequency_short)}, not monthly`);
  if (s.units_short !== "%") throw fail(`units ${String(s.units_short)}, not percent`);
  if (s.seasonal_adjustment_short !== "NSA") throw fail(`seasonal adjustment ${String(s.seasonal_adjustment_short)}, not NSA`);
  // Line endings normalised: IRLTLT01JPM156N's notes use CRLF, the other 73 LF (A30).
  const notes = (typeof s.notes === "string" ? s.notes : "").replace(/\r\n?/g, "\n");
  if (!new RegExp(`(^|\\n)REF_AREA: ${member.iso3}(\\n|$)`).test(notes)) throw fail(`the notes' REF_AREA is not ${member.iso3}`);
  if (!new RegExp(`(^|\\n)MEASURE: ${measure}(\\n|$)`).test(notes)) throw fail(`the notes' MEASURE is not ${measure}`);
  if (!/(^|\n)FREQ: M(\n|$)/.test(notes) || !/(^|\n)UNIT_MEASURE: PA(\n|$)/.test(notes)) throw fail("the notes do not say monthly, percent a year");
  if (!/All OECD data should be cited/.test(notes)) throw fail("the notes carry no OECD citation line");
  const title = typeof s.title === "string" ? s.title : "";
  if (!title.startsWith(TITLE_PREFIX[measure])) throw fail(`title "${title}" is not the ${measure} measure`);
  return title;
}

type Obs = { realtime_start?: unknown; realtime_end?: unknown; date?: unknown; value?: unknown };

/** fred/series/observations at vintage v as [month, value | null] pairs: monthly dates (day 01), increasing, one vintage, "." as missing. */
export function parseObservations(json: unknown, id: string, v: string): [Month, number | null][] {
  const j = json as { realtime_start?: unknown; realtime_end?: unknown; units?: unknown; count?: unknown; observations?: Obs[] };
  const fail = (what: string) => new Error(`fred: ${id}: ${what}`);
  if (j?.realtime_start !== v || j?.realtime_end !== v) throw fail(`observations vintage ${String(j?.realtime_start)}..${String(j?.realtime_end)}, not ${v}`);
  if (j.units !== "lin") throw fail(`observations in units ${String(j.units)}, not levels`);
  if (!Array.isArray(j.observations) || !j.observations.length) throw fail("no observations");
  if (j.count !== j.observations.length) throw fail(`${j.observations.length} observations of ${String(j.count)} (one page expected)`);
  const out: [Month, number | null][] = [];
  for (const o of j.observations) {
    if (o.realtime_start !== v || o.realtime_end !== v) throw fail(`an observation of another vintage (${String(o.realtime_start)})`);
    if (typeof o.date !== "string" || !/^\d{4}-\d{2}-01$/.test(o.date)) throw fail(`date ${String(o.date)} is not a month`);
    const month = o.date.slice(0, 7);
    if (out.length && month <= out[out.length - 1][0]) throw fail(`${month} follows ${out[out.length - 1][0]}`);
    let value: number | null;
    if (o.value === ".") value = null;
    else if (typeof o.value === "string" && /^-?\d+(\.\d+)?$/.test(o.value)) value = Number(o.value);
    else throw fail(`value ${JSON.stringify(o.value)} on ${month} is not a number or "."`);
    out.push([month, value]);
  }
  return out;
}

/** The canonical bytes stored in the cache for one series. Deterministic: the same vintage gives the same bytes. */
export function canonicalBytes(c: FredCanonical): Buffer {
  return Buffer.from(`${JSON.stringify({ id: c.id, v: c.v, refArea: c.refArea, measure: c.measure, title: c.title, obs: c.obs })}\n`);
}

/** A cached canonical file, parsed and checked against the declared series. */
export function parseCanonical(buf: Buffer, id: string): FredCanonical {
  const c = JSON.parse(buf.toString("utf8")) as FredCanonical;
  const { member, measure } = fredSeriesRole(id);
  if (c.id !== id || c.refArea !== member.iso3 || c.measure !== measure || !/^\d{4}-\d{2}-\d{2}$/.test(c.v) || !Array.isArray(c.obs)) throw new Error(`fred: cached ${id} is not its canonical file`);
  for (const [i, [m, x]] of c.obs.entries()) {
    if (!/^\d{4}-\d{2}$/.test(m) || (i && m <= c.obs[i - 1][0]) || !(x === null || Number.isFinite(x))) throw new Error(`fred: cached ${id}: bad observation ${i}`);
  }
  if (!canonicalBytes(c).equals(buf)) throw new Error(`fred: cached ${id} is not in canonical form`);
  return c;
}

// ---------------------------------------------------------------------------
// The keyed fetcher
// ---------------------------------------------------------------------------

export type FredFetchImpl = (url: string, init: RequestInit) => Promise<Response>;

/** An error's message and its causes' messages, joined. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let i = 0; e && i < 5; i++) {
    parts.push(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    e = e instanceof Error ? e.cause : undefined;
  }
  return parts.join(" <- ");
}

/** The keyed fetcher: called with a keyless observations URL, it returns the canonical bytes; preflight checks every series' metadata first (A30). */
export type FredKeyedFetcher = ((url: string) => Promise<Buffer>) & {
  /** Checks the key is set, then fetches and checks fred/series at v for every id, before any observation is requested. Returns the titles. */
  preflight: (ids: readonly string[], v?: string) => Promise<string[]>;
};

/**
 * The fetcher fetchToCache calls for a P13 series: given the keyless
 * observations URL, it fetches the series' metadata and observations with the
 * key, checks both, and returns the canonical bytes. `key` and `fetchImpl` are
 * for tests; by default the key is process.env.FRED_API_KEY.
 */
export function fredKeyedFetcher(opts: { key?: string; fetchImpl?: FredFetchImpl; pauseMs?: number; tries?: number; timeoutMs?: number } = {}): FredKeyedFetcher {
  const key = (opts.key ?? process.env.FRED_API_KEY ?? "").trim();
  const fetchImpl: FredFetchImpl = opts.fetchImpl ?? ((u, init) => fetch(u, init));
  const pauseMs = opts.pauseMs ?? 600;
  const tries = opts.tries ?? 3;
  const redact = (s: string) => (key ? s.split(key).join("[key]") : s);

  async function keyedJson(keyless: string): Promise<unknown> {
    const u = new URL(keyless);
    if (u.protocol !== "https:" || u.hostname !== FRED_HOST || u.port || !(FRED_PATHS as readonly string[]).includes(u.pathname)) {
      throw new Error(`fred: refused ${u.protocol}//${u.hostname}${u.pathname} (only https://${FRED_HOST}${FRED_PATHS.join(" and ")})`);
    }
    if ([...u.searchParams.keys()].some((k) => /api[_-]?key/i.test(k))) throw new Error("fred: the URL given already carries a key");
    u.searchParams.set("api_key", key);
    let last = "no response";
    for (let i = 0; i < tries; i++) {
      if (i) await sleep(1500 * i);
      let res: Response;
      try {
        res = await fetchImpl(u.toString(), { redirect: "error", signal: AbortSignal.timeout(opts.timeoutMs ?? 60000), headers: { accept: "application/json" } });
      } catch (error) {
        last = `request failed: ${errorText(error)}`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (key && buf.includes(key)) throw new Error(`fred: a response to ${u.pathname} contained the API key; refused`);
      if (res.status >= 300 && res.status < 400) throw new Error(`fred: ${u.pathname} answered with a redirect (${res.status}); refused`);
      if (!res.ok) {
        last = `${res.status} ${u.pathname}: ${buf.toString("utf8").slice(0, 160).replace(/\s+/g, " ")}`;
        if (res.status !== 429 && res.status < 500) break;
        continue;
      }
      try {
        return JSON.parse(buf.toString("utf8"));
      } catch {
        throw new Error(`fred: ${u.pathname} did not return JSON`);
      }
    }
    throw new Error(`fred: ${u.searchParams.get("series_id")}: ${last}`);
  }

  const noKey = () => new Error("fred: FRED_API_KEY is not set (npm run v2:fetch:fred loads it from .env.local); no request was made");
  const preflight = async (ids: readonly string[], v = FRED_V): Promise<string[]> => {
    if (!key) throw noKey();
    const titles: string[] = [];
    try {
      for (const id of ids) {
        fredSeriesRole(id);
        titles.push(checkSeriesMeta(await keyedJson(fredSeriesUrl(id, v)), id, v));
        if (pauseMs > 0) await sleep(pauseMs);
      }
    } catch (error) {
      throw new Error(redact(errorText(error)));
    }
    return titles;
  };
  const fetcher = async (url: string): Promise<Buffer> => {
    if (!key) throw noKey();
    try {
      const u = new URL(url);
      if (u.pathname !== "/fred/series/observations") throw new Error(`fred: ${u.pathname} is not the observations endpoint`);
      const id = u.searchParams.get("series_id") ?? "";
      const v = u.searchParams.get("realtime_start") ?? "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || u.searchParams.get("realtime_end") !== v) throw new Error(`fred: ${id}: the request is not pinned to one vintage`);
      const { member, measure } = fredSeriesRole(id);
      const title = checkSeriesMeta(await keyedJson(fredSeriesUrl(id, v)), id, v);
      if (pauseMs > 0) await sleep(pauseMs);
      const obs = parseObservations(await keyedJson(url), id, v);
      if (pauseMs > 0) await sleep(pauseMs);
      return canonicalBytes({ id, v, refArea: member.iso3, measure, title, obs });
    } catch (error) {
      // Never rethrow the original object: its message, cause or stack could carry the keyed URL.
      throw new Error(redact(errorText(error)));
    }
  };
  return Object.assign(fetcher, { preflight });
}

// ---------------------------------------------------------------------------
// Fetch and load
// ---------------------------------------------------------------------------

/** Fetch every P13 series, one after another, into .cache/v2/fred/ (canonical bytes; keyless URLs in the manifest). */
export async function fetchFred(deps: FetchDeps = {}, v = FRED_V): Promise<{ id: string; sha256: string; note: string; canonical: FredCanonical }[]> {
  let fetcher = deps.fetcher;
  if (!fetcher) {
    // A30: every series' metadata is checked before any observation is requested, so a mismatch stops the fetch before it records anything.
    const keyed = fredKeyedFetcher();
    await keyed.preflight(p13SeriesIds(), v);
    fetcher = keyed;
  }
  const out: { id: string; sha256: string; note: string; canonical: FredCanonical }[] = [];
  for (const spec of fredSpecs(v)) {
    const id = spec.name.slice(0, spec.name.indexOf(".v"));
    const r = await fetchToCache(spec, { ...deps, fetcher });
    out.push({ id, sha256: r.entry.sha256, note: fetchNote(r), canonical: parseCanonical(r.buf, id) });
  }
  return out;
}

type CacheOpts = { cacheDir?: string; manifestFile?: string };

/** The FRED files P13 reads, by series id: the pinned versions (A25 R4) when pins are given, else the latest cached copies; each with its manifest entry's URL and licence. */
export function loadFredSeries(pins: Readonly<Record<string, string>> | null, opts: CacheOpts & { v?: string } = {}): { series: Map<string, FredCanonical>; sources: { name: string; url: string; licence: string; sha256?: string }[] } {
  if (pins === undefined) throw new Error("fred: loadFredSeries needs the pins (A25 R4), or an explicit null outside the lab");
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const entries = readManifest(opts.manifestFile ?? MANIFEST_FILE).entries.filter((e) => e.source === FRED_SOURCE);
  const series = new Map<string, FredCanonical>();
  const sources: { name: string; url: string; licence: string; sha256?: string }[] = [];
  for (const spec of fredSpecs(opts.v)) {
    const id = spec.name.slice(0, spec.name.indexOf(".v"));
    let buf: Buffer | null;
    if (pins) {
      const sha = pins[spec.name];
      if (!sha) throw new Error(`fred: no pin for ${spec.name}`);
      buf = loadArchived(FRED_SOURCE, spec.name, sha, cacheDir);
    } else {
      buf = cached(FRED_SOURCE, spec.name, cacheDir);
      if (!buf) throw new Error(`no cached ${FRED_SOURCE}/${spec.name}: run npm run v2:fetch:fred (A24's one fetch)`);
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const entry = entries.filter((e) => e.name === spec.name && e.sha256 === sha256).pop();
    series.set(id, parseCanonical(buf, id));
    // The terms the code states (A11: a difference from the recorded terms is reported by staleTerms); the pinned SHA-256 when pinned.
    sources.push({ name: `${FRED_SOURCE}/${spec.name}`, url: entry?.url ?? spec.url, licence: FRED_OECD_LICENCE, ...(pins ? { sha256 } : {}) });
  }
  return { series, sources };
}

/** Spans and counts of the fetched series, for the fetch log: no values. */
export function describeFred(rows: { id: string; canonical: FredCanonical }[]): string[] {
  return rows.map(({ id, canonical }) => {
    const ok = canonical.obs.filter(([, x]) => x !== null);
    return `${id.padEnd(18)} ${ok.length ? `${ok[0][0]} .. ${ok[ok.length - 1][0]}` : "none"}  values ${ok.length}/${canonical.obs.length}`;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.error("fetch FRED and AQR with: npm run v2:fetch:fred (A24's one fetch)");
  process.exit(1);
}
