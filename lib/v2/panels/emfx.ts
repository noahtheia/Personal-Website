// Panel P10, emerging and pre-euro currencies vs USD, with carry
// (research/v2/PROTOCOL.md amendments A17 and A19), and the FX value input of
// panels P3 and P10 (amendment A18), from BIS statistics
// (scripts/v2/sources/bis.ts: WS_XRU, WS_CBPOL, WS_EER).
//
// Members (A17): every economy in the BIS policy-rate dataset WS_CBPOL, read off
// the cached file's REF_AREA codes, less P10_EXCLUDED: the US; the economies of
// P3's currencies; currency boards and conventional pegs to the US dollar;
// pegs or tight management against the euro or a basket; and rates under
// exchange controls or sanctions. P10_EXPECTED is the list this rule gave on the
// dataset as checked (2026-12-22); a test checks that the rule gives it on the
// fixture. Euro-area members (P10_EURO_EXIT) are members only before they
// adopted the euro: every array is NaN from their adoption month on. Id: the ISO
// 4217 code of the currency in force while the economy is a member (the legacy
// code, FRF, for a pre-euro member); label: the currency's name.
//
// Month t, member c, a USD investor long currency c at c's policy rate, funded
// at the US policy rate (A17, as P3's lib/v2/panels/index.ts fxExcessReturn):
//   excess = (S_t / S_{t−1}) · (1 + i*_{t−1}/12) / (1 + i_{t−1}/12) − 1,
// missing when i*_{t−1} is above P10_RATE_CAP (A19 (c): at such rates neither
// the rate's convention nor the accrual i*/12 can be trusted),
// S in US dollars per unit of c, the inverse of WS_XRU's month-end local
// currency per US dollar (euro-area legacy currencies are expressed in euro at
// the irrevocable conversion rate by the BIS, a constant factor that leaves the
// ratio unchanged); i*, i the member's and the US month-end policy rates
// (WS_CBPOL, last business day of the month), decimal per year. A policy rate
// is a proxy for the money-market rate an investor earns, cruder than P3's
// 3-month rates.
//
// Inputs, each known at the end of month t:
//   carry     i*_t − i_t.
//   eligible  (A19) 1 iff i*_t is finite and at most P10_RATE_CAP, and the
//             sample standard deviation of the monthly log spot changes
//             ln S_k − ln S_{k−1} over k = t−35 .. t (at least 24 present),
//             times √12, is at least P10_MIN_VOL; else 0. NaN after a euro
//             member's exit (it is not a member then).
//   value     (A18) −(ln R_{t−1} − mean of ln R_k over k = t−67 .. t−55), R the
//             BIS CPI-based real effective exchange rate: the narrow basket's
//             where the economy is in it (the narrow file has a series for it),
//             else the broad basket's (NaN throughout for an economy in
//             neither). Month t−1 and all 13 base months must be present. The
//             lag is because the BIS publishes month t's rate (a monthly
//             average) after month t ends. BIS revises these rates without
//             keeping vintages, so the input is pseudo-real-time.
// Missing months stay missing (A16): nothing is filled. A month that had not
// ended when the files were fetched (from the manifest's retrieval time) is not
// read.
//
// fxValueInputs gives the same value input on any calendar for any economy, or
// for a chain-linked pair; p3ValueInputs gives P3's (EUR: Germany's narrow rate
// before 1999-01 and the euro area's from 1999-01, chain-linked at 1999-01), for
// lib/v2/panels/index.ts to add to P3's members.
//
// Node only through buildEmFxPanel (it reads the cache); everything else is pure.

import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import { bisSource, BIS_KEYS, loadBisCached, type BisData, type BisKey, type EerData, type MonthlyMap } from "../../../scripts/v2/sources/bis.ts";
import type { Member, Month, Panel } from "../types.ts";

export type PanelSource = Panel["sources"][number];

export const P10_LABEL = "Emerging and pre-euro currencies vs USD, with carry";

/**
 * Economies of WS_CBPOL that are not P10 members (amendment A17), with the
 * reason. Any other economy in the file is a member.
 */
