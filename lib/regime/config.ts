// The frozen, pre-registered configuration of the regime engine
// (lib/regime/config-v1.json), typed, loaded once at module load and deeply
// frozen. Engine code reads every parameter from here. CONFIG_SHA256 is the
// SHA-256 of the file's exact bytes; config.test.ts asserts it, and any edit to
// the JSON needs a new version and a variant-log entry (spec 5.1).
//
// Server and scripts only (reads the file with node:fs). Works under
// `node --experimental-strip-types` and in Next server code: the file is found
// next to this module via import.meta.url, with process.cwd() as a fallback.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./hash.ts";
import type { BlockId, CoordId, CoordType, Grade, MacroOutcomeId, Month, NameId, PricingId, PrimitiveTargetId, TargetId } from "./types.ts";

export const CONFIG_SHA256 = "c4563f9c2b1f836e0f5f7fc78e4e02da9a10d9effdb0fff62944d8004ffcb03f";
export const CONFIG_FILE = "config-v1.json";

// ---------------------------------------------------------------- types

export type SeriesSource =
  | "fred"
  | "fredDaily"
  | "alfred"
  | "shiller"
  | "french"
  | "goyal"
  | "aqr"
  | "boe"
  | "yahooMonthly"
  | "yahooDaily"
  | "target"
  | "spliced"
  | "parBond";
export type TimingGroupId = "macro" | "market" | "shillerEarnings" | "reference";
export type ReleaseKind = "cpi" | "employment" | "g17" | "fomc" | "monthEnd" | "none";
export type VintageKind = "alfred" | "nsa-unrevised" | "market" | "pseudo";
/** A month, or "sourceEnd" (the source's last month) / "afterPrevious" (the month after the previous segment). */
export type SegmentBound = Month | "sourceEnd" | "afterPrevious";

export type SourcesConfig = {
  macroAndRates: "fred-alfred";
  keyRequired: boolean;
  blsFallback: boolean;
  h15Fallback: boolean;
  rtdsmCrossCheck: boolean;
  provisional: boolean;
};

export type SeriesSegment = { source: SeriesSource; key: string; from?: SegmentBound; to?: SegmentBound; reduce?: string };
export type SeriesDef = {
  source: SeriesSource;
  key?: string;
  reduce?: string;
  group: TimingGroupId;
  vintage: VintageKind;
  release: ReleaseKind;
  label: string;
  segments?: SeriesSegment[];
  /** Id of the state splice (stateSplices.list) that validates this series. */
  splice?: string;
};

export type TimingConfig = {
  groups: { id: TimingGroupId; lag: number | null }[];
  realtime: {
    series: string[];
    vintageAt: "lastDayOfDecisionMonth";
    transformsWithinVintage: boolean;
    pseudoRealtime: { vintage: "latest"; lagMonths: number; flag: boolean };
    expectedFirstVintage: Record<string, string>;
    evaluatedFrom: Month;
  };
  isolatedGap: { maxMonths: number; method: "logLinearLevel" };
  official: {
    requireAllCoordinates: boolean;
    requireTargetReturnsThroughD: boolean;
    onMissingCore: "hold";
    substitute: boolean;
    rescaleBlocks: boolean;
  };
};

export type RobustZConfig = {
  madScale: number;
  clip: number;
  includeCurrent: boolean;
  history: "realtime";
  expanding: { start: Month; minCount: number; minCountValuation: number };
  trailing: { window: number; minCount: number };
};

export type BlockConfig = { id: BlockId; label: string; coords: CoordId[] };
export type BlocksConfig = { weighting: "equal"; list: BlockConfig[] };

export type Transform =
  | { kind: "level" }
  | { kind: "yoy"; months: number }
  | { kind: "chg"; months: number }
  | { kind: "chg_of_yoy"; months: number; yoyMonths: number }
  | { kind: "level_minus_prior_min"; months: number }
  | { kind: "mean_of_yoy"; months: number; yoyMonths: number }
  | { kind: "sum"; months: number }
  | { kind: "log_realised_vol"; annualisation: number };
export type TransformKind = Transform["kind"];

export type Combine = { kind: "single" } | { kind: "difference" } | { kind: "excess_cape_yield"; earningsMonths: number; scale: number };
export type CombineKind = Combine["kind"];

