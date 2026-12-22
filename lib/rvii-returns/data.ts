// RVII return model: the fixed inputs and static tables of the "RVII return path" model of
// Robinhood Ventures Fund II (NYSE: RVII), copied exactly from the original artifact. Fund terms come
// from RVII's 424B1 prospectus (Aug 12, 2026), its 10-Q for Sep 30, 2026 and the Theia fee summary;
// company outcomes from Y Combinator's history or average US seed-round data.
//
// Two things on the page move with RVII's share price, and both are built here from the latest close
// rather than hard-coded: the appendix's "NAV and price" row (`facts`) and the "(today)" year-15 sale
// preset (`salePresets`). Every other number is fixed.
//
// Pure data and small pure helpers: no DOM, no React and no app imports, so the model and its tests run
// under `node --experimental-strip-types`.

// ---------------------------------------------------------------------------
// Fund terms
// ---------------------------------------------------------------------------

/** Fixed inputs: RVII prospectus, 10-Q (Sep 30, 2026) and Theia fee summary; YC historical averages. */
export type FundInputs = {
  /** IPO gross proceeds, $M. */
  ipo: number;
  /** Sales load, % of the IPO. */
  load: number;
  /** Offering and organizational costs, $M. */
  cost: number;
  /** Pre-IPO seed net assets, $M. */
  seed: number;
  /** Shares outstanding, millions. */
  sh: number;
  /** Base management fee, % a year. */
  fee: number;
  /** Other expenses, % a year. */
  opx: number;
  /** Incentive fee, % of cumulative net realized gains. */
  carry: number;
  /** Money-market yield on idle cash, % a year. */
  y: number;
  /** IPO net proceeds to invest, $M. */
  inv: number;
  /** Years of deployment, in equal yearly cohorts. */
  D: number;
  /** Average check, $M. */
  chk: number;
  /** IPO price per share, $. */
  ipoPx: number;
};

/**
 * The artifact's `F`, without `mktPx`: the buyer's purchase price moves with the page's price input,
 * so `model()` takes it as an explicit `px` option instead.
 */
export const F: Readonly<FundInputs> = { ipo: 200, load: 4.5, cost: 5.89857, seed: 25.533146, sh: 9.066384, fee: 2, opx: 1.17, carry: 20, y: 3.56, inv: 185.1, D: 3, chk: 0.34, ipoPx: 25 };

/** The artifact's default purchase price (its `F.mktPx`): RVII's Dec 15, 2026 close. */
export const ARTIFACT_PX = 11.86;

/** Sep 30, 2026 NAV per share, $ (10-Q). */
export const NAVPS = 23.21;

/**
 * Acquired fund fees and expenses, % a year: the money-market fund's own cost, already netted in its
 * yield. The model does not charge it; only the fee-drag chart (`feeDrag`) adds it, as the artifact does.
 */
export const AFFE = 0.11;

// ---------------------------------------------------------------------------
// Outcome datasets
// ---------------------------------------------------------------------------

export type ProfileKey = "yc" | "seed";

export const PROFILE_KEYS: readonly ProfileKey[] = ["yc", "seed"];

/** One outcome group: [share of companies %, exit value $M, seed stake kept %, years from the round to exit]. */
export type BucketRow = [share: number, exitValue: number, kept: number, years: number];

export type Profile = {
  name: string;
  short: string;
  /** The reference post-money price, $M, at which the outcomes were earned. */
  ref: number;
  refWho: string;
  refPrice: string;
  b: BucketRow[];
  head: string;
  note: string;
  /** Price ladder rows: [label, post-money $M]. */
  ladder: [string, number][];
};

export const NAMES: readonly string[] = ["No exit / write-off", "Exit under $100M", "Exit $100M–$1B", "Unicorn exit $1–10B", "Decacorn exit $10B+"];

