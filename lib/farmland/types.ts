export type SellerType =
  | "estate"
  | "trust"
  | "estate_trust"
  | "no_sale"
  | "individual"
  | "llc"
  | "other"
  | "unknown";

export type SaleType = "auction" | "listing" | "off_market" | "no_sale" | "unknown";

export type LandUse = "cropland" | "mixed" | "pasture" | "unknown";

export type PiTier = "excellent" | "good" | "average" | "fair" | "unknown";

export type SizeBucket = "<80 ac" | "80-160 ac" | ">160 ac" | "unknown";

export type ListingStatus = "upcoming" | "active" | "sold" | "withdrawn" | "no_sale";

export type ModelRole = "champion" | "challenger" | "retired";

export type Listing = {
  id: string;
  source: string;
  sourceId: string | null;
  url: string | null;
  name: string;
  county: string;
  township: string | null;
  acres: number | null;
  tillableAcres: number | null;
  pi: number | null;
  csr: number | null;
  saleType: SaleType;
  sellerType: SellerType;
  sellerName: string | null;
  auctionDate: string | null;
  auctionMethod: string | null;
  askingPricePerAcre: number | null;
  leaseStatus: string | null;
  tileNotes: string | null;
  crpNotes: string | null;
  windNotes: string | null;
  buildingNotes: string | null;
  motivationFlags: string[];
  landUse: LandUse;
  status: ListingStatus;
  actualSalePricePerAcre: number | null;
  actualRentPerAcre: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Comp = {
  id: string;
  source: string;
  auction: string;
  tract: string;
  county: string;
  region: string | null;
  saleDate: string;
  seller: string | null;
  sellerType: SellerType;
  acres: number | null;
  pi: number | null;
  pricePerAcre: number;
  nTracts: number | null;
  method: string | null;
  landUse: LandUse;
  countyMedian: number | null;
  url: string | null;
  actualRentPerAcre: number | null;
  tillableAcres?: number | null;
  /** True when the sale record states a wind, solar, battery, pipeline, pore-space, or tower lease. Not used in champion math. */
  energyLease?: boolean | null;
};

export type CountyRef = {
  county: string;
  region: string | null;
  medianSalePricePerAcre: number | null;
  usdaCashRent2026: number | null;
  usdaIrrigatedRent2026: number | null;
  usdaPastureRent2026: number | null;
  typicalPi: number | null;
  driveHoursFromChicago: number | null;
};

export type PiTierValue = {
  region: string;
  tier: PiTier;
  valuePerAcre: number;
  source: string;
};

export type ModelAssumptions = {
  minGrossYield: number;
  minGrossIrr: number;
  baseAppreciation: number;
  maxAppreciation: number;
  holdYears: number;
  closingCostPct: number;
  saleCostPct: number;
  rentGrowth: number;
  blendWeightComps: number;
  minCountyComps: number;
  minRegionComps: number;
  confidenceZ: number;
  defaultConfidencePct: number;
  realizeDiscountAtResale: boolean;
  minPurchaseDiscount: number;
  maxBidVsFairValue: number;
  piRentElasticity: number;
  requirePreferredSeller: boolean;
  maxDriveHours: number;
  preferredSellerTypes: SellerType[];
  countyDollarsPerPi: Record<string, number>;
  regionDollarsPerPi: Record<string, number>;
  stateDollarsPerPi: number | null;
};

export type ModelVersion = {
  id: string;
  version: number;
  name: string;
  role: ModelRole;
  method: string;
  assumptions: ModelAssumptions;
  notes: string | null;
  createdAt: string;
  promotedAt: string | null;
};

export type CompUsed = {
  id: string;
  county: string;
  saleDate: string;
  acres: number | null;
  pi: number | null;
  pricePerAcre: number;
  dollarsPerPi: number | null;
};

export type ValuationResult = {
  listingId: string;
  modelVersionId: string;
  assumptionVersion: number;
  fairValuePerAcre: number | null;
  fairValueLow: number | null;
  fairValueHigh: number | null;
  confidencePct: number | null;
  dollarsPerPi: number | null;
  dollarsPerPiSource: string | null;
  tierValuePerAcre: number | null;
  expectedRentPerAcre: number | null;
  rentSource: string | null;
  askingPricePerAcre: number | null;
  yieldAtAsking: number | null;
  yieldAtFairValue: number | null;
  maxBidPerAcre: number | null;
  maxBidTotal: number | null;
  yieldFloorPrice: number | null;
  irrMaxPrice: number | null;
  irrAtAsking: number | null;
  irrAtFairValue: number | null;
  irrAtMaxBid: number | null;
  discountExceptionUsed: boolean;
  sensitivity: { discount: number; appreciation: number; irr: number | null }[];
  flags: {
    inBuyBox: boolean;
    preferredSeller: boolean;
    yieldFloor: boolean | null;
    irrHurdle: boolean | null;
    withinMaxBid: boolean | null;
    pass: boolean;
    reasons: string[];
  };
  expectedErrorPct: number | null;
  expectedErrorLow: number | null;
  expectedErrorHigh: number | null;
  compsUsed: CompUsed[];
  notes: string[];
  v3?: {
    asIsFairValuePerAcre: number | null;
    energyLeaseValuePerAcre: number | null;
    energyStage: "operating" | "option" | null;
    powerOptionPerAcre: number | null;
    asImprovedPerAcre: number | null;
    locationPrecision: string;
    piTier: string;
  };
};

export type ValuationRun = ValuationResult & {
  id: string;
  createdAt: string;
};

export type ScrapePage = {
  id: string;
  source: string;
  url: string;
  fetchedAt: string;
  status: number;
  rawHtml: string;
  parsed: Record<string, unknown> | null;
  error: string | null;
};

export type ForwardPrediction = {
  id: string;
  listingId: string;
  modelVersionId: string;
  predictedAt: string;
  predictedPricePerAcre: number | null;
  predictedLow: number | null;
  predictedHigh: number | null;
  predictedRentPerAcre: number | null;
  maxBidPerAcre: number | null;
  actualPricePerAcre: number | null;
  actualRentPerAcre: number | null;
  resolvedAt: string | null;
  pctError: number | null;
  absPctError: number | null;
  inInterval: boolean | null;
};

export type BacktestPoint = {
  compId: string;
  saleDate: string;
  county: string;
  region: string | null;
  pi: number | null;
  piTier: PiTier;
  sizeBucket: SizeBucket;
  sellerType: SellerType;
  landUse: LandUse;
  actual: number;
  predicted: number | null;
  low: number | null;
  high: number | null;
  pctError: number | null;
  absPctError: number | null;
  inInterval: boolean | null;
  nCompsUsed: number;
};

export type MetricSummary = {
  n: number;
  mdape: number | null;
  mape: number | null;
  bias: number | null;
  within5: number | null;
  within10: number | null;
  within15: number | null;
  intervalCoverage: number | null;
  claimedCoverage: number | null;
};

export type SegmentRow = MetricSummary & {
  dimension: string;
  segment: string;
};

export type BacktestReport = {
  method: "walk_forward" | "leave_one_out";
  modelVersionId: string;
  metrics: MetricSummary;
  rentMetrics: MetricSummary | null;
  segments: SegmentRow[];
  misses: BacktestPoint[];
  points: BacktestPoint[];
  trend: { month: string; n: number; mdape: number | null; bias: number | null }[];
};

export type FarmlandDb = {
  listings: Listing[];
  comps: Comp[];
  counties: CountyRef[];
  piTierValues: PiTierValue[];
  modelVersions: ModelVersion[];
  valuations: ValuationRun[];
  scrapePages: ScrapePage[];
  forwardPredictions: ForwardPrediction[];
  backtests: {
    id: string;
    modelVersionId: string;
    ranAt: string;
    walkForward: BacktestReport;
    leaveOneOut: BacktestReport;
  }[];
};
