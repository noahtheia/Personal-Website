// NAV trackers: listed closed-end funds that hold private companies. Each
// quarter's schedule of investments (SEC Form NPORT-P) gives the fund's
// positions and their fair values; between filings this module moves each
// position by the change in its secondary-market price (Forge, Clarity), its
// exchange price if it has listed, or its latest priced funding round, to
// estimate today's NAV and compare it with the fund's share price. Optionally,
// a holding whose price has not printed since a given day drifts with a
// public index (the fund's proxy, e.g. the Nasdaq-100) from that day until it
// prints again.
//
// The estimate is net of what the fund charges between filings: the
// management fee (with any waiver or start date), other operating expenses,
// and, where the fund has one, the incentive fee on capital gains, which is
// accrued on unrealized gains as if they were realized. Fees are why a fund's
// NAV drifts below its holdings' marks over time.
//
// Pure functions and types only: no imports from the app, so the fetch
// scripts can share the types under `node --experimental-strip-types`.

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** A dated price series, oldest first: [ISO date, price]. */
export type Series = [string, number][];

export type NavIssuer = {
  key: string;
  name: string;
  /** Case-insensitive substrings of the security names the fund files. */
  match: string[];
  cash?: boolean;
  /** Yahoo Finance symbol, once the company trades on an exchange. */
  listed?: string;
  /** forgeglobal.com/<slug>/ */
  forge?: string;
  /** clarity.com/browse-companies/<slug> */
  clarity?: string;
};

/** A public index standing in for a holding between prints of its price. */
export type NavProxy = {
  /** Yahoo Finance symbol. */
  symbol: string;
  label: string;
  /** A holding's assumed move per unit move of the index; 1 if omitted. */
  beta?: number;
};

/** What a fund charges between filings. */
export type NavFees = {
  /** Base management fee, a fraction of net assets a year: `rate`, or a step's rate through its `until` date; nothing before `from`. */
  management: { rate: number; from?: string; steps?: { until: string; rate: number }[] };
  /** Other operating expenses (legal, audit, administration, trustees): US$ a year, a fraction of net assets a year, or both. */
  other: { perYear?: number; rate?: number };
  /** Incentive fee on cumulative capital gains, net of losses and unrealized depreciation; accrued on unrealized gains. */
  incentive?: { rate: number };
  /** Where the numbers come from. */
  basis: string;
};

export type NavFund = {
  slug: string;
  name: string;
  shortName: string;
  ticker: string;
  exchange: string;
  /** One sentence on what the fund is, for its page. */
  description: string;
  quoteSymbol: string;
  cik: string;
  adviser: string;
  listedOn: string;
  ipoPrice: number;
  fundUrl: string;
  historyStart: string;
  /** The form that carries the fund's quarterly schedule of investments: NPORT-P (registered funds) or 10-Q/10-K (BDCs). */
  holdingsForm: "NPORT-P" | "10-Q";
  /** Month and day the fiscal year ends, "MM-DD": a BDC files a 10-K instead of a 10-Q for that quarter. */
  fiscalYearEnd: string;
  fees: NavFees;
  proxy?: NavProxy;
  issuers: NavIssuer[];
};

export type NavFundsFile = { note?: string; funds: NavFund[] };

export type NavPosition = {
  /** Security name as filed, share class included. */
  name: string;
  /** Shares (or principal) held. */
  shares: number;
  units: string;
  /** Fair value, US$. */
  value: number;
  /** Percent of net assets, as filed. */
  pct: number;
  assetCat: string | null;
  /** Fair value hierarchy level, 1 to 3. */
  level: number | null;
  restricted: boolean;
};

export type NavQuarter = {
  /** Period end of the schedule. */
  asOf: string;
  form: string;
  accession: string;
  filed: string;
  url: string;
  netAssets: number;
  totalAssets: number;
  totalLiabilities: number;
  sharesOutstanding: number;
  /** Where the share count came from. */
  sharesSource: string;
  /** NAV per share: as reported when a shareholder report covers the date, otherwise net assets over shares. */
  navPerShare: number;
  navReported: boolean;
  /** Fair value less cost of the positions other than cash, where the filing gives cost: the base of an incentive fee. */
  unrealized?: number;
  /** Incentive fee accrued at the period end, US$ (a liability already inside net assets). */
  incentiveAccrued?: number;
  positions: NavPosition[];
};

