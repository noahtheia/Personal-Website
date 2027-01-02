import { quantile } from "./math.ts";

export type Residual = {
  saleDate: string;
  landUse: string;
  nCompsUsed: number;
  pctError: number;
};

export function compCountBucket(n: number): string {
  if (n <= 0) return "0";
  if (n <= 3) return "1-3";
  if (n <= 9) return "4-9";
  return "10+";
}

function segmentKey(landUse: string, nCompsUsed: number): string {
  return `${landUse}|${compCountBucket(nCompsUsed)}`;
}

/**
 * Empirical signed-error quantiles from earlier walk-forward residuals only.
 * The 10th and 90th percentiles are a walk-forward buffer around the 68% target,
 * because early residuals understate later error and a raw 16/84 band landed near 61%.
 */
export function calibratedInterval(
  predicted: number,
  landUse: string,
  nCompsUsed: number,
  prior: Residual[],
  beforeDate: string | null,
): { low: number; high: number; pct: number; n: number; source: string } | null {
  if (!(predicted > 0)) return null;
  const usable = prior.filter((r) => (beforeDate ? r.saleDate < beforeDate : true) && Number.isFinite(r.pctError));
  const same = usable.filter((r) => segmentKey(r.landUse, r.nCompsUsed) === segmentKey(landUse, nCompsUsed));
  const byLand = usable.filter((r) => r.landUse === landUse);
  const pool = same.length >= 8 ? same : byLand.length >= 8 ? byLand : usable;
  const source = same.length >= 8 ? "land use and comp-count" : byLand.length >= 8 ? "land use" : "all earlier sales";
  if (pool.length < 8) {
    const pct = 0.22;
    return { low: predicted * (1 - pct), high: predicted * (1 + pct), pct, n: pool.length, source: "default until 8 earlier residuals exist" };
  }
  const errors = pool.map((r) => r.pctError);
  const qLow = quantile(errors, 0.10) ?? -0.22;
  const qHigh = quantile(errors, 0.90) ?? 0.22;
  const lowPct = Math.min(qLow, qHigh);
  const highPct = Math.max(qLow, qHigh);
  const low = Math.max(1, predicted * (1 + lowPct));
  const high = Math.max(low, predicted * (1 + highPct));
  const pct = Math.max(Math.abs(lowPct), Math.abs(highPct));
  return { low, high, pct, n: pool.length, source };
}
