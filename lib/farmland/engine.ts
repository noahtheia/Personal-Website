import { runBacktests, segmentMdapeFor } from "./backtest.ts";
import { ensureChampion } from "./import.ts";
import { newId, nowIso, slugUrl } from "./ids.ts";
import { absPctError, pctError } from "./metrics.ts";
import { refitAssumptions } from "./refit.ts";
import { loadDb, saveDb } from "./store.ts";
import { valueListing } from "./valuation.ts";
import type { FarmlandDb, ForwardPrediction, Listing, ModelVersion, ValuationRun } from "./types.ts";

export function championOf(db: FarmlandDb): ModelVersion {
  return ensureChampion(db);
}

export function latestBacktest(db: FarmlandDb, modelVersionId: string) {
  return db.backtests.filter((b) => b.modelVersionId === modelVersionId).at(-1) ?? null;
}

export function revalueAll(db: FarmlandDb, model = championOf(db)): ValuationRun[] {
  const report = latestBacktest(db, model.id)?.walkForward ?? null;
  const runs: ValuationRun[] = [];
  for (const listing of db.listings) {
    const valuation = valueListing(listing, {
      comps: db.comps,
      counties: db.counties,
      piTierValues: db.piTierValues,
      model,
      segmentMdape: segmentMdapeFor(report, listing),
    });
    const run: ValuationRun = { ...valuation, id: newId("val"), createdAt: nowIso() };
    db.valuations = db.valuations.filter((v) => !(v.listingId === listing.id && v.modelVersionId === model.id));
    db.valuations.push(run);
    runs.push(run);
    freezePrediction(db, listing, run);
    if (listing.actualSalePricePerAcre != null) resolvePrediction(db, listing);
  }
  return runs;
}

export function freezePrediction(db: FarmlandDb, listing: Listing, valuation: ValuationRun): ForwardPrediction | null {
  if (listing.status === "sold" && listing.actualSalePricePerAcre != null) return null;
  const existing = db.forwardPredictions.find(
    (p) => p.listingId === listing.id && p.modelVersionId === valuation.modelVersionId && p.actualPricePerAcre == null,
  );
  if (existing) return existing;
  const pred: ForwardPrediction = {
    id: newId("fwd"),
    listingId: listing.id,
    modelVersionId: valuation.modelVersionId,
    predictedAt: nowIso(),
    predictedPricePerAcre: valuation.fairValuePerAcre,
    predictedLow: valuation.fairValueLow,
    predictedHigh: valuation.fairValueHigh,
    predictedRentPerAcre: valuation.expectedRentPerAcre,
    maxBidPerAcre: valuation.maxBidPerAcre,
    actualPricePerAcre: null,
    actualRentPerAcre: null,
    resolvedAt: null,
    pctError: null,
    absPctError: null,
    inInterval: null,
  };
  db.forwardPredictions.push(pred);
  return pred;
}

export function resolvePrediction(db: FarmlandDb, listing: Listing): void {
  if (listing.actualSalePricePerAcre == null) return;
  for (const pred of db.forwardPredictions.filter((p) => p.listingId === listing.id && p.actualPricePerAcre == null)) {
    pred.actualPricePerAcre = listing.actualSalePricePerAcre;
    pred.actualRentPerAcre = listing.actualRentPerAcre;
    pred.resolvedAt = nowIso();
    if (pred.predictedPricePerAcre != null) {
      pred.pctError = pctError(pred.predictedPricePerAcre, listing.actualSalePricePerAcre);
      pred.absPctError = absPctError(pred.predictedPricePerAcre, listing.actualSalePricePerAcre);
      pred.inInterval =
        pred.predictedLow != null && pred.predictedHigh != null
          ? listing.actualSalePricePerAcre >= pred.predictedLow && listing.actualSalePricePerAcre <= pred.predictedHigh
          : null;
    }
  }
  listing.status = listing.status === "no_sale" ? "no_sale" : "sold";
}

export function recordSaleResult(
  db: FarmlandDb,
  listingId: string,
  actualPricePerAcre: number,
  actualRentPerAcre?: number | null,
): Listing {
  const listing = db.listings.find((l) => l.id === listingId);
  if (!listing) throw new Error("Listing not found");
  listing.actualSalePricePerAcre = actualPricePerAcre;
  if (actualRentPerAcre != null) listing.actualRentPerAcre = actualRentPerAcre;
  listing.updatedAt = nowIso();
  listing.status = "sold";
  const compId = listing.url ? `result:${slugUrl(listing.url)}` : `result:${listing.id}`;
  if (!db.comps.some((c) => c.id === compId)) {
    db.comps.push({
      id: compId,
      source: listing.source,
      auction: listing.sourceId || listing.name,
      tract: "1",
      county: listing.county,
      region: null,
      saleDate: listing.auctionDate || nowIso().slice(0, 10),
      seller: listing.sellerName,
      sellerType: listing.sellerType,
      acres: listing.acres,
      pi: listing.pi,
      pricePerAcre: actualPricePerAcre,
      nTracts: 1,
      method: listing.auctionMethod,
      landUse: listing.landUse,
      countyMedian: null,
      url: listing.url,
      actualRentPerAcre: listing.actualRentPerAcre,
    });
  }
  resolvePrediction(db, listing);
  return listing;
}

export function runAndStoreBacktests(db: FarmlandDb, model: ModelVersion) {
  const reports = runBacktests(db.comps, db.counties, db.piTierValues, model);
  db.backtests.push({
    id: newId("bt"),
    modelVersionId: model.id,
    ranAt: nowIso(),
    walkForward: reports.walkForward,
    leaveOneOut: reports.leaveOneOut,
  });
  return reports;
}

export function createChallenger(db: FarmlandDb, assumptions: ModelVersion["assumptions"], name: string, notes: string): ModelVersion {
  const version = Math.max(0, ...db.modelVersions.map((m) => m.version)) + 1;
  const challenger: ModelVersion = {
    id: newId("mdl"),
    version,
    name,
    role: "challenger",
    method: "PI-adjusted comps blended with quality-tier values",
    assumptions,
    notes,
    createdAt: nowIso(),
    promotedAt: null,
  };
  db.modelVersions.push(challenger);
  return challenger;
}

export function promoteChallenger(db: FarmlandDb, modelId: string): ModelVersion {
  const next = db.modelVersions.find((m) => m.id === modelId);
  if (!next) throw new Error("Model version not found");
  for (const model of db.modelVersions) {
    if (model.role === "champion") model.role = "retired";
  }
  next.role = "champion";
  next.promotedAt = nowIso();
  return next;
}

export function refitChallenger(db: FarmlandDb): ModelVersion {
  const champion = championOf(db);
  const fit = refitAssumptions(champion, db.comps, db.counties, db.piTierValues);
  const challenger = createChallenger(
    db,
    fit.assumptions,
    `v${Math.max(0, ...db.modelVersions.map((m) => m.version)) + 1} refit`,
    `Walk-forward MdAPE ${(fit.walkForwardMdape ?? 0) * 100}% at blend ${fit.blendWeightComps}. County and regional $/PI recalibrated from comps. Not promoted.`,
  );
  runAndStoreBacktests(db, challenger);
  return challenger;
}

export async function revalueAndPersist(): Promise<FarmlandDb> {
  const db = await loadDb();
  const champion = championOf(db);
  if (db.comps.length > 0) {
    for (const model of db.modelVersions) runAndStoreBacktests(db, model);
  }
  revalueAll(db, champion);
  await saveDb(db);
  return db;
}