/** A shareholder report (N-CSR or N-CSRS): the source of share counts and reported NAV per share. */
export type NavReport = {
  form: string;
  accession: string;
  asOf: string;
  filed: string;
  url: string;
  sharesOutstanding: number;
  navPerShare: number;
  netAssets: number;
};

export type NavFundHoldings = {
  retrievedAt: string;
  source: string;
  quarters: NavQuarter[];
  reports: NavReport[];
};

export type NavHoldingsFile = { funds: Record<string, NavFundHoldings> };

export type FundingRound = {
  date: string;
  round: string;
  /** Price per share; null when the source does not give one. */
  pps: number | null;
  postMoney: string | null;
};

export type SecondarySource = {
  url: string;
  /** Latest price the page shows and its date; null when the page hides it. */
  price: number | null;
  asOf: string | null;
  points: Series;
  rounds: FundingRound[];
  /** Whether the dates of `rounds` are exact days (Forge) or only months (Clarity, set to the month's last day). */
  roundDates: "day" | "month";
  retrievedAt: string;
};

export type SourceKey = "forge" | "clarity";
export const SOURCES: SourceKey[] = ["forge", "clarity"];
export const SOURCE_LABEL: Record<SourceKey, string> = { forge: "Forge Price", clarity: "Clarity Price" };

export type ListedQuote = { symbol: string; currency: string; closes: Series; retrievedAt: string };

export type NavFundPrices = {
  retrievedAt: string;
  since: string;
  market: ListedQuote;
  /** 13-week Treasury bill yield (Yahoo ^IRX), percent: what the fund's cash earns. */
  bills: ListedQuote;
  /** The fund's proxy index (NavFund.proxy), daily closes. */
  proxy?: ListedQuote;
  listed: Record<string, ListedQuote>;
  secondary: Record<string, Partial<Record<SourceKey, SecondarySource>>>;
};

export type NavPricesFile = { funds: Record<string, NavFundPrices> };

// ---------------------------------------------------------------------------
// Dates and series
// ---------------------------------------------------------------------------

const DAY_MS = 86400000;

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);

/** Index of the last point on or before `date`; -1 if none. */
export function indexOnOrBefore(series: Series, date: string): number {
  let lo = 0;
  let hi = series.length - 1;
  let out = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= date) {
      out = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return out;
}

/** The value on `date`, or the last one before it (prices are carried over days without a print). */
export function valueAt(series: Series | undefined, date: string): number | null {
  if (!series) return null;
  const i = indexOnOrBefore(series, date);
  return i < 0 ? null : series[i][1];
}

/** Date the series last moved, on or before `date`; its first date if it never has. */
export function lastChange(series: Series, date: string): string | null {
  let i = indexOnOrBefore(series, date);
  if (i < 0) return null;
  const v = series[i][1];
  while (i > 0 && series[i - 1][1] === v) i--;
  return series[i][0];
}

/** A price that has not moved in this many days is treated as no longer quoted. */
export const STALE_DAYS = 180;

// ---------------------------------------------------------------------------
// Estimating NAV between filings
// ---------------------------------------------------------------------------

export type Basis = "blend" | "forge" | "clarity" | "rounds";

export const BASES: { id: Basis; label: string; detail: string }[] = [
  {
    id: "blend",
    label: "Forge + Clarity",
    detail: "Each holding moves by the average change in its Forge and Clarity prices since the filing.",
  },
  {
    id: "forge",
    label: "Forge first",
    detail: "Each holding moves with its Forge Price where Forge quotes one, else with Clarity.",
  },
  {
    id: "clarity",
    label: "Clarity first",
    detail: "Each holding moves with its Clarity Price where Clarity quotes one, else with Forge.",
  },
  {
    id: "rounds",
    label: "Last round",
    detail: "Each holding moves only when it prices a new funding round, close to how the fund marks its own book.",
  },
];

/** Secondary sources by basis, in order of preference: the first group with a usable price wins, and a group's prices are averaged. */
const PRIORITY: Record<Basis, SourceKey[][]> = {
  blend: [["forge", "clarity"]],
  forge: [["forge"], ["clarity"]],
  clarity: [["clarity"], ["forge"]],
  rounds: [],
};