// Outcome datasets. b rows: [share of companies %, exit value $M, seed stake kept %, years from the round to exit]
export const PROF: Record<ProfileKey, Profile> = {
  yc: {
    name: "YC Demo Day data",
    short: "YC data",
    ref: 12,
    refWho: "Demo Day investors in YC’s 2015–18 batches",
    refPrice: "2015–18 Demo Day pricing",
    b: [
      [60, 0, 0, 4],
      [27, 25, 75, 3],
      [9, 300, 50, 6],
      [3.5, 3000, 35, 10],
      [0.5, 20000, 25, 12],
    ],
    head: "YC average outcomes, as a Demo Day seed investor sees them",
    note: "About 40% of companies exit and about 4% become unicorns; exits take about 3, 6 and 10 years by size; a Demo Day SAFE keeps 75% to 25% of its stake through later rounds. At 2015–18 Demo Day prices (about $12M post) this makes about 6.7x gross, in line with AngelList’s Demo Day funds (median 5.54x net for 2015–18 batches) and YC’s 2018–20 study (5x median).",
    ladder: [
      ["YC incubation deal: 7% for $125K", 1.79],
      ["Demo Day caps, 2015–18 batches (estimate)", 12],
      ["Demo Day default cap, 2023", 20],
      ["Demo Day default cap, W26", 40],
    ],
  },
  seed: {
    name: "Average US seed round",
    short: "seed-average data",
    ref: 10.7,
    refWho: "The average US seed round at the 2018 median price",
    refPrice: "the 2018 US seed median",
    b: [
      [68.2, 0, 0, 4],
      [24, 25, 75, 4],
      [6, 300, 50, 6],
      [1.6, 3000, 35, 9],
      [0.2, 20000, 25, 11],
    ],
    head: "Average US seed round outcomes",
    note: "About 32% of seed-funded companies exit and about 1.8% reach $1B+ outcomes, between CB Insights’ realized 1% for 2008–10 seed rounds and the 2.5–2.6% unicorn rates AngelList and Carta find for 2013–20 seeds; about half ever raise a Series A. Exits take about 4, 6, 9 and 11 years by size, and the seed stake is diluted as in the YC case. At the 2018 median seed post-money of $10.7M this makes about 3.8x gross, roughly half YC’s Demo Day result.",
    ladder: [
      ["US seed median post-money, 2018", 10.7],
      ["US seed median post-money, 2026", 24.3],
      ["YC Demo Day default cap, W26", 40],
    ],
  },
};

// ---------------------------------------------------------------------------
// Controls: presets and defaults
// ---------------------------------------------------------------------------

/** An ISO-dated close, e.g. { date: "2026-12-21", close: 12.69 }. */
export type Close = { date: string; close: number };

/** The close the artifact's "NAV and price" row and "48.9% below NAV (today)" preset were written from. */
export const ARTIFACT_CLOSE: Close = { date: "2026-12-15", close: 11.86 };

/** The artifact's last close. The "Latest close" preset shows only for closes after it. */
export const ARTIFACT_LAST_DATE = "2026-12-18";

/**
 * The page plots the site's Yahoo Finance closes (data/nav-prices.json); the artifact had its own,
 * from Quiver Quantitative and FinancialContent, through Dec 18, 2026. Compared on Dec 22, 2026, the
 * two agree on every shared date but this one, which the price chart's note discloses.
 */
export const PX_SOURCE_DIFF = { fund: "RVI", date: "2026-04-09", artifact: 25.7, site: 25.71 } as const;

export const ENTRY_MIN = 12;
export const ENTRY_MAX = 100;
export const ENTRY_DEFAULT = 40;

export const ENTRY_PRESETS: readonly { e: number; label: string }[] = [
  { e: 12, label: "$12M: 2015–18 Demo Day pricing" },
  { e: 20, label: "$20M: 2023 default cap" },
  { e: 30, label: "$30M" },
  { e: 40, label: "$40M: W26 default cap" },
];

/** The purchase-price input accepts $1 to $100, rounded to the cent. */
export const PX_MIN = 1;
export const PX_MAX = 100;

