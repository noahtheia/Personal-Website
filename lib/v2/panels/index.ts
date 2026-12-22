// The eleven panels of the Signals v2 lab (research/v2/PROTOCOL.md section 2
// and amendment A17), assembled from the source modules:
//
//   P1, P2, P7  Ken French Data Library (lib/v2/panels/french.ts via scripts/v2/sources/french.ts)
//   P3          G10 currencies vs USD: Fed H.10 month-end spot (scripts/v2/sources/fed.ts
//               fxMonthEnd) and 3-month rates (scripts/v2/sources/rates.ts shortRates)
//   P4          10-year government bonds: month-end 10-year yields (rates.ts
//               longYieldsMonthEnd; averageOnly countries excluded), the US one
//               GSW's par yield SVENPY10 (amendment A7); US, DE, GB, JP, AU, CH
//               (amendment A6: Canada left P4)
//   P5          US Treasury curve (lib/v2/panels/curve.ts), cash the French RF
//   P6          commodity groups (lib/v2/panels/commodities.ts) less the French RF
//   P8          single commodities (commodities.ts), World Bank Pink Sheet, less the French RF
//   P9          US anomaly long-short portfolios (lib/v2/panels/anomalies.ts), Open Source Asset Pricing
//   P10         emerging and pre-euro currencies vs USD (lib/v2/panels/emfx.ts), BIS
//   P11         country value factors (french.ts buildP11), Ken French
// P3's inputs.value (amendment A18) comes from BIS real effective exchange
// rates (emfx.ts p3ValueInputs).
//
// P3, month t, member c (USD investor long currency c, funded in USD):
//   excess = (S_t / S_{t−1}) · (1 + i*_{t−1}/12) / (1 + i_{t−1}/12) − 1
// S in USD per unit of c (H.10 month-end; EUR before 1999-01 from DEM), i* the
// foreign and i the US 3-month rate (decimal, annual). inputs.carry = i*_t − i_t.
//
// P4, month t, member c (local-currency excess return over local cash):
//   r = P(y_{t−1}, y_t, 10 − 1/12) − 1 + y_{t−1}/12 − s_{t−1}/12,
//   P(c, y, m) = c·(1 − (1 + y)^−m)/y + (1 + y)^−m
// the price at yield y_t of the bond bought at par at t − 1 (coupon y_{t−1},
// annual compounding, coupons as an annuity), one month of roll-down later,
// plus a month's accrual, minus the local 3-month rate s known at t − 1.
// inputs.carry = y10_t − s_t, inputs.yield = y10_t. A yield published
// continuously compounded (GB's BoE zero) is first converted to an
// annual-effective yield, expm1(y) (amendment A13); every other member's yield
// enters as published, and P4_CONVENTIONS lists each one's convention.
//
// The US 3-month rate (P3's i, P4's US cash) is the OECD US rate (the same
// measure as the foreign rates), with the GSW 3-month zero filling the months
// the OECD lacks. Every short-rate splice (US here; GB, JP, CH and DE in
// rates.ts) is listed in the P3 and P4 basis text with its measured gap over the
// months both sources publish (amendment A8).
//
// Exploration code reads panels only through loadExplorePanels, which applies
// lib/v2/quarantine.ts in explore mode and the protocol's exploration window.
// Node only (it reads the git-ignored cache); never imported by a page.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { monthDiff, monthRange } from "../../regime/months.ts";
import { A17_HOLDOUT_PANELS, isHeldOut, MEMBER_HOLDOUT_PANELS, quarantine, TIME_HOLDOUT_BEFORE } from "../quarantine.ts";
import { withHoldout, type HoldoutRecord } from "./french.ts";
import type { Member, Month, Panel, PanelId, QuarantinedPanel } from "../types.ts";
import { buildAnomalyPanel } from "./anomalies.ts";
import { buildCommodityPanel, buildSingleCommodityPanel } from "./commodities.ts";
import { buildEmFxPanelFrom, firstIncompleteMonth, P3_VALUE_NOTE, p3ValueInputs } from "./emfx.ts";
import { BIS_KEYS, bisSource, fetchBis, loadBisCached } from "../../../scripts/v2/sources/bis.ts";
import { fetchOsap } from "../../../scripts/v2/sources/osap.ts";
import { buildCurvePanel, usYieldsMonthEnd } from "./curve.ts";
import { DEM_SPECS, FED_SPECS, fetchFed, FX_CURRENCIES, fxMonthEnd, GSW_SPEC, H10_SPEC, type FxCurrency } from "../../../scripts/v2/sources/fed.ts";
import { fetchFrench, frenchSource, loadFrenchPanels } from "../../../scripts/v2/sources/french.ts";
import {
  fetchRates,
  LONG_SOURCE_NAMES,
  longYieldsMonthEndCached,
  P4_COUNTRIES,
  ratesSources,
  SHORT_SPECS,
  shortRatesCached,
  SPECS as RATE_SPECS,
  SPLICE_GAP_FROM,
  spliceGaps,
  type Compounding,
  type Country,
  type SpecKey,
  type SpliceGap,
} from "../../../scripts/v2/sources/rates.ts";
import { fetchWorldBank } from "../../../scripts/v2/sources/worldbank.ts";
import { MANIFEST_FILE, readManifest, V2_CACHE, type FetchSpec } from "../../../scripts/v2/fetch-common.ts";
import { ROOT, sleep } from "../../../scripts/macro-common.ts";

