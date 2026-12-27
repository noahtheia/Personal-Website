import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { monthRange } from "../../regime/months.ts";
import { isHeldOut, quarantine } from "../quarantine.ts";
import { fetchOsap, OSAP_DOC_URL, OSAP_LICENCE, OSAP_LS_URL, type OsapLongShort } from "../../../scripts/v2/sources/osap.ts";
import { buildAnomalyPanel, buildAnomalyPanelFrom, osapSources, P9_BASIS, P9_EXCLUDED, P9_LABEL, P9_MIN_PREDICTORS, p9Label, p9MemberIds } from "./anomalies.ts";

const SOURCES = osapSources({ url: OSAP_LS_URL }, { url: OSAP_DOC_URL });

/** Deterministic uniform numbers in [0, 1) (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYN = Array.from({ length: 200 }, (_, j) => `Syn${String(j + 1).padStart(3, "0")}`);
const MONTHS = monthRange("1960-01", "1970-12");

/**
 * A synthetic parsed file: P9's six exclusions first, then 200 made-up predictors, 1960-01 .. 1970-12. Random
 * decimal returns with about 10% missing; no member has a return in the first 5 or the last 3 months, where only
 * the excluded Size and BM do.
 */
function synthetic(seed = 1): OsapLongShort {
  const u = rng(seed);
  const T = MONTHS.length;
  const columns = new Map<string, Float64Array>();
  for (const name of [...P9_EXCLUDED, ...SYN]) {
    const v = new Float64Array(T);
    const always = name === "Size" || name === "BM";
    for (let k = 0; k < T; k++) {
      const off = k < 5 || k >= T - 3;
      v[k] = (off && !always) || u() < 0.1 ? NaN : (u() - 0.5) * 0.08;
    }
    columns.set(name, v);
  }
  return { months: [...MONTHS], columns };
}

const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));

test("P9's members: every predictor except P7's six, in file order; the six and the column count are layout checks", () => {
  const cols = ["AM", "Size", "AOP", ...P9_EXCLUDED.filter((x) => x !== "Size"), ...SYN.slice(0, 194)];
  assert.equal(cols.length, 202);
  assert.deepEqual(p9MemberIds(cols), ["AM", "AOP", ...SYN.slice(0, 194)]);
  assert.deepEqual([...P9_EXCLUDED], ["Size", "BM", "BMdec", "Mom12m", "OperProf", "AssetGrowth"]);
  assert.equal(P9_MIN_PREDICTORS, 200);
  for (const x of P9_EXCLUDED) {
    assert.throws(() => p9MemberIds([...cols.filter((c) => c !== x), "Extra1"]), new RegExp(`no ${x} column`));
  }
  assert.throws(() => p9MemberIds([...P9_EXCLUDED, ...SYN.slice(0, 193)]), /199 predictor columns, fewer than 200/);
  assert.equal(p9MemberIds([...P9_EXCLUDED, ...SYN.slice(0, 194)]).length, 194);
});