export type PricePreset = { px: number; label: string; latest?: true };

/** The artifact's fixed purchase-price presets. */
export const PRICE_PRESETS: readonly PricePreset[] = [
  { px: 11.86, label: "$11.86 Dec 15 close" },
  { px: 12.7, label: "$12.70 Dec 18 close" },
  { px: 23.21, label: "$23.21 NAV" },
  { px: 25, label: "$25 IPO" },
];

/**
 * The purchase-price presets: a "Latest close" preset first when the latest close is after Dec 18, 2026,
 * then the artifact's four. A latest close at one of their prices adds no chip of its own, so only one
 * chip is ever pressed.
 */
export function pricePresets(latest: Close): PricePreset[] {
  const px = Math.round(latest.close * 100) / 100;
  const head: PricePreset[] =
    latest.date > ARTIFACT_LAST_DATE && !PRICE_PRESETS.some((p) => p.px === px)
      ? [{ px, label: `Latest close: $${px.toFixed(2)}, ${monthDay(latest.date)}`, latest: true }]
      : [];
  return [...head, ...PRICE_PRESETS];
}

export type Pay = "out" | "reinvest";

export const PAY_OPTIONS: readonly { pay: Pay; label: string }[] = [
  { pay: "out", label: "Paid out to shareholders" },
  { pay: "reinvest", label: "Reinvested by RVII" },
];

/** The price's discount to the Sep 30 NAV, % (negative for a premium), to one decimal as the page shows it: 48.9 at $11.86. */
export function todayDiscount(close: number): number {
  return Number(((1 - close / NAVPS) * 100).toFixed(1));
}

export type SalePreset = { xd: number; label: string; today?: true };

/**
 * The year-15 sale presets. The artifact's third preset was a hard-coded "48.9% below NAV (today)",
 * the Dec 15 close's discount; here it is the latest close's discount to the $23.21 Sep 30 NAV. A
 * discount of exactly 0 or 25% adds no chip of its own: "NAV" or "25% below NAV" already sets it.
 */
export function salePresets(latest: Close): SalePreset[] {
  const xd = todayDiscount(latest.close);
  const fixed: SalePreset[] = [
    { xd: 0, label: "NAV" },
    { xd: 25, label: "25% below NAV" },
  ];
  if (fixed.some((s) => s.xd === xd)) return fixed;
  return [...fixed, { xd, label: xd >= 0 ? `${xd}% below NAV (today)` : `${-xd}% above NAV (today)`, today: true }];
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-21" → "Dec 21". */
export const monthDay = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

/** "2026-12-21" → "Dec 21, 2026". */
export const monthDayYear = (iso: string) => `${monthDay(iso)}, ${iso.slice(0, 4)}`;

// ---------------------------------------------------------------------------
// Cash back by fund age: seed and venture benchmarks
// ---------------------------------------------------------------------------

/** Running maximum: a fund's cumulative DPI can't fall. */
export const env = (a: readonly number[]) => {
  let m = 0;
  return a.map((v) => (m = Math.max(m, v)));
};

/** Running maximum from a starting value. */
export const envFrom = (s0: number, a: readonly number[]) => {
  let m = s0;
  return a.map((v) => (m = Math.max(m, v)));
};

export type BenchKey = "med" | "q" | "d";

// AngelList seed-focused funds, DPI percentiles by vintage as of Jan 1, 2026; age = years since July 1 of vintage (2024 -> 1.5 ... 2017 -> 8.5)
export const DPIA: readonly number[] = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5];
export const DPIP: Record<BenchKey, readonly number[]> = {
  med: [0, 0, 0, 0.01, 0.06, 0.09, 0.38, 0.31],
  q: [0, 0, 0.06, 0.05, 0.19, 0.3, 0.67, 0.72],
  d: [0, 0.09, 0.21, 0.13, 1.29, 0.83, 1.81, 1.33],
};
export const DPIE: Record<BenchKey, number[]> = { med: env(DPIP.med), q: env(DPIP.q), d: env(DPIP.d) };

