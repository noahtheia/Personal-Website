import { piTier, regionForCounty, sizeBucket } from "./counties.ts";
import { absPctError, pctError, summarizeErrors } from "./metrics.ts";
import { calibratedInterval, type Residual } from "./intervals.ts";
import { isV2Model } from "./valuation-v2.ts";
import { biasFactor, isV3Model, residualBand, type Residual as V3Residual } from "./valuation-v3.ts";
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

const COUNTY_CAP = 60;
const REGION_CAP = 120;
const STATE_CAP = 200;

function sortComps(comps: Comp[]): Comp[] {
  return comps.slice().sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.id.localeCompare(b.id));
}

function pushIndex(map: Map<string, Comp[]>, key: string, comp: Comp) {
  const list = map.get(key);
  if (list) list.push(comp);
  else map.set(key, [comp]);
}

function recent(list: Comp[] | undefined, cap: number, excludeId?: string): Comp[] {
  if (!list || list.length === 0) return [];
  const out: Comp[] = [];
  for (let i = list.length - 1; i >= 0 && out.length < cap; i--) {
    if (excludeId && list[i].id === excludeId) continue;
    out.push(list[i]);
  }
  return out;
}

/** Most recent county, region, and statewide neighbours. Caps keep a 10k-comp run linear. */
export function neighbourPool(
  sale: Comp,
  byCounty: Map<string, Comp[]>,
  byRegion: Map<string, Comp[]>,
  statewide: Comp[],
  excludeId?: string,
): Comp[] {
  const county = sale.county;
  const region = sale.region ?? regionForCounty(sale.county);
  const picked = new Map<string, Comp>();
  for (const comp of [
    ...recent(byCounty.get(county), COUNTY_CAP, excludeId),
    ...recent(byRegion.get(region), REGION_CAP, excludeId),
    ...recent(statewide, STATE_CAP, excludeId),
  ]) {
    picked.set(comp.id, comp);
  }
  return [...picked.values()];
}

function indexComps(comps: Comp[]) {
  const byCounty = new Map<string, Comp[]>();
  const byRegion = new Map<string, Comp[]>();
  for (const comp of comps) {
    pushIndex(byCounty, comp.county, comp);
    pushIndex(byRegion, comp.region ?? regionForCounty(comp.county), comp);
  }
  return { byCounty, byRegion };
}

function runMethod(
  method: BacktestReport["method"],
  comps: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
  model: ModelVersion,
): BacktestReport {
  const ordered = sortComps(comps);
  const points: BacktestPoint[] = [];
  const residuals: Residual[] = [];
  const v3Residuals: V3Residual[] = [];
  const priorCounty = new Map<string, Comp[]>();
  const priorRegion = new Map<string, Comp[]>();
  const prior: Comp[] = [];
  const full = method === "leave_one_out" ? indexComps(ordered) : null;

  for (const sale of ordered) {
    const pool = isV3Model(model)
      ? (method === "walk_forward" ? prior.filter((comp) => comp.saleDate < sale.saleDate) : ordered.filter((comp) => comp.id !== sale.id))
      : method === "walk_forward"
        ? neighbourPool(sale, priorCounty, priorRegion, prior)
        : neighbourPool(sale, full!.byCounty, full!.byRegion, ordered, sale.id);
    const ctx: ValuationContext = {
      comps: pool,
      counties,
      piTierValues,
      model,
      skipV3Calibration: true,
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
    let predicted = valuation.fairValuePerAcre;
    if (isV3Model(model) && predicted != null) {
      predicted = predicted * biasFactor(v3Residuals, sale.landUse, sale.saleDate);
    }
    let low = valuation.fairValueLow;
    let high = valuation.fairValueHigh;
    if (isV3Model(model) && predicted != null) {
      const band = residualBand(predicted, v3Residuals, sale.landUse, 0.68);
      if (band) {
        low = band.low;
        high = band.high;
      }
      if (predicted > 0) {
        v3Residuals.push({ date: sale.saleDate, landUse: sale.landUse, err: (predicted - sale.pricePerAcre) / sale.pricePerAcre });
      }
    }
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
      residuals.push({
        saleDate: sale.saleDate,
        landUse: sale.landUse,
        nCompsUsed: valuation.compsUsed.length,
        pctError: (sale.pricePerAcre - valuation.fairValuePerAcre) / valuation.fairValuePerAcre,
      });
    }
    points.push(pointFrom(sale, predicted, low, high, valuation.compsUsed.length));
    if (method === "walk_forward") {
      prior.push(sale);
      pushIndex(priorCounty, sale.county, sale);
      pushIndex(priorRegion, sale.region ?? regionForCounty(sale.county), sale);
    }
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

export function runBacktests(
  comps: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
  model: ModelVersion,
  opts?: { methods?: Array<BacktestReport["method"]> },
): { walkForward: BacktestReport; leaveOneOut: BacktestReport } {
  const methods = opts?.methods ?? ["walk_forward", "leave_one_out"];
  const empty = (method: BacktestReport["method"]): BacktestReport => ({
    method,
    modelVersionId: model.id,
    metrics: summarizeErrors([]),
    rentMetrics: null,
    segments: [],
    misses: [],
    points: [],
    trend: [],
  });
  return {
    walkForward: methods.includes("walk_forward") ? runMethod("walk_forward", comps, counties, piTierValues, model) : empty("walk_forward"),
    leaveOneOut: methods.includes("leave_one_out") ? runMethod("leave_one_out", comps, counties, piTierValues, model) : empty("leave_one_out"),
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