export const PANEL_IDS: readonly PanelId[] = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11"];

export type PanelSource = Panel["sources"][number];

/** A panel source line named by its manifest key ("source/name"). */
export function specSource(spec: FetchSpec): PanelSource {
  return { name: `${spec.source}/${spec.name}`, url: spec.url, licence: spec.licence };
}

/** A monthly series on its own calendar. */
export type MonthlyValues = { months: Month[]; values: ArrayLike<number> };

/** The series on another calendar (NaN off its span). */
export function onCalendar(months: readonly Month[], s: MonthlyValues): Float64Array {
  const out = new Float64Array(months.length).fill(NaN);
  if (!s.months.length) return out;
  const k0 = monthDiff(s.months[0], months[0] ?? s.months[0]);
  for (let k = 0; k < months.length; k++) {
    const j = k + k0;
    if (j >= 0 && j < s.values.length) out[k] = s.values[j];
  }
  return out;
}

/** Consecutive months from the earliest to the latest finite value of any series; [] when none. */
export function finiteCalendar(series: readonly MonthlyValues[]): Month[] {
  let a: Month | null = null;
  let b: Month | null = null;
  for (const s of series) {
    for (let k = 0; k < s.values.length; k++) {
      if (!Number.isFinite(s.values[k])) continue;
      const m = s.months[k];
      if (a === null || m < a) a = m;
      if (b === null || m > b) b = m;
    }
  }
  return a && b ? monthRange(a, b) : [];
}

// ---------------------------------------------------------------------------
// The US 3-month rate
// ---------------------------------------------------------------------------

export type RateSeries = { months: Month[]; rate: Float64Array; segments: { from: Month; to: Month; source: string }[]; splices: SpliceGap[] };

export const US_SHORT_SOURCES = { oecd: "OECD IR3TIB USA (3-month rate, monthly average)", gsw: "GSW 3-month zero yield (month-end, continuously compounded)" } as const;

/** A decimal series as a month → percent map (for measuring splice gaps in percentage points). */
function percentMap(months: readonly Month[], values: ArrayLike<number>): Map<Month, number> {
  const out = new Map<Month, number>();
  months.forEach((m, k) => {
    if (Number.isFinite(values[k])) out.set(m, values[k] * 100);
  });
  return out;
}

/**
 * The OECD US 3-month rate, with the GSW 3-month zero yield in the months the
 * OECD lacks (decimal, annual), and the gap between the two over every month
 * both have from SPLICE_GAP_FROM (`splices`, empty when GSW fills nothing).
 */
export function usShortRate(oecdUs: { months: Month[]; rate: ArrayLike<number> }, gsw: { months: Month[]; y3m: ArrayLike<number> }): RateSeries {
  const months = finiteCalendar([
    { months: oecdUs.months, values: oecdUs.rate },
    { months: gsw.months, values: gsw.y3m },
  ]);
  const a = onCalendar(months, { months: oecdUs.months, values: oecdUs.rate });
  const b = onCalendar(months, { months: gsw.months, values: gsw.y3m });
  const rate = new Float64Array(months.length).fill(NaN);
  const segments: RateSeries["segments"] = [];
  months.forEach((m, k) => {
    const src = Number.isFinite(a[k]) ? "oecd" : Number.isFinite(b[k]) ? "gsw" : null;
    if (!src) return;
    rate[k] = src === "oecd" ? a[k] : b[k];
    const s = segments[segments.length - 1];
    const name = US_SHORT_SOURCES[src];
    if (s && s.source === name && monthDiff(s.to, m) === 1) s.to = m;
    else segments.push({ from: m, to: m, source: name });
  });
  const full = new Map([
    [US_SHORT_SOURCES.oecd as string, percentMap(oecdUs.months, oecdUs.rate)],
    [US_SHORT_SOURCES.gsw as string, percentMap(gsw.months, gsw.y3m)],
  ]);
  return { months, rate, segments, splices: spliceGaps(segments, full) };
}

// ---------------------------------------------------------------------------
// Splices in the basis text (amendment A8)
// ---------------------------------------------------------------------------