// Cambridge Associates US VC benchmark (all stages, 1,529 funds), DPI by vintage as of June 30, 2020; age = 2020 - vintage (2011 -> 9 ... 2005 -> 15)
export const CAA: readonly number[] = [9, 10, 11, 12, 13, 14, 15];
export const CAV: readonly number[] = [2011, 2010, 2009, 2008, 2007, 2006, 2005];
export const CAP: Record<"med" | "q", readonly number[]> = {
  med: [0.59, 1.03, 1.09, 0.83, 1.44, 1.26, 1.15],
  q: [1.19, 2.01, 1.38, 1.55, 2.15, 1.7, 1.65],
};
export const CAE: Record<"med" | "q", number[]> = {
  med: envFrom(DPIE.med[DPIE.med.length - 1], CAP.med),
  q: envFrom(DPIE.q[DPIE.q.length - 1], CAP.q),
};

/**
 * Benchmark series labels, and the artifact's dash patterns. (The artifact's colors are left to the page.)
 * Cambridge publishes quartiles only, so the top-decile line stops at 8.5 years.
 */
export const BENCH: Record<BenchKey, { label: string; dash: string }> = {
  med: { label: "Median", dash: "6 4" },
  q: { label: "Top quartile", dash: "3 3" },
  d: { label: "Top decile", dash: "10 3 2 3" },
};

/** A seed-fund benchmark's DPI at fund age t (years), read along its envelope; null past 8.5 years. */
export const benchAt = (k: BenchKey, t: number): number | null => {
  if (t > 8.5) return null;
  const a = [0, ...DPIE[k]],
    x = [0, ...DPIA];
  for (let i = 1; i < x.length; i++) if (t <= x[i]) return a[i - 1] + ((a[i] - a[i - 1]) * (t - x[i - 1])) / (x[i] - x[i - 1]);
  return a[a.length - 1];
};

// ---------------------------------------------------------------------------
// YC Demo Day valuations
// ---------------------------------------------------------------------------

/** pt = reported figure, rng = reported range, un = figure with no stated source. */
export type ValKind = "pt" | "rng" | "un";

/** [x (Demo Day date as a decimal year), value $M or null, low, high, batch, measure, source, group, kind] */
export type ValRow = [
  x: number,
  value: number | null,
  low: number | null,
  high: number | null,
  batch: string,
  measure: string,
  source: string,
  group: string,
  kind: ValKind,
];

// Reported YC Demo Day valuations: [x (Demo Day date as a decimal year), value $M or null, low, high, batch, measure, source, group, kind]
// kind: pt = reported figure, rng = reported range, un = figure with no stated source
export const VAL: readonly ValRow[] = [
  [2014.65, 10, null, null, "Summer 2014", "Average valuation of the incoming class, per Sam Altman", "Fortune, May 2014", "2014", "pt"],
  [2015.22, null, 8, 12, "Winter 2015", "Caps for YC companies with little traction", "TechCrunch (a super angel), Mar 2015", "2015", "rng"],
  [2015.38, 8, null, null, "2015", "An $8M Demo Day cap was seen as too high", "RentHop, on Altman’s 2015 valuation bet", "2015", "pt"],
  [2015.65, 6.5, null, null, "2015", "Average YC valuation on AngelList, per Dave McClure", "Inc., 2016", "2015", "pt"],
  [2021.22, 15, null, null, "Winter 2021", "Median SAFE cap, companies Rebel Fund interviewed", "Rebel Fund (Jared Heyman)", "2021", "pt"],
  [2021.6, 30, null, null, "2021", "Median cap “$30M+”", "YC Insight (no source given)", "2021", "un"],
  [2023.22, 20, null, null, "Winter 2023", "Default round: $2M on $20M post", "Lobster Capital, Mar 2026", "2023", "pt"],
  [2023.45, 15, null, null, "2023", "Median cap about $15M", "YC Insight (no source given)", "2023", "un"],
  [2023.66, 15, null, null, "Summer 2023", "Most common terms: $15M post-money caps (Erik Bruckner)", "Crunchbase News, Aug 2023", "2023", "pt"],
  [2024.26, 15, null, null, "Winter 2024", "Typical ask: $1.5–2M at about $15M post", "TechCrunch, Jun 2024", "2024", "pt"],
  [2025.5, 20, null, null, "2025", "Median cap about $20M", "YC Insight (no source given)", "2025", "un"],
  [2026.23, 40, null, null, "Winter 2026", "Default round: $4M on $40M post", "Lobster Capital, Mar 2026", "2026", "pt"],
  [2026.46, 40, null, null, "Spring 2026", "Median SAFE cap, companies Rebel Fund interviewed", "Rebel Fund (Jared Heyman)", "2026", "pt"],
];