test("each member's excess is its long-short return as published (decimal), with no T-bill subtracted", () => {
  const parsed = synthetic(7);
  const p = buildAnomalyPanelFrom(parsed, SOURCES);
  assert.equal(p.id, "P9");
  assert.equal(p.label, P9_LABEL);
  assert.equal(p.averaged, false);
  assert.deepEqual(p.sources, SOURCES);
  assert.deepEqual(
    p.members.map((m) => m.id),
    SYN,
  );
  const k0 = MONTHS.indexOf(p.months[0]);
  for (const m of p.members) {
    const raw = parsed.columns.get(m.id)!;
    assert.deepEqual(m.inputs, {});
    assert.equal(m.excess.length, p.months.length);
    for (let k = 0; k < p.months.length; k++) assert.ok(same(m.excess[k], raw[k0 + k]), `${m.id} ${p.months[k]}`);
  }
  // The only sources are OSAP's: no cash-rate file.
  assert.deepEqual(
    p.sources.map((s) => s.name),
    ["osap/PredictorLSretWide.parquet", "osap/SignalDoc.csv"],
  );
  assert.ok(p.sources.every((s) => s.licence === OSAP_LICENCE));
  assert.match(P9_BASIS, /no T-bill is subtracted/);
  assert.match(P9_BASIS, /percent per month, converted to decimal/);
  assert.match(P9_BASIS, /Month-end to month-end .*not averaged/);
  assert.match(P9_BASIS, /OSAP's "OP" implementation/);
  assert.match(P9_BASIS, /Gross of the portfolios' own trading costs/);
  assert.match(P9_BASIS, /through the release's end, 2025-12/);
  assert.match(P9_BASIS, /CC BY 4\.0/);
  assert.match(P9_BASIS, /Size, BM, BMdec, Mom12m, OperProf, AssetGrowth/);
  // The output does not alias the input.
  p.members[0].excess[0] = 123;
  assert.notEqual(parsed.columns.get(SYN[0])![k0], 123);
});

test("the calendar runs from the first to the last month some member has a return; excluded columns do not extend it, and NaN stays NaN", () => {
  const parsed = synthetic(3);
  const p = buildAnomalyPanelFrom(parsed, SOURCES);
  assert.equal(p.months[0], MONTHS[5]);
  assert.equal(p.months[p.months.length - 1], MONTHS[MONTHS.length - 4]);
  assert.deepEqual(p.months, monthRange(p.months[0], p.months[p.months.length - 1]));
  const nanIn = p.members.reduce((n, m) => n + m.excess.filter((x) => Number.isNaN(x)).length, 0);
  const nanRaw = SYN.reduce((n, id) => n + parsed.columns.get(id)!.slice(5, MONTHS.length - 3).filter((x) => Number.isNaN(x)).length, 0);
  assert.equal(nanIn, nanRaw);
  assert.ok(nanIn > 0);
  // A member with no return at all is kept, all NaN (membership is by rule, not by data).
  const empty = synthetic(3);
  empty.columns.set(SYN[10], new Float64Array(MONTHS.length).fill(NaN));
  const q = buildAnomalyPanelFrom(empty, SOURCES);
  assert.ok(q.members.find((m) => m.id === SYN[10])!.excess.every((x) => Number.isNaN(x)));
});

test("no look-ahead: a member's value at month t depends only on the return dated t, so data after t change nothing up to t", () => {
  const parsed = synthetic(11);
  const full = buildAnomalyPanelFrom(parsed, SOURCES);
  for (const t of [20, 47, 90, MONTHS.length - 4]) {
    // Truncated at t.
    const cut: OsapLongShort = { months: MONTHS.slice(0, t + 1), columns: new Map([...parsed.columns].map(([k, v]) => [k, v.slice(0, t + 1)])) };
    const early = buildAnomalyPanelFrom(cut, SOURCES);
    // Everything after t replaced by other random returns.
    const u = rng(t);
    const changed: OsapLongShort = { months: [...MONTHS], columns: new Map([...parsed.columns].map(([k, v]) => [k, v.map((x, j) => (j > t && Number.isFinite(x) ? (u() - 0.5) * 0.2 : x))])) };
    const other = buildAnomalyPanelFrom(changed, SOURCES);
    for (let k = 0; k < early.months.length; k++) {
      const kf = full.months.indexOf(early.months[k]);
      assert.ok(kf >= 0);
      full.members.forEach((m, j) => {
        assert.ok(same(early.members[j].excess[k], m.excess[kf]), `t ${t}: ${m.id} ${early.months[k]}`);
        assert.ok(same(other.members[j].excess[kf], m.excess[kf]), `t ${t}: ${m.id} ${early.months[k]} after a change past t`);
      });
    }
  }
});

test("source lines: each OSAP file's manifest key and recorded URL, with the terms the code states", () => {
  assert.deepEqual(osapSources({ url: "https://example.org/ls" }, { url: "https://example.org/doc" }), [
    { name: "osap/PredictorLSretWide.parquet", url: "https://example.org/ls", licence: OSAP_LICENCE },
    { name: "osap/SignalDoc.csv", url: "https://example.org/doc", licence: OSAP_LICENCE },
  ]);
});

test("bad input fails loudly: gaps in the calendar, a short column, no data", () => {
  const gap = synthetic(5);
  gap.months[40] = "1990-01";
  assert.throws(() => buildAnomalyPanelFrom(gap, SOURCES), /1990-01 follows 1963-04/);
  const short = synthetic(5);
  short.columns.set(SYN[3], new Float64Array(10));
  assert.throws(() => buildAnomalyPanelFrom(short, SOURCES), /Syn004 does not span the 132 months/);
  const none = synthetic(5);
  for (const id of SYN) none.columns.set(id, new Float64Array(MONTHS.length).fill(NaN));
  assert.throws(() => buildAnomalyPanelFrom(none, SOURCES), /no member has a return in any month/);
});

test("labels: the acronym and SignalDoc.csv's long description, or the acronym alone", () => {
  const labels = new Map([
    ["Syn001", "Days with zero trades"],
    ["Syn002", "Days with zero trades"],
    ["Syn003", "  "],
  ]);
  assert.equal(p9Label("Syn001", labels), "Syn001: Days with zero trades");
  assert.equal(p9Label("Syn003", labels), "Syn003");
  assert.equal(p9Label("Syn004", labels), "Syn004");
  const p = buildAnomalyPanelFrom(synthetic(2), SOURCES, labels);
  assert.deepEqual(
    p.members.slice(0, 4).map((m) => m.label),
    ["Syn001: Days with zero trades", "Syn002: Days with zero trades", "Syn003", "Syn004"],
  );
});

test("P9 takes the member holdout and the time holdout (amendment A17)", () => {
  const months = monthRange("1960-01", "1966-12");
  const parsed: OsapLongShort = { months, columns: new Map([...P9_EXCLUDED, ...SYN].map((id, j) => [id, Float64Array.from(months, (_, k) => ((j + k) % 7) / 1000)])) };
  const q = quarantine(buildAnomalyPanelFrom(parsed, SOURCES), "explore");
  const held = SYN.filter((id) => isHeldOut("P9", id));
  assert.ok(held.length > 50 && held.length < 150);
  assert.deepEqual([...q.heldOut].sort(), [...held].sort());
  assert.deepEqual(
    q.members.map((m) => m.id),
    SYN.filter((id) => !isHeldOut("P9", id)),
  );
  const k64 = months.indexOf("1964-01");
  for (const m of q.members) {
    assert.ok(m.excess.subarray(0, k64).every((x) => Number.isNaN(x)), m.id);
    assert.ok(m.excess.subarray(k64).every((x) => Number.isFinite(x)), m.id);
  }
});

// Synthetic full-width parquet (written with hyparquet-writer outside the repository; numbers made up): ZSTD,
// `date` then 200 DOUBLE predictors, P9's six exclusions first and then Syn001 .. Syn194; rows dated 1963-12-31,
// 1964-01-31, 1964-02-28, 1964-03-31; value(j, i) = ((7j + 3i) mod 11) − 4.75 percent for column j in row i,
// except that row 0 has values only in the six exclusions and Syn001 is null in row 2.
const FULL = readFileSync(path.join(import.meta.dirname, "..", "..", "..", "scripts", "fixtures", "v2", "osap", "ls-wide-200.parquet"));
const SMALL = readFileSync(path.join(import.meta.dirname, "..", "..", "..", "scripts", "fixtures", "v2", "osap", "ls-wide-zstd.parquet"));
const DOC = "Acronym,LongDescription,Return,T-Stat\nSyn001,First synthetic signal,9.9,9.9\nSize,Size,9.9,9.9\n";

function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "v2p9-"));
  return { cacheDir: path.join(dir, "cache"), manifestFile: path.join(dir, "research", "manifest.json") };
}

