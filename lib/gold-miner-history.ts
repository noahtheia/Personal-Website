// Track record for the gold miners: return on invested capital from reported
// financials and total shareholder return from dividend-adjusted share prices.
//
// Pure functions over data/gold-miner-history.json (written by
// scripts/fetch-miner-history.ts), so the math is testable on its own.
//
//   ROIC = EBIT x (1 - effective tax rate) / average invested capital
//     effective tax rate = tax provision / pretax income, held between 0% and 60%
//       (0% when pretax income is not positive: a loss gets no tax shield)
//     invested capital   = shareholders' equity + total debt, as Yahoo reports it
//       (cash is not netted off, so cash-rich balance sheets read lower)
//     average            = mean of the opening and closing balance; the first
//       year in the data uses its closing balance alone
//   TSR  = change in the dividend-adjusted share price, in US dollars
//     (dividends reinvested; Toronto and Sydney lines converted month by month)

/** [month "YYYY-MM", value] pairs, oldest first. */
export type MonthlySeries = [string, number][];

export type FundamentalYear = {
  /** Fiscal year end, "YYYY-MM-DD". */
  fy: string;
  /** Millions of the reporting currency. Cash paid out (dividends, buybacks) is negative, as reported. */
  revenue: number | null;
  ebit: number | null;
  pretax: number | null;
  tax: number | null;
  netIncome: number | null;
  investedCapital: number | null;
  equity: number | null;
  debt: number | null;
  cash: number | null;
  dividends: number | null;
  buybacks: number | null;
  fcf: number | null;
};

export type CompanyHistory = {
  symbol: string;
  /** Currency of the quote line. */
  currency: string;
  /** Month-end dividend-adjusted price in US dollars; the last month is month to date. */
  monthlyUsd: MonthlySeries;
  fundamentals: { currency: string; years: FundamentalYear[] } | null;
};

export type Benchmark = { symbol: string; label: string; monthlyUsd: MonthlySeries };

export type MinerHistory = {
  retrievedAt: string;
  source: string;
  /** Latest FX for the reporting currencies, to state cash returned in US dollars. */
  fxToUsd: Record<string, number>;
  benchmarks: { gold: Benchmark; gdx: Benchmark };
  companies: Record<string, CompanyHistory>;
};

// ---------------------------------------------------------------------------
// Return on invested capital
// ---------------------------------------------------------------------------

export const MAX_TAX = 0.6;

export function effectiveTax(y: Pick<FundamentalYear, "pretax" | "tax">): number {
  if (y.pretax == null || y.tax == null || y.pretax <= 0) return 0;
  return Math.min(MAX_TAX, Math.max(0, y.tax / y.pretax));
}

export type RoicYear = {
  fy: string;
  /** Fiscal year label: the calendar year the fiscal year ends in. */
  year: number;
  nopat: number | null;
  investedCapital: number | null;
  /** The capital ROIC is measured on: average of opening and closing, or closing alone in the first year. */
  capital: number | null;
  roic: number | null;
};

export function roicByYear(years: FundamentalYear[]): RoicYear[] {
  return years.map((y, i) => {
    const prev = i > 0 ? years[i - 1].investedCapital : null;
    const close = y.investedCapital;
    const base = close != null && prev != null && prev > 0 ? (close + prev) / 2 : close;
    const nopat = y.ebit != null ? y.ebit * (1 - effectiveTax(y)) : null;
    return {
      fy: y.fy,
      year: Number(y.fy.slice(0, 4)),
      nopat,
      investedCapital: close,
      capital: base,
      roic: nopat != null && base != null && base > 0 ? nopat / base : null,
    };
  });
}

/**
 * ROIC over several years taken together: total after-tax operating profit over
 * total capital, so a year on a sliver of capital (a shell before an
 * acquisition, say) cannot swamp the rest the way a mean of yearly rates would.
 */
export function pooledRoic(rows: RoicYear[]): number | null {
  const v = rows.filter((r) => r.roic != null && r.nopat != null && r.capital != null && r.capital > 0);
  const capital = v.reduce((a, r) => a + r.capital!, 0);
  return v.length && capital > 0 ? v.reduce((a, r) => a + r.nopat!, 0) / capital : null;
}

/** Fiscal years shown and pooled: the data can hold one more, used only for the opening balance. */
export const RECENT_YEARS = 4;
export const recent = <T>(rows: T[]): T[] => rows.slice(-RECENT_YEARS);

export type CashReturned = { fy: string; year: number; dividendsUsd: number; buybacksUsd: number };

/** Dividends and buybacks per fiscal year, as positive US$ millions at today's FX. */
export function cashReturned(years: FundamentalYear[], fxToUsd: number): CashReturned[] {
  return years.map((y) => ({
    fy: y.fy,
    year: Number(y.fy.slice(0, 4)),
    dividendsUsd: Math.max(0, -(y.dividends ?? 0)) * fxToUsd,
    buybacksUsd: Math.max(0, -(y.buybacks ?? 0)) * fxToUsd,
  }));
}