export const P10_EXCLUDED: Readonly<Record<string, string>> = {
  US: "the funding currency",
  AU: "P3 (AUD)",
  CA: "P3 (CAD)",
  CH: "P3 (CHF)",
  DK: "P3 (DKK)",
  DE: "P3 (EUR, DEM before 1999)",
  XM: "P3 (EUR)",
  GB: "P3 (GBP)",
  JP: "P3 (JPY)",
  NO: "P3 (NOK)",
  NZ: "P3 (NZD)",
  SE: "P3 (SEK)",
  HK: "currency board, US dollar",
  SA: "conventional peg, US dollar",
  KW: "peg or tight management, basket",
  MA: "peg or tight management, euro or basket",
  MK: "peg or tight management, euro or basket",
  RS: "peg or tight management, euro or basket",
  HR: "peg or tight management, euro or basket",
  AR: "exchange controls",
  CN: "exchange controls",
  RU: "exchange controls and sanctions",
};

/**
 * The month each euro-area member adopted the euro: a P10 member is a member
 * only before it (amendment A17). WS_CBPOL holds AT, BE, ES, FR, GR, IT, NL and
 * PT; the rest are listed so that a later edition of the file that adds one is
 * cut in the same way (HR is excluded in any case).
 */
export const P10_EURO_EXIT: Readonly<Record<string, Month>> = {
  AT: "1999-01",
  BE: "1999-01",
  DE: "1999-01",
  ES: "1999-01",
  FI: "1999-01",
  FR: "1999-01",
  IE: "1999-01",
  IT: "1999-01",
  LU: "1999-01",
  NL: "1999-01",
  PT: "1999-01",
  GR: "2001-01",
  SI: "2007-01",
  CY: "2008-01",
  MT: "2008-01",
  SK: "2009-01",
  EE: "2011-01",
  LV: "2014-01",
  LT: "2015-01",
  HR: "2023-01",
};

/** A stretch of months (inclusive) in which an economy ran a separate exchange market for non-residents' capital, with the documentation it rests on. */
export type SeparateMarketPeriod = { from: Month; to: Month; market: string; source: string };

/**
 * Amendment A19 (d): the months in which a P10 economy ran a legally separate
 * exchange market through which non-residents' portfolio capital had to pass
 * (a financial or investment currency, such as South Africa's financial rand or
 * France's financial franc), so that the rate BIS publishes (the official or
 * commercial rate) is not the rate a US-dollar investor in the currency's money
 * market could use. Keyed by BIS area code; months inclusive, a regime
 * introduced or ended mid-month counting for that month. Compiled from published
 * documentation only (Reinhart–Rogoff and Ilzetzki–Reinhart–Rogoff
 * chronologies, IMF, BIS, central bank and government publications) within each
 * economy's P10 span from 1972-01, and checked entry by entry by an adversarial
 * verifier, before any P10 return was read; no exchange-rate, rate or return
 * data were used to set it. The research record, with every economy's sources
 * and rejected candidates, is research/v2/p10-separate-markets.md.
 */