test("P9 from the cache: the fetched OSAP files, their manifest entries as source lines, labels from SignalDoc.csv", async () => {
  const sb = sandbox();
  await assert.rejects(buildAnomalyPanel(sb), /no cached osap\/PredictorLSretWide\.parquet/);
  const fetcher = async (url: string) => (url === OSAP_LS_URL ? FULL : Buffer.from(DOC));
  await fetchOsap({ ...sb, fetcher }, 0);
  const p = await buildAnomalyPanel(sb);
  assert.deepEqual(p.months, ["1964-01", "1964-02", "1964-03"]);
  assert.equal(p.members.length, 194);
  assert.deepEqual(
    p.members.map((m) => m.id),
    SYN.slice(0, 194),
  );
  assert.equal(p.members[0].label, "Syn001: First synthetic signal");
  assert.equal(p.members[1].label, "Syn002");
  const value = (j: number, i: number) => ((7 * j + 3 * i) % 11) - 4.75;
  p.members.forEach((m, n) => {
    const j = n + 6;
    for (let i = 1; i <= 3; i++) {
      if (m.id === "Syn001" && i === 2) assert.ok(Number.isNaN(m.excess[i - 1]));
      else assert.equal(m.excess[i - 1], value(j, i) / 100, `${m.id} row ${i}`);
    }
  });
  assert.deepEqual(p.sources, SOURCES);
  assert.equal(p.averaged, false);

  // Fewer than 200 predictors: the layout check stops the build.
  const sb2 = sandbox();
  await fetchOsap({ ...sb2, fetcher: async (url: string) => (url === OSAP_LS_URL ? SMALL : Buffer.from(DOC)) }, 0);
  await assert.rejects(buildAnomalyPanel(sb2), /5 predictor columns, fewer than 200/);
  // Cached bytes the manifest does not record.
  await assert.rejects(buildAnomalyPanel({ cacheDir: sb.cacheDir, manifestFile: path.join(sb.cacheDir, "none.json") }), /is not in the manifest; fetch it again/);
});
