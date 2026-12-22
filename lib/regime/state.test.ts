// Tests for lib/regime/state.ts on synthetic data only (no cache read): the
// one-sided robust z on both frames (against linalg's median/MAD), minimum
// counts and the clip, coordinates as the mean of their members, truncation of
// a 420-month synthetic book (bit-identical panels), revised axes without and
// with revisions, native moves of composites, state rows, percentiles and
// native readings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG, coordinate } from "./config.ts";
import { N_TARGETS, calIndex, fmtSigned, makeCalendar, type Calendar, type ReturnsBook, type StatePanel, type Vec } from "./engine-types.ts";
import { COORD_BLOCK, COORD_IDS, REGIME_AXES } from "./ids.ts";
import { mad, median, robustZ } from "./linalg.ts";
import { addMonths, lastDay, monthRange } from "./months.ts";
import { mainObsMonth, resolveSeries } from "./realtime.ts";
import { nextRelease } from "./release-calendar.ts";
import { addDays, type AlfredRow, type RegimeInputs } from "./sources.ts";
import { buildPanel, coordPercentile, nativeReading, revisedAxes, robustZSeries, stateRows, zMoveToNative } from "./state.ts";
import type { Month, MonthlySeries } from "./types.ts";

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

function weekdays(m: Month): string[] {
  const out: string[] = [];
  for (let d = `${m}-01`; d <= lastDay(m); d = addDays(d, 1)) {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (w !== 0 && w !== 6) out.push(d);
  }
  return out;
}

/**
 * Synthetic RegimeInputs for every series the coordinates read, start..end.
 * Macro series are published on the 15th of the next month; with `revise`,
 * the ALFRED first print is revised a month later.
 */