/** What a holding does between prints of its price: hold the last one, or drift with the fund's proxy index. */
export type Gap = "hold" | "proxy";
export const GAPS: Gap[] = ["hold", "proxy"];

/** The proxy's move since a holding last printed (or since the filing, if later), beta applied. */
export type Drift = { since: string; change: number };

/** The proxy's move from `since` to `to`, scaled by `beta`; null without a proxy or a gap. */
export function proxyDrift(proxy: Series | undefined, beta: number, since: string, to: string): Drift | null {
  if (!proxy?.length || since >= to) return null;
  const a = valueAt(proxy, since);
  const b = valueAt(proxy, to);
  return a == null || b == null ? null : { since, change: beta * (b / a - 1) };
}

export type Method = "cash" | "listed" | "secondary" | "round" | "mark";

export type SourceMove = {
  source: SourceKey;
  from: number;
  to: number;
  toDate: string;
  /** Date the price last changed, on or before the estimate date. */
  printed: string;
  /** Change in the price since the filing. */
  change: number;
  /** Proxy drift since `printed` (or the filing, if later); null when holding prices between prints. */
  drift: Drift | null;
};
export type RoundMove = { source: SourceKey; from: FundingRound; to: FundingRound; change: number };

export type HoldingMove = {
  /** Issuer key, or "unmapped:<security name>" for a holding the fund list does not know. */
  key: string;
  name: string;
  /** Securities held, as filed. */
  securities: string[];
  value0: number;
  /** Percent of net assets at the filing. */
  pct0: number;
  level: number | null;
  method: Method;
  /** Secondary prices behind the move (method "secondary"). */
  sources: SourceMove[];
  /** Sources left out, and why. */
  skipped: { source: SourceKey; reason: string }[];
  round: RoundMove | null;
  listed: { symbol: string; from: number | null; to: number; toDate: string } | null;
  /** Proxy drift on a holding moved by its last round or held at the fund's mark (secondary prices carry their own). */
  drift: Drift | null;
  /** Estimated value over the value at the filing. */
  factor: number;
  value: number;
  /** The part of value − value0 that comes from proxy drift. */
  driftValue: number;
};

export type Estimate = {
  date: string;
  /** Period end of the holdings used. */
  quarter: string;
  basis: Basis;
  gap: Gap;
  holdings: HoldingMove[];
  /** Sum of the holdings' proxy drift, US$. */
  drift: number;
  /** Receivables less liabilities at the filing, held flat. */
  other: number;
  /** Treasury bill yield earned on the filing's cash since then. */
  interest: number;
  /** Fees accrued since the filing, US$, as costs (an incentive fee reversal is negative). */
  fees: FeeAccrual;
  netAssets: number;
  navPerShare: number;
  /** NAV per share before the fees accrued since the filing: the holdings' moves alone. */
  beforeFees: number;
};

export type FeeAccrual = { management: number; other: number; incentive: number; total: number };

/** "Limrun, Inc. (Series Seed Preferred Stock)" → "Limrun, Inc."; a trailing "(d/b/a …)" is part of the name. */
export const companyName = (name: string) => name.replace(/\s*\((?!d\/b\/a )[^()]*\)\s*$/i, "").trim() || name;

export function issuerFor(fund: NavFund, securityName: string): NavIssuer | null {
  const n = securityName.toLowerCase();
  return fund.issuers.find((i) => i.match.some((m) => n.includes(m.toLowerCase()))) ?? null;
}

/** "Databricks, Inc. (Series K Preferred Stock)" → "Series K Preferred Stock". */
export function securityClass(name: string): string {
  return name.match(/\(([^()]*)\)\s*$/)?.[1]?.trim() ?? name;
}