export const P10_SEPARATE_MARKET: Readonly<Record<string, readonly SeparateMarketPeriod[]>> = {
  BE: [
    {
      from: "1972-01",
      to: "1990-03",
      market: "Belgium-Luxembourg two-tier market: regulated market for current transactions, free (financial) market at a floating rate for capital transactions; in force since July 1955, so from the start of BEF's span",
      source: "National Bank of Belgium, Bulletin Aug-Sep 1990 (https://www.nbb.be/doc/ts/publications/economicreview/1990/1990.08.01-BULL.pdf): separation lifted 'avec effet le 5 mars 1990', 'la suppression du double marché des changes'; BIS Annual Report 1972: 'the regulated market still being used for commercial transactions and the financial market for other exchange operations'",
    },
  ],
  FR: [
    {
      from: "1972-01",
      to: "1974-03",
      market: "two-tier market: commercial franc for trade and current transactions, floating financial franc for other transactions, non-residents' capital included; in force since August 1971, so from the start of FRF's span",
      source: "Ilzetzki, Reinhart and Rogoff, Country Chronologies (2021) (https://www.ilzetzki.com/_files/ugd/b3763a_41602460c30445c8b80a68b20bb68b10.pdf): 'August 21, 1971–March 19, 1973 De facto band/Dual market', 'March 21, 1974–June 1974 Managed floating Exchange rates were unified'; BIS Annual Report 1974: 'soon after the commercial and financial exchange markets were merged'",
    },
  ],
  IT: [
    {
      from: "1973-01",
      to: "1974-03",
      market: "two-tier market: commercial lira for current transactions, floating financial lira for capital movements",
      source: "BIS Annual Report 1974 (https://www.bis.org/publications/annual-report-1974.pdf): 'A separate, floating rate for financial transactions was introduced on the 22nd of the month [January 1973]', '22nd March, when the commercial and financial exchange markets were combined'",
    },
  ],
  NL: [
    {
      from: "1972-01",
      to: "1974-01",
      market: "'O'-guilder (bond guilder) circuit: non-residents' purchases of guilder bonds from residents settled in a separate guilder market; in force since September 1971, so from the start of NLG's span",
      source: "BIS Annual Report 1974 (https://www.bis.org/publications/annual-report-1974.pdf): 'On 1st February 1974 the restrictions introduced in September 1971 on non-resident purchases of quoted guilder bonds from residents were lifted; this meant the abolition of the separate exchange market for guilders (the so-called \"O\"-guilder circuit)'",
    },
  ],
  IS: [
    {
      from: "2008-10",
      to: "2019-03",
      market: "offshore krona market under the 2008 capital controls: non-residents' offshore krónur traded only among non-residents, at a rate below the onshore rate",
      source: "Central Bank of Iceland, Capital account liberalisation strategy (https://www.cb.is/library/Skraarsafn---EN/Capital-surveillance/Capital%20account%20liberalisation%20strategy.pdf): 'offshore trading in krónur still takes place at an exchange rate far below the onshore rate'; Government of Iceland, 4 March 2019: Act 14/2019 'will enter into force tomorrow, 5 March 2019', 'a separate offshore market for krónur no longer exists'",
    },
  ],
  BR: [
    {
      from: "1989-01",
      to: "1999-01",
      market: "floating-rate market (Mercado de Câmbio de Taxas Flutuantes) beside the commercial market; non-resident financial institutions' real balances (CC5 accounts) converted only at the floating rate (registered portfolio investment used the commercial rate: a borderline case, kept by the rule's 'capital or portfolio transactions')",
      source: "Banco Central do Brasil, Circular 1.402 of 29 Dec 1988 (https://normativos.bcb.gov.br/Lists/Normativos/Attachments/42057/Circ_1402_v2_L.pdf): 'O mercado de câmbio de taxas flutuantes entrará em funcionamento em 09.01.89'; Reinhart (2002), Country Histories (https://mpra.ub.uni-muenchen.de/13191/1/MPRA_paper_13191.pdf): 'On January 18, 1999 the two rates were unified'",
    },
  ],
  ZA: [
    {
      from: "1981-01",
      to: "1983-02",
      market: "financial rand: local sale proceeds of non-residents' South African investments transferable among non-residents at the financial rand rate; in force since January 1979, so from the start of ZAR's span",
      source: "South African Reserve Bank, statement on the abolition of exchange control over non-residents, 1983 (https://www.resbank.co.za/content/dam/sarb/publications/quarterly-bulletins/quarterly-bulletin-publications/1983/5248/03Statement-on-the-abolition-of-exchange-control-over-non-residents.pdf): 'With effect from 7 February 1983 exchange control over non-residents will accordingly be abolished. This implies the disappearance of the \"financial rand\" and of the dual exchange rate system'",
    },
    {
      from: "1985-09",
      to: "1995-03",
      market: "financial rand, reintroduced with the 1 September 1985 debt standstill",
      source: "South African Reserve Bank, statement by the Minister of Finance on the abolition of the financial rand system, 1995 (https://www.resbank.co.za/content/dam/sarb/publications/quarterly-bulletins/quarterly-bulletin-publications/1995/5175/03Statement-issued-by-Mr-C.F.-Liebenberg--Minister-of-Finance--on-the-abolition-of-the-financial-rand-system.pdf): 'had its origin in the exchange control measures introduced on 1 September 1985', 'as from Monday, 13 March 1995 ... The financial rand and the dual exchange rate system will thereby effectively be terminated'",
    },
  ],
  IN: [
    {
      from: "1992-03",
      to: "1993-02",
      market: "Liberalised Exchange Rate Management System: an official rate for 40% of exchange earnings (essential imports, government debt service) and the market rate for the rest, capital transactions included",
      source: "Reserve Bank of India (https://www.rbi.org.in/scripts/PublicationsView.aspx?id=10847): 'the Liberalised Exchange Rate Management System (LERMS) involving dual exchange rate system was instituted in March 1992', 'ultimate convergence of the dual rates was made effective from March 1, 1993'",
    },
  ],
  TH: [
    {
      from: "2006-12",
      to: "2008-03",
      market: "two-tier onshore and offshore baht market created by the 30% unremunerated reserve requirement on non-residents' inflows",
      source: "Central Bank of the Republic of China (Taiwan) (https://www.cbc.gov.tw/tw/public/Attachment/8318197171.pdf): from the reserve requirement of 18 December 2006 '漸漸形成境內與境外泰銖匯率分流的雙軌市場'; Kasikorn Research (https://www.kasikornresearch.com/en/analysis/k-econ/financial/Pages/14106.aspx): the 30-percent reserve rules 'would be lifted, effective March 3, 2008'",
    },
  ],
};