/** A source name without its parenthesised descriptions, nested ones included ("OECD IR3TIB (3-month rate, …) GBR" → "OECD IR3TIB GBR"). */
export function shortSource(name: string): string {
  let s = name;
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/\s*\([^()]*\)/g, "");
  }
  return s.trim();
}

const pp = (x: number, signed = false) => `${signed && x >= 0 ? "+" : ""}${x.toFixed(2)}`;

/** One splice, for the basis text: where, which sources, and the measured gap over the overlap (percentage points). */
export function spliceLine(label: string, g: SpliceGap): string {
  const head = `${label} ${g.at}: ${shortSource(g.before)} → ${shortSource(g.after)}${g.switches > 1 ? ` (${g.switches} switches)` : ""}`;
  if (!g.overlap) return `${head}, no month in common to measure`;
  return `${head}, ${g.overlap} months in common ${g.overlapFrom}..${g.overlapTo}: mean Δ ${pp(g.meanDiff, true)}, mean |Δ| ${pp(g.meanAbsDiff)}, max |Δ| ${pp(g.maxAbsDiff)} pp`;
}

/** The splice clause of a basis text: every splice of the given rates, in order, or a note that there is none. */
export function splicesText(rates: readonly { label: string; splices: readonly SpliceGap[] }[]): string {
  const lines = rates.flatMap((r) => r.splices.map((g) => spliceLine(r.label, g)));
  if (!lines.length) return "3-month rate splices: none.";
  return `3-month rate splices (Δ = the source before the switch minus the source after it, over every month both publish from ${SPLICE_GAP_FROM}): ${lines.join("; ")}.`;
}

// ---------------------------------------------------------------------------
// P3: G10 currencies vs USD, with carry
// ---------------------------------------------------------------------------

/** The country whose 3-month rate funds each P3 currency (EUR: DE, which is the German rate before 1999-01 and the euro area's from it). */
export const FX_COUNTRY: Readonly<Record<FxCurrency, Country>> = { AUD: "AU", CAD: "CA", CHF: "CH", DKK: "DK", EUR: "DE", GBP: "GB", JPY: "JP", NOK: "NO", NZD: "NZ", SEK: "SE" };

export const FX_LABELS: Readonly<Record<FxCurrency, string>> = {
  AUD: "Australian dollar",
  CAD: "Canadian dollar",
  CHF: "Swiss franc",
  DKK: "Danish krone",
  EUR: "Euro (German mark before 1999)",
  GBP: "Pound sterling",
  JPY: "Japanese yen",
  NOK: "Norwegian krone",
  NZD: "New Zealand dollar",
  SEK: "Swedish krona",
};

/** One month's excess return to a USD investor long the foreign currency: spot change times the foreign over the US deposit growth, minus 1. */
export function fxExcessReturn(spotPrev: number, spotNow: number, foreignRatePrev: number, usRatePrev: number): number {
  if (!(spotPrev > 0 && spotNow > 0)) return NaN;
  return ((spotNow / spotPrev) * (1 + foreignRatePrev / 12)) / (1 + usRatePrev / 12) - 1;
}

/** The CH short-rate clause of the P3 and P4 basis (amendment A14). */
export const CH_SHORT_NOTE =
  "CH's 3-month rate starts in 1992-01 with the SNB's 3-month Swiss government money-market rate (EG3M), then the OECD rate; CHF LIBOR is not used (amendment A14)";

/** P3's basis before its splice clause (buildPanels appends splicesText of the rates it used). */
export const P3_BASIS = `Excess return to a USD investor holding a 3-month deposit in the currency, funded at the US 3-month rate: (S_t/S_{t−1})·(1 + i*_{t−1}/12)/(1 + i_{t−1}/12) − 1, S the Fed H.10 month-end spot in USD per unit (EUR before 1999-01 from the German mark at 1.95583), i* and i the 3-month rates (OECD, monthly averages; central-bank series where the OECD has none, the GB Treasury bill discount rate as a money-market yield d/(1 − 91d/365); US gaps filled by the GSW 3-month zero; ${CH_SHORT_NOTE}, so CHF starts in 1992); inputs.carry = i*_t − i_t; monthly, decimal.`;

/** Panel P3 from month-end spot (USD per unit), each funding country's 3-month rate and the US 3-month rate (all decimal). Pure. */
export function buildFxPanelFrom(
  fx: { months: Month[]; spot: Record<FxCurrency, ArrayLike<number>> },
  short: ReadonlyMap<Country, { months: Month[]; rate: ArrayLike<number> }>,
  us: { months: Month[]; rate: ArrayLike<number> },
  sources: PanelSource[],
  basis = P3_BASIS,
): Panel {
  const months = [...fx.months];
  const T = months.length;
  const iUs = onCalendar(months, { months: us.months, values: us.rate });
  const members: Member[] = FX_CURRENCIES.map((c) => {
    const s = fx.spot[c];
    if (!s || s.length !== T) throw new Error(`P3: spot ${c} is not on the FX calendar`);
    const r = short.get(FX_COUNTRY[c]);
    if (!r) throw new Error(`P3: no short rate for ${FX_COUNTRY[c]} (${c})`);
    const iF = onCalendar(months, { months: r.months, values: r.rate });
    const excess = new Float64Array(T).fill(NaN);
    const carry = new Float64Array(T).fill(NaN);
    for (let k = 0; k < T; k++) {
      carry[k] = iF[k] - iUs[k];
      if (k > 0) excess[k] = fxExcessReturn(s[k - 1], s[k], iF[k - 1], iUs[k - 1]);
    }
    return { id: c, label: FX_LABELS[c], excess, inputs: { carry } };
  });
  return { id: "P3", label: "G10 currencies vs USD, with carry", months, members, basis, sources };
}