// US seed market for comparison: Carta median seed post-money; super-angel ranges for seed note caps
/** [x, median post-money $M, label, source] */
export const SEEDM: readonly [x: number, value: number, label: string, source: string][] = [
  [2018.5, 10, "2018", "Carta"],
  [2023.9, 16, "Q4 2023", "Carta"],
  [2024.9, 18, "Q4 2024", "Carta"],
  [2025.9, 24, "Q4 2025", "Carta"],
];
/** [x, low $M, high $M, label] */
export const SEEDR: readonly [x: number, low: number, high: number, label: string][] = [
  [2011.5, 4, 6, "2011"],
  [2013, 4, 12, "2012–13"],
];

/** A reported figure, or a range's midpoint (geometric). */
export const valMid = (r: ValRow): number => r[1] ?? Math.sqrt((r[2] as number) * (r[3] as number));

export type ValGroup = { y: string; x: number; v: number; un: boolean; n: number };

/** Blended estimate per year: the geometric mean of the figures reported for it. */
export const VALG: ValGroup[] = (() => {
  const g = new Map<string, ValRow[]>();
  for (const r of VAL) {
    const a = g.get(r[7]);
    if (a) a.push(r);
    else g.set(r[7], [r]);
  }
  return [...g].map(([y, a]) => ({
    y,
    x: a.reduce((s, r) => s + r[0], 0) / a.length,
    v: Math.exp(a.reduce((s, r) => s + Math.log(valMid(r)), 0) / a.length),
    un: a.every((r) => r[8] === "un"),
    n: a.length,
  }));
})();

/** The model's reference price for the 2015–18 batches, drawn on the valuations chart. */
export const MODEL_REF = { from: 2015, to: 2019, value: 12 };

// ---------------------------------------------------------------------------
// Simulation and target constants
// ---------------------------------------------------------------------------

/** Target net IRR to the shareholder. */
export const TGT = 0.15;
/** Simulated portfolios per point, and per point on the entry-valuation curve (every $4M). */
export const NSIM = 1000;
export const NCUR = 300;
/** Lognormal sigma of exit values within each outcome group. */
export const SIG: readonly number[] = [0, 0.7, 0.7, 0.7, 0.9];
/** Seed of the simulation's random-number generator. */
export const RNG_SEED = 20261222;

// Required discount to NAV for the buyer's 15% target IRR; 5.54x = median net TVPI of AngelList Demo Day funds, 2015-18 batches
export const DDF_IRR = 0.15;
export const DDF_TVPI = 5.54;

/**
 * Price needed for a 15% IRR at the median simulated outcome, by entry valuation: [entry $M, rank, label].
 * Drawn lightest to darkest (darker = cheaper entry); the artifact's ramp was
 * ["#8b94a3", "#6b7686", "#4a586c", "#2c3a50", "#0d1b2e"].
 */
