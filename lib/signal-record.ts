// How well each macro signal has lined up with what assets returned next. For
// every signal and asset: the rank correlation between the signal and the
// asset's return over cash in the following months (the information
// coefficient), its t-statistic allowing for overlapping windows, whether both
// halves of the sample agree, and the gap in annualized return between the
// months the signal was in its top and bottom third. Pure: no I/O.

import { addMonths, type Monthly } from "./macro-series.ts";

/** Months of return after each signal reading. */
export const RECORD_HORIZON = 3;
/** Months between a signal's month and the start of its return window, for publication. */
export const RECORD_LAG = 1;
/** |t| a relationship needs, with both halves agreeing, to count as reliable. */
export const RELIABLE_T = 2.5;

/**
 * Return over cash, percent, over `horizon` months starting `lag` months after
 * each month: level at the end of month m + lag to the end of m + lag +
 * horizon, less the cash yield (annual percent, by month) earned over the same
 * months. Keyed by the signal month m.
 */
export function forwardExcess(level: Monthly, cashYield: Monthly, { lag = RECORD_LAG, horizon = RECORD_HORIZON } = {}): Monthly {
  const out: Monthly = new Map();
  for (const m of level.keys()) {
    const start = addMonths(m, lag);
    const end = addMonths(start, horizon);
    const a = level.get(start);
    const b = level.get(end);
    if (a == null || b == null || a <= 0) continue;
    let cash = 0;
    let ok = true;
    for (let k = 0; k < horizon && ok; k++) {
      const y = cashYield.get(addMonths(start, k));
      if (y == null) ok = false;
      else cash += y / 12;
    }
    if (ok) out.set(m, (b / a - 1) * 100 - cash);
  }
  return out;
}

/** Ranks from 1, ties sharing their average rank. */
function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Spearman rank correlation. */
export function rankCorrelation(xs: number[], ys: number[]): number {
  return xs.length < 3 ? 0 : pearson(ranks(xs), ranks(ys));
}

export type CellStat = {
  n: number;
  from: string;
  to: string;
  /** Rank correlation of the signal with the next `horizon` months' return over cash. */
  ic: number;
  /** t-statistic of `ic`, counting overlapping windows as one observation per `horizon` months. */
  t: number;
  /** `ic` in the first and second half of the months. */
  halves: [number, number];
  /** Annualized return over cash after top-third signal months less after bottom-third months, percent. */
  spread: number;
  reliable: boolean;
};

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Tercile cut points of a sample: the values a third and two thirds of the way up. */
export function terciles(xs: number[]): [number, number] {
  const s = [...xs].sort((a, b) => a - b);
  return [s[Math.floor(s.length / 3)], s[Math.floor((2 * s.length) / 3)]];
}

export function scoreCell(
  signal: Monthly,
  forward: Monthly,
  { horizon = RECORD_HORIZON, from = "", to = "9999-12", minN = 60 }: { horizon?: number; from?: string; to?: string; minN?: number } = {},
): CellStat | null {
  const months = [...signal.keys()].filter((m) => m >= from && m <= to && forward.has(m)).sort();
  if (months.length < minN) return null;
  const xs = months.map((m) => signal.get(m)!);
  const ys = months.map((m) => forward.get(m)!);
  const ic = rankCorrelation(xs, ys);
  const effective = months.length / horizon;
  const t = effective > 2 && Math.abs(ic) < 1 ? (ic * Math.sqrt(effective - 2)) / Math.sqrt(1 - ic * ic) : 0;
  const half = Math.floor(months.length / 2);
  const halves: [number, number] = [rankCorrelation(xs.slice(0, half), ys.slice(0, half)), rankCorrelation(xs.slice(half), ys.slice(half))];
  const [lo, hi] = terciles(xs);
  const top = ys.filter((_, i) => xs[i] >= hi);
  const bottom = ys.filter((_, i) => xs[i] <= lo);
  const spread = top.length && bottom.length ? (mean(top) - mean(bottom)) * (12 / horizon) : 0;
  const consistent = Math.sign(halves[0]) === Math.sign(ic) && Math.sign(halves[1]) === Math.sign(ic);
  return {
    n: months.length,
    from: months[0],
    to: months[months.length - 1],
    ic,
    t,
    halves,
    spread,
    reliable: consistent && Math.abs(t) >= RELIABLE_T,
  };
}

export type RecordSignal = { id: string; label: string; /** Row label within its group. */ short?: string; group: string; series: Monthly; format: (v: number) => string };
export type RecordAsset = { id: string; label: string; forward: Monthly };

export type Standing = {
  date: string;
  value: number;
  /** Which third of its history the latest reading sits in. */
  tercile: "top" | "middle" | "bottom";
  /** Annualized return over cash after past months in the same third, and after all months, percent. */
  after: number;
  overall: number;
};

/**
 * Where a signal's latest reading sits among the months behind `cell`, and the
 * annualized return over cash after past readings in the same third.
 */
export function standing(signal: Monthly, forward: Monthly, cell: CellStat, horizon = RECORD_HORIZON): Standing | null {
  const date = [...signal.keys()].sort().pop();
  if (!date) return null;
  const value = signal.get(date)!;
  const months = [...signal.keys()].filter((m) => m >= cell.from && m <= cell.to && forward.has(m));
  if (!months.length) return null;
  const [lo, hi] = terciles(months.map((m) => signal.get(m)!));
  const third = (x: number) => (x >= hi ? "top" : x <= lo ? "bottom" : "middle");
  const tercile = third(value);
  const same = months.filter((m) => third(signal.get(m)!) === tercile);
  const annual = (ms: string[]) => mean(ms.map((m) => forward.get(m)!)) * (12 / horizon);
  return { date, value, tercile, after: same.length ? annual(same) : NaN, overall: annual(months) };
}

export type SignalNow = Standing & { signal: string; asset: string; cell: CellStat; display: string };

export type RecordView = {
  horizon: number;
  lag: number;
  assets: { id: string; label: string }[];
  rows: { id: string; label: string; short: string; group: string; cells: (CellStat | null)[] }[];
  /** Reliable relationships and where each signal stands now, strongest first. */
  now: SignalNow[];
  tested: number;
};

export function buildRecord(signals: RecordSignal[], assets: RecordAsset[], { horizon = RECORD_HORIZON, from = "1990-01" } = {}): RecordView {
  const rows = signals.map((sig) => ({
    id: sig.id,
    label: sig.label,
    short: sig.short ?? sig.label,
    group: sig.group,
    cells: assets.map((a) => scoreCell(sig.series, a.forward, { horizon, from })),
  }));
  const now: SignalNow[] = [];
  signals.forEach((sig, i) => {
    assets.forEach((a, j) => {
      const cell = rows[i].cells[j];
      if (!cell?.reliable) return;
      const at = standing(sig.series, a.forward, cell, horizon);
      if (at) now.push({ ...at, signal: sig.id, asset: a.id, cell, display: sig.format(at.value) });
    });
  });
  now.sort((a, b) => Math.abs(b.cell.t) - Math.abs(a.cell.t));
  return {
    horizon,
    lag: RECORD_LAG,
    assets: assets.map((a) => ({ id: a.id, label: a.label })),
    rows,
    now,
    tested: rows.reduce((n, r) => n + r.cells.filter(Boolean).length, 0),
  };
}