/** The fund's positions grouped by company, largest first. */
export function groupPositions(fund: NavFund, quarter: NavQuarter): { issuer: NavIssuer | null; key: string; positions: NavPosition[] }[] {
  const groups = new Map<string, { issuer: NavIssuer | null; key: string; positions: NavPosition[] }>();
  for (const p of quarter.positions) {
    const issuer = issuerFor(fund, p.name);
    const key = issuer?.key ?? `unmapped:${companyName(p.name)}`;
    const g = groups.get(key) ?? { issuer, key, positions: [] };
    g.positions.push(p);
    groups.set(key, g);
  }
  const total = (g: { positions: NavPosition[] }) => g.positions.reduce((s, p) => s + p.value, 0);
  return [...groups.values()].sort((a, b) => total(b) - total(a));
}

/** Latest priced round on or before `date`. */
function roundAt(rounds: FundingRound[], date: string): FundingRound | null {
  let out: FundingRound | null = null;
  for (const r of rounds) if (r.date <= date && r.pps != null) out = r;
  return out;
}

/** Change in a holding's latest priced round between two dates, from the first source with a round on or before `from`. */
export function roundMove(secondary: Partial<Record<SourceKey, SecondarySource>> | undefined, from: string, to: string): RoundMove | null {
  for (const source of SOURCES) {
    const rounds = secondary?.[source]?.rounds ?? [];
    const a = roundAt(rounds, from);
    const b = roundAt(rounds, to);
    if (a && b) return { source, from: a, to: b, change: b.pps! / a.pps! - 1 };
  }
  return null;
}

/** Change in one secondary price between two dates, or why it cannot be used. */
export function sourceMove(src: SecondarySource | undefined, from: string, to: string, source: SourceKey): SourceMove | { reason: string } {
  if (!src?.points.length) return { reason: src ? "No public price" : "Not covered" };
  const a = valueAt(src.points, from);
  if (a == null) return { reason: `No price on ${from}` };
  const i = indexOnOrBefore(src.points, to);
  const moved = lastChange(src.points, to);
  if (moved && daysBetween(moved, to) > STALE_DAYS) {
    return { reason: moved === src.points[0][0] ? `Unchanged since at least ${moved}` : `Unchanged since ${moved}` };
  }
  const [toDate, b] = src.points[i];
  return { source, from: a, to: b, toDate, printed: moved ?? toDate, change: b / a - 1, drift: null };
}

/** One company's estimated value on `date`, moved from its fair value at the filing. */
export function moveHolding(
  fund: NavFund,
  prices: NavFundPrices,
  group: { issuer: NavIssuer | null; key: string; positions: NavPosition[] },
  quarter: NavQuarter,
  date: string,
  basis: Basis,
  gap: Gap = "hold",
): HoldingMove {
  const { issuer, key, positions } = group;
  const value0 = positions.reduce((s, p) => s + p.value, 0);
  const levels = positions.map((p) => p.level).filter((l): l is number => l != null);
  const base: HoldingMove = {
    key,
    name: issuer?.name ?? companyName(positions[0].name),
    securities: positions.map((p) => p.name),
    value0,
    pct0: positions.reduce((s, p) => s + p.pct, 0),
    level: levels.length ? Math.max(...levels) : null,
    method: "mark",
    sources: [],
    skipped: [],
    round: null,
    listed: null,
    drift: null,
    factor: 1,
    value: value0,
    driftValue: 0,
  };
  const d0 = quarter.asOf;
  if (issuer?.cash) return { ...base, method: "cash" };
  // Between prints: drift with the proxy from the last print, or from the filing if the print is older.
  const proxy = gap === "proxy" ? prices.proxy?.closes : undefined;
  const driftFrom = (printed: string) => proxyDrift(proxy, fund.proxy?.beta ?? 1, printed > d0 ? printed : d0, date);
  const grow = (d: Drift | null) => 1 + (d?.change ?? 0);

  if (issuer?.listed) {
    const q = prices.listed[issuer.key];
    const i = q ? indexOnOrBefore(q.closes, date) : -1;
    if (q && i >= 0) {
      const [toDate, to] = q.closes[i];
      const from = valueAt(q.closes, d0);
      // Listed by the filing: move with the price. Listed since: value the shares held at the price.
      const shares = positions.reduce((s, p) => s + p.shares, 0);
      const value = from != null ? value0 * (to / from) : shares * to;
      return { ...base, method: "listed", listed: { symbol: q.symbol, from, to, toDate }, factor: value / value0, value };
    }
  }

  const secondary = issuer ? prices.secondary[issuer.key] : undefined;
  const skipped: HoldingMove["skipped"] = [];
  for (const tier of PRIORITY[basis]) {
    const moves: SourceMove[] = [];
    for (const source of tier) {
      if (!issuer?.[source]) continue;
      const m = sourceMove(secondary?.[source], d0, date, source);
      if ("reason" in m) skipped.push({ source, reason: m.reason });
      else moves.push({ ...m, drift: driftFrom(m.printed) });
    }
    if (moves.length) {
      const average = (f: (m: SourceMove) => number) => moves.reduce((s, m) => s + f(m), 0) / moves.length;
      const factor = average((m) => (1 + m.change) * grow(m.drift));
      const printed = average((m) => 1 + m.change);
      return { ...base, method: "secondary", sources: moves, skipped, factor, value: value0 * factor, driftValue: value0 * (factor - printed) };
    }
  }

  const round = roundMove(secondary, d0, date);
  if (round) {
    const drift = driftFrom(round.to.date);
    const factor = (1 + round.change) * grow(drift);
    return { ...base, method: "round", skipped, round, drift, factor, value: value0 * factor, driftValue: value0 * (factor - 1 - round.change) };
  }
  const drift = driftFrom(d0);
  return { ...base, skipped, drift, factor: grow(drift), value: value0 * grow(drift), driftValue: value0 * (grow(drift) - 1) };
}

