// Tests for lib/regime/realtime.ts on synthetic data only (no cache read):
// the observation-month table, the isolated-gap rule and knownValue, ALFRED
// as-of reconstruction (observation t − 1 read explicitly, shutdown vintages,
// rebasing inside one vintage, pseudo-real-time), RET_* members from the
// predictor copy, state splice checks, data health and the official month,
// daily completeness, marketsAsOf, nextOfficialUpdate and inputsSha256.

import { test } from "node:test";
import assert from "node:assert/strict";
import { coordinate, groupLag, seriesDef, type MemberConfig } from "./config.ts";
import { N_TARGETS, TARGET_INDEX, calIndex, makeCalendar, type Calendar, type ReturnsBook, type SeriesBook, type SpliceCheck } from "./engine-types.ts";
import { COORD_IDS } from "./ids.ts";
import { addDays, type AlfredRow, type RegimeInputs } from "./sources.ts";
import { addMonths, lastDay, monthRange } from "./months.ts";
import {
  dataHealth,
  determineOfficialMonth,
  fillIsolatedGaps,
  inputsSha256,
  knownValue,
  mainObsMonth,
  marketsAsOf,
  memberRawAt,
  nextOfficialUpdate,
  obsMonthsAt,
  observationMonth,
  pseudoVintageDate,
  resolveSeries,
  stateSpliceChecks,
  vintageAt,
  type CandidateBuild,
} from "./realtime.ts";
import { buildPanel } from "./state.ts";
import type { DailySeries, Month, MonthlySeries } from "./types.ts";

// ---------------------------------------------------------------- synthetic data

/** Deterministic uniform(0, 1) generator (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normals(seed: number): () => number {
  const u = rng(seed);
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

const OPEN = "9999-12-31";
const EMPTY_M: MonthlySeries = { start: "1900-01", values: [] };
const EMPTY_D: DailySeries = { dates: [], values: [] };

/** Weekdays of month m. */
function weekdays(m: Month): string[] {
  const out: string[] = [];
  for (let d = `${m}-01`; d <= lastDay(m); d = addDays(d, 1)) {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) out.push(d);
  }
  return out;
}

/** ALFRED rows from vintages (each vintage restates every observation it holds; NaN = "."). */
function rowsFromVintages(vs: { date: string; values: Record<Month, number> }[]): AlfredRow[] {
  const rows: AlfredRow[] = [];
  vs.forEach((v, i) => {
    const end = i + 1 < vs.length ? addDays(vs[i + 1].date, -1) : OPEN;
    for (const [obs, value] of Object.entries(v.values)) rows.push({ obs, value, rtStart: v.date, rtEnd: end });
  });
  return rows;
}

/**
 * Synthetic RegimeInputs for every series the coordinates read, start..end.
 * Macro series are published by the 15th of the next month (ALFRED rows: a
 * first print revised once a month later when `revise`).
 */
function synthInputs(start: Month, end: Month, seed = 11, revise = true): RegimeInputs {
  const z = normals(seed);
  const months = monthRange(start, end);
  const n = months.length;
  const level = (x0: number, drift: number, vol: number) => {
    let x = x0;
    return months.map(() => (x *= Math.exp(drift + vol * z())));
  };
  const rate = (x0: number, vol: number, lo: number, hi: number) => {
    let x = x0;
    return months.map(() => (x = Math.min(hi, Math.max(lo, x + 0.05 * (x0 - x) + vol * z()))));
  };
  const series = (values: number[]): MonthlySeries => ({ start, values });
  const alfred = (vals: number[]): AlfredRow[] => {
    const rows: AlfredRow[] = [];
    for (let i = 0; i < n; i++) {
      const pub = `${addMonths(months[i], 1)}-15`;
      if (revise && i < n - 1) {
        const next = `${addMonths(months[i], 2)}-15`;
        rows.push({ obs: months[i], value: vals[i] * (1 + 0.004 * z()), rtStart: pub, rtEnd: addDays(next, -1) });
        rows.push({ obs: months[i], value: vals[i], rtStart: next, rtEnd: OPEN });
      } else rows.push({ obs: months[i], value: vals[i], rtStart: pub, rtEnd: OPEN });
    }
    return rows;
  };
  const ff = rate(4, 0.25, 0.1, 12);
  const gs10 = rate(5, 0.2, 1, 12);
  const aaa = gs10.map((v) => v + 0.6 + 0.1 * z());
  const baa = aaa.map((v) => v + 0.9 + 0.15 * z());
  const dates: string[] = [];
  const rets: number[] = [];
  months.forEach((m, i) => {
    const vol = 0.006 + 0.004 * Math.abs(Math.sin(i / 7));
    for (const d of weekdays(m)) {
      dates.push(d);
      rets.push(0.0003 + vol * z());
    }
  });
  return {
    french: { dailyMkt: { dates, values: rets } },
    shiller: { p: series(level(100, 0.005, 0.04)), e: series(level(5, 0.004, 0.01)), cpi: EMPTY_M, notes: [], excluded: { p: [], cpi: [] } },
    yahoo: { monthly: {}, daily: { "^GSPC": EMPTY_D } },
    fred: {
      monthly: {
        CPIAUCNS: series(level(30, 0.003, 0.003)),
        CPILFENS: series(level(30, 0.003, 0.002)),
        SAHMREALTIME: series(rate(0.3, 0.1, -1, 4)),
        FEDFUNDS: series(ff),
        GS1: series(ff.map((v) => v + 0.2 * z())),
        GS10: series(gs10),
        TB3MS: series(ff.map((v) => Math.max(0, v - 0.2 + 0.1 * z()))),
        BAA: series(baa),
        AAA: series(aaa),
        BAA10YM: series(baa.map((v, i) => v - gs10[i])),
        USREC: series(months.map(() => 0)),
      },
      monthEnd: {
        DGS1: series(ff.map((v) => v + 0.2 * z())),
        DGS2: series(ff.map((v) => v + 0.3 * z())),
        DGS5: series(gs10.map((v) => v - 0.3)),
        DGS10: series(gs10),
        DGS1MO: series(ff.map((v) => v - 0.1)),
        T10YIE: series(months.map(() => 2.2 + 0.2 * z())),
      },
      daily: {},
    },
    alfred: { INDPRO: alfred(level(50, 0.002, 0.01)), PAYEMS: alfred(level(60000, 0.0015, 0.003)), UNRATE: alfred(rate(5.5, 0.15, 3, 11)) },
    manifest: {},
    missing: [],
  } as unknown as RegimeInputs;
}