/** Whether month m falls in one of the periods. */
function inPeriods(periods: readonly SeparateMarketPeriod[] | undefined, m: Month): boolean {
  return !!periods?.some((p) => p.from <= m && m <= p.to);
}

/**
 * Each expected member's id (ISO 4217 code of the currency in force while it
 * is a member), label, and the CURRENCY code of its WS_XRU series (EUR for a
 * legacy currency, which the BIS expresses in euro; otherwise the id).
 */
export const P10_CURRENCIES: Readonly<Record<string, { id: string; label: string; xru: string }>> = {
  AT: { id: "ATS", label: "Austrian schilling", xru: "EUR" },
  BE: { id: "BEF", label: "Belgian franc", xru: "EUR" },
  BR: { id: "BRL", label: "Brazilian real", xru: "BRL" },
  CL: { id: "CLP", label: "Chilean peso", xru: "CLP" },
  CO: { id: "COP", label: "Colombian peso", xru: "COP" },
  CZ: { id: "CZK", label: "Czech koruna", xru: "CZK" },
  ES: { id: "ESP", label: "Spanish peseta", xru: "EUR" },
  FR: { id: "FRF", label: "French franc", xru: "EUR" },
  GR: { id: "GRD", label: "Greek drachma", xru: "EUR" },
  HU: { id: "HUF", label: "Hungarian forint", xru: "HUF" },
  ID: { id: "IDR", label: "Indonesian rupiah", xru: "IDR" },
  IL: { id: "ILS", label: "Israeli new shekel", xru: "ILS" },
  IN: { id: "INR", label: "Indian rupee", xru: "INR" },
  IS: { id: "ISK", label: "Icelandic krona", xru: "ISK" },
  IT: { id: "ITL", label: "Italian lira", xru: "EUR" },
  KR: { id: "KRW", label: "Korean won", xru: "KRW" },
  MX: { id: "MXN", label: "Mexican peso", xru: "MXN" },
  MY: { id: "MYR", label: "Malaysian ringgit", xru: "MYR" },
  NL: { id: "NLG", label: "Dutch guilder", xru: "EUR" },
  PE: { id: "PEN", label: "Peruvian sol", xru: "PEN" },
  PH: { id: "PHP", label: "Philippine peso", xru: "PHP" },
  PL: { id: "PLN", label: "Polish zloty", xru: "PLN" },
  PT: { id: "PTE", label: "Portuguese escudo", xru: "EUR" },
  RO: { id: "RON", label: "Romanian leu", xru: "RON" },
  TH: { id: "THB", label: "Thai baht", xru: "THB" },
  TR: { id: "TRY", label: "Turkish lira", xru: "TRY" },
  ZA: { id: "ZAR", label: "South African rand", xru: "ZAR" },
};

/** P10's members (economy codes, sorted) under the A17 rule on WS_CBPOL as checked 2026-12-22. */
export const P10_EXPECTED: readonly string[] = Object.keys(P10_CURRENCIES).sort();

/** Amendment A19 (a): no score when the policy rate at t exceeds this (decimal per year); (c): no excess return at t when the rate at t − 1 does. */
export const P10_RATE_CAP = 0.5;
/** Amendment A19 (b): no score when the annualised volatility of monthly log spot changes is below this. */
export const P10_MIN_VOL = 0.03;
/** A19 (b): the volatility window, months t−35 .. t, and the changes it needs. */
export const P10_VOL_MONTHS = 36;
export const P10_VOL_MIN_OBS = 24;

