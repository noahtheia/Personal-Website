import { piTier, regionForCounty, sizeBucket } from "./counties.ts";
import { absPctError, pctError, summarizeErrors } from "./metrics.ts";
import { calibratedInterval, type Residual } from "./intervals.ts";
import { isV2Model } from "./valuation-v2.ts";
import { expectedRentPerAcre, listingFromComp, valueListing, type ValuationContext } from "./valuation.ts";
import type {
  BacktestPoint,
  BacktestReport,
  Comp,
  CountyRef,
  ModelVersion,
  PiTierValue,
  SegmentRow,
} from "./types.ts";

function monthKey(date: string): string {
  return date.slice(0, 7);
}

function pointFrom(
  comp: Comp,
  predicted: number | null,
  low: number | null,
  high: number | null,
  nCompsUsed: number,
): BacktestPoint {
  const err = predicted != null ? pctError(predicted, comp.pricePerAcre) : null;
  const ape = predicted != null ? absPctError(predicted, comp.pricePerAcre) : null;
  const inInterval =
    predicted != null && low != null && high != null
      ? comp.pricePerAcre >= low && comp.pricePerAcre <= high
      : null;
  return {
    compId: comp.id,
    saleDate: comp.saleDate,
    county: comp.county,
    region: comp.region ?? regionForCounty(comp.county),
    pi: comp.pi,
    piTier: piTier(comp.pi),
    sizeBucket: sizeBucket(comp.acres),
    sellerType: comp.sellerType,
    landUse: comp.landUse,
    actual: comp.pricePerAcre,
    predicted,
    low,
    high,
    pctError: err,
    absPctError: ape,
    inInterval,
    nCompsUsed,
  };
}

function segmentTable(points: BacktestPoint[]): SegmentRow[] {
  const dims: Array<[string, (p: BacktestPoint) => string]> = [
    ["county", (p) => p.county],
    ["piTier", (p) => p.piTier],
    ["size", (p) => p.sizeBucket],
    ["sellerType", (p) => p.sellerType],
    ["landUse", (p) => p.landUse],
  ];
  const rows: SegmentRow[] = [];
  for (const [dimension, key] of dims) {
    const groups = new Map<string, BacktestPoint[]>();
    for (const p of points) {
      const k = key(p) || "unknown";
      const list = groups.get(k) ?? [];
      list.push(p);
      groups.set(k, list);
    }
    for (const [segment, group] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      rows.push({ dimension, segment, ...summarizeErrors(group) });
    }
  }
  return rows;
}

function trend(points: BacktestPoint[]): BacktestReport["trend"] {
  const groups = new Map<string, BacktestPoint[]>();
  for (const p of points) {
    const k = monthKey(p.saleDate);
    const list = groups.get(k) ?? [];
    list.push(p);
    groups.set(k, list);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, group]) => {
      const m = summarizeErrors(group);
      return { month, n: m.n, mdape: m.mdape, bias: m.bias };
    });
}

function rentBacktest(comps: Comp[], counties: CountyRef[], model: ModelVersion): BacktestReport["rentMetrics"] {
  const points = comps
    .filter((c) => c.actualRentPerAcre != null && c.actualRentPerAcre > 0)
    .map((c) => {
      const county = counties.find((x) => x.county === c.county);
      const predicted = expectedRentPerAcre({ county: c.county, pi: c.pi }, county, model.assumptions).rent;
      const err = predicted != null ? pctError(predicted, c.actualRentPerAcre as number) : null;
      return {
        predicted,
        actual: c.actualRentPerAcre as number,
        pctError: err,
        absPctError: err == null ? null : Math.abs(err),
        inInterval: null,
      };
    });
  if (points.length === 0) return null;
  return summarizeErrors(points, null);
}

