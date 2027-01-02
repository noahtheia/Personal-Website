import type { PowerProximity } from "../power.ts";
import type { EnergyLease } from "./energy.ts";
import type { ListingClues } from "../clues.ts";
import type { ReturnInputs, ReturnResult } from "../returns.ts";

export type SourceGroup = "major" | "aggregator" | "local";

export type OpportunitySaleType =
  | "auction_live"
  | "auction_online"
  | "sealed_bid"
  | "private_treaty"
  | "foreclosure"
  | "tax_deed"
  | "government"
  | "estate";

export type OpportunityListingStatus = "upcoming" | "active" | "pending" | "sold" | "expired";

export type TriageStatus = "new" | "reviewing" | "pursue" | "pass" | "bid" | "won" | "lost";

export type LeaseStatus = "open" | "leased" | null;

export type SellerKind = "estate" | "trust" | "individual" | "institution" | "lender" | "government" | null;

/** Fields parsed from a source page. Missing facts stay null. */
export type ParsedOpportunity = {
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  originalListingUrl: string;
  name: string;
  saleType: OpportunitySaleType | null;
  listingStatus: OpportunityListingStatus;
  state: string | null;
  county: string | null;
  townshipSectionRange: string | null;
  pins: string[];
  totalAcres: number | null;
  tillableAcres: number | null;
  tracts: number | null;
  productivityIndex: number | null;
  askingPriceTotal: number | null;
  pricePerAcre: number | null;
  auctionDatetimeCt: string | null;
  auctionDate: string | null;
  bidDeadlineCt: string | null;
  buyerPremiumPct: number | null;
  farmLeaseStatus: LeaseStatus;
  sellerType: SellerKind;
  agentName: string | null;
  agentPhone: string | null;
  soldPricePerAcre: number | null;
  notes: string | null;
};

export type OpportunityScore = {
  modelVersionId: string;
  modelVersion: number;
  scoredAt: string;
  fairValuePerAcre: number | null;
  fairValueLow: number | null;
  fairValueHigh: number | null;
  expectedRentPerTillableAcre: number | null;
  rentSource: string | null;
  /** Facts behind the returns, kept so pages can rework them for another price or target. Absent on rows scored before this existed. */
  returnInputs?: ReturnInputs;
  clues?: ListingClues;
  cautions?: string[];
  returnStatus?: ReturnResult["status"];
  discountVsFairValue: number | null;
  driveHoursFromChicago: number | null;
  completeness: string[];
  worthALook: number;
  reasons: string[];
  flagged: boolean;
  compsUsed: { id: string; county: string; saleDate: string; pricePerAcre: number; pi: number | null }[];
  modelNotes: string[];
  nearPower: boolean;
  power: PowerProximity | null;
  energyLeases: EnergyLease[];
  energyCaution: boolean;
  energyLeaseValuePerAcre: number | null;
  hasEnergyLease: boolean;
  /** The listing points to work an owner could do. */
  hasLever?: boolean;
};

export type Opportunity = ParsedOpportunity & {
  id: string;
  dedupeKey: string;
  sourceUrls: string[];
  triageStatus: TriageStatus;
  notesManual: string | null;
  overridePi: number | null;
  overrideTillableAcres: number | null;
  overrideRentPerAcre: number | null;
  score: OpportunityScore | null;
  dateFirstSeen: string;
  dateLastChecked: string;
  statusHistory: { at: string; from: string; to: string }[];
};

export type SourceHealth = {
  sourceId: string;
  label: string;
  group: SourceGroup;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: "ok" | "failed" | "skipped" | null;
  lastError: string | null;
  lastCount: number | null;
  cursor: string | null;
};

export type SourcingRunSummary = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  sources: { sourceId: string; status: string; count: number; error: string | null }[];
  upserted: number;
  flaggedNew: number;
};

export type SourcingAdapter = {
  id: string;
  label: string;
  group: SourceGroup;
  seedPages: string[];
  /** Parse opportunities directly from a seed or index page. */
  parseIndex?: (html: string, pageUrl: string) => ParsedOpportunity[];
  /** Listing URLs found on a seed page. */
  discover?: (html: string, pageUrl: string) => string[];
  parseDetail?: (html: string, url: string) => ParsedOpportunity | null;
  detailLimit?: number;
  /** Also open each calendar row's own page, for soil rating, tillable acres, and listing text. */
  readDetailPages?: boolean;
  /** Collect listing URLs from XML sitemaps instead of HTML seeds. */
  sitemapUrls?: string[];
};
