// Global liquidity aggregates: central bank balance sheets in US dollars, G4
// broad money in US dollars, and the Fed's net liquidity. Pure: no I/O.

import { addMonths, toMonthly, type Monthly, type SeriesSnapshot, type StoredSeries } from "./macro-series.ts";

export type CbGroup = { key: string; label: string; areas: string[] };

export const CB_GROUPS: CbGroup[] = [
  { key: "fed", label: "Federal Reserve", areas: ["US"] },
  { key: "ecb", label: "Eurosystem", areas: ["XM"] },
  { key: "pboc", label: "People's Bank of China", areas: ["CN"] },
  { key: "boj", label: "Bank of Japan", areas: ["JP"] },
  { key: "boe", label: "Bank of England", areas: ["GB"] },
  { key: "snb", label: "Swiss National Bank", areas: ["CH"] },
];

/** Central banks that must all have reported for a month to count as complete. */
export const CB_CORE = ["US", "XM", "JP", "CN"];

/** Months a lagging reporter's last balance sheet stands in for. */
export const CB_CARRY = 3;

export type CentralBankView = {
  /** Last month the Fed, Eurosystem, BoJ and PBoC have all reported. */
  end: string;
  groups: { key: string; label: string; points: [string, number][] }[];
  total: [string, number][];
  /** Year-over-year percent change of the total, over the reporters present in both months. */
  yoy: [string, number][];
  reporters: number;
  carried: string[];
};

function seriesFor(snapshot: SeriesSnapshot, id: string): Monthly {
  const s = snapshot.series[id];
  return s ? toMonthly(s) : new Map();
}

/** Value at `month`, or the last print up to `carry` months earlier; and whether it was carried. */
function valueAt(series: Monthly, month: string, carry: number): { value: number; carried: boolean } | null {
  for (let k = 0; k <= carry; k++) {
    const v = series.get(addMonths(month, -k));
    if (v != null) return { value: v, carried: k > 0 };
  }
  return null;
}

export function buildCentralBankView(snapshot: SeriesSnapshot, areas: string[], start = "2007-01"): CentralBankView | null {
  const byArea = new Map(areas.map((a) => [a, seriesFor(snapshot, `cb_usd.${a}`)]).filter(([, s]) => (s as Monthly).size) as [string, Monthly][]);
  if (!CB_CORE.every((a) => byArea.get(a)?.size)) return null;
  let end = "";
  for (const month of byArea.get("US")!.keys()) {
    if (month > end && CB_CORE.every((a) => byArea.get(a)!.has(month))) end = month;
  }
  if (!end) return null;
  const named = new Set(CB_GROUPS.flatMap((g) => g.areas));
  const groups = [...CB_GROUPS, { key: "other", label: "Other central banks", areas: [...byArea.keys()].filter((a) => !named.has(a)) }];
  const groupPoints = groups.map((g) => ({ key: g.key, label: g.label, points: [] as [string, number][] }));
  const total: [string, number][] = [];
  const totalMap: Monthly = new Map();
  for (let month = addMonths(start, -12); month <= end; month = addMonths(month, 1)) {
    let sum = 0;
    groups.forEach((g, i) => {
      let part = 0;
      for (const a of g.areas) part += valueAt(byArea.get(a) ?? new Map(), month, month === end ? CB_CARRY : 0)?.value ?? 0;
      if (month >= start) groupPoints[i].points.push([month, round(part / 1000, 4)]);
      sum += part;
    });
    totalMap.set(month, sum);
    if (month >= start) total.push([month, round(sum / 1000, 4)]);
  }
  // Year-over-year on a like-for-like panel: a reporter counts only if it has both months.
  const yoy: [string, number][] = [];
  for (let month = start; month <= end; month = addMonths(month, 1)) {
    let now = 0;
    let then = 0;
    for (const series of byArea.values()) {
      const a = valueAt(series, month, month === end ? CB_CARRY : 0);
      const b = series.get(addMonths(month, -12));
      if (!a || b == null) continue;
      now += a.value;
      then += b;
    }
    if (then > 0) yoy.push([month, round((now / then - 1) * 100, 2)]);
  }
  const carried = [...byArea.entries()].filter(([, s]) => !s.has(end) && valueAt(s, end, CB_CARRY)).map(([a]) => a);
  return { end, groups: groupPoints, total, yoy, reporters: byArea.size, carried };
}

export type MoneyView = {
  end: string;
  /** Broad money of each economy in US$ trillions at each month's exchange rate. */
  economies: { key: string; label: string; points: [string, number][] }[];
  totalUsd: [string, number][];
  /** Year-over-year growth of the US$ total. */
  yoyUsd: [string, number][];
  /** Year-over-year growth at fixed (latest) exchange rates: money creation without currency moves. */
  yoyConstant: [string, number][];
  latestUsd: number;
};

export const G4_ECONOMIES = [
  { key: "us", label: "United States (M2)", id: "m2_us", fx: null },
  { key: "ea", label: "Euro area (M2)", id: "m2_ea", fx: "eur" },
  { key: "jp", label: "Japan (M2)", id: "m2_jp", fx: "jpy" },
  { key: "uk", label: "United Kingdom (M4)", id: "m4_uk", fx: "gbp" },
] as const;