export type InputRole = "price" | "earnings" | "deflator" | "yield" | "inflation";
export type MemberInput = { series: string; obsLag: number; transform: Transform; role?: InputRole };
/** Raw member units: pct (percent level), pp (percentage points), logret (sum of log returns, decimals), log (log of a level). */
export type MemberUnit = "pct" | "pp" | "logret" | "log";
export type MemberConfig = { id: string; label: string; sign: 1 | -1; unit: MemberUnit; combine: Combine; inputs: MemberInput[] };
export type Frame = "trailing120" | "expanding";
export type CoordinateConfig = {
  id: CoordId;
  block: BlockId;
  label: string;
  frame: Frame;
  minCount: number;
  firstStateMonth: Month;
  analogWeight: number;
  combine: "mean_of_member_z";
  members: MemberConfig[];
};
export type CoordinatesConfig = { list: CoordinateConfig[]; fullStateFrom: Month };

export type AnalogConfig = {
  embargo: number;
  poolMin: number;
  firstPoolMonth: Month;
  firstWindowMonth: Month;
  kish: { fraction: number; tolerance: number; toleranceKind: "relative" };
  bandwidth: { search: "bisectionLogBeta"; range: [number, number]; maxSteps: number };
  spells: { mergeGap: number; listCover: number; countCover: number };
  novelty: { k: number; lag: number; minHistory: number; unusualPct: number };
  forwardMix: { horizon: number; tested: false };
};

export type WordBin = { lo: number; hi: number; word: string };
export type PhaseId = "expansion" | "slowdown" | "contraction" | "recovery";
export type RegimesConfig = {
  measurement: {
    axes: CoordId[];
    horizon: number;
    revisionVintageLag: number;
    settledLag: number;
    minMonths: number;
    firstEstimate: Month;
    halton: { points: number; bases: number[]; firstIndex: number };
    calibration: { start: Month; endLag: number; slopeBand: [number, number] };
    wordBins: WordBin[];
  };
  phases: { id: PhaseId; label: string; level: 1 | -1; momentum: 1 | -1 }[];
  phaseAxes: { level: CoordId; momentum: CoordId };
  inflationAxis: CoordId;
  hotAt: number;
  names: { id: NameId; label: string; phase: PhaseId; inflation: "hot" | "cool" }[];
  direction: {
    axis: CoordId;
    risingAt: number;
    fallingAt: number;
    words: { rising: string; flat: string; falling: string };
  };
  headline: { mixedBelow: number; alertLevel: number; alertMonths: number; sinceLevel: number };
  frameSensitivity: { coords: CoordId[]; altFrame: "expanding"; frameNote: string };
  flips: { axes: CoordId[]; range: [number, number]; step: number; notClose: string };
  historyFrom: Month;
};

export type ChipConfig =
  | {
      id: "policy";
      label: string;
      kind: "zThreshold";
      coords: CoordId[];
      upAt: number;
      downAt: number;
      words: { up: string; mid: string; down: string };
      neutralBandPct: [number, number];
    }
  | {
      id: "pricedPath";
      label: string;
      kind: "nativeThreshold";
      source: string;
      upAt: number;
      downAt: number;
      unit: "bp";
      words: { up: string; mid: string; down: string };
      context: string[];
    }
  | {
      id: "valuationEq" | "valuationBond" | "valuationCredit";
      label: string;
      kind: "zThreshold";
      coords: CoordId[];
      upAt: number;
      downAt: number;
      words: { up: string; mid: string; down: string };
    }
  | { id: "stress"; label: string; kind: "meanZBands"; coords: CoordId[]; bands: { below: number | null; word: string }[] }
  | { id: "marketsGrowth" | "marketsInflation" | "marketsPolicy"; label: string; kind: "pricingGap"; source: string }
  | { id: "novelty"; label: string; kind: "percentile"; source: string; upAt: number; words: { up: string; mid: string } };
export type ChipId = ChipConfig["id"];
/** Chip ids, plus the macro-outcome ids, as used by a target's conflictChips. */
export type ConflictChipId = ChipId | MacroOutcomeId;

export type CashConfig = {
  segments: { source: SeriesSource; key: string; from?: SegmentBound; to?: SegmentBound; rule?: "monthEndOfPriorMonthDiv12" }[];
  splice: { overlap: [Month, SegmentBound]; minCorr: number };
};

export type ParBondConfig = {
  maturityYears: number;
  yieldWeights: Record<"DGS10" | "DGS5", number>;
  couponsPerYear: number;
  pricing: "cleanAnnuity";
  firstReturnMonth: Month;
};

