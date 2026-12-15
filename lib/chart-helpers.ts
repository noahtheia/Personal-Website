// Shared SVG-chart math: nice axis bounds, tick generation, path building,
// stacking, value formatting, and CAGR helpers. Plain TS — no React, no deps —
// in keeping with the site's hand-rolled-SVG charting style.
//
// TODO: the Farmland* chart components each redefine their own copies of
// niceFloor/niceCeil/makeYTicks/makeXTicks/pathFromPoints. Migrating them onto
// this module is a worthwhile but separate cleanup; for now this is used only by
// components/charts/*.

// ---------------------------------------------------------------------------
// Axis bounds
// ---------------------------------------------------------------------------

export function niceFloor(v: number): number {
  if (v === 0) return 0;
  if (v < 0) return -niceCeil(-v);
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.floor(v / mag) * mag;
}

export function niceCeil(v: number): number {
  if (v <= 0) return v === 0 ? 0 : -niceFloor(-v);
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / mag) * mag;
}

/**
 * Pad [lo, hi] outward to round-ish bounds suitable for an axis.
 * `padFrac` adds a fraction of the range to each side before rounding;
 * if lo === hi the bounds are spread symmetrically.
 */
export function niceBounds(
  lo: number,
  hi: number,
  { padFrac = 0, includeZero = false }: { padFrac?: number; includeZero?: boolean } = {},
): { lo: number; hi: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1 };
  if (includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  } else if (padFrac > 0) {
    const pad = (hi - lo) * padFrac;
    lo -= pad;
    hi += pad;
  }
  return { lo: niceFloor(lo), hi: niceCeil(hi) };
}

/** A round step (1, 2, 2.5 or 5 × 10^k) that splits `range` into about `target` intervals. */
export function niceStep(range: number, target: number): number {
  const raw = Math.max(range, 1e-6) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}

/**
 * An axis on round steps: [lo, hi] widened outward to whole steps, a tick at
 * every step (so zero gets a gridline whenever it is in range), and the
 * decimals a tick label needs.
 */
export function stepAxis(
  lo: number,
  hi: number,
  target = 5,
): { lo: number; hi: number; step: number; ticks: number[]; digits: number } {
  const step = niceStep(hi - lo, target);
  const bottom = Math.floor(lo / step + 1e-9) * step;
  const top = Math.ceil(hi / step - 1e-9) * step;
  const digits = (String(Number(step.toPrecision(3))).split(".")[1] ?? "").length;
  const ticks: number[] = [];
  for (let k = 0; bottom + k * step <= top + step / 2; k++) {
    ticks.push(Number((bottom + k * step).toFixed(digits)) || 0);
  }
  return { lo: ticks[0], hi: ticks[ticks.length - 1], step, ticks, digits };
}

// ---------------------------------------------------------------------------
// Scales
// ---------------------------------------------------------------------------

export type Scale = (v: number) => number;

export function scaleLinear({
  domain,
  range,
}: {
  domain: [number, number];
  range: [number, number];
}): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (v: number) => r0 + ((v - d0) / span) * (r1 - r0);
}

// ---------------------------------------------------------------------------
// Ticks
// ---------------------------------------------------------------------------

export type YTick = { value: number; y: number };

/** Evenly spaced y ticks across [lo, hi], mapped to pixel y via the scale. */
export function makeYTicks(lo: number, hi: number, n: number, yScale: Scale): YTick[] {
  const ticks: YTick[] = [];
  const step = (hi - lo) / n;
  for (let i = 0; i <= n; i++) {
    const value = lo + step * i;
    ticks.push({ value, y: yScale(value) });
  }
  return ticks;
}

export type XTick = { x: number; label: string; anchor: "start" | "middle" | "end" };

/**
 * Year-labeled x ticks. `years` is the sorted list of years present in the
 * series; we sample `n` evenly across the value range and label with the
 * nearest actual year, anchoring the first/last tick inward.
 */
export function makeXTicksByYear(years: number[], n: number, xScale: Scale): XTick[] {
  if (years.length === 0) return [];
  const lo = years[0];
  const hi = years[years.length - 1];
  const ticks: XTick[] = [];
  const count = Math.max(2, n);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const target = lo + t * (hi - lo);
    const nearest = years.reduce((best, y) =>
      Math.abs(y - target) < Math.abs(best - target) ? y : best,
    );
    const anchor: XTick["anchor"] = i === 0 ? "start" : i === count - 1 ? "end" : "middle";
    ticks.push({ x: xScale(nearest), label: String(Math.round(nearest)), anchor });
  }
  return ticks;
}

// ---------------------------------------------------------------------------
// Paths / stacking
// ---------------------------------------------------------------------------