/** Bill yield earned on `cash` from `from` to `to`, a day at a time at each day's 13-week bill rate. */
export function accruedInterest(cash: number, bills: Series, from: string, to: string): number {
  if (!(cash > 0) || to <= from) return 0;
  let total = 0;
  const end = Date.parse(to);
  for (let t = Date.parse(from); t < end; t += DAY_MS) {
    const rate = valueAt(bills, new Date(t).toISOString().slice(0, 10)) ?? bills[0]?.[1] ?? 0;
    total += (cash * rate) / 100 / 365;
  }
  return total;
}

/** The management fee's annual rate on `day`. */
export function managementRate(fees: NavFees, day: string): number {
  const m = fees.management;
  if (m.from && day < m.from) return 0;
  for (const step of m.steps ?? []) if (day <= step.until) return step.rate;
  return m.rate;
}

/**
 * Fees accrued over the days from `from` to `to` (the first counted, the last not).
 * `netAssets` is the average net assets over the span, before these fees; `gains0` the
 * cumulative net gains at `from` and `gainsChange` their change since.
 */
export function accrueFees(fees: NavFees, from: string, to: string, netAssets: number, gains0: number, gainsChange: number): FeeAccrual {
  let rateDays = 0;
  let days = 0;
  const end = Date.parse(to);
  for (let t = Date.parse(from); t < end; t += DAY_MS) {
    rateDays += managementRate(fees, new Date(t).toISOString().slice(0, 10));
    days++;
  }
  const management = (rateDays / 365) * netAssets;
  const other = ((fees.other.perYear ?? 0) * days) / 365 + ((fees.other.rate ?? 0) * days * netAssets) / 365;
  const rate = fees.incentive?.rate ?? 0;
  const incentive = rate * (Math.max(0, gains0 + gainsChange) - Math.max(0, gains0));
  return { management, other, incentive, total: management + other + incentive };
}

/** Cumulative net gains behind the incentive fee at a filing: from the fee accrued if any, else the unrealized gain. */
export function gainsAtFiling(fees: NavFees, quarter: NavQuarter): number {
  const rate = fees.incentive?.rate ?? 0;
  if (rate > 0 && (quarter.incentiveAccrued ?? 0) > 0) return quarter.incentiveAccrued! / rate;
  return quarter.unrealized ?? 0;
}