// ---------------------------------------------------------------------------
// Shareholder returns
// ---------------------------------------------------------------------------

const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

/** Value at `ym`, or the nearest month before it; null if the series starts later. */
export function valueAt(series: MonthlySeries, ym: string): number | null {
  let out: number | null = null;
  for (const [m, v] of series) {
    if (m > ym) break;
    out = v;
  }
  return out;
}

export type Return = { cumulative: number; annualized: number; months: number; from: string; to: string };

/**
 * Return from the close of month `from` to the latest month. Annualized only
 * over a year or more; null when the series starts after `from`.
 */
export function returnSince(series: MonthlySeries, from: string): Return | null {
  if (!series.length || series[0][0] > from) return null;
  const start = valueAt(series, from);
  const [to, end] = series[series.length - 1];
  if (start == null || start <= 0 || to <= from) return null;
  const months = monthIndex(to) - monthIndex(from);
  const cumulative = end / start - 1;
  return { cumulative, annualized: months >= 12 ? (end / start) ** (12 / months) - 1 : cumulative, months, from, to };
}

export function shiftMonth(ym: string, deltaMonths: number): string {
  const i = monthIndex(ym) + deltaMonths;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Trailing 1, 3, 5 and 10-year returns to the latest month. */
export const TSR_WINDOWS = [1, 3, 5, 10] as const;
export function trailingReturns(series: MonthlySeries): Record<(typeof TSR_WINDOWS)[number], Return | null> {
  const last = series.at(-1)?.[0];
  const out = {} as Record<(typeof TSR_WINDOWS)[number], Return | null>;
  for (const y of TSR_WINDOWS) out[y] = last ? returnSince(series, shiftMonth(last, -12 * y)) : null;
  return out;
}

/** Calendar-year returns (December to December); the latest year is to date, as the latest month always is. */
export function calendarReturns(series: MonthlySeries): { year: number; value: number; partial: boolean }[] {
  if (series.length < 2) return [];
  const last = series[series.length - 1][0];
  const lastYear = Number(last.slice(0, 4));
  const out: { year: number; value: number; partial: boolean }[] = [];
  for (let y = Number(series[0][0].slice(0, 4)) + 1; y <= lastYear; y++) {
    if (series[0][0] > `${y - 1}-12`) continue;
    const start = valueAt(series, `${y - 1}-12`);
    const end = valueAt(series, `${y}-12`);
    if (start == null || end == null || start <= 0) continue;
    out.push({ year: y, value: end / start - 1, partial: y === lastYear });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Management tenure
// ---------------------------------------------------------------------------

/** First four-digit year in a free-text "since" field: "2012", "c. 2021 (unverified)", "May 2026". */
export function sinceYear(since: string | null | undefined): number | null {
  const m = since?.match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : null;
}

const CEO = /\b(chief executive|ceo)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * The part of a "since" note about the chief executive role, when it covers
 * several: "Director since 2009; CEO start not verified" gives the CEO clause,
 * "2020 (President August 2020, CEO November 2020)" gives "CEO November 2020".
 */
function ceoClause(since: string): string {
  const parts = since.split(";").map((p) => p.trim());
  const pick = parts.find((p) => CEO.test(p)) ?? parts[0];
  const dated = pick.split(/[,()]/).map((s) => s.trim()).filter((s) => /(19|20)\d{2}/.test(s));
  return dated.find((s) => CEO.test(s)) ?? pick;
}

/**
 * Month to measure a tenure from, as the close of the month before it starts:
 * the named month if the text gives one with the year, else the end of the
 * prior year. Null when the text gives no start, or only a bound on it
 * ("before 2025", "by 2024").
 */
export function tenureStart(since: string | null | undefined): string | null {
  if (!since) return null;
  const clause = ceoClause(since);
  if (/\b(before|by)\s+(19|20)\d{2}/i.test(clause)) return null;
  // ISO month: "2020-12" or "2020-12-01".
  const iso = clause.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])\b/);
  if (iso) return shiftMonth(`${iso[1]}-${iso[2]}`, -1);
  const m = clause.match(/(?:\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?((?:19|20)\d{2})/i);
  if (!m) return null;
  const year = Number(m[2]);
  if (m[1]) return shiftMonth(`${year}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}`, -1);
  return `${year - 1}-12`;
}

/** The chief executive among the executives, if one is named. */
export function findCeo<T extends { group: string; title: string }>(people: T[]): T | null {
  return people.find((p) => p.group === "Executive" && CEO.test(p.title) && !/former|interim/i.test(p.title)) ??
    people.find((p) => CEO.test(p.title)) ??
    null;
}

// ---------------------------------------------------------------------------
// Peer context and tenure records
// ---------------------------------------------------------------------------

function middle(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Fewest companies a peer median is shown for. */
export const MIN_PEERS = 3;

export type PeerMedian = { median: number | null; n: number };

/**
 * Median ROIC per fiscal-year label across a group of companies, each company
 * counted once a year. Fiscal years are labelled by the calendar year they end
 * in, so a June 2026 year sits with December 2026 years. Medians of fewer than
 * MIN_PEERS companies are left null.
 */
export function roicMedianByYear(group: RoicYear[][]): Record<number, PeerMedian> {
  const byYear = new Map<number, number[]>();
  for (const rows of group) {
    for (const r of rows) {
      if (r.roic == null) continue;
      byYear.set(r.year, [...(byYear.get(r.year) ?? []), r.roic]);
    }
  }
  const out: Record<number, PeerMedian> = {};
  for (const [year, v] of byYear) out[year] = { median: v.length >= MIN_PEERS ? middle(v) : null, n: v.length };
  return out;
}

/** Median of each company's pooled ROIC, for the companies that have one. */
export function pooledRoicMedian(group: RoicYear[][]): PeerMedian {
  const v = group.map(pooledRoic).filter((x): x is number => x != null);
  return { median: v.length >= MIN_PEERS ? middle(v) : null, n: v.length };
}

/** Rebase to 100 at `base`, keeping the months from `from` on (earlier months read below or above 100). */
export function rebaseAt(series: MonthlySeries, base: string, from: string = base): MonthlySeries {
  const start = valueAt(series, base) ?? series.find(([m]) => m >= base)?.[1] ?? null;
  if (start == null || start <= 0) return [];
  return series.filter(([m]) => m >= from).map(([m, v]) => [m, (v / start) * 100]);
}

export type TenureRecord = {
  /**
   * Month the returns run from: the tenure start, or the first month the
   * company, GDX and gold all have prices if that is later.
   */
  from: string;
  /** Price history starts after the tenure began, so returns cover only part of it. */
  clipped: boolean;
  company: Return | null;
  gdx: Return | null;
  gold: Return | null;
  /** Fiscal years ending after the tenure began, among the last four reported. */
  roic: RoicYear[];
  /** Pooled over those years. */
  pooledRoic: number | null;
  /** Dividends and buybacks over those fiscal years, US$ millions at today's FX. */
  cashReturnedUsd: number;
  /** Calendar-year returns since the tenure began: company, GDX and gold. */
  years: { year: number; partial: boolean; company: number; gdx: number | null; gold: number | null }[];
};

export function tenureRecord(
  company: CompanyHistory,
  benchmarks: { gdx: Benchmark; gold: Benchmark },
  start: string,
  fxToUsd: number,
): TenureRecord | null {
  const firsts = [company.monthlyUsd, benchmarks.gdx.monthlyUsd, benchmarks.gold.monthlyUsd].map((s) => s[0]?.[0]);
  if (firsts.some((f) => !f)) return null;
  const from = [start, ...(firsts as string[])].reduce((a, b) => (a > b ? a : b));
  const clipped = from > start;
  const fundamentals = company.fundamentals?.years ?? [];
  const roic = recent(roicByYear(fundamentals)).filter((r) => r.fy.slice(0, 7) > start);
  const inTenure = new Set(roic.map((r) => r.fy));
  const cash = cashReturned(
    fundamentals.filter((y) => inTenure.has(y.fy)),
    fxToUsd,
  ).reduce((a, c) => a + c.dividendsUsd + c.buybacksUsd, 0);
  const gdxYears = new Map(calendarReturns(benchmarks.gdx.monthlyUsd).map((r) => [r.year, r.value]));
  const goldYears = new Map(calendarReturns(benchmarks.gold.monthlyUsd).map((r) => [r.year, r.value]));
  const years = calendarReturns(company.monthlyUsd)
    .filter((r) => `${r.year - 1}-12` >= from)
    .map((r) => ({ year: r.year, partial: r.partial, company: r.value, gdx: gdxYears.get(r.year) ?? null, gold: goldYears.get(r.year) ?? null }));
  return {
    from,
    clipped,
    company: returnSince(company.monthlyUsd, from),
    gdx: returnSince(benchmarks.gdx.monthlyUsd, from),
    gold: returnSince(benchmarks.gold.monthlyUsd, from),
    roic,
    pooledRoic: pooledRoic(roic),
    cashReturnedUsd: cash,
    years,
  };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03" as "Mar 2026". */
export const monthLabel = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** A research date that may give only the month: "2024-01" as "Jan 2024", "2026-09-30" as "30 Sep 2026". */
export function asOfLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!m) return String(y);
  return d ? `${d} ${MONTH_NAMES[m - 1]} ${y}` : `${MONTH_NAMES[m - 1]} ${y}`;
}

/** A fiscal year end as "2025" for December, "FY Jun 2026" otherwise. */
export function fiscalLabel(fy: string): string {
  const month = Number(fy.slice(5, 7));
  return month === 12 ? fy.slice(0, 4) : `FY ${MONTH_NAMES[month - 1]} ${fy.slice(0, 4)}`;
}