/** A return leg: a source series (optionally an equal-weight basket of its keys), the par bond, or cash. */
export type LegRef = { source: SeriesSource; key?: string; basket?: string[]; reduce?: string };
export type TargetSegment = { long: LegRef; short: LegRef | "cash" | null; from: SegmentBound; to?: SegmentBound };
export type TargetSplice = { id: string; between: [number, number]; overlap: [Month, SegmentBound]; minCorr: number };
/** Sign vector in COORD_TYPES order [G, I, P, TR, V]. */
export type SignVector = [number, number, number, number, number];
export type TargetConfig = {
  id: TargetId;
  label: string;
  vs: string;
  graded: boolean;
  primitive: boolean;
  segments: TargetSegment[];
  basketWeighting?: "equal";
  splices: TargetSplice[];
  firstReturnMonth: Month;
  inferenceStart: Month;
  /** null for the derived EQ_DUR spread. */
  signs: SignVector | null;
  vCoord: CoordId | null;
  vSign: -1 | 0 | 1;
  conflictChips: ConflictChipId[];
  derived?: { long: PrimitiveTargetId; short: PrimitiveTargetId; rule: string };
};
export type TargetsConfig = {
  signOrder: CoordType[];
  coordTypes: Record<CoordType, string>;
  list: TargetConfig[];
  spliceShiftMonths: number;
};

export type StateSplicesConfig = {
  list: { id: string; series: string; overlap: [Month, SegmentBound]; minCorr: number }[];
  mandatoryTails: string[];
};

export type UngradedConfig = { source: string; label: string; list: { id: string; label: string }[] };

export type RungConfig = { rung: 1 | 2 | 3 | 4; kind: "linear" | "regimeContext"; types: CoordType[] };
export type ForecastConfig = {
  normal: { kind: "expandingMean"; minMonths: number };
  volatility: { rule: "max"; windows: number[] };
  horizons: number[];
  displayHorizon: number;
  standardisedOutcome: string;
  trend: { months: number; frame: "expandingFromTargetStart"; minCount: number };
  rungs: RungConfig[];
  score: { rmsMinCount: number; rmsCentred: boolean };
  residualisation: { gammaMinCount: number };
  slope: {
    pooledOver: "primitive";
    minPooledTargetMonths: number;
    intercept: boolean;
    purge: "s+h<=t";
    shrinkage: "jamesSteinT";
    floor: number;
  };
  regimeContext: { kappa: number; s0: number; poolRestrictedToTarget: boolean };
  operativeForecast: string;
  callStrength: { rmsMinCount: number };
  range80: { quantiles: [number, number]; band: number; minSpells: number; noRange: string };
  drivers: { shapley: "blocks"; lines: [number, number] };
  triggers: {
    max: number;
    maxAbsDz: number;
    dropLevel: number;
    scanRange: [number, number];
    scanStep: number;
    notClose: string;
  };
};

export type CallsConfig = {
  enter: number;
  hysteresis: number;
  horizonCoherence: boolean;
  noveltyCapPct: number;
  maxCards: number;
  order: string[];
  spreadOnlyIfNoLegCall: boolean;
  sizes: { strong: number; moderate: number; watch: number };
  riskUnit: { trackingErrorPct: number };
  statusKinds: ("new" | "unchanged" | "upgraded" | "downgraded" | "dropped")[];
  expectedFalseCalls: string;
};

/** Regression terms used by pricing readouts and macro-outcome benchmarks. */
export type RegressorTerm =
  | { term: "const" }
  | { term: "coord"; coord: CoordId }
  | { term: "native"; coord: CoordId; member: string }
  | { term: "series"; series: string; obsLag: number }
  | { term: "spread"; a: string; b: string; obsLag: number }
  | { term: "logitBenchmark" }
  | { term: "logitAnalog" };

export type PricingRowConfig = {
  id: PricingId;
  label: string;
  unit: "pp" | "bp";
  outcome: {
    kind: "chg";
    of: { coord: CoordId; member: string } | { series: string };
    months: number;
    scale?: number;
    vintage: "firstRelease" | "nsa-unrevised" | "market";
    knownLag: number;
  };
  dataOnly: RegressorTerm[];
  augmented: RegressorTerm[];
  marketImplied?: RegressorTerm[];
  context: ({ series: string; from: Month } | { spread: [string, string] })[];
};
export type PricingConfig = {
  start: Month;
  flagRmse: number;
  alpha: number;
  control: "holm";
  penalised: boolean;
  badge: string;
  noBadge: string;
  rows: PricingRowConfig[];
};