function runMethod(
  method: BacktestReport["method"],
  comps: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
  model: ModelVersion,
): BacktestReport {
  const ordered = comps.slice().sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.id.localeCompare(b.id));
  const points: BacktestPoint[] = [];
  const residuals: Residual[] = isV2Model(model) ? walkForwardResiduals(ordered, counties, piTierValues, model) : [];
  for (const sale of ordered) {
    const ctx: ValuationContext = {
      comps: ordered,
      counties,
      piTierValues,
      model,
      excludeCompIds: method === "leave_one_out" ? new Set([sale.id]) : undefined,
    };
    const listing = listingFromComp(sale);
    if (method === "walk_forward") {
      listing.status = "sold";
      listing.auctionDate = sale.saleDate;
    } else {
      listing.status = "active";
      listing.auctionDate = null;
    }
    const valuation = valueListing(listing, ctx);
    let low = valuation.fairValueLow;
    let high = valuation.fairValueHigh;
    if (isV2Model(model) && valuation.fairValuePerAcre != null) {
      const band = calibratedInterval(
        valuation.fairValuePerAcre,
        sale.landUse,
        valuation.compsUsed.length,
        residuals,
        sale.saleDate,
      );
      if (band) {
        low = band.low;
        high = band.high;
      }
    }
    points.push(pointFrom(sale, valuation.fairValuePerAcre, low, high, valuation.compsUsed.length));
  }
  const scored = method === "walk_forward" ? points.filter((p) => p.nCompsUsed > 0 || p.predicted != null) : points;
  const misses = scored
    .filter((p) => p.absPctError != null)
    .slice()
    .sort((a, b) => (b.absPctError ?? 0) - (a.absPctError ?? 0))
    .slice(0, 12);
  return {
    method,
    modelVersionId: model.id,
    metrics: summarizeErrors(scored),
    rentMetrics: rentBacktest(comps, counties, model),
    segments: segmentTable(scored),
    misses,
    points: scored,
    trend: trend(scored),
  };
}

function walkForwardResiduals(
  ordered: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
  model: ModelVersion,
): Residual[] {
  const residuals: Residual[] = [];
  for (const sale of ordered) {
    const listing = listingFromComp(sale);
    listing.status = "sold";
    listing.auctionDate = sale.saleDate;
    const valuation = valueListing(listing, { comps: ordered, counties, piTierValues, model });
    if (valuation.fairValuePerAcre == null) continue;
    residuals.push({
      saleDate: sale.saleDate,
      landUse: sale.landUse,
      nCompsUsed: valuation.compsUsed.length,
      pctError: (sale.pricePerAcre - valuation.fairValuePerAcre) / valuation.fairValuePerAcre,
    });
  }
  return residuals;
}

export function runBacktests(
  comps: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
  model: ModelVersion,
): { walkForward: BacktestReport; leaveOneOut: BacktestReport } {
  return {
    walkForward: runMethod("walk_forward", comps, counties, piTierValues, model),
    leaveOneOut: runMethod("leave_one_out", comps, counties, piTierValues, model),
  };
}

export function segmentMdapeFor(
  report: BacktestReport | null | undefined,
  listing: { county: string; pi: number | null; acres: number | null; sellerType: string; landUse: string },
): number | null {
  if (!report) return null;
  const keys = [
    ["county", listing.county],
    ["piTier", piTier(listing.pi)],
    ["size", sizeBucket(listing.acres)],
    ["sellerType", listing.sellerType],
    ["landUse", listing.landUse],
  ] as const;
  const hits = keys
    .map(([dimension, segment]) => report.segments.find((s) => s.dimension === dimension && s.segment === segment && s.n >= 4))
    .filter((s): s is SegmentRow => !!s && s.mdape != null);
  if (hits.length === 0) return report.metrics.mdape;
  const weighted = hits.reduce((sum, s) => sum + (s.mdape as number) * s.n, 0);
  const n = hits.reduce((sum, s) => sum + s.n, 0);
  return n > 0 ? weighted / n : report.metrics.mdape;
}
