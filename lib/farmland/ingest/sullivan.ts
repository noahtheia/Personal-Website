import { normalizeCounty, normalizeSellerType } from "../counties.ts";
import { htmlToText } from "./http.ts";
import type { ParsedListing, SourceAdapter } from "./types.ts";

function num(text: string, re: RegExp): number | null {
  const m = text.match(re);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function parseSullivan(html: string, url: string): ParsedListing | null {
  const text = htmlToText(html);
  if (!/LAND AUCTION|acres/i.test(text)) return null;
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? "";
  const county = normalizeCounty(title.match(/([A-Z][A-Z .]+?) COUNTY, IL/i)?.[1] ?? text.match(/([A-Za-z. ]+) County, Illinois/)?.[1] ?? "");
  const name = title.split(" - ")[0]?.replace(/\s+/g, " ").trim() || url;
  const acres = num(text, /([\d,.]+)\s+tax(?:able)? acres/i) ?? num(text, /([\d,.]+)\s+acres/i);
  const tillable = num(text, /([\d,.]+)\s+(?:NHEL )?cropland acres/i) ?? num(text, /([\d,.]+)\s+tillable/i);
  const pi = num(text, /Productivity Index \(PI\) is\s+([\d.]+)/i) ?? num(text, /\bPI\)?\s*(?:is|:)?\s*([\d.]+)/i);
  const dateMatch = text.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/i);
  const auctionDate = dateMatch ? toIso(dateMatch[1], dateMatch[2], dateMatch[3]) : null;
  const seller = text.match(/SELLER\s+(.+?)\s+MANAGED BY/i)?.[1]?.trim() ?? null;
  const township = text.match(/([A-Za-z]+ Township)/)?.[1] ?? null;
  const lease = text.match(/((?:open|cash|farm) lease[^.]+)/i)?.[1] ?? null;
  const sold = /sold for|sale price|purchased for/i.test(text);
  const price = num(text, /sold for\s+\$?([\d,]+(?:\.\d+)?)\s*(?:per acre|\/acre)/i);
  return {
    source: "Sullivan",
    url,
    name,
    county,
    township,
    acres,
    tillableAcres: tillable,
    pi,
    saleType: "auction",
    sellerType: normalizeSellerType(seller ?? name),
    sellerName: seller,
    auctionDate,
    auctionMethod: /live, online|online auction/i.test(text) ? "Online" : /in-person|live auction/i.test(text) ? "Live" : null,
    leaseStatus: lease,
    landUse: tillable != null && acres != null && tillable / acres < 0.85 ? "mixed" : "cropland",
    status: sold ? "sold" : "upcoming",
    actualSalePricePerAcre: price,
    motivationFlags: /estate|heirs|trust/i.test(`${seller} ${name}`) ? ["estate_trust"] : [],
  };
}

function toIso(month: string, day: string, year: string): string {
  const d = new Date(`${month} ${day}, ${year} UTC`);
  return Number.isNaN(d.getTime()) ? `${year}-01-01` : d.toISOString().slice(0, 10);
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