/** A18: value_t = −(ln R_{t−VALUE_LAG} − mean ln R over t−VALUE_BASE_FAR .. t−VALUE_BASE_NEAR). */
export const VALUE_LAG = 1;
export const VALUE_BASE_FAR = 67;
export const VALUE_BASE_NEAR = 55;

/** The economies of P10 under amendment A17: the WS_CBPOL areas, sorted, less P10_EXCLUDED. */
export function p10Areas(cbpolAreas: Iterable<string>): string[] {
  return [...new Set(cbpolAreas)].filter((a) => !Object.hasOwn(P10_EXCLUDED, a)).sort();
}

// ---------------------------------------------------------------------------
// Pure series helpers
// ---------------------------------------------------------------------------

/** One month's excess return to a USD investor long the currency (spot in USD per unit, rates decimal per year): the P3 formula. NaN unless both spots are positive. */
export function emfxExcessReturn(spotPrev: number, spotNow: number, foreignRatePrev: number, usRatePrev: number): number {
  if (!(spotPrev > 0 && spotNow > 0)) return NaN;
  return ((spotNow / spotPrev) * (1 + foreignRatePrev / 12)) / (1 + usRatePrev / 12) - 1;
}

/** A month → value map on a calendar (NaN where it has no value), times `scale`. */
export function onMonths(months: readonly Month[], m: ReadonlyMap<Month, number> | undefined, scale = 1): Float64Array {
  return Float64Array.from(months, (k) => {
    const v = m?.get(k);
    return v === undefined || !Number.isFinite(v) ? NaN : v * scale;
  });
}

/**
 * The trailing annualised volatility at each index: the sample standard
 * deviation (n − 1) of the finite values among x[t − window + 1 .. t], times
 * √12, when at least minObs are finite; NaN otherwise.
 */
export function trailingAnnualVol(x: ArrayLike<number>, window = P10_VOL_MONTHS, minObs = P10_VOL_MIN_OBS): Float64Array {
  const out = new Float64Array(x.length).fill(NaN);
  for (let t = 0; t < x.length; t++) {
    let n = 0;
    let s = 0;
    for (let k = Math.max(0, t - window + 1); k <= t; k++) {
      if (Number.isFinite(x[k])) {
        n++;
        s += x[k];
      }
    }
    if (n < Math.max(2, minObs)) continue;
    const mean = s / n;
    let ss = 0;
    for (let k = Math.max(0, t - window + 1); k <= t; k++) if (Number.isFinite(x[k])) ss += (x[k] - mean) ** 2;
    out[t] = Math.sqrt(ss / (n - 1)) * Math.sqrt(12);
  }
  return out;
}

/**
 * Amendment A19 at each index of a consecutive calendar: 1 iff rate[t] is
 * finite and ≤ P10_RATE_CAP and the trailing annualised volatility of the
 * monthly log changes of spot (USD per unit) is ≥ P10_MIN_VOL; else 0.
 */
export function eligibility(spot: ArrayLike<number>, rate: ArrayLike<number>): Float64Array {
  const dlog = new Float64Array(spot.length).fill(NaN);
  for (let k = 1; k < spot.length; k++) if (spot[k] > 0 && spot[k - 1] > 0) dlog[k] = Math.log(spot[k]) - Math.log(spot[k - 1]);
  const vol = trailingAnnualVol(dlog);
  return Float64Array.from(dlog, (_, t) => (Number.isFinite(rate[t]) && rate[t] <= P10_RATE_CAP && vol[t] >= P10_MIN_VOL ? 1 : 0));
}

/** The real effective exchange rate A18 reads for an economy: the narrow basket's where the narrow file has a series for it, else the broad basket's; null when neither has. */
export function eerFor(eer: EerData, area: string): { basket: "N" | "B"; values: MonthlyMap } | null {
  const n = eer.N.get(area);
  if (n) return { basket: "N", values: n };
  const b = eer.B.get(area);
  return b ? { basket: "B", values: b } : null;
}

/**
 * Two index series chain-linked at month `at`: `before` up to the month
 * before `at`, then `after` scaled so that its value at `at` equals before's
 * value at `at`. Throws unless both have a value at `at`.
 */