export type MacroOutcomeConfig = {
  id: MacroOutcomeId;
  label: string;
  definition: string;
  horizon: number;
  evaluatedOn: "expansion" | "all";
  poolRestriction: "expansion" | "none";
  benchmark: RegressorTerm[];
  loro: boolean;
  expectedOnsets?: Month[];
};
export type MacroOutcomesConfig = {
  kappa: number;
  embargo: number;
  window: { start: Month; endLag: number };
  control: "holm";
  penalised: boolean;
  alpha: number;
  logitClamp: [number, number];
  combo: RegressorTerm[];
  placebo: string;
  outcomes: MacroOutcomeConfig[];
  reliabilityBins: number[];
};

export type FamilyId = "ladder" | "targetH1" | "targetH12" | "macro" | "pricing";
export type FamilyConfig = {
  id: FamilyId;
  tests: number;
  horizon: number | null;
  pooled: boolean;
  control: "holm" | "westfallYoung" | "none";
  penalised: boolean;
  alpha: number | null;
  icPositiveInAB?: boolean;
  minPctB?: number;
  pctBPenalised?: boolean;
  bh?: { q: number; penalised: boolean };
};

export type EvaluationConfig = {
  statistic: { kind: "icU" };
  oneSided: boolean;
  pValue: string;
  tests: { ladderHorizon: number; pooledExcludes: TargetId[] };
  reportedNotGated: string[];
  windows: {
    ladder: { start: Month; endLag: number };
    rung4: { start: Month; endLag: number };
    perTarget: { start: "inferenceStart"; endLagH1: number; endLagH12: number };
    macro: { start: Month; endLag: number };
    pricing: { start: Month; end: "lastPublishedOutcome" };
    subPeriodSplit: Month;
    walkForwardFrom: Month;
  };
  placebo: {
    minOffset: number;
    /** Default directions of a family's draws (forward first). */
    directions: ("forward" | "reversed")[];
    /**
     * Per-family override of `directions` (amendment A8, v1.1.0): "main" (the
     * ladder and the per-target h = 1 and h = 12 tests) is forward only. A
     * family without an entry (macro, pricing:<row>) uses `directions`.
     */
    directionsByFamily: Partial<Record<string, ("forward" | "reversed")[]>>;
    drawsPerUnitLength: number;
    drawsOffset: number;
    maxStatistic: "rankMinP";
  };
  families: FamilyConfig[];
  totalTests: number;
  systemGate: { minLadderPasses: number; failVerdict: "no-edge" };
  grades: {
    strong: {
      pWYPenMax: number;
      h12PctMin: number;
      icPositiveInAB: boolean;
      episodes: boolean;
      notRevisionDependent: boolean;
      liveMonthsMin: number;
      liveIcPositive: boolean;
      earliestDecisionMonth: Month;
    };
    moderate: { qBHPenMax: number; h12PctMin: number; icPositiveInAB: boolean; episodes: boolean };
    watch: { pctMin: number; horizons: number[]; penalised: boolean; absSMin: number; label: string };
    none: { label: string };
  };
  episodes: {
    absS: number;
    minLength: number;
    mergeGap: number;
    minSpells: number;
    minHitRate: number;
    loeo: boolean;
    lodoDecades: string[];
  };
  integrity: {
    nullCentring: { maxAbsMean: number; flag: string; cap: Grade };
    revisionDependence: { ratio: number; flag: string };
    spliceSensitivity: { shiftMonths: number; flag: string; cap: Grade };
    novelty: { pct: number; cap: Grade };
  };
  power: {
    rhos: number[];
    maxDraws: number;
    offsetStride: number;
    directions: ("forward" | "reversed")[];
    mdePower: number;
  };
  calibration: {
    minDatasets: number;
    targetMinutes: number;
    ar1Phi: number;
    drawStride: number;
    directions: ("forward" | "reversed")[];
    nominal: number;
    maxRejection: number;
    reportUndersize: boolean;
    file: string;
    onMissingOrFailed: { verdict: "no-edge"; reason: string };
    /**
     * Amendment A9: what a gated test whose rejection rate exceeds
     * maxRejection (oversize) does in the real build, instead of failing the
     * file. ladderRung "cannot pass": the rung cannot open the system gate or
     * join the operative set; target "watch": the target's grade is capped at
     * Watch; flag: the integrity flag the capped target carries.
     */
    onOversize: { ladderRung: "cannot pass"; target: Grade; flag: string };
    /** Amendment A9: the run rule (one full run at the configured sizing; its result stands for this version). */
    runRule: string;
    smokeTest: { datasets: number; maxRejection: number };
  };
  chance: { rawPassPct: number; band: [number, number]; watchOnMainPct: number };
  oldRule: { tAbs: number; nominal: number };
};