// ---------------------------------------------------------------------------
// P4: 10-year government bonds
// ---------------------------------------------------------------------------

/** Maturity of P4's bonds, years. */
export const BOND_YEARS = 10;

export const P4_LABELS: Readonly<Record<string, string>> = { US: "United States", DE: "Germany", GB: "United Kingdom", JP: "Japan", AU: "Australia", CH: "Switzerland" };

/** (1 − (1 + y)^−m) / y, the annual-compounding annuity factor (m at y = 0); NaN for y ≤ −1. */
export function annuityFactor(y: number, m: number): number {
  if (!(y > -1)) return NaN;
  if (Math.abs(y) < 1e-12) return m;
  return -Math.expm1(-m * Math.log1p(y)) / y;
}

/**
 * One month's return of an n-year par bond bought at yield yPrev and valued a
 * month later at yield yNow with n − 1/12 years left (annual compounding,
 * coupons as an annuity), plus the month's accrual yPrev/12. Exactly yPrev/12
 * when the yield does not move.
 */
export function parBondReturn(yPrev: number, yNow: number, n = BOND_YEARS): number {
  const m = n - 1 / 12;
  const price = yPrev * annuityFactor(yNow, m) + Math.exp(-m * Math.log1p(yNow));
  return price - 1 + yPrev / 12;
}

/** parBondReturn less the local short rate (known at t − 1) over 12. */
export function bondExcessReturn(yPrev: number, yNow: number, shortPrev: number, n = BOND_YEARS): number {
  return parBondReturn(yPrev, yNow, n) - shortPrev / 12;
}

/** The annual-effective yield of a continuously compounded one, decimal in and out: expm1(y) (amendment A13). */
export function annualEffective(yContinuous: number): number {
  return Math.expm1(yContinuous);
}

/** A published yield (decimal) as P4 uses it: annual-effective when published continuously compounded (amendment A13), as published otherwise. */
export function p4Yield(y: number, compounding: Compounding | undefined): number {
  return compounding === "continuous" ? annualEffective(y) : y;
}

/**
 * Each P4 member's yield convention, listed in the P4 basis (amendment A13).
 * Only GB's is converted (p4Yield); the rest enter as published.
 */
export const P4_CONVENTIONS: Readonly<Record<string, string>> = {
  US: "US Fed Board GSW 10-year par yield SVENPY10, coupon-equivalent (semiannual compounding, as GSW's notes state), as published (amendment A7)",
  DE: "DE Bundesbank 10-year par yield from its Svensson curve, annual coupons, as published",
  GB: "GB Bank of England 10-year nominal zero-coupon yield IUMMNZC, continuously compounded as the BoE publishes it, converted to an annual-effective yield expm1(y)",
  JP: "JP Ministry of Finance 10-year constant-maturity JGB yield, as published (its compounding is not recorded here)",
  AU: "AU RBA F2 10-year government bond yield, as published (its compounding is not recorded here)",
  CH: "CH SNB 10-year Confederation spot (zero-coupon) rate, as published (the SNB pages checked do not state its compounding)",
};

/** P4's basis before its splice clause (buildPanels appends splicesText of the rates it used). */
export const P4_BASIS = `Local-currency excess return of a 10-year government par bond from month-end 10-year yields: price at y_t of the bond bought at par at y_{t−1} with 10 − 1/12 years left (annual compounding, coupons as an annuity), minus 1, plus y_{t−1}/12 accrual, minus the local 3-month rate at t − 1 over 12. Members US, DE, GB, JP, AU, CH (Canada left P4: its benchmark yield is CanDeal data, whose terms forbid reuse; amendment A6). Yield conventions (amendment A13): GB's yield, continuously compounded, is converted to an annual-effective yield, expm1(y), before the par-bond return and the carry and yield inputs; every other member's yield enters as published. ${P4_COUNTRIES.map((c) => P4_CONVENTIONS[c]).join("; ")}. Treating the zero-coupon yields (GB, CH) as par yields is an approximation, and so is putting the US semiannual par yield in the annual-compounding formula. Month-end only (averageOnly countries excluded); AU's yield is RBA F2's last-business-day figure before 1995-01 and the daily series' month-end from 1995-01 (one series; the daily data start in 1995-01 and the monthly table holds monthly averages from 1995, so no month has both month-end figures and that splice's gap cannot be measured). Local 3-month rates as in P3 (${CH_SHORT_NOTE}, so CH's returns and carry start in 1992); inputs.carry = y10_t − s_t, inputs.yield = y10_t, both after GB's conversion; monthly, decimal.`;