export const SCN: readonly [entry: number, p: number, label: string][] = [
  [40, 0.5, "$40M entry"],
  [35, 0.5, "$35M entry"],
  [30, 0.5, "$30M entry"],
  [25, 0.5, "$25M entry"],
  [20, 0.5, "$20M entry"],
];

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** AngelList Demo Day funds by YC batch, as of Oct 14, 2026: [batch, net IRR %, net TVPI]. */
export const DDF: readonly [batch: string, irr: number, tvpi: number][] = [
  ["Summer 2015", 25, 8.74],
  ["Winter 2016", 27, 8.5],
  ["Summer 2016", -8, 0.47],
  ["Winter 2017", 21, 5.54],
  ["Summer 2017", 16, 3.58],
  ["Winter 2018", 35, 9.88],
  ["Summer 2018", 18, 2.9],
  ["Winter 2019", 41, 11.45],
  ["Summer 2019", 12, 2.09],
  ["Winter 2020", 10, 1.78],
  ["Summer 2020", 44, 6.68],
  ["Winter 2021", 8, 1.47],
  ["Summer 2021", 2, 1.09],
  ["Winter 2022", 7, 1.35],
  ["Summer 2022", 3, 1.12],
  ["Winter 2023", 8, 1.26],
  ["Summer 2023", 20, 1.68],
];

