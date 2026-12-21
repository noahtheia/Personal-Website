// Regime-level signals. A regime is a state of the economy or of market
// pricing defined by more than one reading: where the growth and inflation
// indexes sit against trend, what markets price for each, and where the rate
// path markets price sits against a policy rule. Each family of regimes is
// tested against what assets returned next, and each regime's latest state is
// checked for signals that have held up. Pure: no I/O.

import { REGIMES, regimeOf } from "./macro-regime.ts";
import { addMonths, type Monthly } from "./macro-series.ts";
import { fitOLS, type Fit } from "./regression.ts";

/** Months of return after each regime reading. */
export const REGIME_HORIZONS = [3, 12] as const;
/** |t| a regime and asset need, with both halves of the sample agreeing, to pass. */
export const PASS_T = 2.5;
/** Fewest months in a state for it to be tested. */
export const MIN_STATE_MONTHS = 24;
/** Readings closer than this to a state's boundary (σ, or pp for the rate path) make the state borderline. */
export const NEAR_LINE = 0.25;
/** Two-sided normal tail beyond 2.5: the share of tests that would pass on t alone by chance. */
export const CHANCE = 0.0124;
/** First month tested, when the asset histories are full. */
export const FIRST_MONTH = "1990-01";

export type RegimeInputs = {
  /** Growth and inflation indexes, σ from trend. */
  growth: Monthly;
  inflation: Monthly;
  /** Growth and inflation as markets price them, σ from each reading's own trend. */
  marketGrowth: Monthly;
  marketInflation: Monthly;
  /** The rate path markets price less the one the rule calls for, pp. */
  policyGap: Monthly;
};

export type Reading = { label: string; value: number; unit: "σ" | "pp" };
export type StateAt = { key: string; margin: number; readings: Reading[] };
export type StateDef = { key: string; label: string };
export type FamilyId = "economy" | "policy" | "markets" | "growth" | "inflation";

export type Family = {
  id: FamilyId;
  title: string;
  /** What the family's states split on. */
  blurb: string;
  states: StateDef[];
  /** The state a month is in, or null when a reading is missing. */
  at: (month: string) => StateAt | null;
};

const QUADRANTS: StateDef[] = Object.values(REGIMES).map((r) => ({ key: r.key, label: r.label }));

function memo(fn: (m: string) => StateAt | null): (m: string) => StateAt | null {
  const cache = new Map<string, StateAt | null>();
  return (m) => {
    if (!cache.has(m)) cache.set(m, fn(m));
    return cache.get(m)!;
  };
}

/** Four states from two readings, each on one side of zero (zero counts as above). */
function sides(a: Reading, b: Reading, keys: [string, string, string, string]): StateAt {
  const key = a.value >= 0 ? (b.value >= 0 ? keys[0] : keys[1]) : b.value >= 0 ? keys[2] : keys[3];
  return { key, margin: Math.min(Math.abs(a.value), Math.abs(b.value)), readings: [a, b] };
}