/**
 * Panel P4 from month-end 10-year yields and local 3-month rates (decimal,
 * annual). Countries whose yields are monthly averages only are left out. A
 * yield whose `compounding` is "continuous" is converted to annual-effective
 * (p4Yield, amendment A13) before the return, the carry and the yield input.
 * Pure.
 */
export function buildBondPanelFrom(
  long: ReadonlyMap<Country, { months: Month[]; y10: ArrayLike<number>; averageOnly: boolean; compounding?: Compounding }>,
  short: ReadonlyMap<Country, { months: Month[]; rate: ArrayLike<number> }>,
  sources: PanelSource[],
  countries: readonly Country[] = P4_COUNTRIES,
  basis = P4_BASIS,
): Panel {
  const kept = countries.filter((c) => {
    const l = long.get(c);
    if (!l) throw new Error(`P4: no 10-year yield for ${c}`);
    return !l.averageOnly;
  });
  if (!kept.length) throw new Error("P4: no country has month-end 10-year yields");
  const months = finiteCalendar(kept.map((c) => ({ months: long.get(c)!.months, values: long.get(c)!.y10 })));
  const T = months.length;
  const members: Member[] = kept.map((c) => {
    const l = long.get(c)!;
    const r = short.get(c);
    if (!r) throw new Error(`P4: no short rate for ${c}`);
    const y = onCalendar(months, { months: l.months, values: l.y10 }).map((v) => p4Yield(v, l.compounding));
    const s = onCalendar(months, { months: r.months, values: r.rate });
    const excess = new Float64Array(T).fill(NaN);
    const carry = new Float64Array(T).fill(NaN);
    for (let k = 0; k < T; k++) {
      carry[k] = y[k] - s[k];
      if (k > 0) excess[k] = bondExcessReturn(y[k - 1], y[k], s[k - 1]);
    }
    return { id: c, label: P4_LABELS[c] ?? c, excess, inputs: { carry, yield: y } };
  });
  return { id: "P4", label: "10-year government bonds", months, members, basis, sources };
}

// ---------------------------------------------------------------------------
// Fetching and building
// ---------------------------------------------------------------------------

/** The rates files fetched by fetchAllSources: every short- and long-rate file except GSW, which the Fed fetch already brings. */
export const RATE_FETCH_KEYS: SpecKey[] = (Object.keys(RATE_SPECS) as SpecKey[]).filter((k) => k !== "gsw");

/** The rates files P4 reads (besides GSW): the long yields of DE, GB, JP, AU, CH and every short-rate file. */
const P4_RATE_KEYS: SpecKey[] = ["bundesbank", "boeGilt", "mofAll", "mofCurrent", "rbaMonthlyHist", "rbaDailyHist", "rbaDaily", "snbLong", ...SHORT_SPECS];

/**
 * Fetch every v2 source through fetchToCache, one module after another, each
 * file sequentially with the module's own pause between files and `pauseMs`
 * between modules: French, Fed (H.10, German mark pages, GSW), rates (OECD and
 * central banks), World Bank, Open Source Asset Pricing, BIS. With `only`, just
 * the named modules (amendment A17's sources can be fetched without fetching
 * again the files earlier runs read).
 */
export const SOURCE_MODULES = ["french", "fed", "rates", "worldbank", "osap", "bis"] as const;
export type SourceModule = (typeof SOURCE_MODULES)[number];

export async function fetchAllSources(opts: { pauseMs?: number; log?: (line: string) => void; only?: readonly SourceModule[] } = {}): Promise<void> {
  const pause = opts.pauseMs ?? 3000;
  const log = opts.log ?? (() => {});
  const only = opts.only ?? SOURCE_MODULES;
  for (const m of only) if (!SOURCE_MODULES.includes(m)) throw new Error(`fetch: unknown source module ${m} (${SOURCE_MODULES.join(", ")})`);
  const steps: Record<SourceModule, () => Promise<unknown>> = {
    french: () => (log("french: Ken French Data Library (6 files)"), fetchFrench({}, pause)),
    fed: () => (log(`fed: H.10, German mark pages, GSW (${FED_SPECS.length} files)`), fetchFed(FED_SPECS, pause)),
    rates: () => (log(`rates: OECD and central banks (${RATE_FETCH_KEYS.length} files; GSW comes with fed)`), fetchRates(RATE_FETCH_KEYS, pause)),
    worldbank: () => (log("worldbank: Commodity Markets page and the Pink Sheet workbook"), fetchWorldBank({}, pause)),
    osap: () => (log("osap: Open Source Asset Pricing release 2026.10 (PredictorLSretWide.parquet, SignalDoc.csv)"), fetchOsap({}, pause)),
    bis: () => (log(`bis: exchange rates, policy rates, real effective exchange rates (${BIS_KEYS.length} files)`), fetchBis({}, pause)),
  };
  const run = SOURCE_MODULES.filter((m) => only.includes(m));
  for (let i = 0; i < run.length; i++) {
    if (i > 0) await sleep(pause);
    await steps[run[i]]();
  }
}