/** Appendix B: [metric, value, cohort / as of, source, url, feeds]. */
export const BENCHMARKS: readonly [metric: string, value: string, cohort: string, source: string, url: string, feeds: string][] = [
  ["Seed cohort outcomes, CB Insights funnel", "30% exited by IPO or M&A; 67% dead or self-sustaining; about 1% reached $1B+", "US tech seed rounds 2008–10, tracked to 2018", "CB Insights", "https://cbinsights.com/blog/venture-capital-funnel-2", "Seed: exit and unicorn shares"],
  ["Unicorn rate by seed valuation quartile", "Bottom 0.8% · 2nd 1.5% · 3rd 2.6% · top 5.6%; about 6% in every quartile reached 50x their seed price", "5,700 seed rounds, 2016–20", "Carta", "https://carta.com/data/linkedin-consensus-in-vc-is-bad-expensive-seed/", "Seed: unicorn share; price vs quality"],
  ["Seed startups that may become unicorns", "About 2.5%", "2,600+ AngelList seed investments since 2013", "AngelList", "https://www.angellist.com/blog/angellist-unicorn-rate", "Seed: unicorn share"],
  ["Seed-funded startups that fail", "30–35% within 7 years; 1.3% unicorns", "Carta 2018 cohort (secondary)", "SaaStr", "https://www.saastr.com/carta-of-seed-funded-start-ups-fail-and-1-3-become-unicorns/", "Seed: write-off share"],
  ["Seed companies that exited", "15%, acquisitions outnumbering IPOs 10 to 1", "2011 US seed cohort", "Crunchbase", "https://news.crunchbase.com/liquidity/seed-funding-series-a-success/", "Seed: exit share"],
  ["Demo Day caps, mid-2010s", "An $8M SAFE cap at Demo Day was seen as too high around 2014–15", "Altman valuation bet, W15 batch", "RentHop", "https://www.renthop.com/blog/?p=13979", "2015–18 Demo Day price"],
  ["US seed median post-money", "$10.7M", "2018", "Kapwing, citing State of Seed 2018", "https://www.kapwing.com/blog/is-yc-worth-it/", "2015–18 Demo Day price"],
  ["YC founders’ typical ask", "$1.5–2M at about $15M post", "2024", "TechCrunch", "https://techcrunch.com/2024/06/07/y-combinator-yc-startups-tiny-seed-rounds-vc-investors-not-interested", "Price ladder"],
  ["AngelList Demo Day funds, net TVPI by YC batch", "Mature batches S15–S18: median 5.54x, range 0.47x–9.88x", "As of Oct 14, 2026; net of fees and carry", "AngelList", "https://meridian.angellist.com/demo-day-funds", "Calibration target"],
  ["Demo Day investors backing 3+ cos per batch, TVPI", "Bottom quartile 3.3x · median 5x · top quartile 8x · top decile 15x", "2018–20 batches (Garry Tan, via secondary)", "The VC Corner", "https://www.thevccorner.com/p/yc-w26-demo-day-2026-complete-breakdown", "Calibration target"],
  ["YC startups that eventually exit", "About 40%; median exit about 4 yrs after batch", "About 250 exits (Rebel Fund, via secondary)", "The VC Corner", "https://www.thevccorner.com/p/yc-fall-2026-directory-best-startups-picks", "Write-off share"],
  ["YC time to exit by size", "Under $100M about 3 yrs · $100M–$999M about 6 yrs · $1B+ about 10 yrs", "Rebel Fund (secondary)", "The VC Corner", "https://www.thevccorner.com/p/yc-fall-2026-directory-best-startups-picks", "Years to exit"],
  ["Unicorn share of YC exits and of cash", "8% of exits, 93% of cash to seed investors", "Rebel Fund (secondary)", "The VC Corner", "https://www.thevccorner.com/p/yc-fall-2026-directory-best-startups-picks", "Unicorn buckets"],
  ["YC batch DPI path", "Every batch under 1x DPI until yr 6; 2008–13 batches about 20x by yr 10, about 2.5x without $10B+ cos", "Rebel Fund (secondary)", "The VC Corner", "https://www.thevccorner.com/p/yc-fall-2026-directory-best-startups-picks", "DPI timing, decacorn bucket"],
  ["YC default SAFE cap", "Doubled from $20M to $40M post since W23; about 10 W26 cos at $100M", "W26 Demo Day (secondary)", "AgentMarketCap", "https://agentmarketcap.ai/blog/2026/04/06/yc-w2026-ai-agent-cohort-52-percent-infrastructure-vertical-categories", "Valuation drag"],
  ["Typical AI seed pricing", "$10M at $40–45M post now typical", "March 2026", "TechCrunch", "https://techcrunch.com/2026/03/31/its-not-your-imagination-ai-seed-startups-are-commanding-higher-valuations", "Valuation drag"],
  ["YC unicorn rate by batch", "About 4% avg; 2016 batch 9%", "Batches before 2019", "Jared Heyman", "https://jaredheyman.medium.com/on-101-y-combinator-unicorns-9d14e7347eb6", "Unicorn buckets"],
  ["YC Top Companies (over $150M) rate", "About 15%", "2014–18 batches", "Jared Heyman", "https://jaredheyman.medium.com/on-101-y-combinator-unicorns-9d14e7347eb6", "Mid + unicorn shares"],
  ["Median dilution by round", "Seed 19.5% · A 18% · B 14% · C 10% · D 7.5%", "Software, 2025", "Carta", "https://carta.com/data/linkedin-dilution-by-venture-round-medians/", "Ownership kept"],
  ["Median company age at round", "Seed 1.2 · A 2.8 · B 4.9 · C 6.7 · D 7.6 yrs", "2025", "Carta", "https://carta.com/data/linkedin-startup-decade-timeline-funding-milestones/", "Years to exit"],
  ["Founding to IPO, median", "12 yrs", "2025 US IPOs", "Ritter via Equidam", "https://www.equidam.com/startup-exit-statistics/", "Decacorn years to exit"],
  ["Median disclosed US VC acquisition", "$185M (average $10B)", "Q1 2026", "PitchBook via Equidam", "https://www.equidam.com/startup-exit-statistics/", "Mid exit value"],
  ["2017 vintage median DPI", "0.37x", "Q3 2026, about yr 9", "Carta", "https://carta.com/data/vc-fund-performance-q3-2026/", "DPI chart dots"],
  ["Top-decile DPI, 2017 / 2018 vintages", "1.18x / 1.12x", "Q1 2026", "Carta", "https://carta.com/sg/en/data/newsletter-the-elusivity-of-dpi-our-q1-fund-performance-repo/", "DPI chart dots"],
  ["Typical DPI path by fund age", "Yr 3 0.05x · yr 5 0.15x · yr 7 0.45x · yr 10 0.85x", "2013–15 vintages (secondary)", "ValueAdd VC, citing CA / Carta", "https://valueaddvc.com/blog/why-dpi-is-the-only-vc-performance-metric-that-actually-matters-to-lps", "DPI chart line"],
  ["DPI by vintage, all US VC: median / upper quartile", "Age 10 (2010) 1.03x / 2.01x · age 13 (2007) 1.44x / 2.15x · age 15 (2005) 1.15x / 1.65x", "June 30, 2020; 1,529 funds", "Cambridge Associates", "https://www.cambridgeassociates.com/wp-content/uploads/2020/11/WEB-2020-Q2-USVC-Benchmark-Book.pdf", "DPI chart, years 9–15"],
  ["CA US VC Index pooled net IRR", "10-yr 17.6% · 20-yr 13.7% · 25-yr 9.8%", "June 30, 2026", "Cambridge Associates", "https://www.cambridgeassociates.com/wp-content/uploads/2026/11/WEB-2026-Q2-USVC-Benchmark-Book.pdf", "Net IRR check"],
  ["Seed indexing vs picking", "Under 10% of investors beat the seed index in 10-yr simulations", "AngelList deal data", "AngelList", "https://www.angellist.com/blog/venture-returns", "Case for a broad portfolio"],
];

