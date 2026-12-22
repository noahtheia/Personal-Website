// Server-side access to the NAV trackers: the fund list, the committed
// holdings and prices, and the page view built from them.
import fundsJson from "@/data/nav-funds.json";
import holdingsJson from "@/data/nav-holdings.json";
import pricesJson from "@/data/nav-prices.json";
import {
  BASES,
  GAPS,
  SOURCE_LABEL,
  dayLabel,
  estimateNav,
  managementRate,
  nextFiling,
  pct,
  runningCosts,
  navHistory,
  premium,
  securityClass,
  trackingChecks,
  usd,
  type Basis,
  type Drift,
  type Estimate,
  type FeeAccrual,
  type Gap,
  type HoldingMove,
  type Method,
  type NavFund,
  type NavFundHoldings,
  type NavFundPrices,
  type NavFundsFile,
  type NavHistory,
  type NavHoldingsFile,
  type NavPricesFile,
  type TrackingCheck,
} from "@/lib/nav-tracker";

const funds = (fundsJson as unknown as NavFundsFile).funds;
const holdings = (holdingsJson as unknown as NavHoldingsFile).funds;
const prices = (pricesJson as unknown as NavPricesFile).funds;

/** Funds with both holdings and prices on file: the ones that get a page. */
export function trackedFunds(): NavFund[] {
  return funds.filter((f) => holdings[f.slug]?.quarters.length && prices[f.slug]?.market.closes.length);
}

export function getFund(slug: string): NavFund | null {
  return trackedFunds().find((f) => f.slug === slug) ?? null;
}

/** Funds that also have a return model, at /analytics/nav/<slug>/returns. */
const RETURN_MODELS: readonly string[] = ["rvii"];

export const hasReturnModel = (slug: string) => RETURN_MODELS.includes(slug);

/** A fund's daily closes on file, oldest first. */
export function fundCloses(slug: string): { date: string; close: number }[] {
  return (prices[slug]?.market.closes ?? []).map(([date, close]) => ({ date, close }));
}

export type HoldingRow = {
  key: string;
  name: string;
  classes: string[];
  level: number | null;
  method: Method;
  /** How the holding was moved, in a few words. */
  basisLabel: string;
  /** The prices behind the move. */
  detail: string;
  /** Sources left out, and why. */
  skipped: string;
  /** The proxy drift applied between prints, in words; empty when none. */
  drift: string;
  value0: number;
  pct0: number;
  value: number;
  /** Share of estimated net assets. */
  pct: number;
  change: number;
  /** Change in NAV per share from this holding. */
  impact: number;
  /** The part of `impact` that comes from proxy drift. */
  driftImpact: number;
  /** Positions folded into this row (the many small holdings of a fund like RVII), shown on request. */
  members?: HoldingRow[];
};

export type BasisView = {
  nav: number;
  netAssets: number;
  rows: HoldingRow[];
  interest: number;
  /** Fees accrued since the filing, US$. */
  fees: FeeAccrual;
  other: number;
  /** Proxy drift between prints, US$ per share. */
  drift: number;
  /** NAV per share before the fees accrued since the filing. */
  beforeFees: number;
};

const METHOD_ORDER: Record<Method, number> = { secondary: 0, round: 0, mark: 0, listed: 1, cash: 2 };

/** Holdings at the fund's mark below this share of net assets fold into one row when there are more than FOLD_MIN of them. */
const FOLD_BELOW = 1;
const FOLD_MIN = 8;

function fold(rows: HoldingRow[], netAssets: number): HoldingRow[] {
  const small = rows.filter((r) => r.method === "mark" && r.pct0 < FOLD_BELOW);
  if (small.length <= FOLD_MIN) return rows;
  const sum = (f: (r: HoldingRow) => number) => small.reduce((s, r) => s + f(r), 0);
  const classes = new Map<string, number>();
  for (const r of small) for (const c of r.classes) classes.set(c, (classes.get(c) ?? 0) + 1);
  const value0 = sum((r) => r.value0);
  const value = sum((r) => r.value);
  const drifts = new Set(small.map((r) => r.drift));
  const row: HoldingRow = {
    key: "folded",
    name: `${small.length} smaller holdings`,
    classes: [...classes].sort((a, b) => b[1] - a[1]).map(([c, n]) => (n > 1 ? `${c} × ${n}` : c)),
    level: null,
    method: "mark",
    basisLabel: "Fund's marks",
    detail: `Each under ${FOLD_BELOW}% of net assets, held at the fund's last fair value`,
    skipped: "",
    drift: drifts.size === 1 ? [...drifts][0] : "",
    value0,
    pct0: sum((r) => r.pct0),
    value,
    pct: value / netAssets,
    change: value / value0 - 1,
    impact: sum((r) => r.impact),
    driftImpact: sum((r) => r.driftImpact),
    members: small,
  };
  const kept = rows.filter((r) => !small.includes(r));
  const at = kept.findIndex((r) => r.method === "listed" || r.method === "cash");
  return at < 0 ? [...kept, row] : [...kept.slice(0, at), row, ...kept.slice(at)];
}