function synthInputs(start: Month, end: Month, seed = 17, revise = true): RegimeInputs {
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
    yahoo: { monthly: {}, daily: { "^GSPC": { dates: [], values: [] } } },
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

/** The inputs as they stood at the end of month T: series cut at T, daily data through lastDay(T), ALFRED rows published by lastDay(T) (open again at their end). */
function truncateInputs(inp: RegimeInputs, T: Month): RegimeInputs {
  const end = lastDay(T);
  const cut = (s: MonthlySeries): MonthlySeries => ({ start: s.start, values: s.values.slice(0, Math.max(0, monthRange(s.start, T).length)) });
  const cutAll = <K extends string>(r: Record<K, MonthlySeries>) => Object.fromEntries(Object.entries<MonthlySeries>(r).map(([k, v]) => [k, cut(v)])) as Record<K, MonthlySeries>;
  const d = inp.french.dailyMkt;
  const keep = d.dates.filter((x) => x <= end).length;
  const rows = (r: AlfredRow[]) => r.filter((x) => x.rtStart <= end).map((x) => (x.rtEnd > end ? { ...x, rtEnd: OPEN } : x));
  return {
    ...inp,
    french: { ...inp.french, dailyMkt: { dates: d.dates.slice(0, keep), values: d.values.slice(0, keep) } },
    shiller: { ...inp.shiller, p: cut(inp.shiller.p), e: cut(inp.shiller.e) },
    fred: { ...inp.fred, monthly: cutAll(inp.fred.monthly), monthEnd: cutAll(inp.fred.monthEnd) },
    alfred: { INDPRO: rows(inp.alfred.INDPRO), PAYEMS: rows(inp.alfred.PAYEMS), UNRATE: rows(inp.alfred.UNRATE) },
  };
}

function synthReturns(cal: Calendar, seed = 5): ReturnsBook {
  const z = normals(seed);
  const rPred = Array.from({ length: N_TARGETS }, () => Float64Array.from({ length: cal.n }, () => 0.005 + 0.04 * z()));
  return {
    cal,
    blind: false,
    spliceShift: 0,
    cash: new Float64Array(cal.n).fill(0.003),
    parBond: new Float64Array(cal.n).fill(0.004),
    r: rPred.map((v) => v.map((x) => -x)),
    rPred,
    availableAtD: new Array(N_TARGETS).fill(true),
    segment: Array.from({ length: N_TARGETS }, () => new Int8Array(cal.n)),
    tailFrom: new Array(N_TARGETS).fill(-1),
    stale: new Array(N_TARGETS).fill(null),
    splices: [],
  };
}

/** The returns book cut at T (the same draws: nothing after T exists). */
function truncateReturns(r: ReturnsBook, cal: Calendar): ReturnsBook {
  const n = cal.n;
  return { ...r, cal, cash: r.cash.slice(0, n), parBond: r.parBond.slice(0, n), r: r.r.map((v) => v.slice(0, n)), rPred: r.rPred.map((v) => v.slice(0, n)), segment: r.segment.map((v) => v.slice(0, n)) };
}

const START: Month = "1950-01";
const END: Month = "1984-12"; // 420 months
const CAL = makeCalendar(START, END);
const INPUTS = synthInputs(START, END);
const RETURNS = synthReturns(CAL);
const BOOK = resolveSeries(INPUTS, RETURNS, CAL);
const PANEL = buildPanel(BOOK, { vintage: "realtime", altFrameCoords: CONFIG.regimes.frameSensitivity.coords });
const N = CAL.n;
const DI = N - 1;

const same = (a: number, b: number) => Object.is(a, b);

// ---------------------------------------------------------------- robust z

function randomVec(n: number, seed: number, nanShare = 0.05): Vec {
  const z = normals(seed);
  const u = rng(seed + 1);
  return Float64Array.from({ length: n }, (_, i) => (u() < nanShare ? NaN : Math.round((Math.sin(i / 9) + 0.7 * z()) * 1000) / 1000));
}

test("robust z matches linalg median/MAD/robustZ on both frames (H includes t)", () => {
  const x = randomVec(320, 3);
  const minCount = 30;
  for (const frame of ["expanding", "trailing120"] as const) {
    const start = 12;
    const r = robustZSeries(x, frame, start, minCount);
    for (let t = 0; t < x.length; t++) {
      const lo = frame === "expanding" ? start : Math.max(0, t - CONFIG.robustZ.trailing.window + 1);
      const H: number[] = [];
      for (let i = lo; i <= t; i++) if (Number.isFinite(x[i])) H.push(x[i]);
      if (H.length < minCount) {
        assert.ok(Number.isNaN(r.med[t]) && Number.isNaN(r.scale[t]) && Number.isNaN(r.z[t]), `${frame} ${t}: too few`);
        continue;
      }
      assert.ok(same(r.med[t], median(H)), `${frame} ${t}: median`);
      assert.ok(same(r.scale[t], CONFIG.robustZ.madScale * mad(H)), `${frame} ${t}: scale`);
      assert.ok(same(r.z[t], robustZ(x[t], H, { scale: CONFIG.robustZ.madScale, clip: CONFIG.robustZ.clip, minCount })), `${frame} ${t}: z`);
    }
  }
});

test("one-sided z: perturbing values after t leaves z, med and scale at t unchanged (both frames)", () => {
  const x = randomVec(360, 8);
  const u = rng(99);
  for (const frame of ["expanding", "trailing120"] as const) {
    const a = robustZSeries(x, frame, 0, 60);
    for (const t0 of [70, 150, 240, 300]) {
      const y = x.slice();
      for (let i = t0 + 1; i < y.length; i++) y[i] = u() < 0.1 ? NaN : 50 * (u() - 0.5);
      const b = robustZSeries(y, frame, 0, 60);
      for (let t = 0; t <= t0; t++) assert.ok(same(a.z[t], b.z[t]) && same(a.med[t], b.med[t]) && same(a.scale[t], b.scale[t]), `${frame} t0 ${t0} t ${t}`);
      assert.ok(!same(a.z[t0 + 5], b.z[t0 + 5]) || Number.isNaN(a.z[t0 + 5]), "later months do change");
    }
  }
});

test("minimum count, clip at ±3, zero scale, expanding start", () => {
  const x = Float64Array.from({ length: 100 }, (_, i) => (i % 2 ? 1 : -1) * (1 + (i % 7)));
  const r = robustZSeries(x, "expanding", 10, 60);
  assert.ok(Number.isNaN(r.z[68]) && Number.isFinite(r.z[69]), "first z at start + minCount − 1");
  const y = x.slice();
  y[80] = 1e6;
  y[81] = -1e6;
  const c = robustZSeries(y, "expanding", 0, 60);
  assert.equal(c.z[80], CONFIG.robustZ.clip);
  assert.equal(c.z[81], -CONFIG.robustZ.clip);
  const flat = robustZSeries(new Float64Array(80).fill(2), "trailing120", 0, 60);
  assert.equal(flat.med[79], 2);
  assert.equal(flat.scale[79], 0);
  assert.ok(Number.isNaN(flat.z[79]), "MAD 0: no z");
  // med and scale are defined where x(t) itself is missing (revised axes use them).
  const g = x.slice();
  g[90] = NaN;
  const m = robustZSeries(g, "expanding", 0, 60);
  assert.ok(Number.isNaN(m.z[90]) && Number.isFinite(m.med[90]) && Number.isFinite(m.scale[90]));
});

// ---------------------------------------------------------------- the panel

test("panel: coordinate z is the plain mean of its members (missing if any member is missing); full and firstFull", () => {
  let checked = 0;
  for (const c of COORD_IDS) {
    const ms = PANEL.members[c];
    assert.deepEqual(ms.map((m) => m.id), coordinate(c).members.map((m) => m.id));
    for (let t = 0; t < N; t++) {
      let s = 0;
      for (const m of ms) s += m.z[t];
      const want = s / ms.length;
      assert.ok(same(PANEL.z[c][t], Number.isFinite(want) ? want : NaN), `${c} ${CAL.months[t]}`);
      for (const m of ms) assert.ok(Number.isNaN(m.raw[t]) ? Number.isNaN(m.z[t]) : true);
      if (Number.isFinite(want)) checked++;
    }
  }
  assert.ok(checked > 4000);
  assert.ok(PANEL.firstFull > 0 && PANEL.full[PANEL.firstFull] === 1 && PANEL.full[PANEL.firstFull - 1] === 0);
  for (let t = 0; t < N; t++) assert.equal(PANEL.full[t], COORD_IDS.every((c) => Number.isFinite(PANEL.z[c][t])) ? 1 : 0);
  assert.equal(PANEL.full[DI], 1);
  // Valuation needs 120 months; v_eq also needs 120 months of earnings and 132 of CPI first.
  const firstFinite = (v: Vec) => v.findIndex((x) => Number.isFinite(x));
  assert.ok(firstFinite(PANEL.z.v_eq) - firstFinite(PANEL.members.v_eq[0].raw) === 119);
  // The frame-sensitivity variant exists for the realtime panel only.
  assert.deepEqual(Object.keys(PANEL.alt).sort(), [...CONFIG.regimes.frameSensitivity.coords].sort());
  assert.deepEqual(Object.keys(buildPanel(BOOK, { vintage: "latest", altFrameCoords: ["g_lvl"] }).alt), []);
});

test("truncation: cutting the inputs at a random month T gives bit-identical panels for every t ≤ T", () => {
  const u = rng(2024);
  const span = monthRange("1962-01", "1984-06");
  for (const T of [span[Math.floor(u() * span.length)], "1957-05"]) {
    const calT = makeCalendar(START, T);
    const bookT = resolveSeries(truncateInputs(INPUTS, T), truncateReturns(RETURNS, calT), calT);
    const p = buildPanel(bookT, { vintage: "realtime", altFrameCoords: CONFIG.regimes.frameSensitivity.coords });
    const nT = calT.n;
    for (const c of COORD_IDS) {
      for (let t = 0; t < nT; t++) assert.ok(same(p.z[c][t], PANEL.z[c][t]), `${T}: ${c} at ${CAL.months[t]}`);
      PANEL.members[c].forEach((m, k) => {
        const q = p.members[c][k];
        for (let t = 0; t < nT; t++) {
          assert.ok(same(q.raw[t], m.raw[t]) && same(q.med[t], m.med[t]) && same(q.scale[t], m.scale[t]) && same(q.z[t], m.z[t]) && q.pseudo[t] === m.pseudo[t], `${T}: ${m.id} at ${CAL.months[t]}`);
        }
      });
    }
    for (const c of CONFIG.regimes.frameSensitivity.coords) for (let t = 0; t < nT; t++) assert.ok(same(p.alt[c]![t], PANEL.alt[c]![t]));
    for (let t = 0; t < nT; t++) assert.equal(p.full[t], PANEL.full[t]);
  }
});

test("truncation with pseudo-real-time months: a revision after 1971 of pre-first-vintage observations reaches no run with D ≥ evaluatedFrom − 1", () => {
  // PAYEMS as on ALFRED: first vintage 1955-05-06 already holds 1950-01..1955-03;
  // those observations are revised on 1980-06-06. Decision months before the
  // first vintage are pseudo-real-time; they must read the vintage in force on
  // lastDay(evaluatedFrom − 1), so every run from 1971-12 on sees the same
  // warm-up history (the evaluated months' expanding-frame z included).
  const FIRST = "1955-05-06";
  const REV = "1980-06-06";
  const keep = INPUTS.alfred.PAYEMS.filter((r) => r.obs >= "1955-04");
  const early = INPUTS.alfred.PAYEMS.filter((r) => r.obs < "1955-04" && r.rtEnd === OPEN).flatMap((r): AlfredRow[] => [
    { obs: r.obs, value: r.value, rtStart: FIRST, rtEnd: addDays(REV, -1) },
    { obs: r.obs, value: r.value * 1.01, rtStart: REV, rtEnd: OPEN },
  ]);
  const inputs: RegimeInputs = { ...INPUTS, alfred: { ...INPUTS.alfred, PAYEMS: [...early, ...keep] } };
  const full = buildPanel(resolveSeries(inputs, RETURNS, CAL), { vintage: "realtime", altFrameCoords: CONFIG.regimes.frameSensitivity.coords });
  const evalFrom = calIndex(CAL, CONFIG.timing.realtime.evaluatedFrom);
  const pay = COORD_IDS.flatMap((c) => full.members[c].map((m, k) => ({ c, k, m }))).filter(({ m }) => coordinate(m.coord).members.find((x) => x.id === m.id)!.inputs.some((i) => i.series === "PAYEMS"));
  assert.ok(pay.length > 0, "a member reads PAYEMS");
  const firstIdx = calIndex(CAL, "1955-05");
  for (const { m } of pay) {
    assert.ok(Array.from(m.pseudo.slice(0, firstIdx)).some((x) => x === 1), `${m.id}: pseudo before the first vintage`);
    assert.ok(Array.from(m.pseudo.slice(firstIdx)).every((x) => x === 0), `${m.id}: real-time from the first vintage on`);
    assert.ok(Array.from(m.raw.slice(0, firstIdx)).some(Number.isFinite), `${m.id}: pseudo months carry values`);
  }
  for (const T of ["1971-12", "1975-07", "1980-05", "1980-06"] as Month[]) {
    const calT = makeCalendar(START, T);
    const p = buildPanel(resolveSeries(truncateInputs(inputs, T), truncateReturns(RETURNS, calT), calT), { vintage: "realtime", altFrameCoords: CONFIG.regimes.frameSensitivity.coords });
    for (const { c, k, m } of pay) {
      const q = p.members[c][k];
      for (let t = 0; t < calT.n; t++) assert.ok(same(q.raw[t], m.raw[t]) && same(q.med[t], m.med[t]) && same(q.scale[t], m.scale[t]) && same(q.z[t], m.z[t]), `${T}: ${m.id} at ${CAL.months[t]}`);
    }
    for (const c of COORD_IDS) for (let t = evalFrom; t < calT.n; t++) assert.ok(same(p.z[c][t], full.z[c][t]), `${T}: ${c} at ${CAL.months[t]}`);
  }
});

test("latest panel reads every month at lastDay(D): ALFRED revisions show, unrevised inputs do not", () => {
  const latest = buildPanel(BOOK, { vintage: "latest" });
  const ip = PANEL.members.g_lvl[0];
  const ipL = latest.members.g_lvl[0];
  let differ = 0;
  for (let t = 0; t < N; t++) if (Number.isFinite(ip.raw[t]) && ip.raw[t] !== ipL.raw[t]) differ++;
  assert.ok(differ > 300, "first prints differ from the latest vintage");
  for (let t = 0; t < N; t++) assert.ok(same(PANEL.members.i_lvl[0].raw[t], latest.members.i_lvl[0].raw[t]), "CPI is not revised");
  assert.equal(ipL.raw[DI], ip.raw[DI], "at D both read the same vintage");
});

// ---------------------------------------------------------------- revised axes

test("revisedAxes equals the real-time axes when there are no revisions; CPI axes never move", () => {
  const inp = synthInputs(START, END, 17, false);
  const book = resolveSeries(inp, RETURNS, CAL);
  const panel = buildPanel(book, { vintage: "realtime" });
  const cache = new Map();
  const rev = revisedAxes(book, panel, 24, cache);
  let n = 0;
  for (const a of REGIME_AXES)
    for (let u = 0; u < N; u++) {
      if (!Number.isFinite(panel.z[a][u])) {
        assert.ok(Number.isNaN(rev.x[a][u]));
        continue;
      }
      assert.ok(same(rev.x[a][u], panel.z[a][u]), `${a} ${CAL.months[u]}`);
      n++;
    }
  assert.ok(n > 1000);
  for (let u = 0; u < N; u++) assert.equal(rev.settled[u], u + 24 <= N - 1 ? 1 : 0);

  const withRev = revisedAxes(BOOK, PANEL, 24);
  let moved = 0;
  for (let u = 0; u < N; u++) {
    for (const a of ["i_lvl", "i_mom"] as const) if (Number.isFinite(PANEL.z[a][u])) assert.ok(same(withRev.x[a][u], PANEL.z[a][u]));
    if (Number.isFinite(PANEL.z.g_lvl[u]) && withRev.x.g_lvl[u] !== PANEL.z.g_lvl[u]) moved++;
  }
  assert.ok(moved > 100, "ALFRED revisions move the growth axes");
});

// ---------------------------------------------------------------- native moves and readings

test("zMoveToNative: one member moves by sign·Δz·scale; a composite moves the member released next by m·Δz·scale", () => {
  const run = "2026-12-21";
  const single = zMoveToNative(PANEL, "p_mom", -0.5, DI, run);
  const pm = PANEL.members.p_mom[0];
  assert.equal(single.member, "one_year_chg12");
  assert.equal(single.deltaNative, pm.sign * 1 * -0.5 * pm.scale[DI]);
  assert.equal(single.nextRelease, CONFIG.releaseCalendar.unverified.market);
  assert.match(single.text, /^1y yield falls \d+\.\d pp by month-end$/);

  // g_mom: IP (G.17) vs payrolls and unemployment (employment report): the earlier release wins, ties go to the earlier member.
  const g = zMoveToNative(PANEL, "g_mom", 0.4, DI, run);
  const emp = nextRelease("employment", run)!;
  const g17 = nextRelease("g17", run)!;
  const want = emp <= g17 ? "payrolls_yoy_chg12" : "ip_yoy_chg12";
  assert.equal(g.member, want);
  const m = PANEL.members.g_mom.find((x) => x.id === want)!;
  assert.equal(g.deltaNative, m.sign * 3 * 0.4 * m.scale[DI]);
  assert.equal(g.nextRelease, emp <= g17 ? emp : g17);
  assert.equal(g.unit, "pp");

  const i = zMoveToNative(PANEL, "i_mom", 0.3, DI, run);
  assert.equal(i.member, "cpi_yoy_chg12", "tie: both CPI");
  assert.equal(i.deltaNative, 2 * 0.3 * PANEL.members.i_mom[0].scale[DI]);
  assert.equal(i.nextRelease, nextRelease("cpi", run));

  // Unverified dates read "next release".
  const far = zMoveToNative(PANEL, "g_lvl", 0.2, DI, "2031-06-01");
  assert.equal(far.nextRelease, CONFIG.releaseCalendar.unverified.macro);
  assert.equal(far.member, "ip_yoy");

  // A level member whose value changes sign "turns"; realised volatility reads as the level it moves to.
  const cm = PANEL.members.i_mom[0];
  const now = cm.raw[DI];
  const dz = (-2 * now) / (cm.sign * 2 * cm.scale[DI]);
  const turn = zMoveToNative(PANEL, "i_mom", dz, DI, run);
  assert.equal(turn.text, `CPI y/y momentum turns ${fmtSigned(-now, 1)} pp`);
  const vol = zMoveToNative(PANEL, "s_vol", 1, DI, run);
  const sv = PANEL.members.s_vol[0];
  assert.equal(vol.text, `realised volatility rises to ${Math.round(100 * Math.exp(sv.raw[DI] + sv.scale[DI]))}%/yr by month-end`);
  assert.equal(vol.unit, "%/yr");
  const cr = zMoveToNative(PANEL, "v_credit", -1, DI, run);
  assert.match(cr.text, /^Baa − Aaa falls \d+ bp by month-end$/);
  assert.equal(cr.deltaNative, 100 * -1 * PANEL.members.v_credit[0].scale[DI]);
});

test("nativeReading: one clause per member in native units; p_stance adds up", () => {
  const D = CAL.months[DI];
  for (const c of COORD_IDS) {
    const r = nativeReading(PANEL, c, DI);
    assert.equal(r.value, PANEL.members[c][0].raw[DI]);
    assert.equal(r.obsMonth, mainObsMonth(c, D));
    assert.equal(r.unit, PANEL.members[c][0].unit);
    assert.ok(!r.text.includes("n/a") && !/-\d/.test(r.text), `${c}: ${r.text}`); // negatives use U+2212
  }
  const ps = nativeReading(PANEL, "p_stance", DI).text;
  const mt = /^Real fed funds (−?\d+\.\d)% \(fed funds (−?\d+\.\d)% − core (−?\d+\.\d)%\)$/.exec(ps);
  assert.ok(mt, ps);
  const num = (s: string) => Number(s.replace("−", "-"));
  assert.ok(Math.abs(num(mt[1]) - (num(mt[2]) - num(mt[3]))) < 1e-9);
  assert.match(nativeReading(PANEL, "g_mom", DI).text, /^IP y\/y [+−]?\d+\.\d pp, payrolls y\/y [+−]?\d+\.\d pp, unemployment [+−]?\d+\.\d pp over 12 months$/);
  assert.match(nativeReading(PANEL, "i_lvl", DI).text, /^CPI y\/y −?\d+\.\d%, core −?\d+\.\d%$/);
  assert.match(nativeReading(PANEL, "m_growth", DI).text, /^Equities [+−]?\d+% over 6 months; cyclicals − defensives [+−]?\d+%; Baa − 10y [+−]?\d+\.\d pp; 10y − 3m [+−]?\d+\.\d pp$/);
  assert.match(nativeReading(PANEL, "s_vol", DI).text, /^Realised volatility \d+%\/yr$/);
  assert.match(nativeReading(PANEL, "v_credit", DI).text, /^Baa − Aaa \d+ bp$/);
  assert.match(nativeReading(PANEL, "s_credit", DI).text, /^Baa − Aaa [+−]?\d+ bp over 3 months$/);
  assert.match(nativeReading(PANEL, "g_lvl", 0).text, /n\/a/, "missing members read n/a");
});

test("stateRows: COORD_IDS order, blocks, frames, observation months, changes; throws when a coordinate is missing", () => {
  const D = CAL.months[DI];
  const rows = stateRows(PANEL, D);
  assert.deepEqual(rows.map((r) => r.id), [...COORD_IDS]);
  for (const r of rows) {
    const z = PANEL.z[r.id];
    assert.equal(r.block, COORD_BLOCK[r.id]);
    assert.equal(r.frame, coordinate(r.id).frame);
    assert.equal(r.obsMonth, mainObsMonth(r.id, D));
    assert.equal(r.z, z[DI]);
    assert.equal(r.d1, z[DI] - z[DI - 1]);
    assert.equal(r.d3, z[DI] - z[DI - 3]);
    assert.ok(r.pct >= 0 && r.pct <= 100);
    assert.equal(r.native, nativeReading(PANEL, r.id, DI).text);
  }
  assert.throws(() => stateRows(PANEL, "1955-06"), /missing/);
  assert.throws(() => stateRows(PANEL, "1999-01"), /calendar/);
});

test("coordPercentile: share of the frame's coordinate z values ≤ z(t)", () => {
  const brute = (p: StatePanel, c: (typeof COORD_IDS)[number], t: number) => {
    const z = p.z[c];
    const lo = coordinate(c).frame === "trailing120" ? Math.max(0, t - 119) : Math.max(0, calIndex(p.cal, CONFIG.robustZ.expanding.start));
    let n = 0;
    let le = 0;
    for (let i = lo; i <= t; i++)
      if (Number.isFinite(z[i])) {
        n++;
        if (z[i] <= z[t]) le++;
      }
    return (100 * le) / n;
  };
  for (const c of ["g_lvl", "g_mom", "v_eq"] as const) for (const t of [DI, DI - 40, DI - 100]) assert.equal(coordPercentile(PANEL, c, t), brute(PANEL, c, t));
  assert.ok(Number.isNaN(coordPercentile(PANEL, "v_eq", 0)));
});
