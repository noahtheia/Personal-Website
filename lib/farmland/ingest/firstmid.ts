import { normalizeCounty, normalizeSellerType } from "../counties.ts";
import { firstNumber, NOTES_LIMIT, statedAcres, statedDate, statedLease, statedPi, statedStatus, statedTillable } from "../sourcing/fields.ts";
import { decodeEntities, listingText } from "./http.ts";
import type { ParsedListing, SourceAdapter } from "./types.ts";

export function parseFirstMid(html: string, url: string): ParsedListing | null {
  const text = listingText(html);
  if (!/Acres:|Farmland/i.test(text)) return null;
  const title = decodeEntities(html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? url).replace(/\s+-\s+First Mid.*$/i, "").trim();
  const county = normalizeCounty(text.match(/County:\s*([A-Za-z. ]+),\s*IL/i)?.[1] ?? "");
  const acres = firstNumber(text, /Acres:\s*(\d[\d,]*(?:\.\d+)?)/i) ?? statedAcres(text);
  const tillable = statedTillable(text, acres);
  const pi = statedPi(text);
  const auctionDate = statedDate(text);
  const price = firstNumber(text, /Listing price:\s*\$?\s*(\d[\d,]*)/i);
  // The page may give a total or a per-acre price. Farmland does not sell for over $50,000 an acre.
  const ask = price == null ? null : price > 50000 ? (acres ? price / acres : null) : price;
  return {
    source: "First Mid",
    url,
    name: title,
    county,
    acres,
    tillableAcres: tillable,
    pi,
    saleType: /auction/i.test(text) ? "auction" : "listing",
    sellerType: normalizeSellerType(title),
    sellerName: title,
    auctionDate,
    auctionMethod: /virtual|online/i.test(text) ? "Online" : /auction/i.test(text) ? "Live" : null,
    askingPricePerAcre: ask,
    leaseStatus: statedLease(text),
    landUse: tillable != null && acres != null && tillable / acres < 0.85 ? "mixed" : "cropland",
    status: statedStatus(text) === "sold" ? "sold" : "upcoming",
    motivationFlags: /estate|trust/i.test(title) ? ["estate_trust"] : [],
    notes: text.slice(0, NOTES_LIMIT),
  };
}

export const firstMidAdapter: SourceAdapter = {
  id: "firstmid",
  label: "First Mid Ag Services",
  listingUrl: /^https?:\/\/(www\.)?firstmidag\.com\/listing\/[^/?#]+/i,
  seedPages: [
    "https://www.firstmidag.com/farms-for-sale/",
    "https://www.firstmidag.com/illinois-farms-for-sale/",
  ],
  discover(html) {
    const hrefs = [...html.matchAll(/href="(https:\/\/www\.firstmidag\.com\/listing\/[^"?#]+)"/gi)].map((m) => m[1]);
    return [...new Set(hrefs)];
  },
  parse: parseFirstMid,
};