/** The fund's NAV on `date`, estimated from the holdings filed for `quarter`, net of fees accrued since. */
export function estimateNav(fund: NavFund, prices: NavFundPrices, quarter: NavQuarter, date: string, basis: Basis, gap: Gap = "hold"): Estimate {
  const holdings = groupPositions(fund, quarter).map((g) => moveHolding(fund, prices, g, quarter, date, basis, gap));
  const invested0 = quarter.positions.reduce((s, p) => s + p.value, 0);
  const other = quarter.netAssets - invested0;
  const cash = holdings.filter((h) => h.method === "cash").reduce((s, h) => s + h.value0, 0);
  const interest = accruedInterest(cash, prices.bills.closes, quarter.asOf, date);
  const gross = holdings.reduce((s, h) => s + h.value, 0) + other + interest;
  const gainsChange = holdings.filter((h) => h.method !== "cash").reduce((s, h) => s + h.value - h.value0, 0);
  const fees = accrueFees(fund.fees, quarter.asOf, date, (quarter.netAssets + gross) / 2, gainsAtFiling(fund.fees, quarter), gainsChange);
  const netAssets = gross - fees.total;
  return {
    date,
    quarter: quarter.asOf,
    basis,
    gap,
    holdings,
    drift: holdings.reduce((s, h) => s + h.driftValue, 0),
    other,
    interest,
    fees,
    netAssets,
    navPerShare: netAssets / quarter.sharesOutstanding,
    beforeFees: gross / quarter.sharesOutstanding,
  };
}

/** What the fund costs a year at `day`'s fee rates on `netAssets`, before any incentive fee. */
export function runningCosts(fees: NavFees, day: string, netAssets: number): { management: number; other: number; total: number; rate: number } {
  const management = managementRate(fees, day) * netAssets;
  const other = (fees.other.perYear ?? 0) + (fees.other.rate ?? 0) * netAssets;
  return { management, other, total: management + other, rate: netAssets > 0 ? (management + other) / netAssets : 0 };
}

/**
 * The next schedule of investments after `asOf` and when it is due: NPORT-P 60 days after
 * each quarter end; a BDC's 10-Q 45 days after, or its 10-K 90 days after the fiscal year
 * end (the deadlines for a non-accelerated filer).
 */
export function nextFiling(fund: NavFund, asOf: string): { quarter: string; due: string; form: string } {
  const y = Number(asOf.slice(0, 4));
  const m = Number(asOf.slice(5, 7)) + 3;
  const quarter = new Date(Date.UTC(y + Math.floor((m - 1) / 12), ((m - 1) % 12) + 1, 0)).toISOString().slice(0, 10);
  const annual = quarter.slice(5) === fund.fiscalYearEnd;
  const form = fund.holdingsForm === "NPORT-P" ? "NPORT-P" : annual ? "10-K" : "10-Q";
  const days = form === "NPORT-P" ? 60 : form === "10-K" ? 90 : 45;
  const due = new Date(Date.parse(quarter) + days * 86400000).toISOString().slice(0, 10);
  return { quarter, due, form };
}

// ---------------------------------------------------------------------------
// History: each quarter's holdings carried to the next quarter end
// ---------------------------------------------------------------------------

export type NavWindow = {
  /** Period end of the holdings used. */
  quarter: string;
  /** Indexes into `dates`: the quarter end (or the first trading day after it) to the next quarter end or the last date. */
  start: number;
  end: number;
  /** Estimated NAV per share for dates[start..end], by what holdings do between prints, then by basis. */
  nav: Record<Gap, Record<Basis, number[]>>;
  /** The same before the fees accrued since the filing. */
  beforeFees: Record<Gap, Record<Basis, number[]>>;
};

export type NavHistory = {
  /** The fund's trading days since listing. */
  dates: string[];
  price: number[];
  /** The latest quarter-end NAV per share filed by each date, and its period end. */
  reported: (number | null)[];
  reportedAsOf: (string | null)[];
  windows: NavWindow[];
};

/** Date a quarter's NAV became public: the first filing that carries it. */
export function publishedOn(holdings: NavFundHoldings, quarter: NavQuarter): string {
  const report = holdings.reports.find((r) => r.asOf === quarter.asOf);
  return report && report.filed < quarter.filed ? report.filed : quarter.filed;
}

