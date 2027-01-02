import { normalizeCounty, normalizeSellerType } from "../counties.ts";
import { firstNumber, NOTES_LIMIT, statedAcres, statedDate, statedLease, statedPi, statedSoldPrice, statedStatus, statedTillable } from "../sourcing/fields.ts";
import { decodeEntities, htmlToText } from "./http.ts";
import type { ParsedListing, SourceAdapter } from "./types.ts";

export function parseSullivan(html: string, url: string): ParsedListing | null {
  const text = htmlToText(html);
  if (!/LAND AUCTION|acres/i.test(text)) return null;
  const title = decodeEntities(html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? "");
  const county = normalizeCounty(title.match(/([A-Z][A-Z .]+?) COUNTY, IL/i)?.[1] ?? text.match(/([A-Za-z. ]+) County, Illinois/)?.[1] ?? "");
  const name = title.split(" - ")[0]?.replace(/\s+/g, " ").trim() || url;
  // The farm total sits beside the tract count: "279.05 total acres± • 5 tracts".
  const acres = firstNumber(text, /(\d[\d,]*(?:\.\d+)?)\s+(?:\w+ )?acres?\s*±?\s*(?:\([^)]{1,40}\)\s*)?•\s*\d+ tracts?/i) ?? statedAcres(text);
  const body = text.slice(Math.max(0, text.search(/\bLOCATION\b/)));
  const tillable = statedTillable(body, acres);
  const seller = text.match(/SELLER\s+(.+?)\s+MANAGED BY/i)?.[1]?.trim() ?? null;
  const lease = statedLease(text);
  const price = statedSoldPrice(text);
  return {
    source: "Sullivan",
    url,
    name,
    county,
    township: text.match(/([A-Za-z]+ Township)/)?.[1] ?? null,
    acres,
    tillableAcres: tillable,
    pi: statedPi(body),
    saleType: "auction",
    sellerType: normalizeSellerType(seller ?? name),
    sellerName: seller,
    auctionDate: statedDate(text),
    auctionMethod: /live, online|online auction/i.test(text) ? "Online" : /in-person|live auction/i.test(text) ? "Live" : null,
    leaseStatus: lease,
    landUse: tillable != null && acres != null && tillable / acres < 0.85 ? "mixed" : "cropland",
    status: price != null || statedStatus(text) === "sold" ? "sold" : "upcoming",
    actualSalePricePerAcre: price,
    motivationFlags: /estate|heirs|trust/i.test(`${seller} ${name}`) ? ["estate_trust"] : [],
    notes: body.slice(0, NOTES_LIMIT),
  };
}

export const sullivanAdapter: SourceAdapter = {
  id: "sullivan",
  label: "Sullivan Auctioneers",
  listingUrl: /^https?:\/\/(www\.)?sullivanauctioneers\.com\/auction\/[^/?#]+/i,
  seedPages: [
    "https://sullivanauctioneers.com/",
    "https://sullivanauctioneers.com/archive",
    "https://sullivanauctioneers.com/land-listings",
  ],
  discover(html) {
    const hrefs = [...html.matchAll(/href="(\/auction\/[^"?#]+)"/gi)].map((m) => `https://sullivanauctioneers.com${m[1]}`);
    return [...new Set(hrefs)].filter((u) => !/equipment|tractor|vehicle/i.test(u));
  },
  parse: parseSullivan,
};