export type LiveConfig = {
  start: Month;
  scoreRounding: number;
  callOutcomeRoundingPp: number;
  demotion: {
    target: { minLiveMonths: number; minCallEpisodes: number; rule: string };
    system: { minLiveMonths: number; rollingWindow: number; pct: number; rule: string };
  };
};

export type SpecSearchConfig = {
  kSpec: number;
  itemisation: { item: string; count: number }[];
  versionRules: { bugfixOrDataSource: string; loosening: string; anyOtherChange: string };
};

export type StatisticsExaminedConfig = {
  oldPage: { total: number; regime: number; singleReading: number };
  pilots: { total: number; similarity: number; clock: number; latent: number; skeptic: number; specFigure: number; _note: string };
  v1: number;
  total: number;
};

export type ReleaseCalendarConfig = {
  module: string;
  sources: Record<"cpi" | "employment" | "fomc" | "g17", string>;
  unverified: { macro: string; market: string };
  warnDaysLeft: number;
};

export type OutputConfig = {
  rounding: { z: number; score: number; probability: number; spellMeanPp: number; callOutcomePp: number };
  placeboHistBins: number;
  validation: { targets: number; probSumTolerance: number };
  noLeak: { minLength: number; maxAbsCorr: number; sums: number[] };
};

export type RegimeConfig = {
  version: string;
  name: string;
  liveLogStart: Month;
  sources: SourcesConfig;
  series: Record<string, SeriesDef>;
  timing: TimingConfig;
  robustZ: RobustZConfig;
  blocks: BlocksConfig;
  transformKinds: Record<TransformKind, string>;
  combineKinds: Record<CombineKind, string>;
  coordinates: CoordinatesConfig;
  analog: AnalogConfig;
  regimes: RegimesConfig;
  chips: { list: ChipConfig[] };
  cash: CashConfig;
  parBond: ParBondConfig;
  targets: TargetsConfig;
  stateSplices: StateSplicesConfig;
  ungraded: UngradedConfig;
  forecast: ForecastConfig;
  calls: CallsConfig;
  pricing: PricingConfig;
  macroOutcomes: MacroOutcomesConfig;
  evaluation: EvaluationConfig;
  live: LiveConfig;
  specSearch: SpecSearchConfig;
  statisticsExamined: StatisticsExaminedConfig;
  releaseCalendar: ReleaseCalendarConfig;
  output: OutputConfig;
};

// ---------------------------------------------------------------- loader

/** Absolute path of config-v1.json: next to this module, else under process.cwd(). */
export function configPath(): string {
  const candidates: string[] = [];
  try {
    candidates.push(join(dirname(fileURLToPath(import.meta.url)), CONFIG_FILE));
  } catch {
    // import.meta.url is not a file: URL (e.g. inside a bundle); fall through.
  }
  candidates.push(join(process.cwd(), "lib", "regime", CONFIG_FILE));
  for (const p of candidates) if (existsSync(p)) return p;
  throw new Error(`regime config not found; looked in: ${candidates.join(", ")}`);
}

function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as Record<string, unknown>)) deepFreeze(v);
  }
  return x;
}

const BYTES = readFileSync(configPath());

/** The parsed, frozen configuration. Underscore-prefixed keys ("_doc", "_note") are documentation only. */
export const CONFIG: RegimeConfig = deepFreeze(JSON.parse(BYTES.toString("utf8")) as RegimeConfig);

/** SHA-256 of the bytes loaded at module load. */
export function loadedConfigSha256(): string {
  return sha256(BYTES);
}

/** True when the loaded file is the frozen one (its hash equals CONFIG_SHA256). */
export function configHashMatches(): boolean {
  return loadedConfigSha256() === CONFIG_SHA256;
}

// ---------------------------------------------------------------- accessors

function byId<T extends { id: string }>(list: readonly T[], what: string): (id: string) => T {
  const map = new Map(list.map((x) => [x.id, x] as const));
  return (id) => {
    const x = map.get(id);
    if (!x) throw new Error(`unknown ${what}: ${id}`);
    return x;
  };
}