export function navHistory(fund: NavFund, holdings: NavFundHoldings, prices: NavFundPrices): NavHistory {
  const closes = prices.market.closes;
  const dates = closes.map(([d]) => d);
  const price = closes.map(([, v]) => v);
  const quarters = holdings.quarters;
  const published = quarters.map((q) => publishedOn(holdings, q));
  const reported = dates.map((d) => {
    let k = -1;
    published.forEach((p, i) => {
      if (p <= d && (k < 0 || quarters[i].asOf > quarters[k].asOf)) k = i;
    });
    return k;
  });

  const windows: NavWindow[] = [];
  quarters.forEach((q, k) => {
    const start = dates.findIndex((d) => d >= q.asOf);
    if (start < 0) return;
    const next = quarters[k + 1];
    let end = dates.length - 1;
    if (next) {
      const i = indexOnOrBefore(closes, next.asOf);
      if (i < start) return;
      end = i;
    }
    const nav = { hold: {}, proxy: {} } as NavWindow["nav"];
    const beforeFees = { hold: {}, proxy: {} } as NavWindow["beforeFees"];
    for (const gap of GAPS) {
      for (const { id } of BASES) {
        const estimates = dates.slice(start, end + 1).map((d) => estimateNav(fund, prices, q, d, id, gap));
        nav[gap][id] = estimates.map((e) => e.navPerShare);
        beforeFees[gap][id] = estimates.map((e) => e.beforeFees);
      }
    }
    windows.push({ quarter: q.asOf, start, end, nav, beforeFees });
  });

  return {
    dates,
    price,
    reported: reported.map((k) => (k < 0 ? null : quarters[k].navPerShare)),
    reportedAsOf: reported.map((k) => (k < 0 ? null : quarters[k].asOf)),
    windows,
  };
}

/** Estimated NAV on dates[i]: from the latest window covering it (a quarter end starts the next window at the filed NAV). */
export function estimateOn(history: NavHistory, basis: Basis, i: number, gap: Gap = "hold", series: "nav" | "beforeFees" = "nav"): number | null {
  for (let w = history.windows.length - 1; w >= 0; w--) {
    const win = history.windows[w];
    if (i >= win.start && i <= win.end) return win[series][gap][basis][i - win.start];
  }
  return null;
}

export type TrackingCheck = {
  from: string;
  to: string;
  start: number;
  reported: number;
  estimates: Record<Gap, Record<Basis, number>>;
  /** The starting NAV moved with the proxy index alone (beta applied); null without a proxy. */
  proxyOnly: number | null;
};

/** Each quarter's holdings carried to the next quarter end, against the NAV the fund then reported. */
export function trackingChecks(fund: NavFund, holdings: NavFundHoldings, prices: NavFundPrices): TrackingCheck[] {
  const qs = holdings.quarters;
  return qs.slice(1).map((next, k) => {
    const q = qs[k];
    const estimates = { hold: {}, proxy: {} } as TrackingCheck["estimates"];
    for (const gap of GAPS) {
      for (const { id } of BASES) estimates[gap][id] = estimateNav(fund, prices, q, next.asOf, id, gap).navPerShare;
    }
    const drift = proxyDrift(prices.proxy?.closes, fund.proxy?.beta ?? 1, q.asOf, next.asOf);
    return {
      from: q.asOf,
      to: next.asOf,
      start: q.navPerShare,
      reported: next.navPerShare,
      estimates,
      proxyOnly: drift ? q.navPerShare * (1 + drift.change) : null,
    };
  });
}

/** Market price over NAV, less one: negative is a discount. */
export const premium = (price: number | null | undefined, nav: number | null | undefined) =>
  price != null && nav != null && nav > 0 ? price / nav - 1 : null;

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09-30" → "30 Sep 2026". */
export const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** US dollars with a true minus sign: "$31.86", "−$0.07". */
export function usd(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${v < 0 ? "−" : ""}$${s}`;
}

/** US dollars in millions: "$795.7M". */
export const usdMillions = (v: number | null | undefined, digits = 1) => (v == null ? "—" : `${v < 0 ? "−" : ""}$${(Math.abs(v) / 1e6).toFixed(digits)}M`);

/** A fraction as a percent with a true minus sign, signed if asked: "+9.1%", "−43.0%". */
export function pct(frac: number | null | undefined, digits = 1, signed = false): string {
  if (frac == null || !Number.isFinite(frac)) return "—";
  const v = Number((frac * 100).toFixed(digits));
  const sign = v < 0 ? "−" : signed && v > 0 ? "+" : "";
  return `${sign}${Math.abs(v).toFixed(digits)}%`;
}