export function chainLink(before: ReadonlyMap<Month, number>, after: ReadonlyMap<Month, number>, at: Month): MonthlyMap {
  const a = before.get(at);
  const b = after.get(at);
  if (!(a !== undefined && b !== undefined && a > 0 && b > 0)) throw new Error(`chainLink: both series need a positive value at ${at}`);
  const out: MonthlyMap = new Map();
  for (const [m, v] of before) if (m < at) out.set(m, v);
  for (const [m, v] of after) if (m >= at) out.set(m, (v * a) / b);
  return out;
}

/**
 * Amendment A18 at month m: −(ln R(m − 1) − mean of ln R over m − 67 .. m − 55).
 * NaN unless R is positive at m − 1 and at all 13 base months.
 */
export function fxValueAt(r: ReadonlyMap<Month, number>, m: Month): number {
  const last = r.get(addMonths(m, -VALUE_LAG));
  if (last === undefined || !(last > 0)) return NaN;
  let s = 0;
  for (let k = VALUE_BASE_FAR; k >= VALUE_BASE_NEAR; k--) {
    const v = r.get(addMonths(m, -k));
    if (v === undefined || !(v > 0)) return NaN;
    s += Math.log(v);
  }
  return -(Math.log(last) - s / (VALUE_BASE_FAR - VALUE_BASE_NEAR + 1));
}

/** A member of fxValueInputs: one economy's real effective rate, or two chain-linked at `at` (P3's EUR). */
export type ValueMember = { id: string; area: string } | { id: string; splice: { before: string; after: string; at: Month } };

/**
 * The A18 value input for each member on the given months (any calendar; the
 * lookback reads the rate's own months, so it may reach before months[0]). A
 * month at or after `completeBefore` (a month not over when the file was
 * fetched) is not read. Throws when a member's economy has no real effective
 * rate in either basket.
 */
export function fxValueInputs(eer: EerData, months: readonly Month[], members: readonly ValueMember[], opts: { completeBefore?: Month } = {}): Map<string, Float64Array> {
  const rateOf = (area: string): MonthlyMap => {
    const r = eerFor(eer, area);
    if (!r) throw new Error(`fx value: no real effective exchange rate for ${area} in either basket`);
    return opts.completeBefore ? new Map([...r.values].filter(([m]) => m < opts.completeBefore!)) : r.values;
  };
  const out = new Map<string, Float64Array>();
  for (const mem of members) {
    const r = "area" in mem ? rateOf(mem.area) : chainLink(rateOf(mem.splice.before), rateOf(mem.splice.after), mem.splice.at);
    out.set(mem.id, Float64Array.from(months, (m) => fxValueAt(r, m)));
  }
  return out;
}

/** P3's members for the A18 value input, keyed by currency code: each economy's narrow real effective rate; EUR Germany's before 1999-01 and the euro area's from 1999-01, chain-linked there. */
export const P3_VALUE_MEMBERS: readonly ValueMember[] = [
  { id: "AUD", area: "AU" },
  { id: "CAD", area: "CA" },
  { id: "CHF", area: "CH" },
  { id: "DKK", area: "DK" },
  { id: "EUR", splice: { before: "DE", after: "XM", at: "1999-01" } },
  { id: "GBP", area: "GB" },
  { id: "JPY", area: "JP" },
  { id: "NOK", area: "NO" },
  { id: "NZD", area: "NZ" },
  { id: "SEK", area: "SE" },
];

/** A clause for P3's basis describing the value input p3ValueInputs gives (amendment A18). */
export const P3_VALUE_NOTE =
  "inputs.value (amendment A18) = −(ln R_{t−1} − mean ln R over t−67..t−55), R the BIS WS_EER CPI-based real effective exchange rate, narrow basket (monthly average, published after the month ends, hence the lag; EUR: Germany's before 1999-01 and the euro area's from 1999-01, chain-linked at 1999-01), all 13 base months and t−1 present; pseudo-real-time (BIS revises without vintages)";

/** P3's A18 value input on P3's calendar, by currency code (add each as inputs.value). */
export function p3ValueInputs(eer: EerData, months: readonly Month[], opts: { completeBefore?: Month } = {}): Map<string, Float64Array> {
  return fxValueInputs(eer, months, P3_VALUE_MEMBERS, opts);
}

// ---------------------------------------------------------------------------
// P10
// ---------------------------------------------------------------------------