const coordById = byId(CONFIG.coordinates.list, "coordinate");
const blockById = byId(CONFIG.blocks.list, "block");
const targetById = byId(CONFIG.targets.list, "target");
const nameById = byId(CONFIG.regimes.names, "regime name");
const chipById = byId(CONFIG.chips.list, "chip");
const familyById = byId(CONFIG.evaluation.families, "family");
const pricingById = byId(CONFIG.pricing.rows, "pricing row");
const macroById = byId(CONFIG.macroOutcomes.outcomes, "macro outcome");

export const coordinate = (id: CoordId): CoordinateConfig => coordById(id);
export const block = (id: BlockId): BlockConfig => blockById(id);
export const target = (id: TargetId): TargetConfig => targetById(id);
export const regimeName = (id: NameId): RegimesConfig["names"][number] => nameById(id);
export const chip = (id: ChipId): ChipConfig => chipById(id);
export const family = (id: FamilyId): FamilyConfig => familyById(id);
export const pricingRow = (id: PricingId): PricingRowConfig => pricingById(id);
export const macroOutcome = (id: MacroOutcomeId): MacroOutcomeConfig => macroById(id);

/** Definition of a logical input series (config "series"). */
export function seriesDef(id: string): SeriesDef {
  const s = (CONFIG.series as Record<string, SeriesDef | string>)[id];
  if (!s || typeof s === "string") throw new Error(`unknown series: ${id}`);
  return s;
}

/** Ids of every logical input series. */
export function seriesIds(): string[] {
  return Object.keys(CONFIG.series).filter((k) => !k.startsWith("_"));
}

/** Decision-timing lag of a timing group (null for reference series). */
export function groupLag(group: TimingGroupId): number | null {
  const g = CONFIG.timing.groups.find((x) => x.id === group);
  if (!g) throw new Error(`unknown timing group: ${group}`);
  return g.lag;
}

/** Observation lag (months before D) of a series, from its timing group. */
export function seriesLag(id: string): number | null {
  return groupLag(seriesDef(id).group);
}

/** Distinct observation lags of a coordinate's inputs, ascending (e.g. [0, 1] for p_stance). */
export function coordObsLags(id: CoordId): number[] {
  const lags = new Set<number>();
  for (const m of coordinate(id).members) for (const inp of m.inputs) lags.add(inp.obsLag);
  return [...lags].sort((a, b) => a - b);
}

/** Minimum history count for a coordinate's robust z. */
export function coordMinCount(id: CoordId): number {
  return coordinate(id).minCount;
}

/** The block a coordinate belongs to. */
export function blockOf(id: CoordId): BlockId {
  return coordinate(id).block;
}

/** Primitive targets (the 10 used in pooled statistics), in config order. */
export function primitiveTargets(): TargetConfig[] {
  return CONFIG.targets.list.filter((t) => t.primitive);
}

/** The coordinate a target's sign-vector entry refers to; null for TR (own trend) and for V without a valuation coordinate. */
export function coordForType(t: TargetConfig, type: CoordType): CoordId | null {
  switch (type) {
    case "G":
      return "g_mom";
    case "I":
      return "i_mom";
    case "P":
      return "p_mom";
    case "TR":
      return null;
    case "V":
      return t.vCoord;
  }
}

/**
 * The draw directions of a placebo family (amendment A8): the family's own
 * entry in evaluation.placebo.directionsByFamily, else the entry of its base
 * id (the part before ":", so "pricing:policy" reads "pricing"), else
 * evaluation.placebo.directions. "main" → ["forward"]; "macro" and
 * "pricing:<row>" → ["forward", "reversed"].
 */
export function familyDirections(familyId: string): readonly ("forward" | "reversed")[] {
  const p = CONFIG.evaluation.placebo;
  const base = familyId.includes(":") ? familyId.slice(0, familyId.indexOf(":")) : familyId;
  return p.directionsByFamily[familyId] ?? p.directionsByFamily[base] ?? p.directions;
}

/**
 * Placebo draw count of a family over a window of L months (every offset in
 * [minOffset, L − minOffset], once per direction): the main family is forward
 * only, L − 119 (amendment A8); macro and pricing keep both directions,
 * 2 (L − 119). 0 when the window is too short. familyId defaults to "main"
 * (the ladder and per-target tests, the family most callers count).
 */
export function placeboDrawCount(L: number, familyId: string = "main"): number {
  const p = CONFIG.evaluation.placebo;
  return familyDirections(familyId).length * Math.max(0, L - 2 * p.minOffset + 1);
}

/** Specification-search penalty: min(1, K_spec p). */
export function penalise(p: number): number {
  return Math.min(1, CONFIG.specSearch.kSpec * p);
}