/**
 * The eleven panels, unquarantined. With fetch, every source is fetched first
 * (fetchAllSources); without, everything comes from the cache and nothing is
 * fetched. Exploration code must not use this: it reads loadExplorePanels.
 */
export async function buildPanels(opts: { fetch: boolean; cacheDir?: string; pauseMs?: number; log?: (line: string) => void }): Promise<Record<PanelId, Panel>> {
  if (opts.fetch) await fetchAllSources({ pauseMs: opts.pauseMs, log: opts.log });
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const french = loadFrenchPanels(cacheDir);
  const fx = await fxMonthEnd({ cacheDir });
  const short = shortRatesCached({ cacheDir });
  const long = longYieldsMonthEndCached({ cacheDir });
  if (long.get("US")?.segments.some((g) => g.source !== LONG_SOURCE_NAMES.US)) throw new Error("panels: the US 10-year yield is not GSW's par yield SVENPY10");
  const gb = long.get("GB");
  if (gb?.compounding !== "continuous" || gb.segments.some((g) => g.source !== LONG_SOURCE_NAMES.GBzero)) throw new Error("panels: the GB 10-year yield is not the BoE zero IUMMNZC (continuously compounded) that the P4 basis converts (amendment A13)");
  const usCurve = usYieldsMonthEnd({ cacheDir });
  const oecdUs = short.get("US");
  if (!oecdUs) throw new Error("panels: no US short rate");
  const us = usShortRate(oecdUs, usCurve);
  const shortAll = new Map<Country, { months: Month[]; rate: ArrayLike<number>; splices: readonly SpliceGap[] }>(short);
  shortAll.set("US", us);
  const gsw = specSource(GSW_SPEC);
  const rf = new Map(french.rf.months.map((m, k) => [m, french.rf.rf[k]] as [Month, number]));
  const splices = (countries: readonly Country[]) => splicesText(countries.map((c) => ({ label: c, splices: shortAll.get(c)?.splices ?? [] })));

  const fxCountries = [...new Set<Country>([...FX_CURRENCIES.map((c) => FX_COUNTRY[c]), "US"])];
  const P3fx = buildFxPanelFrom(fx, shortAll, us, [...[H10_SPEC, ...DEM_SPECS].map(specSource), ...ratesSources(SHORT_SPECS), gsw], `${P3_BASIS} ${splices(fxCountries)}`);
  // Amendments A17, A18: the BIS files give P10 and P3's value input.
  const bis = loadBisCached({ cacheDir });
  const bisCut = firstIncompleteMonth(BIS_KEYS.map((k) => bis.files[k].retrievedAt)) ?? undefined;
  const P3 = withP3Value(P3fx, p3ValueInputs(bis.eer, P3fx.months, { completeBefore: bisCut }), bisSource(bis, "eerN"));
  const P10 = buildEmFxPanelFrom(bis, BIS_KEYS.map((k) => bisSource(bis, k)), { completeBefore: bisCut });
  const P4 = buildBondPanelFrom(long, shortAll, [gsw, ...ratesSources(P4_RATE_KEYS)], P4_COUNTRIES, `${P4_BASIS} ${splices(P4_COUNTRIES)}`);
  const P5 = { ...buildCurvePanel({ cacheDir, rf }), sources: [gsw, frenchSource("ff3"), frenchSource("ff5")] };
  const P6 = buildCommodityPanel(rf, { cacheDir });
  const P8 = buildSingleCommodityPanel(rf, { cacheDir });
  const P9 = await buildAnomalyPanel({ cacheDir });
  return { P1: french.P1, P2: french.P2, P3, P4, P5, P6, P7: french.P7, P8, P9, P10, P11: french.P11 };
}

/**
 * P3 with amendment A18's value input on every member (by currency code), the
 * BIS real effective exchange rate file among its sources, and the value
 * clause in its basis. Every member must get a value series on P3's calendar.
 */