/** A synthetic returns book on cal: rPred and r deliberately different; legs available at D unless told otherwise. */
function synthReturns(cal: Calendar, seed = 5): ReturnsBook {
  const z = normals(seed);
  const rPred = Array.from({ length: N_TARGETS }, () => Float64Array.from({ length: cal.n }, () => 0.005 + 0.04 * z()));
  const r = rPred.map((v) => v.map((x) => -x + 0.001));
  return {
    cal,
    blind: false,
    spliceShift: 0,
    cash: new Float64Array(cal.n).fill(0.003),
    parBond: new Float64Array(cal.n).fill(0.004),
    r,
    rPred,
    availableAtD: new Array(N_TARGETS).fill(true),
    segment: Array.from({ length: N_TARGETS }, () => new Int8Array(cal.n)),
    tailFrom: new Array(N_TARGETS).fill(-1),
    stale: new Array(N_TARGETS).fill(null),
    splices: [],
  };
}

const level = (series: string, obsLag = 1): MemberConfig => ({ id: "x", label: "x", sign: 1, unit: "pct", combine: { kind: "single" }, inputs: [{ series, obsLag, transform: { kind: "level" } }] });
const yoy = (series: string, obsLag = 1): MemberConfig => ({ id: "y", label: "y", sign: 1, unit: "pct", combine: { kind: "single" }, inputs: [{ series, obsLag, transform: { kind: "yoy", months: 12 } }] });

// ---------------------------------------------------------------- observation months

test("observation-month table at D = 2026-11", () => {
  const D: Month = "2026-11";
  const expected: Record<string, Month[]> = {
    g_lvl: ["2026-10"],
    g_mom: ["2026-10"],
    i_lvl: ["2026-10"],
    i_mom: ["2026-10"],
    p_stance: ["2026-11", "2026-10"],
    p_path: ["2026-11"],
    p_mom: ["2026-11"],
    m_growth: ["2026-11"],
    m_infl: ["2026-11"],
    v_eq: ["2026-11", "2026-10", "2026-05"],
    v_bond: ["2026-11", "2026-10"],
    v_credit: ["2026-11"],
    s_vol: ["2026-11"],
    s_credit: ["2026-11"],
  };
  assert.deepEqual(obsMonthsAt(D), expected);
  const main: Record<string, Month> = { g_lvl: "2026-10", g_mom: "2026-10", i_lvl: "2026-10", i_mom: "2026-10", p_stance: "2026-11", p_path: "2026-11", p_mom: "2026-11", m_growth: "2026-11", m_infl: "2026-11", v_eq: "2026-11", v_bond: "2026-11", v_credit: "2026-11", s_vol: "2026-11", s_credit: "2026-11" };
  for (const c of COORD_IDS) assert.equal(mainObsMonth(c, D), main[c], c);
  assert.equal(observationMonth("INDPRO", D), "2026-10");
  assert.equal(observationMonth("CPILFENS", D), "2026-10");
  assert.equal(observationMonth("GS10", D), "2026-11");
  assert.equal(observationMonth("SHILLER_E", D), "2026-05");
  assert.equal(observationMonth("GS10", D, 3), "2026-08");
  assert.throws(() => observationMonth("USREC", D), /reference/);
  // Every coordinate input's configured lag is its timing group's lag (macro inputs of market coordinates included).
  for (const c of COORD_IDS)
    for (const m of coordinate(c).members)
      for (const i of m.inputs) {
        assert.equal(i.obsLag, groupLag(seriesDef(i.series).group), `${c}/${m.id}/${i.series}`);
        assert.equal(observationMonth(i.series, D), addMonths(D, -i.obsLag));
      }
});