/**
 * Appendix A: RVII structure. The "NAV and price" row names the latest close; the artifact's read
 * "NAV $23.21, net assets $210.4M at Sep 30, 2026; Dec 15, 2026 close $11.86, 48.9% below NAV".
 */
export function facts(latest: Close): [string, string][] {
  const d = (1 - latest.close / NAVPS) * 100;
  return [
    ["Structure", "Delaware statutory trust; diversified closed-end fund that elected BDC status; perpetual life; one share class"],
    ["IPO", "8,000,000 shares at $25.00 on Aug 12, 2026 ($200.0M gross); 1.2M-share over-allotment not exercised"],
    ["IPO costs", "4.50% sales load ($9.0M), $4.22M offering costs, $1.68M organizational costs reimbursed to Robinhood"],
    ["Day-1 NAV", "$23.23 a share (calculated): $25.53M pre-IPO net assets + $191.0M net of load − IPO costs, over 9,066,384 shares"],
    ["Base management fee", "2.00% a year of quarter-end net assets, paid quarterly; no waiver"],
    ["Other expenses and AFFE", "1.17% + 0.11% of net assets (Aug 2026 prospectus); actual expense ratio 3.34% annualized before incentive fee. The 0.11% AFFE is the money-market fund’s own cost, already inside its yield"],
    ["Incentive fee", "20% of cumulative realized gains net of realized losses and unrealized depreciation; no hurdle; paid yearly in arrears"],
    ["Deployment guidance", "Substantially all net proceeds within about 36 months of the IPO; more than half of total assets in qualifying securities within two years (424B1, Use of Proceeds)"],
    ["Portfolio at Sep 30, 2026", "SAFEs $35.45M at cost, $35.61M fair value; $16.85M of SAFEs bought Jul–Sep, $27.6M Apr–Sep (10-Q)"],
    ["Idle cash at Sep 30, 2026", "$180.2M (85.6% of net assets) in First American Government Obligations Fund X, 3.56% dividend yield; $0.90M dividend income in the quarter (10-Q)"],
    ["Leverage", "Elected 150% asset coverage (debt up to 66⅔% of assets); no borrowing planned this fiscal year"],
    ["Distributions", "Not expected on a regular quarterly basis; intends RIC status"],
    [
      "NAV and price",
      `NAV $${NAVPS.toFixed(2)}, net assets $210.4M at Sep 30, 2026; ${monthDayYear(latest.date)} close $${latest.close.toFixed(2)}, ${Math.abs(d).toFixed(1)}% ${d >= 0 ? "below" : "above"} NAV`,
    ],
    ["Liquidity", "Exchange trading only; no tender or interval program; no buybacks through Sep 30, 2026"],
  ];
}