/** US dollars per unit of local currency, from the ECB's euro reference rates. */
function usdPer(snapshot: SeriesSnapshot, fx: "eur" | "jpy" | "gbp"): Monthly {
  const usd = seriesFor(snapshot, "fx_usd");
  if (fx === "eur") return usd;
  const other = seriesFor(snapshot, fx === "jpy" ? "fx_jpy" : "fx_gbp");
  const out: Monthly = new Map();
  for (const [m, perEur] of usd) {
    const local = other.get(m);
    if (local) out.set(m, perEur / local);
  }
  return out;
}

export function buildMoneyView(snapshot: SeriesSnapshot, start = "2007-01"): MoneyView | null {
  const local = G4_ECONOMIES.map((e) => ({ ...e, series: seriesFor(snapshot, e.id), rate: e.fx ? usdPer(snapshot, e.fx) : null }));
  if (local.some((e) => !e.series.size)) return null;
  const usdAt = (e: (typeof local)[number], m: string, fixed?: number) => {
    const v = e.series.get(m);
    if (v == null) return null;
    if (!e.rate) return v;
    const r = fixed ?? e.rate.get(m);
    return r == null ? null : v * r;
  };
  let end = "";
  for (const m of local[0].series.keys()) {
    if (m > end && local.every((e) => usdAt(e, m) != null)) end = m;
  }
  if (!end) return null;
  const fixedRate = local.map((e) => (e.rate ? e.rate.get(end) ?? undefined : undefined));
  const economies = local.map((e) => ({ key: e.key, label: e.label, points: [] as [string, number][] }));
  const totalUsd: [string, number][] = [];
  const totalMap: Monthly = new Map();
  const constMap: Monthly = new Map();
  for (let m = addMonths(start, -12); m <= end; m = addMonths(m, 1)) {
    const vals = local.map((e) => usdAt(e, m));
    const fixed = local.map((e, i) => usdAt(e, m, fixedRate[i]));
    if (vals.some((v) => v == null) || fixed.some((v) => v == null)) continue;
    const sum = vals.reduce((a, b) => a! + b!, 0)!;
    totalMap.set(m, sum);
    constMap.set(m, fixed.reduce((a, b) => a! + b!, 0)!);
    if (m >= start) {
      vals.forEach((v, i) => economies[i].points.push([m, round(v! / 1000, 4)]));
      totalUsd.push([m, round(sum / 1000, 4)]);
    }
  }
  const growth = (map: Monthly) => {
    const out: [string, number][] = [];
    for (const [m, v] of map) {
      const prev = map.get(addMonths(m, -12));
      if (m >= start && prev) out.push([m, round((v / prev - 1) * 100, 2)]);
    }
    return out;
  };
  return {
    end,
    economies,
    totalUsd,
    yoyUsd: growth(totalMap),
    yoyConstant: growth(constMap),
    latestUsd: round((totalMap.get(end) ?? 0) / 1000, 2),
  };
}

export type NetLiquidityView = {
  /** Weekly, US$ trillions. */
  assets: [string, number][];
  tga: [string, number][];
  rrp: [string, number][];
  net: [string, number][];
  latest: { date: string; assets: number; tga: number; rrp: number; net: number } | null;
};

/** Fed total assets less the Treasury's cash at the Fed (TGA) and reverse repos, weekly. */
export function buildNetLiquidity(snapshot: SeriesSnapshot, start = "2007-01-01"): NetLiquidityView | null {
  const get = (id: string) => new Map((snapshot.series[id] as StoredSeries | undefined)?.points ?? []);
  const assets = get("fed_assets");
  const tga = get("fed_tga");
  const rrp = get("fed_rrp");
  if (!assets.size || !tga.size || !rrp.size) return null;
  const out: NetLiquidityView = { assets: [], tga: [], rrp: [], net: [], latest: null };
  for (const [date, a] of [...assets.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (date < start) continue;
    const t = tga.get(date);
    const r = rrp.get(date);
    if (t == null || r == null) continue;
    const net = a - t - r;
    out.assets.push([date, round(a / 1000, 4)]);
    out.tga.push([date, round(t / 1000, 4)]);
    out.rrp.push([date, round(r / 1000, 4)]);
    out.net.push([date, round(net / 1000, 4)]);
    out.latest = { date, assets: a, tga: t, rrp: r, net };
  }
  return out.net.length ? out : null;
}

/** Monthly average of the weekly net liquidity, US$ billions. */
export function netLiquidityMonthly(view: NetLiquidityView): Monthly {
  return toMonthly({ freq: "W", points: view.net.map(([d, v]) => [d, v * 1000]) });
}

/** Monthly totals as a Monthly map from [month, value] pairs. */
export function asMonthly(points: [string, number][]): Monthly {
  return new Map(points);
}

function round(v: number, digits: number): number {
  return Number(v.toFixed(digits));
}