export function withP3Value(p3: Panel, value: ReadonlyMap<string, Float64Array>, eerSource: PanelSource): Panel {
  const members = p3.members.map((m) => {
    const v = value.get(m.id);
    if (!v || v.length !== p3.months.length) throw new Error(`P3: no A18 value input for ${m.id} on P3's calendar`);
    if ("value" in m.inputs) throw new Error(`P3: ${m.id} already has a value input`);
    return { ...m, inputs: { ...m.inputs, value: v } };
  });
  return { ...p3, members, sources: [...p3.sources, eerSource], basis: `${p3.basis} ${P3_VALUE_NOTE}.` };
}

// ---------------------------------------------------------------------------
// Exploration: quarantine and window
// ---------------------------------------------------------------------------

/** Start of each panel's exploration window (protocol section 2); null: by member availability (P4). */
export const EXPLORATION_FROM: Readonly<Record<PanelId, Month | null>> = {
  P1: "1975-01",
  P2: "1964-01",
  P3: "1972-01",
  P4: null,
  P5: "1972-01",
  P6: "1965-01",
  P7: "1964-01",
  // Amendment A17:
  P8: "1965-01",
  P9: "1964-01",
  P10: "1972-01",
  P11: "1975-01",
};

/** A panel as exploration code sees it: quarantined in explore mode, and blank before its exploration window. */
export type ExplorePanel = QuarantinedPanel & { mode: "explore"; explorationFrom: Month };

function blankBefore(v: Float64Array, k0: number): Float64Array {
  const out = Float64Array.from(v);
  out.fill(NaN, 0, Math.min(k0, out.length));
  return out;
}

/**
 * Explore mode only: lib/v2/quarantine.ts drops the held-out members and blanks
 * everything before the time holdout; then every array is blanked before the
 * panel's exploration window (EXPLORATION_FROM), which is never earlier than
 * the time holdout's end.
 */
export function explorePanel(panel: Panel): ExplorePanel {
  const q = quarantine(panel, "explore");
  const w = EXPLORATION_FROM[panel.id];
  const from = w && w > q.readableFrom ? w : q.readableFrom;
  const k0 = q.months.findIndex((m) => m >= from);
  const cut = k0 < 0 ? q.months.length : k0;
  const members = q.members.map((m) => ({ ...m, excess: blankBefore(m.excess, cut), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, blankBefore(v, cut)])) }));
  return { ...q, mode: "explore", members, explorationFrom: from };
}

/**
 * Throws unless the panel is an explore-mode panel: no held-out member, every
 * array blank before the time holdout and before the exploration window.
 */
export function assertExplorePanel(p: ExplorePanel): void {
  if (p.mode !== "explore") throw new Error(`${p.id}: not an explore-mode panel`);
  const cutHoldout = p.months.findIndex((m) => m >= TIME_HOLDOUT_BEFORE);
  const cutWindow = p.months.findIndex((m) => m >= p.explorationFrom);
  const cut = Math.max(cutHoldout < 0 ? p.months.length : cutHoldout, cutWindow < 0 ? p.months.length : cutWindow);
  for (const m of p.members) {
    if (isHeldOut(p.id, m.id)) throw new Error(`${p.id}: held-out member ${m.id} is loaded`);
    for (const [name, v] of [["excess", m.excess] as const, ...Object.entries(m.inputs)]) {
      for (let k = 0; k < cut; k++) if (!Number.isNaN(v[k])) throw new Error(`${p.id} ${m.id} ${name}: a value before ${p.explorationFrom} is readable`);
    }
  }
}