/** The five families of regimes the record tests, in display order. */
export function regimeFamilies(x: RegimeInputs): Family[] {
  const growth = (m: string): Reading | null => (x.growth.has(m) ? { label: "Growth index", value: x.growth.get(m)!, unit: "σ" } : null);
  const inflation = (m: string): Reading | null => (x.inflation.has(m) ? { label: "Inflation index", value: x.inflation.get(m)!, unit: "σ" } : null);
  const mGrowth = (m: string): Reading | null =>
    x.marketGrowth.has(m) ? { label: "Growth priced by markets", value: x.marketGrowth.get(m)!, unit: "σ" } : null;
  const mInflation = (m: string): Reading | null =>
    x.marketInflation.has(m) ? { label: "Inflation priced by markets", value: x.marketInflation.get(m)!, unit: "σ" } : null;
  const gap = (m: string): Reading | null => (x.policyGap.has(m) ? { label: "Rate path priced less the rule's", value: x.policyGap.get(m)!, unit: "pp" } : null);
  const quadrant = (a: Reading, b: Reading): StateAt => ({
    key: regimeOf(a.value, b.value).key,
    margin: Math.min(Math.abs(a.value), Math.abs(b.value)),
    readings: [a, b],
  });
  return [
    {
      id: "economy",
      title: "The economy",
      blurb: "The growth and inflation indexes, each above or below trend",
      states: QUADRANTS,
      at: memo((m) => {
        const g = growth(m);
        const i = inflation(m);
        return g && i ? quadrant(g, i) : null;
      }),
    },
    {
      id: "policy",
      title: "The economy and the rate path",
      blurb: "The same four states, split by whether markets price rates above or below a Taylor rule",
      states: QUADRANTS.flatMap((q) => [
        { key: `${q.key}:below`, label: `${q.label}, rates priced below the rule` },
        { key: `${q.key}:above`, label: `${q.label}, rates priced above the rule` },
      ]),
      at: memo((m) => {
        const g = growth(m);
        const i = inflation(m);
        const p = gap(m);
        if (!g || !i || !p) return null;
        const q = quadrant(g, i);
        return { key: `${q.key}:${p.value >= 0 ? "above" : "below"}`, margin: Math.min(q.margin, Math.abs(p.value)), readings: [g, i, p] };
      }),
    },
    {
      id: "markets",
      title: "What markets price",
      blurb: "Growth and inflation as stocks, credit, breakevens and commodities price them, each above or below trend",
      states: QUADRANTS,
      at: memo((m) => {
        const g = mGrowth(m);
        const i = mInflation(m);
        return g && i ? quadrant(g, i) : null;
      }),
    },
    {
      id: "growth",
      title: "Growth: data and markets",
      blurb: "The growth index against trend, and whether markets price growth above or below theirs",
      states: [
        { key: "up:up", label: "Data above trend, markets agree" },
        { key: "up:down", label: "Data above trend, markets price weaker" },
        { key: "down:up", label: "Data below trend, markets price stronger" },
        { key: "down:down", label: "Data below trend, markets agree" },
      ],
      at: memo((m) => {
        const d = growth(m);
        const k = mGrowth(m);
        return d && k ? sides(d, k, ["up:up", "up:down", "down:up", "down:down"]) : null;
      }),
    },
    {
      id: "inflation",
      title: "Inflation: data and markets",
      blurb: "The inflation index against trend, and whether markets price inflation above or below theirs",
      states: [
        { key: "up:up", label: "Data above trend, markets agree" },
        { key: "up:down", label: "Data above trend, markets price cooler" },
        { key: "down:up", label: "Data below trend, markets price hotter" },
        { key: "down:down", label: "Data below trend, markets agree" },
      ],
      at: memo((m) => {
        const d = inflation(m);
        const k = mInflation(m);
        return d && k ? sides(d, k, ["up:up", "up:down", "down:up", "down:down"]) : null;
      }),
    },
  ];
}

export type StateStat = {
  /** Months in the state, and all months tested. */
  inState: number;
  months: number;
  /** Annualized return over cash after months in the state, and after every month tested, percent. */
  after: number;
  average: number;
  /** after − average, percentage points a year. */
  edge: number;
  /** t-statistic of in-state less other months, Newey-West. */
  t: number;
  /** In-state less other months, annualized, in the first and second half of the months tested. */
  halves: [number | null, number | null];
  passes: boolean;
};

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * How an asset did after months in `key` against every month the family has a
 * state for, over `horizon` months. The Newey-West bandwidth covers both the
 * overlapping return windows and the months a state lasts: twice the horizon,
 * at least a year.
 */
export function stateStat(
  at: (m: string) => StateAt | null,
  key: string,
  forward: Monthly,
  horizon: number,
  from = FIRST_MONTH,
): StateStat | null {
  const months = [...forward.keys()].filter((m) => m >= from && at(m) != null).sort();
  if (months.length < 60) return null;
  const inside = months.map((m) => at(m)!.key === key);
  const inState = inside.filter(Boolean).length;
  if (inState < MIN_STATE_MONTHS || inState === months.length) return null;
  const y = months.map((m) => forward.get(m)!);
  const fit = fitOLS(
    months.map((_, i) => [1, inside[i] ? 1 : 0]),
    y,
    Math.max(2 * horizon, 12),
  );
  if (!fit) return null;
  const scale = 12 / horizon;
  const after = mean(y.filter((_, i) => inside[i])) * scale;
  const average = mean(y) * scale;
  const split = (lo: number, hi: number): number | null => {
    const ins: number[] = [];
    const outs: number[] = [];
    for (let i = lo; i < hi; i++) (inside[i] ? ins : outs).push(y[i]);
    return ins.length >= 6 && outs.length >= 6 ? (mean(ins) - mean(outs)) * scale : null;
  };
  const half = Math.floor(months.length / 2);
  const halves: [number | null, number | null] = [split(0, half), split(half, months.length)];
  const t = fit.t[1];
  const passes = Math.abs(t) >= PASS_T && halves.every((h) => h != null && Math.sign(h) === Math.sign(t));
  return { inState, months: months.length, after, average, edge: after - average, t, halves, passes };
}