export const P10_BASIS =
  "Excess return to a USD investor holding the currency at its central bank's policy rate, funded at the US policy rate (amendment A17): (S_t/S_{t−1})·(1 + i*_{t−1}/12)/(1 + i_{t−1}/12) − 1, S the inverse of the BIS WS_XRU month-end rate in local currency per US dollar (legacy euro-area currencies expressed in euro at the irrevocable conversion rate by the BIS, a constant factor; earlier redenominations converted to the current unit by the BIS), i* and i the BIS WS_CBPOL policy rates on the last business day of the month (US: mid-point of the Fed's target from 1985-12-19, effective fed funds rate before), decimal per year; missing when i*_{t−1} > 0.50 (A19 (c)), and in and just after a month in which the economy ran a separate exchange market for non-residents' capital (A19 (d), P10_SEPARATE_MARKET, from published documentation), when carry, value and eligible are missing too. A policy rate is a proxy for the money-market rate an investor earns, cruder than P3's 3-month rates. Members: every WS_CBPOL economy except the US, P3's economies (AU, CA, CH, DK, DE, euro area, GB, JP, NO, NZ, SE), US-dollar boards and pegs (HK, SA), euro or basket pegs (KW, MA, MK, RS, HR) and rates under exchange controls or sanctions (AR, CN, RU); euro-area members only before adopting the euro (every value NaN from 1999-01; GR from 2001-01). inputs.carry = i*_t − i_t. inputs.eligible (A19) = 1 iff i*_t is finite and ≤ 0.50 and the sample sd of monthly log spot changes over t−35..t (at least 24 present) times √12 ≥ 0.03, else 0. inputs.value (A18) = −(ln R_{t−1} − mean ln R over t−67..t−55), R the BIS WS_EER CPI-based real effective exchange rate (monthly average; narrow basket where the economy is in it, else broad), all 13 base months and t−1 present; pseudo-real-time (BIS revises without vintages). Missing months stay missing (A16); monthly, decimal.";

/** Every month at or after `before` dropped (months not over when the file was fetched); the map unchanged without it. */
function upTo(m: ReadonlyMap<Month, number> | undefined, before: Month | undefined): ReadonlyMap<Month, number> | undefined {
  if (!m || !before) return m;
  return new Map([...m].filter(([k]) => k < before));
}

/**
 * Panel P10 from the parsed BIS files. Members are derived from the CBPOL
 * areas (p10Areas); every member must be in P10_CURRENCIES and have a WS_XRU
 * series in its expected currency. The calendar runs from the first to the
 * last month in which some member has an excess return. `completeBefore`: a
 * month that had not ended when the files were fetched; it and later months
 * are not read. Pure.
 */