// ---------------------------------------------------------------- isolated gaps

test("isolated gaps: one month filled log-linearly, longer gaps and ends not filled; knownValue waits for the right neighbour", () => {
  const s: MonthlySeries = { start: "2025-01", values: [NaN, 100, NaN, 121, NaN, NaN, 130, -1, NaN, 3, NaN] };
  const f = fillIsolatedGaps(s);
  assert.equal(f.values[2], Math.exp(Math.log(100) + 0.5 * (Math.log(121) - Math.log(100))));
  assert.ok(Math.abs(f.values[2] - 110) < 1e-9);
  assert.deepEqual([...f.filled], [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.ok(Number.isNaN(f.values[0]) && Number.isNaN(f.values[4]) && Number.isNaN(f.values[5]) && Number.isNaN(f.values[10]));
  assert.equal(f.values[8], 1, "a neighbour ≤ 0 gives a linear fill");
  assert.equal(f.last, "2025-10");
  assert.deepEqual(s.values.slice(0, 3).map(String), ["NaN", "100", "NaN"], "input untouched");

  // The CPI shutdown case: Oct 2025 never published. Newest known observation Oct (decision Nov): missing; Nov known (decision Dec): filled.
  const cpi = fillIsolatedGaps({ start: "2025-08", values: [320, 321, NaN, 323] });
  assert.ok(Number.isNaN(knownValue(cpi, "2025-10", "2025-09")));
  assert.ok(Number.isNaN(knownValue(cpi, "2025-10", "2025-10")), "filled month hidden until its right neighbour is known");
  assert.equal(knownValue(cpi, "2025-10", "2025-11"), Math.exp(Math.log(321) + 0.5 * (Math.log(323) - Math.log(321))));
  assert.ok(Math.abs(knownValue(cpi, "2025-10", "2025-11") - Math.sqrt(321 * 323)) < 1e-9);
  assert.equal(knownValue(cpi, "2025-09", "2025-09"), 321);
  assert.ok(Number.isNaN(knownValue(cpi, "2025-11", "2025-10")), "after the newest known month");
  assert.ok(Number.isNaN(knownValue(cpi, "2025-07", "2025-12")), "before the start");
});

// ---------------------------------------------------------------- ALFRED as-of reconstruction

const base = (m: Month) => 100 + monthRange("1960-01", m).length - 1;
const vintage = (date: string, to: Month, f: (m: Month) => number = base) => ({ date, values: Object.fromEntries(monthRange("1960-01", to).map((m) => [m, f(m)])) as Record<Month, number> });
const ALFRED_ROWS = rowsFromVintages([
  vintage("1961-01-15", "1960-12"),
  vintage("1961-02-15", "1961-01"),
  // 1961-like: published 20 Mar already holding March (observation t at decision 1961-03).
  vintage("1961-03-20", "1961-03", (m) => (m === "1961-03" ? 999 : base(m))),
  // Shutdown-like: the vintage in force at the end of May stops at March (t − 2).
  vintage("1961-05-01", "1961-03"),
  // Rebased ×2, with January missing inside the vintage.
  vintage("1961-06-15", "1961-05", (m) => (m === "1961-01" ? NaN : 2 * base(m))),
]);

function alfredBook(): SeriesBook {
  const cal = makeCalendar("1960-01", "1961-12");
  return { cal, D: cal.end, latestDate: lastDay(cal.end), series: { INDPRO: { id: "INDPRO", kind: "alfred", lag: 1, release: "g17", rows: ALFRED_ROWS, firstVintage: "1961-01-15" } } };
}

test("ALFRED as of lastDay(t): observation t − 1 read explicitly; shutdown vintage gives a missing value", () => {
  const book = alfredBook();
  const at = (t: Month, knownAt = lastDay(t)) => memberRawAt(book, level("INDPRO"), t, knownAt);
  assert.deepEqual(at("1961-01"), { value: 111, pseudo: false }, "vintage of 15 Jan, observation Dec");
  assert.deepEqual(at("1961-02"), { value: 112, pseudo: false });
  assert.deepEqual(at("1961-03"), { value: 113, pseudo: false }, "the vintage already holds March: February is read, not the last value");
  assert.deepEqual(at("1961-04"), { value: 999, pseudo: false });
  const may = at("1961-05");
  assert.ok(Number.isNaN(may.value) && !may.pseudo, "vintage ends at t − 2: missing");
});

test("ALFRED: transforms inside one vintage (rebasing), gap fill inside the vintage, pseudo-real-time before the first vintage", () => {
  const book = alfredBook();
  // Decision 1961-06: vintage of 15 Jun (×2 rebased); y/y of May inside it.
  const y = memberRawAt(book, yoy("INDPRO"), "1961-06", "1961-06-30");
  assert.equal(y.value, 100 * ((2 * base("1961-05")) / (2 * base("1960-05")) - 1));
  // Inside that vintage January is missing and filled from its neighbours.
  const v = vintageAt(ALFRED_ROWS, "1961-06-30", book.latestDate);
  const jan = calIndex(makeCalendar(v.series.start, "1961-12"), "1961-01");
  assert.equal(v.series.filled[jan], 1);
  assert.equal(v.series.values[jan], Math.exp(Math.log(2 * base("1960-12")) + 0.5 * (Math.log(2 * base("1961-02")) - Math.log(2 * base("1960-12")))));
  assert.equal(v.pseudo, false);
  // Read later (revised): decision 1961-02 as known at 30 Jun reads the filled January of that vintage.
  assert.equal(memberRawAt(book, level("INDPRO"), "1961-02", "1961-06-30").value, v.series.values[jan]);
  // Before the first vintage: the latest vintage (at lastDay(D)), same lag, flagged.
  const p = memberRawAt(book, level("INDPRO"), "1960-12", "1960-12-31");
  assert.deepEqual(p, { value: 2 * base("1960-11"), pseudo: true });
  assert.equal(vintageAt(ALFRED_ROWS, "1960-06-30", book.latestDate).pseudo, true);
  // knownAt is capped at lastDay(D): nothing after D is read.
  assert.deepEqual(memberRawAt(book, level("INDPRO"), "1961-06", "2030-01-31"), memberRawAt(book, level("INDPRO"), "1961-06", "1961-12-31"));
  // A cache returns the same vectors.
  const cache = new Map();
  assert.equal(vintageAt(ALFRED_ROWS, "1961-03-31", book.latestDate, cache, "INDPRO"), vintageAt(ALFRED_ROWS, "1961-03-31", book.latestDate, cache, "INDPRO"));
});

test("pseudo-real-time vintage: lastDay(min(D, evaluatedFrom − 1)), never before the first vintage", () => {
  // First vintage 1955-05-06; the pre-vintage observations are revised on 1980-06-06.
  const rows: AlfredRow[] = [
    { obs: "1955-03", value: 10, rtStart: "1955-05-06", rtEnd: "1980-06-05" },
    { obs: "1955-03", value: 11, rtStart: "1980-06-06", rtEnd: "9999-12-31" },
    { obs: "1955-04", value: 20, rtStart: "1955-05-06", rtEnd: "9999-12-31" },
  ];
  assert.equal(pseudoVintageDate(rows, "1960-01-31"), "1960-01-31", "D before evaluatedFrom − 1: lastDay(D)");
  assert.equal(pseudoVintageDate(rows, "1971-12-31"), "1971-12-31");
  assert.equal(pseudoVintageDate(rows, "2026-11-30"), "1971-12-31", "later runs: the 1971-12-31 vintage");
  assert.equal(pseudoVintageDate(rows, "1955-04-30"), null, "no vintage by latestDate");
  assert.equal(pseudoVintageDate([], "2026-11-30"), null);
  assert.equal(pseudoVintageDate([{ obs: "1990-01", value: 1, rtStart: "1990-02-15", rtEnd: "9999-12-31" }], "2026-11-30"), "1990-02-15", "first vintage after the cutoff: the first vintage");
  const v = vintageAt(rows, "1952-01-31", "2026-11-30");
  assert.equal(v.pseudo, true);
  assert.equal(v.series.values[0], 10, "the revision of 1980 is not read");
  assert.equal(vintageAt(rows, "1981-01-31", "2026-11-30").series.values[0], 11, "real-time months read their own vintage");
});

// ---------------------------------------------------------------- series book

test("resolveSeries takes RET_* from rPred (the predictor copy), never r", () => {
  const cal = makeCalendar("2000-01", "2001-12");
  const returns = synthReturns(cal);
  const inputs = synthInputs("1999-01", "2001-12");
  const book = resolveSeries(inputs, returns, cal);
  const eq = TARGET_INDEX.EQ;
  const s = book.series.RET_EQ;
  assert.equal(s.kind, "monthly");
  if (s.kind !== "monthly") return;
  assert.deepEqual(s.data.values, [...returns.rPred[eq]]);
  const member = coordinate("m_growth").members.find((m) => m.id === "eq_excess_6m")!;
  const t = calIndex(cal, "2001-06");
  let sum = 0;
  for (let k = 5; k >= 0; k--) sum += returns.rPred[eq][t - k];
  assert.equal(memberRawAt(book, member, "2001-06", lastDay("2001-06")).value, sum);
  const cm = coordinate("m_infl").members.find((m) => m.id === "commodities_6m")!;
  const rCm = returns.r[TARGET_INDEX.CM];
  let wrong = 0;
  for (let k = 5; k >= 0; k--) wrong += rCm[t - k];
  assert.notEqual(memberRawAt(book, cm, "2001-06", lastDay("2001-06")).value, wrong);
  // Nothing after D: series are cut at the calendar's end.
  const fed = book.series.FEDFUNDS;
  assert.ok(fed.kind === "monthly" && fed.data.values.length === monthRange(fed.data.start, cal.end).length);
});

test("daily data enter only complete months; marketsAsOf; nextOfficialUpdate", () => {
  const cal = makeCalendar("1990-01", "1990-04");
  // French daily (whole months only) through February, then the ^GSPC tail through 12 April.
  const frDates = ["1990-01", "1990-02"].flatMap(weekdays);
  const fr = { dates: frDates, values: frDates.map((_, i) => 0.01 * Math.sin(i)) };
  const gDates = ["1990-01", "1990-02", "1990-03"].flatMap(weekdays).concat(weekdays("1990-04").filter((d) => d <= "1990-04-12"));
  const closes = gDates.map((_, i) => 300 * Math.exp(0.01 * Math.cos(i)));
  const inputs = (gspc: DailySeries, fetchedAt?: string) =>
    ({ ...synthInputs("1989-01", "1990-04"), french: { dailyMkt: fr }, yahoo: { monthly: {}, daily: { "^GSPC": gspc } }, manifest: fetchedAt ? { "yahoo/^GSPC": { fetchedAt, lastObs: "x", sha256: "x", url: "u" } } : {} }) as unknown as RegimeInputs;
  const book = resolveSeries(inputs({ dates: gDates, values: closes }), synthReturns(cal), cal);
  assert.equal(marketsAsOf(book), "1990-03-30", "April is in progress (no later date, last weekday missing)");
  const vol = coordinate("s_vol").members[0];
  assert.ok(Number.isNaN(memberRawAt(book, vol, "1990-04", lastDay("1990-04")).value));
  const march = gDates.map((d, i) => (d.startsWith("1990-03") ? closes[i] / closes[i - 1] - 1 : NaN)).filter((r) => !Number.isNaN(r));
  const ss = march.reduce((s, r) => s + r * r, 0);
  assert.equal(memberRawAt(book, vol, "1990-03", lastDay("1990-03")).value, Math.log(Math.sqrt((252 / march.length) * ss)));
  const feb = fr.values.slice(frDates.indexOf("1990-02-01"));
  assert.equal(memberRawAt(book, vol, "1990-02", lastDay("1990-02")).value, Math.log(Math.sqrt((252 / feb.length) * feb.reduce((s, r) => s + r * r, 0))), "French serves February");
  // With a manifest, a Yahoo month is complete only when fetched after its last day.
  const fullApril = ["1990-01", "1990-02", "1990-03", "1990-04"].flatMap(weekdays);
  const g2 = { dates: fullApril, values: fullApril.map((_, i) => 300 + i) };
  assert.equal(marketsAsOf(resolveSeries(inputs(g2, "1990-04-30T20:00:00Z"), synthReturns(cal), cal)), "1990-03-30", "fetched on the month's last day: April incomplete");
  assert.equal(marketsAsOf(resolveSeries(inputs(g2, "1990-05-01T14:00:00Z"), synthReturns(cal), cal)), "1990-04-30");
  assert.equal(nextOfficialUpdate("2026-11"), "2027-01-01");
  assert.equal(nextOfficialUpdate("2026-12"), "2027-02-01");
});

test("inputsSha256 covers the inputs as used through D only (R4): data, vintages and fetches after lastDay(D) leave it unchanged", () => {
  const D: Month = "2026-10";
  const e = (sha: string, fetchedAt = "2026-12-20T10:00:00Z") => ({ fetchedAt, lastObs: "2026-11", sha256: sha, url: "https://example.org" });
  const base = (): RegimeInputs => {
    const x = synthInputs("2024-01", "2026-11", 31);
    x.manifest = { "fred/GS10": e("aa"), "yahoo/^GSPC": e("bb") };
    return x;
  };
  const h0 = inputsSha256(base(), D);
  assert.match(h0, /^[0-9a-f]{64}$/);
  const same = (label: string, edit: (x: RegimeInputs) => void) => {
    const x = base();
    edit(x);
    assert.equal(inputsSha256(x, D), h0, label);
  };
  const differs = (label: string, edit: (x: RegimeInputs) => void) => {
    const x = base();
    edit(x);
    assert.notEqual(inputsSha256(x, D), h0, label);
  };
  const last = (s: MonthlySeries) => s.values.length - 1;
  // After D: none of these can reach a run at D.
  same("a revised value after D", (x) => (x.fred.monthly.GS10.values[last(x.fred.monthly.GS10)] += 0.5));
  same("a new daily bar after D", (x) => {
    x.french.dailyMkt.dates.push("2026-12-01");
    x.french.dailyMkt.values.push(0.01);
  });
  same("a vintage published after lastDay(D)", (x) => x.alfred.PAYEMS.push({ obs: "2026-10", value: 1, rtStart: "2026-11-15", rtEnd: "9999-12-31" }));
  same("a row closed by a vintage after lastDay(D)", (x) => {
    const r = x.alfred.UNRATE.find((row) => row.rtEnd === "9999-12-31" && row.rtStart <= "2026-10-31")!;
    r.rtEnd = "2026-11-20";
  });
  same("a refetch after lastDay(D) with new bytes", (x) => (x.manifest = { "yahoo/^GSPC": e("bx", "2026-12-21T09:00:00Z"), "fred/GS10": e("ax") }));
  same("key order", (x) => {
    const { fred, alfred, ...rest } = x;
    Object.assign(x, { alfred, fred, ...rest });
  });
  // Through D: every one of these can change a run at D.
  differs("a value at D", (x) => (x.fred.monthly.GS10.values[last(x.fred.monthly.GS10) - 1] += 0.5));
  differs("a vintage published by lastDay(D)", (x) => x.alfred.PAYEMS.push({ obs: "2026-09", value: 1, rtStart: "2026-10-30", rtEnd: "9999-12-31" }));
  differs("a daily bar inside D", (x) => (x.french.dailyMkt.values[x.french.dailyMkt.dates.indexOf("2026-10-15")] += 0.01));
  differs("the first data after D disappears (month-end completeness can depend on it)", (x) => {
    x.fred.monthly.GS10 = { start: x.fred.monthly.GS10.start, values: x.fred.monthly.GS10.values.slice(0, -1) };
  });
  differs("a fetch inside D (completeDaily compares it with month ends)", (x) => (x.manifest["yahoo/^GSPC"] = e("bb", "2026-10-20T10:00:00Z")));
  differs("a missing item", (x) => (x.missing = ["yahoo/SPY"]));
  // An unchanged hash means an unchanged series book at D (spot check through resolveSeries).
  const a = base();
  const b = base();
  b.fred.monthly.GS10.values[last(b.fred.monthly.GS10)] += 0.5;
  b.alfred.PAYEMS.push({ obs: "2026-10", value: 1, rtStart: "2026-11-15", rtEnd: "9999-12-31" });
  const cal = makeCalendar("2024-01", D);
  const ra = resolveSeries(a, synthReturns(cal), cal);
  const rb = resolveSeries(b, synthReturns(cal), cal);
  const gs = (bk: SeriesBook) => (bk.series.GS10.kind === "monthly" ? Array.from(bk.series.GS10.data.values) : []);
  assert.deepEqual(gs(rb), gs(ra));
  const pay = (bk: SeriesBook) => (bk.series.PAYEMS.kind === "alfred" ? vintageAt(bk.series.PAYEMS.rows, lastDay(D), lastDay(D)).series.values : []);
  assert.deepEqual(pay(rb), pay(ra));
});

// ---------------------------------------------------------------- state splices

test("state splice checks: French daily vs ^GSPC and Shiller P vs the ^GSPC monthly average", () => {
  const months = monthRange("1989-12", "1993-03");
  const dates = months.flatMap(weekdays);
  const z = normals(3);
  const ret = dates.map(() => 0.0004 + 0.01 * z());
  const close: number[] = [];
  let L = 300;
  for (const r of ret) close.push((L *= 1 + r));
  const french = { dates: dates.filter((d) => d >= "1990-01-01" && d <= "1992-12-31"), values: [] as number[] };
  french.values = french.dates.map((d) => ret[dates.indexOf(d)] + 0.0003 * z());
  const avg = (m: Month) => {
    const ix = dates.map((d, i) => (d.startsWith(m) ? i : -1)).filter((i) => i >= 0);
    return ix.reduce((s, i) => s + close[i], 0) / ix.length;
  };
  const p: MonthlySeries = { start: "1989-12", values: monthRange("1989-12", "1992-12").map(avg) };
  const cal = makeCalendar("1990-01", "1993-03");
  const make = (dailyMkt: DailySeries, pShiller: MonthlySeries) => ({ ...synthInputs("1989-01", "1993-03"), french: { dailyMkt }, shiller: { p: pShiller, e: EMPTY_M, cpi: EMPTY_M, notes: [], excluded: { p: [], cpi: [] } }, yahoo: { monthly: {}, daily: { "^GSPC": { dates, values: close } } } }) as unknown as RegimeInputs;
  const ok = stateSpliceChecks(make(french, p), cal);
  assert.deepEqual(ok.map((c) => c.id), ["s_vol_daily", "v_eq_price"]);
  assert.ok(ok.every((c) => c.pass && c.target === null));
  assert.deepEqual(ok[0].overlap, ["1990-01", "1992-12"]);
  assert.equal(ok[0].n, french.dates.length);
  assert.ok(ok[1].corr > 0.999999 && ok[1].teAnnPct < 1e-9);
  const noise = normals(9);
  const bad = stateSpliceChecks(make({ dates: french.dates, values: french.dates.map(() => 0.01 * noise()) }, { start: p.start, values: p.values.map((v, i) => v * Math.exp(0.05 * Math.sin(i * 1.7))) }), cal);
  assert.ok(bad.every((c) => !c.pass), "unrelated legs fail both checks");
  // The splice series themselves: DAILY_MKT continues with ^GSPC returns after French's last day.
  const book = resolveSeries(make(french, p), synthReturns(cal), cal);
  const dm = book.series.DAILY_MKT;
  assert.ok(dm.kind === "daily");
  assert.equal(dm.tailFrom, dates.find((d) => d > "1992-12-31"));
  assert.equal(dm.data.dates[dm.data.dates.length - 1], "1993-03-31");
  assert.equal(dm.data.values[dm.data.dates.indexOf(dm.tailFrom!)], close[dates.indexOf(dm.tailFrom!)] / close[dates.indexOf(dm.tailFrom!) - 1] - 1);
  assert.equal(marketsAsOf(book), "1993-03-31");
  // Before the overlap starts nothing is checked.
  assert.deepEqual(stateSpliceChecks(make(french, p), makeCalendar("1985-01", "1989-12")), []);
});

// ---------------------------------------------------------------- data health and the official month

const RUN = "2026-12-21";
const START: Month = "1994-01";
const FULL = synthInputs(START, "2026-11", 21);
const CPI_SHORT = (() => {
  const inp = synthInputs(START, "2026-11", 21);
  const cpi = inp.fred.monthly.CPIAUCNS;
  inp.fred.monthly.CPIAUCNS = { start: cpi.start, values: cpi.values.slice(0, cpi.values.length - 2) }; // through 2026-09
  return inp;
})();

const builds = new Map<string, CandidateBuild>();
function build(inputs: RegimeInputs, key: string, D: Month, tweak?: (r: ReturnsBook) => void): CandidateBuild {
  const k = `${key}|${D}`;
  const hit = builds.get(k);
  if (hit && !tweak) return hit;
  const cal = makeCalendar(START, D);
  const returns = synthReturns(cal);
  if (tweak) tweak(returns);
  const book = resolveSeries(inputs, returns, cal);
  const panel = buildPanel(book, { vintage: "realtime" });
  const b = { book, panel, returns, stateSplices: stateSpliceChecks(inputs, cal) };
  if (!tweak) builds.set(k, b);
  return b;
}

test("official month: all present → the candidate; a missing core input holds; a first run steps back", () => {
  const ok = determineOfficialMonth({ runDate: RUN, previous: "2026-10", build: (D) => build(FULL, "full", D) });
  assert.equal(ok.candidate, "2026-11");
  assert.equal(ok.decisionMonth, "2026-11");
  assert.equal(ok.held, false);
  assert.ok(ok.health.official);
  assert.deepEqual(ok.health.stale, []);
  assert.ok(COORD_IDS.every((c) => ok.health.coordsOk[c]));

  const held = determineOfficialMonth({ runDate: RUN, previous: "2026-10", build: (D) => build(CPI_SHORT, "cpi", D) });
  assert.equal(held.held, true);
  assert.equal(held.decisionMonth, "2026-10");
  assert.equal(held.health.official, false);
  const cpi = held.health.stale.find((s) => s.id === "CPIAUCNS");
  assert.deepEqual(cpi, { id: "CPIAUCNS", expected: "2026-10", last: "2026-09", core: true, affects: ["i_lvl", "i_mom", "v_eq", "v_bond"] });
  assert.equal(held.health.coordsOk.i_lvl, false);
  assert.equal(held.health.coordsOk.g_lvl, true);

  const first = determineOfficialMonth({ runDate: RUN, previous: null, build: (D) => build(CPI_SHORT, "cpi", D) });
  assert.equal(first.held, false);
  assert.equal(first.decisionMonth, "2026-10");
  assert.equal(first.health.D, "2026-10");
  assert.ok(first.health.official);
  // R8: the stepped-back run carries the candidate's failing health, so regime-now.json can say it is held and why.
  assert.equal(first.candidateHealth?.D, "2026-11");
  assert.equal(first.candidateHealth?.official, false);
  assert.ok(first.candidateHealth?.stale.some((s) => s.id === "CPIAUCNS" && s.core));
  assert.equal(ok.candidateHealth, undefined, "no step back, no candidate health");
  assert.equal(held.candidateHealth, undefined);
});

test("official month: a first run steps back at most 12 months, then throws", () => {
  const never = build(CPI_SHORT, "cpi", "2026-11");
  let calls = 0;
  assert.throws(
    () =>
      determineOfficialMonth({
        runDate: RUN,
        previous: null,
        build: () => {
          calls++;
          return never; // health is always that of an unofficial 2026-11
        },
      }),
    /no official month within 12 months/,
  );
  assert.equal(calls, 13);
});

test("a failed target splice makes the target stale but keeps the month official; a leg not through D holds it", () => {
  // DUR and AU are not state inputs (RET_* are EQ, CD and CM), so the panel is unaffected.
  const dur = TARGET_INDEX.DUR;
  const failed = build(FULL, "full", "2026-11", (r) => {
    (r.r[dur] as Float64Array)[r.cal.n - 1] = NaN;
    (r.rPred[dur] as Float64Array)[r.cal.n - 1] = NaN;
    (r.stale as (string | null)[])[dur] = "splice VWEHX failed (corr 0.9 < 0.95)";
  });
  const h = dataHealth(failed.book, failed.panel, failed.returns, failed.stateSplices);
  assert.equal(h.targetsOk.DUR, false);
  assert.equal(h.targetsOk.EQ_DUR, false, "EQ_DUR needs both legs");
  assert.equal(h.targetsOk.EQ, true);
  assert.equal(h.official, true);
  assert.deepEqual(h.stale, [{ id: "DUR return", expected: "2026-11", last: "2026-10", core: false, affects: ["DUR"] }]);

  // A failed config splice is named by its id, not as "<target> return".
  const auFail = TARGET_INDEX.AU;
  const spl = build(FULL, "full", "2026-11", (r) => {
    (r.r[auFail] as Float64Array)[r.cal.n - 1] = NaN;
    (r.rPred[auFail] as Float64Array)[r.cal.n - 1] = NaN;
    (r.stale as (string | null)[])[auFail] = "splice AU_GLD failed (corr 0.900 < 0.95)";
  });
  const hs = dataHealth(spl.book, spl.panel, spl.returns, spl.stateSplices);
  assert.equal(hs.targetsOk.AU, false);
  assert.equal(hs.official, true);
  assert.deepEqual(hs.stale, [{ id: "AU_GLD", expected: "2026-11", last: "2026-10", core: false, affects: ["AU"] }]);

  const au = TARGET_INDEX.AU;
  const noLeg = build(FULL, "full", "2026-11", (r) => {
    (r.availableAtD as boolean[])[au] = false;
    (r.r[au] as Float64Array)[r.cal.n - 1] = NaN;
    (r.stale as (string | null)[])[au] = "no return at 2026-11";
  });
  const h2 = dataHealth(noLeg.book, noLeg.panel, noLeg.returns, noLeg.stateSplices);
  assert.equal(h2.official, false);
  assert.equal(h2.targetsOk.AU, false);
  assert.ok(COORD_IDS.every((c) => h2.coordsOk[c]));
});

test("a failed splice of a state-member target (EQ → RET_EQ) does not hold the month: the state reads rState", () => {
  const eq = TARGET_INDEX.EQ;
  const failed = build(FULL, "full", "2026-11", (r) => {
    const gated = Float64Array.from(r.rPred[eq]);
    gated[r.cal.n - 1] = NaN;
    const rState = r.rPred.slice();
    (r as { rState?: readonly Float64Array[] }).rState = rState;
    (r.r as Float64Array[])[eq] = Float64Array.from(r.r[eq]).fill(NaN, r.cal.n - 1);
    (r.rPred as Float64Array[])[eq] = gated;
    (r.stale as (string | null)[])[eq] = "splice EQ_SPY failed (corr 0.900 < 0.95)";
  });
  assert.ok(Number.isFinite(failed.book.series.RET_EQ.kind === "monthly" ? failed.book.series.RET_EQ.data.values[failed.panel.cal.n - 1] : NaN), "RET_EQ from rState");
  const h = dataHealth(failed.book, failed.panel, failed.returns, failed.stateSplices);
  assert.ok(COORD_IDS.every((c) => h.coordsOk[c]), "m_growth / m_infl stay ok");
  assert.equal(h.official, true);
  assert.equal(h.targetsOk.EQ, false);
  assert.deepEqual(h.stale.map((s) => s.id), ["EQ_SPY"]);
  // Without the state copy (the pre-fix behaviour) the same failure holds the month.
  const gatedOnly = build(FULL, "full", "2026-11", (r) => {
    (r.rPred as Float64Array[])[eq] = Float64Array.from(r.rPred[eq]).fill(NaN, r.cal.n - 1);
    (r.stale as (string | null)[])[eq] = "splice EQ_SPY failed (corr 0.900 < 0.95)";
  });
  assert.equal(dataHealth(gatedOnly.book, gatedOnly.panel, gatedOnly.returns, gatedOnly.stateSplices).official, false);
});

test("a failed state splice makes its coordinate stale and holds the month", () => {
  const b = build(FULL, "full", "2026-11");
  const failed: SpliceCheck = { id: "s_vol_daily", target: null, academic: "a", tail: "b", overlap: ["1990-01", "2026-10"], corr: 0.9, minCorr: 0.95, teAnnPct: 5, pass: false, n: 100 };
  const h = dataHealth(b.book, b.panel, b.returns, [failed]);
  assert.equal(h.coordsOk.s_vol, false);
  assert.equal(h.coordsOk.s_credit, true);
  assert.equal(h.official, false);
  assert.ok(h.stale.some((s) => s.id === "s_vol_daily" && s.core && s.affects.includes("s_vol")));
  assert.deepEqual(h.stateSplices, [failed]);
  // firstStateMonths compares config with the emergent first months.
  assert.deepEqual(h.firstStateMonths.map((f) => f.coord), [...COORD_IDS]);
  assert.ok(h.firstStateMonths.every((f) => f.actual !== null && f.config === coordinate(f.coord).firstStateMonth));
});

test("a non-core input (macro benchmark, pricing context) is listed but does not hold", () => {
  const inp = synthInputs(START, "2026-11", 21);
  const s = inp.fred.monthly.SAHMREALTIME;
  inp.fred.monthly.SAHMREALTIME = { start: s.start, values: s.values.slice(0, s.values.length - 3) };
  const b = build(inp, "sahm", "2026-11");
  const h = dataHealth(b.book, b.panel, b.returns, b.stateSplices);
  assert.equal(h.official, true);
  assert.deepEqual(h.stale, [{ id: "SAHMREALTIME", expected: "2026-10", last: "2026-08", core: false, affects: [] }]);
});