export type RegimeAsset = { id: string; label: string; short: string; forward: Record<number, Monthly> };

export type FamilyRecord = {
  id: FamilyId;
  title: string;
  blurb: string;
  /** First month the family has a state for, from 1990. */
  from: string;
  /** The latest month with every reading, and its state. */
  current: (StateAt & { date: string }) | null;
  rows: { key: string; label: string; months: number; cells: Record<number, (StateStat | null)[]> }[];
};

export type RegimeRecord = {
  horizons: number[];
  assets: { id: string; label: string; short: string }[];
  families: FamilyRecord[];
  tested: number;
  passed: number;
};

/** The latest month on or before `latest`, up to `back` months earlier, that the family has a state for. */
function currentOf(family: Family, latest: string, back = 6): (StateAt & { date: string }) | null {
  for (let k = 0; k <= back; k++) {
    const m = addMonths(latest, -k);
    const s = family.at(m);
    if (s) return { ...s, date: m };
  }
  return null;
}

/** Every family's states tested against every asset at each horizon. `latest` is the newest month to look for a current state. */
export function buildRegimeRecord(families: Family[], assets: RegimeAsset[], latest: string, horizons: readonly number[] = REGIME_HORIZONS): RegimeRecord {
  let tested = 0;
  let passed = 0;
  const out: FamilyRecord[] = families.map((f) => {
    let from = "";
    const counts = new Map<string, number>();
    for (let m = FIRST_MONTH; m <= latest; m = addMonths(m, 1)) {
      const s = f.at(m);
      if (!s) continue;
      if (!from) from = m;
      counts.set(s.key, (counts.get(s.key) ?? 0) + 1);
    }
    const rows = f.states.map((state) => {
      const cells: Record<number, (StateStat | null)[]> = {};
      for (const h of horizons) {
        cells[h] = assets.map((a) => {
          const stat = a.forward[h] ? stateStat(f.at, state.key, a.forward[h], h) : null;
          if (stat) {
            tested += 1;
            if (stat.passes) passed += 1;
          }
          return stat;
        });
      }
      return { key: state.key, label: state.label, months: counts.get(state.key) ?? 0, cells };
    });
    return { id: f.id, title: f.title, blurb: f.blurb, from, current: currentOf(f, latest), rows };
  });
  return { horizons: [...horizons], assets: assets.map(({ id, label, short }) => ({ id, label, short })), families: out, tested, passed };
}

export type FlagHit = { asset: string; label: string; short: string; stats: Record<number, StateStat | null> };

export type RegimeFlag = {
  family: FamilyId;
  familyTitle: string;
  state: StateDef;
  current: StateAt & { date: string };
  /** Assets that pass at one horizon or more, with both horizons' figures. */
  hits: FlagHit[];
  /** Largest |t| among the passing cells. */
  strength: number;
  /** Readings within NEAR_LINE of the boundary: the state could flip on a small move. */
  borderline: Reading[];
  /** Fewest months behind a passing cell. */
  thinnest: number;
};

/** One flag per family whose current state has an asset that passes, firm states first, then strongest first. */
export function regimeFlags(record: RegimeRecord): RegimeFlag[] {
  const flags: RegimeFlag[] = [];
  for (const f of record.families) {
    if (!f.current) continue;
    const row = f.rows.find((r) => r.key === f.current!.key);
    if (!row) continue;
    const hits: FlagHit[] = [];
    let strength = 0;
    let thinnest = Infinity;
    record.assets.forEach((a, j) => {
      const stats = Object.fromEntries(record.horizons.map((h) => [h, row.cells[h]?.[j] ?? null])) as Record<number, StateStat | null>;
      const passing = Object.values(stats).filter((s): s is StateStat => !!s?.passes);
      if (!passing.length) return;
      for (const s of passing) {
        strength = Math.max(strength, Math.abs(s.t));
        thinnest = Math.min(thinnest, s.inState);
      }
      hits.push({ asset: a.id, label: a.label, short: a.short, stats });
    });
    if (!hits.length) continue;
    hits.sort((a, b) => maxT(b) - maxT(a));
    flags.push({
      family: f.id,
      familyTitle: f.title,
      state: { key: row.key, label: row.label },
      current: f.current,
      hits,
      strength,
      borderline: f.current.readings.filter((r) => Math.abs(r.value) < NEAR_LINE),
      thinnest,
    });
  }
  return flags.sort((a, b) => Number(a.borderline.length > 0) - Number(b.borderline.length > 0) || b.strength - a.strength);
}