export function buildEmFxPanelFrom(
  data: Pick<BisData, "xru" | "cbpol" | "eer">,
  sources: PanelSource[],
  opts: { completeBefore?: Month; separateMarket?: Readonly<Record<string, readonly SeparateMarketPeriod[]>> } = {},
): Panel {
  const cut = opts.completeBefore;
  const separate = opts.separateMarket ?? P10_SEPARATE_MARKET;
  for (const [a, ps] of Object.entries(separate)) {
    for (const p of ps) if (!(p.from <= p.to)) throw new Error(`P10: separate-market period for ${a} runs from ${p.from} to ${p.to}`);
  }
  const areas = p10Areas(data.cbpol.keys());
  if (!areas.length) throw new Error("P10: no member in the WS_CBPOL file");
  const usRate = upTo(data.cbpol.get("US"), cut);
  if (!usRate || !usRate.size) throw new Error("P10: no US policy rate in the WS_CBPOL file");
  for (const a of areas) {
    const c = Object.hasOwn(P10_CURRENCIES, a) ? P10_CURRENCIES[a] : undefined;
    if (!c) throw new Error(`P10: WS_CBPOL economy ${a} is a member by the A17 rule but has no currency in P10_CURRENCIES (and no WS_XRU request in scripts/v2/sources/bis.ts XRU_AREAS)`);
    const x = data.xru.get(a);
    if (!x) throw new Error(`P10: member ${a} has no WS_XRU series (add it to XRU_AREAS in scripts/v2/sources/bis.ts)`);
    if (x.currency !== c.xru) throw new Error(`P10: member ${a}'s WS_XRU series is in ${x.currency}, not ${c.xru}`);
  }

  // A full calendar over every month a spot or rate has, so each lookback is whole before the trim.
  const seen = [usRate, ...areas.flatMap((a) => [data.xru.get(a)!.values, data.cbpol.get(a)])].flatMap((m) => [...(m?.keys() ?? [])].filter((k) => !cut || k < cut)).sort();
  if (!seen.length) throw new Error("P10: no observations");
  const full = monthRange(seen[0], seen[seen.length - 1]);
  const T = full.length;
  const iUs = onMonths(full, usRate, 0.01);

  const built = areas.map((a) => {
    const c = P10_CURRENCIES[a];
    const xru = onMonths(full, upTo(data.xru.get(a)!.values, cut));
    const spot = Float64Array.from(xru, (v) => (v > 0 ? 1 / v : NaN));
    const iF = onMonths(full, upTo(data.cbpol.get(a), cut), 0.01);
    const excess = new Float64Array(T).fill(NaN);
    const carry = new Float64Array(T).fill(NaN);
    for (let k = 0; k < T; k++) {
      carry[k] = iF[k] - iUs[k];
      // A19 (c): no excess return when the member's rate at t − 1 is above the cap (its convention cannot be trusted there).
      if (k > 0 && iF[k - 1] <= P10_RATE_CAP) excess[k] = emfxExcessReturn(spot[k - 1], spot[k], iF[k - 1], iUs[k - 1]);
    }
    const eligible = eligibility(spot, iF);
    // An economy the BIS gives no real effective rate in either basket has no value input (A16: missing stays missing).
    const value = eerFor(data.eer, a) ? fxValueInputs(data.eer, full, [{ id: c.id, area: a }], { completeBefore: cut }).get(c.id)! : new Float64Array(T).fill(NaN);
    const exit = Object.hasOwn(P10_EURO_EXIT, a) ? P10_EURO_EXIT[a] : undefined;
    if (exit) {
      const k0 = Math.max(0, monthDiff(full[0], exit));
      for (const v of [excess, carry, eligible, value]) v.fill(NaN, Math.min(k0, T));
    }
    // A19 (d): in a separate-market month the published rate is not the investor's: no score, inputs or
    // excess return, and no return for the month after either (it starts from a separate-market month).
    const periods = Object.hasOwn(separate, a) ? separate[a] : undefined;
    if (periods?.length) {
      for (let k = 0; k < T; k++) {
        if (inPeriods(periods, full[k])) {
          for (const v of [excess, carry, eligible, value]) v[k] = NaN;
          if (k + 1 < T) excess[k + 1] = NaN;
        }
      }
    }
    return { id: c.id, label: c.label, excess, inputs: { carry, value, eligible } };
  });

  const any = (k: number) => built.some((m) => Number.isFinite(m.excess[k]));
  let k0 = 0;
  while (k0 < T && !any(k0)) k0++;
  let k1 = T - 1;
  while (k1 >= k0 && !any(k1)) k1--;
  if (k0 > k1) throw new Error("P10: no month has an excess return (spot, policy rate and US policy rate in two consecutive months)");
  const members: Member[] = built.map((m) => ({
    id: m.id,
    label: m.label,
    excess: m.excess.slice(k0, k1 + 1),
    inputs: Object.fromEntries(Object.entries(m.inputs).map(([key, v]) => [key, v.slice(k0, k1 + 1)])),
  }));
  return { id: "P10", label: P10_LABEL, months: full.slice(k0, k1 + 1), members, basis: P10_BASIS, sources, averaged: false };
}

/** The first month that had not ended when the earliest of the given files was fetched (null when the manifest records none). */
export function firstIncompleteMonth(retrievedAt: readonly (string | null)[]): Month | null {
  const ts = retrievedAt.filter((x): x is string => !!x).sort();
  return ts.length ? ts[0].slice(0, 7) : null;
}

/**
 * Panel P10 from the cached BIS files (fetch them with
 * scripts/v2/sources/bis.ts). Its sources are the four BIS files, each with the
 * manifest's URL and licence for the cached bytes. Months that had not ended
 * when the files were fetched are not read.
 */
export function buildEmFxPanel(opts: { cacheDir?: string; manifestFile?: string } = {}): Panel {
  const bis = loadBisCached(opts);
  const keys: BisKey[] = [...BIS_KEYS];
  const sources = keys.map((k) => bisSource(bis, k));
  const completeBefore = firstIncompleteMonth(keys.map((k) => bis.files[k].retrievedAt)) ?? undefined;
  return buildEmFxPanelFrom(bis, sources, { completeBefore });
}