/** "Nasdaq-100", or "1.5× Nasdaq-100" when a beta is set. */
export function proxyLabel(fund: NavFund): string | null {
  if (!fund.proxy) return null;
  const beta = fund.proxy.beta ?? 1;
  return beta === 1 ? fund.proxy.label : `${beta}× ${fund.proxy.label}`;
}

function row(h: HoldingMove, e: Estimate, shares: number, proxy: string | null): HoldingRow {
  const driftText = (d: Drift | null, since: string) =>
    d && proxy ? `${proxy} ${pct(d.change, 1, true)} since ${d.since === e.quarter ? "the filing" : since}, ${dayLabel(d.since)}` : "";
  let drift = driftText(h.drift, "the round");
  let basisLabel = "Fund's mark";
  let detail = "Held at the fund's last fair value";
  if (h.method === "cash") {
    basisLabel = "Cash";
    detail = "Held at par; bill interest is added below";
  } else if (h.method === "listed" && h.listed) {
    basisLabel = `${h.listed.symbol} close`;
    detail = `${h.listed.symbol} ${h.listed.from != null ? `${usd(h.listed.from)} → ` : ""}${usd(h.listed.to)} on ${dayLabel(h.listed.toDate)}`;
  } else if (h.method === "secondary") {
    const short = (s: { source: keyof typeof SOURCE_LABEL }) => SOURCE_LABEL[s.source].replace(" Price", "");
    basisLabel = h.sources.map(short).join(" + ");
    detail = h.sources
      .map((s) =>
        s.printed <= e.quarter
          ? `${SOURCE_LABEL[s.source]} ${usd(s.to)}, unchanged since ${dayLabel(s.printed)}`
          : `${SOURCE_LABEL[s.source]} ${usd(s.from)} → ${usd(s.to)}`,
      )
      .join(" · ");
    drift = h.sources
      .map((s) => driftText(s.drift, `${short(s)} last moved`))
      .filter(Boolean)
      .join(" · ");
  } else if (h.method === "round" && h.round) {
    const { from, to } = h.round;
    basisLabel = "Last round";
    detail =
      from.date === to.date
        ? `No priced round since ${to.round}, ${dayLabel(to.date)} (${usd(to.pps)})`
        : `${to.round} at ${usd(to.pps)}, ${dayLabel(to.date)}, from ${usd(from.pps)} (${from.round})`;
  }
  return {
    key: h.key,
    name: h.name,
    classes: h.securities.map(securityClass),
    level: h.level,
    method: h.method,
    basisLabel,
    detail,
    skipped: h.skipped
      .map((s) => `${SOURCE_LABEL[s.source]}: ${s.reason.charAt(0).toLowerCase()}${s.reason.slice(1)}`.replace(/\d{4}-\d{2}-\d{2}/g, dayLabel))
      .join("; "),
    drift,
    value0: h.value0,
    pct0: h.pct0,
    value: h.value,
    pct: h.value / e.netAssets,
    change: h.factor - 1,
    impact: (h.value - h.value0) / shares,
    driftImpact: h.driftValue / shares,
  };
}

function basisView(e: Estimate, shares: number, proxy: string | null): BasisView {
  const rows = e.holdings
    .map((h) => row(h, e, shares, proxy))
    .sort((a, b) => METHOD_ORDER[a.method] - METHOD_ORDER[b.method] || b.value0 - a.value0);
  return {
    nav: e.navPerShare,
    netAssets: e.netAssets,
    rows: fold(rows, e.netAssets),
    interest: e.interest,
    fees: e.fees,
    other: e.other,
    drift: e.drift / shares,
    beforeFees: e.beforeFees,
  };
}

/** Whether any holding has a secondary-market price, so the choice of price basis changes anything. */
export const hasSecondary = (fund: NavFund) => fund.issuers.some((i) => i.forge || i.clarity);