function maxT(h: FlagHit): number {
  return Math.max(0, ...Object.values(h.stats).map((s) => (s?.passes ? Math.abs(s.t) : 0)));
}

export type FlagConflict = { asset: string; label: string; better: string[]; worse: string[] };

/** Assets that one flag says did better and another says did worse, by the passing cells. */
export function flagConflicts(flags: RegimeFlag[]): FlagConflict[] {
  const by = new Map<string, FlagConflict>();
  for (const f of flags) {
    for (const h of f.hits) {
      const c = by.get(h.asset) ?? { asset: h.asset, label: h.label, better: [], worse: [] };
      for (const s of Object.values(h.stats)) {
        if (!s?.passes) continue;
        const list = s.edge > 0 ? c.better : c.worse;
        if (!list.includes(f.familyTitle)) list.push(f.familyTitle);
      }
      by.set(h.asset, c);
    }
  }
  return [...by.values()].filter((c) => c.better.length && c.worse.length);
}

// --- what markets price for the data ------------------------------------------------------

export type LeadFit = {
  n: number;
  from: string;
  /** R² from the data's own regressors alone, and with the market reading added. */
  r2Base: number;
  r2With: number;
  /** Coefficient on the market reading, and its Newey-West t. */
  beta: number;
  t: number;
  /** The month of the latest market reading, and the predictions for it without and with that reading. */
  date: string;
  base: number;
  implied: number;
};

/** The latest value on or before `date`, up to three months back. */
export function valueAt(x: Monthly, date: string): number | null {
  for (let k = 0; k <= 3; k++) {
    const v = x.get(addMonths(date, -k));
    if (v != null) return v;
  }
  return null;
}

/**
 * How much a market reading adds to predicting `outcome` (keyed by the month
 * the prediction is made in) beyond the data's own `base` regressors, and what
 * the latest market reading implies. `lag` is the Newey-West bandwidth.
 */
export function leadFit(outcome: Monthly, base: Monthly[], market: Monthly, { from = FIRST_MONTH, lag = 6 }: { from?: string; lag?: number } = {}): LeadFit | null {
  const months = [...market.keys()].filter((m) => m >= from && outcome.has(m) && base.every((b) => b.has(m))).sort();
  if (months.length < 60) return null;
  const y = months.map((m) => outcome.get(m)!);
  const X0 = months.map((m) => [1, ...base.map((b) => b.get(m)!)]);
  const X1 = months.map((m, i) => [...X0[i], market.get(m)!]);
  const f0 = fitOLS(X0, y, lag);
  const f1 = fitOLS(X1, y, lag);
  if (!f0 || !f1) return null;
  const date = [...market.keys()].sort().pop()!;
  const now = base.map((b) => valueAt(b, date));
  if (now.some((v) => v == null)) return null;
  const x0 = [1, ...(now as number[])];
  const dot = (x: number[], f: Fit) => x.reduce((acc, v, i) => acc + v * f.beta[i], 0);
  return {
    n: months.length,
    from: months[0],
    r2Base: f0.r2,
    r2With: f1.r2,
    beta: f1.beta[f1.beta.length - 1],
    t: f1.t[f1.t.length - 1],
    date,
    base: dot(x0, f0),
    implied: dot([...x0, market.get(date)!], f1),
  };
}

/** `x` h months after each month, keyed by the month. */
export function ahead(x: Monthly, h: number): Monthly {
  const out: Monthly = new Map();
  for (const m of x.keys()) {
    const v = x.get(addMonths(m, h));
    if (v != null) out.set(m, v);
  }
  return out;
}

/** The change in `x` over the h months after each month, keyed by the month. */
export function changeAhead(x: Monthly, h: number): Monthly {
  const out: Monthly = new Map();
  for (const [m, v] of x) {
    const later = x.get(addMonths(m, h));
    if (later != null) out.set(m, later - v);
  }
  return out;
}

export type Convergence = { months: number; toward: number };

/**
 * Months the market side sat at least `threshold` from the data, and the share
 * of them in which the data then moved toward the market side over `horizon`
 * months.
 */
export function convergence(data: Monthly, market: Monthly, horizon: number, { threshold = 0.5, from = FIRST_MONTH } = {}): Convergence | null {
  let months = 0;
  let toward = 0;
  for (const [m, k] of market) {
    if (m < from) continue;
    const d = data.get(m);
    const later = data.get(addMonths(m, horizon));
    if (d == null || later == null || Math.abs(k - d) < threshold) continue;
    months += 1;
    if (Math.sign(later - d) === Math.sign(k - d)) toward += 1;
  }
  return months >= 24 ? { months, toward: toward / months } : null;
}
