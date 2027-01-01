import { mean, median } from "./math.ts";
import type { BacktestPoint, MetricSummary } from "./types.ts";

export function pctError(predicted: number, actual: number): number | null {
  if (!(actual > 0) || !Number.isFinite(predicted) || !Number.isFinite(actual)) return null;
  return (predicted - actual) / actual;
}

export function absPctError(predicted: number, actual: number): number | null {
  const err = pctError(predicted, actual);
  return err == null ? null : Math.abs(err);
}

export function summarizeErrors(
  points: Array<Pick<BacktestPoint, "predicted" | "actual" | "pctError" | "absPctError" | "inInterval">>,
  claimedCoverage: number | null = 0.68,
): MetricSummary {
  const usable = points.filter((p) => p.predicted != null && p.actual > 0 && p.absPctError != null);
  const abs = usable.map((p) => p.absPctError as number);
  const signed = usable.map((p) => p.pctError as number);
  const n = usable.length;
  const share = (pred: (p: (typeof usable)[number]) => boolean) =>
    n === 0 ? null : usable.filter(pred).length / n;
  const withInterval = usable.filter((p) => p.inInterval != null);
  return {
    n,
    mdape: median(abs),
    mape: mean(abs),
    bias: mean(signed),
    within5: share((p) => (p.absPctError as number) <= 0.05),
    within10: share((p) => (p.absPctError as number) <= 0.1),
    within15: share((p) => (p.absPctError as number) <= 0.15),
    intervalCoverage:
      withInterval.length === 0 ? null : withInterval.filter((p) => p.inInterval).length / withInterval.length,
    claimedCoverage,
  };
}

export function errorHistogram(
  points: Array<Pick<BacktestPoint, "pctError">>,
  binWidth = 0.05,
): { bin: string; count: number; mid: number }[] {
  const bins = new Map<number, number>();
  for (const p of points) {
    if (p.pctError == null) continue;
    const mid = Math.round(p.pctError / binWidth) * binWidth;
    bins.set(mid, (bins.get(mid) ?? 0) + 1);
  }
  return [...bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([mid, count]) => ({
      mid,
      count,
      bin: `${(mid * 100).toFixed(0)}%`,
    }));
}