/** Every panel in explore mode, from the cache only (never fetches, never confirm mode). */
export async function loadExplorePanels(opts: { cacheDir?: string } = {}): Promise<Record<PanelId, ExplorePanel>> {
  const raw = await buildPanels({ fetch: false, cacheDir: opts.cacheDir });
  const out = {} as Record<PanelId, ExplorePanel>;
  for (const id of PANEL_IDS) {
    out[id] = explorePanel(raw[id]);
    assertExplorePanel(out[id]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Holdout record and manifest
// ---------------------------------------------------------------------------

export const HOLDOUT_FILE = path.join(ROOT, "research", "v2", "holdout.json");

/**
 * Checks research/v2/holdout.json against the rule for every member-holdout
 * panel: the panel must be recorded, its explore list must be exactly the
 * loaded members, and its held-out list exactly the members the quarantine
 * dropped. Returns one line per panel; throws on any disagreement.
 */
export function checkHoldoutRecord(panels: Partial<Record<PanelId, ExplorePanel>>, file = HOLDOUT_FILE): string[] {
  const rec = JSON.parse(readFileSync(file, "utf8")) as { panels?: Record<string, { heldOut: string[]; explore: string[] }> };
  const lines: string[] = [];
  const key = (a: readonly string[]) => JSON.stringify([...a].sort());
  for (const id of MEMBER_HOLDOUT_PANELS) {
    const p = panels[id];
    if (!p) continue;
    const r = rec.panels?.[id];
    if (!r) throw new Error(`holdout: ${id} is not recorded in ${path.relative(ROOT, file)}`);
    for (const m of r.heldOut) if (!isHeldOut(id, m)) throw new Error(`holdout: ${id} ${m} is recorded as held out but the rule explores it`);
    for (const m of r.explore) if (isHeldOut(id, m)) throw new Error(`holdout: ${id} ${m} is recorded as explore but the rule holds it out`);
    if (key(r.explore) !== key(p.members.map((m) => m.id))) throw new Error(`holdout: ${id} loaded members differ from the recorded explore list`);
    if (key(r.heldOut) !== key(p.heldOut)) throw new Error(`holdout: ${id} dropped members differ from the recorded held-out list`);
    lines.push(`${id}: ${r.explore.length} explore, ${r.heldOut.length} held out (agrees with the rule)`);
  }
  return lines;
}

/**
 * Amendment A17: record the membership of each panel it adds (P8–P11) in
 * research/v2/holdout.json, by the rule, the first time the panel's member ids
 * are read (as section 3 did for P1). A panel already recorded must agree; the
 * record is never edited (french.ts withHoldout). Reads member ids only.
 */
export function recordA17Holdouts(panels: Partial<Record<PanelId, Pick<Panel, "members">>>, file = HOLDOUT_FILE): string[] {
  let record = JSON.parse(readFileSync(file, "utf8")) as HoldoutRecord;
  const lines: string[] = [];
  let changed = false;
  for (const id of A17_HOLDOUT_PANELS) {
    const p = panels[id];
    if (!p) continue;
    const r = withHoldout(
      record,
      id,
      p.members.map((m) => m.id),
      isHeldOut,
    );
    record = r.record;
    changed ||= r.added;
    const e = record.panels[id];
    lines.push(`${id}: ${e.explore.length} explore, ${e.heldOut.length} held out (${r.added ? "recorded now" : "already recorded, agrees"})`);
  }
  if (changed) {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 1)}\n`);
    renameSync(tmp, file);
  }
  return lines;
}

export type SourceHash = { key: string; sha256: string; bytes: number; retrievedAt: string; url: string; licence: string };

/**
 * For every source line of the panels (manifest keys "source/name"), the
 * SHA-256 of the cached bytes and the manifest entry that records them. Throws
 * when a file is not cached or its bytes are not in the manifest.
 */
export function manifestHashes(panels: readonly Pick<Panel, "sources">[], opts: { cacheDir?: string; manifestFile?: string } = {}): SourceHash[] {
  const cacheDir = opts.cacheDir ?? V2_CACHE;
  const entries = readManifest(opts.manifestFile ?? MANIFEST_FILE).entries;
  const keys = [...new Set(panels.flatMap((p) => p.sources.map((s) => s.name)))].sort();
  return keys.map((key) => {
    const slash = key.indexOf("/");
    if (slash < 0) throw new Error(`manifest: source ${key} is not a manifest key`);
    const file = path.join(cacheDir, key.slice(0, slash), key.slice(slash + 1));
    if (!existsSync(file)) throw new Error(`manifest: ${key} is not cached`);
    const buf = readFileSync(file);
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const e = entries.filter((x) => `${x.source}/${x.name}` === key && x.sha256 === sha256).pop();
    if (!e) throw new Error(`manifest: the cached ${key} (sha256 ${sha256.slice(0, 12)}) is not recorded in the manifest`);
    return { key, sha256, bytes: buf.length, retrievedAt: e.retrievedAt, url: e.url, licence: e.licence };
  });
}

/**
 * Sources whose recorded terms are not the terms the code states (amendment
 * A11: the recorded terms for every source are in research/v2/manifest.json):
 * one line per manifest key whose entry for the cached bytes (`used`, from
 * manifestHashes) carries a licence other than a panel's source line. Empty
 * when every record is current. A refetch (npm run v2:fetch) records the
 * code's terms as a new entry (scripts/v2/fetch-common.ts fetchToCache).
 */
export function staleTerms(panels: readonly Pick<Panel, "id" | "sources">[], used: readonly SourceHash[]): string[] {
  const recorded = new Map(used.map((u) => [u.key, u.licence]));
  const stale = new Map<string, { stated: Set<string>; panels: Set<string> }>();
  for (const p of panels) {
    for (const s of p.sources) {
      const r = recorded.get(s.name);
      if (r === undefined || r === s.licence) continue;
      const e = stale.get(s.name) ?? { stated: new Set<string>(), panels: new Set<string>() };
      e.stated.add(s.licence);
      e.panels.add(p.id);
      stale.set(s.name, e);
    }
  }
  return [...stale.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, e]) => `${key} (${[...e.panels].join(", ")}): the manifest records "${recorded.get(key)}", the code states ${[...e.stated].map((x) => `"${x}"`).join(" and ")}`);
}
