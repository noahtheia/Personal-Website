import { nowIso, newId, slugUrl } from "../ids.ts";
import { normalizeCounty } from "../counties.ts";
import type { FarmlandDb, Listing } from "../types.ts";
import { firstMidAdapter } from "./firstmid.ts";
import { politeFetch } from "./http.ts";
import { sullivanAdapter } from "./sullivan.ts";
import type { ParsedListing, SourceAdapter } from "./types.ts";

export const ADAPTERS: SourceAdapter[] = [sullivanAdapter, firstMidAdapter];

function listingFromParsed(parsed: ParsedListing, existing?: Listing): Listing {
  const now = nowIso();
  return {
    id: existing?.id ?? newId("lst"),
    source: parsed.source,
    sourceId: parsed.sourceId ?? existing?.sourceId ?? null,
    url: parsed.url,
    name: parsed.name,
    county: normalizeCounty(parsed.county ?? existing?.county ?? ""),
    township: parsed.township ?? existing?.township ?? null,
    acres: parsed.acres ?? existing?.acres ?? null,
    tillableAcres: parsed.tillableAcres ?? existing?.tillableAcres ?? null,
    pi: parsed.pi ?? existing?.pi ?? null,
    csr: parsed.csr ?? existing?.csr ?? null,
    saleType: parsed.saleType ?? existing?.saleType ?? "auction",
    sellerType: parsed.sellerType ?? existing?.sellerType ?? "unknown",
    sellerName: parsed.sellerName ?? existing?.sellerName ?? null,
    auctionDate: parsed.auctionDate ?? existing?.auctionDate ?? null,
    auctionMethod: parsed.auctionMethod ?? existing?.auctionMethod ?? null,
    askingPricePerAcre: parsed.askingPricePerAcre ?? existing?.askingPricePerAcre ?? null,
    leaseStatus: parsed.leaseStatus ?? existing?.leaseStatus ?? null,
    tileNotes: parsed.tileNotes ?? existing?.tileNotes ?? null,
    crpNotes: parsed.crpNotes ?? existing?.crpNotes ?? null,
    windNotes: parsed.windNotes ?? existing?.windNotes ?? null,
    buildingNotes: parsed.buildingNotes ?? existing?.buildingNotes ?? null,
    motivationFlags: parsed.motivationFlags ?? existing?.motivationFlags ?? [],
    landUse: parsed.landUse ?? existing?.landUse ?? "unknown",
    status: parsed.status ?? existing?.status ?? "upcoming",
    actualSalePricePerAcre: parsed.actualSalePricePerAcre ?? existing?.actualSalePricePerAcre ?? null,
    actualRentPerAcre: parsed.actualRentPerAcre ?? existing?.actualRentPerAcre ?? null,
    notes: parsed.notes ?? existing?.notes ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

export async function runIngestion(db: FarmlandDb, opts?: { limit?: number }): Promise<{ fetched: number; upserted: number; errors: string[] }> {
  const limit = opts?.limit ?? 25;
  const errors: string[] = [];
  let fetched = 0;
  let upserted = 0;
  const seen = new Set(db.listings.map((l) => (l.url ? slugUrl(l.url) : "")).filter(Boolean));

  for (const adapter of ADAPTERS) {
    const queue: string[] = [];
    for (const seed of adapter.seedPages) {
      try {
        const page = await politeFetch(seed);
        fetched++;
        db.scrapePages.push({
          id: newId("pg"),
          source: adapter.id,
          url: seed,
          fetchedAt: nowIso(),
          status: page.status,
          rawHtml: page.html,
          parsed: null,
          error: page.status >= 400 ? `HTTP ${page.status}` : null,
        });
        queue.push(...adapter.discover(page.html, seed));
      } catch (err) {
        errors.push(`${seed}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const unique = [...new Set(queue)].filter((url) => adapter.listingUrl.test(url));
    for (const url of unique.slice(0, limit)) {
      try {
        const page = await politeFetch(url);
        fetched++;
        const parsed = adapter.parse(page.html, url);
        db.scrapePages.push({
          id: newId("pg"),
          source: adapter.id,
          url,
          fetchedAt: nowIso(),
          status: page.status,
          rawHtml: page.html,
          parsed: parsed as Record<string, unknown> | null,
          error: parsed ? null : "parse failed",
        });
        if (!parsed) continue;
        const key = slugUrl(url);
        const existing = db.listings.find((l) => l.url && slugUrl(l.url) === key);
        const next = listingFromParsed(parsed, existing);
        if (existing) Object.assign(existing, next);
        else db.listings.push(next);
        seen.add(key);
        upserted++;
        if (next.actualSalePricePerAcre != null && next.status === "sold") {
          const { recordSaleResult } = await import("../engine.ts");
          recordSaleResult(db, next.id, next.actualSalePricePerAcre, next.actualRentPerAcre);
        }
      } catch (err) {
        errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return { fetched, upserted, errors };
}
