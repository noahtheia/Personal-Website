import { normalizeCounty, normalizeSellerType } from "../counties.ts";
import { htmlToText } from "./http.ts";
import type { ParsedListing, SourceAdapter } from "./types.ts";

function num(text: string, re: RegExp): number | null {
  const m = text.match(re);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function parseFirstMid(html: string, url: string): ParsedListing | null {
  const text = htmlToText(html);
  if (!/Acres:|Farmland/i.test(text)) return null;
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.replace(/\s+-\s+First Mid.*$/i, "").trim() ?? url;
  const county = normalizeCounty(text.match(/County:\s*([A-Za-z. ]+),\s*IL/i)?.[1] ?? "");
  const acres = num(text, /Acres:\s*([\d,.]+)/i) ?? num(text, /([\d,.]+)\s*\+\/-\s*acres/i);
  const tillable = num(text, /([\d,.]+)\s+FSA tillable acres/i) ?? num(text, /([\d,.]+)\s+tillable/i);
  const pi = num(text, /([\d.]+)\s+soil PI/i) ?? num(text, /PI rating[, ]+([\d.]+)/i);
  const dateMatch = text.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/i);
  const auctionDate = dateMatch ? new Date(`${dateMatch[1]} ${dateMatch[2]}, ${dateMatch[3]} UTC`).toISOString().slice(0, 10) : null;
  const ask = num(text, /Listing price:\s*\$?([\d,]+)/i);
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
    askingPricePerAcre: ask && acres ? (ask > 1000 && acres > 0 && ask / acres > 1000 ? ask / acres : ask) : ask,
    leaseStatus: /open tenancy/i.test(text) ? "Open tenancy" : null,
    landUse: tillable != null && acres != null && tillable / acres < 0.85 ? "mixed" : "cropland",
    status: "upcoming",
    motivationFlags: /estate|trust/i.test(title) ? ["estate_trust"] : [],
  };
}

export const firstMidAdapter: SourceAdapter = {
  id: "firstmid",
  label: "First Mid Ag Services",
  listingUrl: /^https?:\/\/(www\.)?firstmidag\.com\/listing\/[^/?#]+/i,
  seedPages: [
    "https://www.firstmidag.com/farmland-for-sale/",
    "https://www.firstmidag.com/illinois-farms-for-sale/",
  ],
  discover(html) {
    const hrefs = [...html.matchAll(/href="(https:\/\/www\.firstmidag\.com\/listing\/[^"?#]+)"/gi)].map((m) => m[1]);
    return [...new Set(hrefs)];
  },
  parse: parseFirstMid,
};
