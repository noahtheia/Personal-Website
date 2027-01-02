import { mergeAssumptions } from "./assumptions.ts";
import { normalizeCounty, regionForCounty } from "./counties.ts";
import { median } from "./math.ts";
import { runBacktests } from "./backtest.ts";
import type { Comp, CountyRef, ModelAssumptions, ModelVersion, PiTierValue } from "./types.ts";

function ppi(comp: Comp): number | null {
  if (comp.pi == null || !(comp.pi > 0)) return null;
  return comp.pricePerAcre / comp.pi;
}

export function calibrateDollarsPerPi(comps: Comp[]): {
  countyDollarsPerPi: Record<string, number>;
  regionDollarsPerPi: Record<string, number>;
  stateDollarsPerPi: number | null;
} {
  const countyBuckets = new Map<string, number[]>();
  const regionBuckets = new Map<string, number[]>();
  const state: number[] = [];
  for (const comp of comps) {
    const value = ppi(comp);
    if (value == null) continue;
    const county = normalizeCounty(comp.county);
    const region = comp.region ?? regionForCounty(county);
    countyBuckets.set(county, [...(countyBuckets.get(county) ?? []), value]);
    regionBuckets.set(region, [...(regionBuckets.get(region) ?? []), value]);
    state.push(value);
  }
  const countyDollarsPerPi: Record<string, number> = {};
  for (const [county, values] of countyBuckets) {
    if (values.length >= 3) {
      const m = median(values);
      if (m != null) countyDollarsPerPi[county] = m;
    }
  }
  const regionDollarsPerPi: Record<string, number> = {};
  for (const [region, values] of regionBuckets) {
    const m = median(values);
    if (m != null) regionDollarsPerPi[region] = m;
  }
  return {
    countyDollarsPerPi,
    regionDollarsPerPi,
    stateDollarsPerPi: median(state),
  };
}

const BLEND_GRID = [0.45, 0.55, 0.65, 0.7, 0.8, 0.9];

export function refitAssumptions(
  champion: ModelVersion,
  comps: Comp[],
  counties: CountyRef[],
  piTierValues: PiTierValue[],
): { assumptions: ModelAssumptions; walkForwardMdape: number | null; blendWeightComps: number } {
  const calibrated = calibrateDollarsPerPi(comps);
  let bestWeight = champion.assumptions.blendWeightComps;
  let bestMdape = Number.POSITIVE_INFINITY;
  let bestAssumptions = mergeAssumptions({
    ...champion.assumptions,
    ...calibrated,
  });

  for (const weight of BLEND_GRID) {
    const assumptions = mergeAssumptions({
      ...champion.assumptions,
      ...calibrated,
      blendWeightComps: weight,
    });
    const probe: ModelVersion = {
      ...champion,
      id: `${champion.id}-probe-${weight}`,
      assumptions,
    };
    const mdape = runBacktests(comps, counties, piTierValues, probe, { methods: ["walk_forward"] }).walkForward.metrics.mdape;
    if (mdape != null && mdape < bestMdape) {
      bestMdape = mdape;
      bestWeight = weight;
      bestAssumptions = assumptions;
    }
  }

  return {
    assumptions: bestAssumptions,
    walkForwardMdape: Number.isFinite(bestMdape) ? bestMdape : null,
    blendWeightComps: bestWeight,
  };
}