export type XY = { x: number; y: number };

/** Build an SVG path string ("M.. L..") from already-scaled pixel points. */
export function pathFromPoints(points: XY[]): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}

/** Closed area path between a top edge (forward) and a bottom edge (reversed). */
export function areaPath(top: XY[], bottom: XY[]): string {
  if (top.length === 0) return "";
  const fwd = top.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  const back = [...bottom]
    .reverse()
    .map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  return `${fwd.join(" ")} ${back.join(" ")} Z`;
}

/**
 * Turn keyed series into cumulative bands for a stacked area chart.
 * Input: rows aligned on x, each carrying a value per key. Output: for each
 * key, the running [base, top] value at every x (in data units, not pixels).
 */
export function stackSeries<K extends string>(
  rows: { x: number; values: Record<K, number> }[],
  keys: K[],
): { key: K; band: { x: number; base: number; top: number }[] }[] {
  return keys.map((key, ki) => ({
    key,
    band: rows.map((row) => {
      let base = 0;
      for (let i = 0; i < ki; i++) base += row.values[keys[i]] ?? 0;
      const top = base + (row.values[key] ?? 0);
      return { x: row.x, base, top };
    }),
  }));
}

export function stackedTotals<K extends string>(
  rows: { x: number; values: Record<K, number> }[],
  keys: K[],
): { x: number; total: number }[] {
  return rows.map((row) => ({
    x: row.x,
    total: keys.reduce((s, k) => s + (row.values[k] ?? 0), 0),
  }));
}

// ---------------------------------------------------------------------------
// CAGR
// ---------------------------------------------------------------------------

/** Compound annual growth rate from `start` to `end` over `years` years. */
export function cagr(start: number, end: number, years: number): number {
  if (!(start > 0) || !(end > 0) || !(years > 0)) return NaN;
  return Math.pow(end / start, 1 / years) - 1;
}

/** CAGR between two indices of a year/value series. */
export function cagrOverSeries(
  points: { year: number; value: number }[],
  fromIdx: number,
  toIdx: number,
): number {
  const a = points[fromIdx];
  const b = points[toIdx];
  if (!a || !b) return NaN;
  return cagr(a.value, b.value, b.year - a.year);
}

export type DecadeCagr = { decadeStartYear: number; fromYear: number; toYear: number; cagr: number };

/**
 * Per-decade CAGR. For each calendar decade (1700s, 1710s, …) that the series
 * spans, computes the growth rate from the observation at-or-before the decade
 * start to the observation at-or-before the decade end. Works for both annual
 * data and sparse/decadal benchmark series (e.g. HYDE's 1700, 1710, …). The
 * last decade may be partial (ends at the latest available year).
 */
export function perDecadeCagr(points: { year: number; value: number }[]): DecadeCagr[] {
  if (points.length < 2) return [];
  const sorted = [...points].sort((a, b) => a.year - b.year);
  const first = sorted[0].year;
  const last = sorted[sorted.length - 1].year;
  // Latest observation with year <= y (or undefined if none).
  function at(y: number): { year: number; value: number } | undefined {
    let best: { year: number; value: number } | undefined;
    for (const p of sorted) {
      if (p.year <= y) best = p;
      else break;
    }
    return best;
  }
  const out: DecadeCagr[] = [];
  const firstDecade = Math.floor(first / 10) * 10;
  const lastDecade = Math.floor(last / 10) * 10;
  for (let d = firstDecade; d <= lastDecade; d += 10) {
    const a = at(Math.max(d, first));
    const b = at(Math.min(d + 10, last));
    if (!a || !b || b.year <= a.year) continue;
    const g = cagr(a.value, b.value, b.year - a.year);
    if (Number.isFinite(g)) {
      out.push({ decadeStartYear: d, fromYear: a.year, toYear: b.year, cagr: g });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatCompact(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  if (abs >= 1e3) return Math.round(n).toLocaleString("en-US");
  if (abs >= 1) return n.toFixed(0);
  return n.toFixed(2);
}

export function formatPct(frac: number, digits = 1): string {
  if (!Number.isFinite(frac)) return "—";
  return `${(frac * 100).toFixed(digits)}%`;
}

/** Signed percent, for growth rates (e.g. "+6.4%", "-1.2%"). */
export function formatPctSigned(frac: number, digits = 1): string {
  if (!Number.isFinite(frac)) return "—";
  const v = frac * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function formatUsd(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** A small categorical palette derived from the site's accent vars. */
export const SERIES_COLORS = [
  "var(--accent)",
  "var(--accent-warm)",
  "var(--positive)",
  "var(--negative)",
  "#3a5a7a",
  "#7a5a3a",
  "#5a7a4a",
] as const;