/** What holdings do between prints unless the reader changes it: drift with the proxy where the fund has one. */
export const defaultGap = (fund: NavFund): Gap => (fund.proxy ? "proxy" : "hold");

export type FundView = {
  fund: NavFund;
  quarter: {
    asOf: string;
    form: string;
    filed: string;
    url: string;
    navPerShare: number;
    navReported: boolean;
    netAssets: number;
    sharesOutstanding: number;
    sharesSource: string;
    positions: number;
  };
  next: { quarter: string; due: string; form: string };
  price: { date: string; close: number };
  /** The proxy index, as labelled on the page (beta included); null when the fund has none or no closes are on file. */
  proxy: { label: string; symbol: string; date: string; close: number } | null;
  defaultGap: Gap;
  /** Whether any holding has a secondary-market price; without one every price basis gives the same estimate. */
  secondary: boolean;
  /**
   * What the fund costs a year at today's rates on the latest filed net assets, and what
   * its cash earns at today's bill yield: the drag the estimate charges between filings.
   */
  running: {
    managementRate: number;
    management: number;
    other: number;
    total: number;
    rate: number;
    perShare: number;
    cash: number;
    billYield: number;
    cashIncome: number;
  };
  history: NavHistory;
  /** Each quarter's NAV per share at its period end. */
  quarterNavs: { asOf: string; nav: number; reported: boolean }[];
  today: Record<Gap, Record<Basis, BasisView>>;
  checks: TrackingCheck[];
  retrieved: { holdings: string; prices: string };
};

const viewCache = new Map<string, FundView>();

export function fundView(slug: string): FundView | null {
  const cached = viewCache.get(slug);
  if (cached) return cached;
  const fund = getFund(slug);
  if (!fund) return null;
  const h: NavFundHoldings = holdings[slug];
  const p: NavFundPrices = prices[slug];
  const q = h.quarters[h.quarters.length - 1];
  const closes = p.market.closes;
  const [date, close] = closes[closes.length - 1];
  const label = p.proxy?.closes.length ? proxyLabel(fund) : null;
  const today = { hold: {}, proxy: {} } as FundView["today"];
  for (const gap of GAPS) {
    for (const { id } of BASES) today[gap][id] = basisView(estimateNav(fund, p, q, date, id, gap), q.sharesOutstanding, label);
  }
  const proxyLast = p.proxy?.closes[p.proxy.closes.length - 1];
  const costs = runningCosts(fund.fees, date, q.netAssets);
  const cash = today.hold.blend.rows.filter((r) => r.method === "cash").reduce((s, r) => s + r.value0, 0);
  const billYield = (p.bills.closes[p.bills.closes.length - 1]?.[1] ?? 0) / 100;
  const view: FundView = {
    fund,
    quarter: {
      asOf: q.asOf,
      form: q.form,
      filed: q.filed,
      url: q.url,
      navPerShare: q.navPerShare,
      navReported: q.navReported,
      netAssets: q.netAssets,
      sharesOutstanding: q.sharesOutstanding,
      sharesSource: q.sharesSource,
      positions: q.positions.length,
    },
    next: nextFiling(fund, q.asOf),
    price: { date, close },
    proxy: label && proxyLast ? { label, symbol: p.proxy!.symbol, date: proxyLast[0], close: proxyLast[1] } : null,
    defaultGap: label ? defaultGap(fund) : "hold",
    secondary: hasSecondary(fund),
    running: {
      managementRate: managementRate(fund.fees, date),
      ...costs,
      perShare: costs.total / q.sharesOutstanding,
      cash,
      billYield,
      cashIncome: cash * billYield,
    },
    history: navHistory(fund, h, p),
    quarterNavs: h.quarters.map((x) => ({ asOf: x.asOf, nav: x.navPerShare, reported: x.navReported })),
    today,
    checks: trackingChecks(fund, h, p),
    retrieved: { holdings: h.retrievedAt, prices: p.retrievedAt },
  };
  viewCache.set(slug, view);
  return view;
}

/** Headline numbers for the index page. */
export function fundSummary(slug: string) {
  const v = fundView(slug);
  if (!v) return null;
  const est = v.today[v.defaultGap].blend.nav;
  return {
    fund: v.fund,
    price: v.price,
    estimate: est,
    reported: v.quarter.navPerShare,
    reportedAsOf: v.quarter.asOf,
    premiumToEstimate: premium(v.price.close, est),
    premiumToReported: premium(v.price.close, v.quarter.navPerShare),
    holdingsAsOf: v.quarter.asOf,
    filed: v.quarter.filed,
  };
}
