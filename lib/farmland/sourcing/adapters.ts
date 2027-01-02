import { normalizeCounty } from "../counties.ts";
import { parseFirstMid } from "../ingest/firstmid.ts";
import { parseSullivan } from "../ingest/sullivan.ts";
import { decodeEntities } from "../ingest/http.ts";
import type { ParsedListing } from "../ingest/types.ts";
import {
  looksStale,
  NOTES_LIMIT,
  illinoisCounty,
  pageText,
  parseNumber,
  statedAcres,
  statedAskPerAcre,
  statedDate,
  statedLease,
  statedPi,
  statedPins,
  statedSaleType,
  statedSeller,
  statedSoldPrice,
  statedStatus,
  statedTillable,
  townshipSectionRange,
} from "./fields.ts";
import type { ParsedOpportunity, SourcingAdapter } from "./types.ts";

function blank(partial: Partial<ParsedOpportunity> & Pick<ParsedOpportunity, "sourceId" | "sourceName" | "sourceUrl" | "originalListingUrl" | "name">): ParsedOpportunity {
  return {
    saleType: null,
    listingStatus: "upcoming",
    state: null,
    county: null,
    townshipSectionRange: null,
    pins: [],
    totalAcres: null,
    tillableAcres: null,
    tracts: null,
    productivityIndex: null,
    askingPriceTotal: null,
    pricePerAcre: null,
    auctionDatetimeCt: null,
    auctionDate: null,
    bidDeadlineCt: null,
    buyerPremiumPct: null,
    farmLeaseStatus: null,
    sellerType: null,
    agentName: null,
    agentPhone: null,
    soldPricePerAcre: null,
    notes: null,
    ...partial,
  };
}

function fromListing(sourceId: string, sourceName: string, seed: string, parsed: ParsedListing): ParsedOpportunity {
  return blank({
    sourceId,
    sourceName,
    sourceUrl: seed,
    originalListingUrl: parsed.url,
    name: parsed.name,
    saleType: parsed.saleType === "auction" ? (parsed.auctionMethod === "Online" ? "auction_online" : "auction_live") : "private_treaty",
    listingStatus: parsed.status === "sold" ? "sold" : "upcoming",
    state: parsed.county ? "IL" : null,
    county: parsed.county || null,
    townshipSectionRange: parsed.township ?? null,
    totalAcres: parsed.acres ?? null,
    tillableAcres: parsed.tillableAcres ?? null,
    productivityIndex: parsed.pi ?? null,
    pricePerAcre: parsed.askingPricePerAcre ?? null,
    auctionDate: parsed.auctionDate ?? null,
    farmLeaseStatus: parsed.leaseStatus && /open/i.test(parsed.leaseStatus) ? "open" : parsed.leaseStatus ? "leased" : null,
    sellerType: parsed.sellerType === "estate" || parsed.sellerType === "trust" || parsed.sellerType === "estate_trust" ? (parsed.sellerType === "trust" ? "trust" : "estate") : null,
    soldPricePerAcre: parsed.actualSalePricePerAcre ?? null,
    notes: parsed.notes ?? null,
  });
}

export function parseGenericDetail(sourceId: string, sourceName: string, seed: string, html: string, url: string, knownAcres: number | null = null): ParsedOpportunity | null {
  const text = pageText(html);
  const title = decodeEntities(html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? url).replace(/\s+/g, " ").trim();
  const place = illinoisCounty(`${title} ${text}`);
  if (!place) return null;
  if (/\b(?:SD|IA|IN|MO|NE|WI|MN|KS|OH|South Dakota|Iowa|Indiana)\b/i.test(title) && !/\bIL\b|Illinois/i.test(title)) return null;
  const acres = knownAcres ?? statedAcres(title) ?? statedAcres(text);
  const status = statedStatus(text);
  const ask = status === "sold" ? null : statedAskPerAcre(text);
  return blank({
    sourceId,
    sourceName,
    sourceUrl: seed,
    originalListingUrl: url,
    name: title.split("|")[0]?.trim() || title,
    saleType: statedSaleType(title) ?? statedSaleType(text),
    listingStatus: status !== "sold" && looksStale(text) ? "expired" : status,
    state: "IL",
    county: place.county,
    townshipSectionRange: townshipSectionRange(text),
    pins: statedPins(text),
    totalAcres: acres,
    tillableAcres: statedTillable(text, acres),
    tracts: (() => {
      const m = text.match(/(\d+)\s+tracts?/i);
      return m ? Number(m[1]) : null;
    })(),
    productivityIndex: statedPi(text),
    pricePerAcre: ask,
    askingPriceTotal: ask != null && acres != null ? ask * acres : null,
    auctionDate: statedDate(text),
    farmLeaseStatus: statedLease(text),
    sellerType: statedSeller(`${title} ${text}`),
    soldPricePerAcre: statedSoldPrice(text),
    notes: text.slice(0, NOTES_LIMIT),
  });
}

function abs(base: string, href: string): string {
  return new URL(href, base).toString();
}

export function parseHertzIndex(html: string, pageUrl: string): ParsedOpportunity[] {
  const rows: ParsedOpportunity[] = [];
  const re = /"title":"([^"]+)","url":"([^"]+)","rendering":"[^"]*","start":"([^"]+)"/g;
  for (const match of html.matchAll(re)) {
    const title = match[1].replace(/\\\//g, "/");
    const place = title.match(/([A-Za-z. ]+?)\s+Co\.,\s*IL\s*-\s*([\d.]+)\s*Ac/i);
    if (!place) continue;
    const start = match[3];
    rows.push(blank({
      sourceId: "hertz",
      sourceName: "Hertz Real Estate Services",
      sourceUrl: pageUrl,
      originalListingUrl: abs("https://www.hertz.ag", match[2].replace(/\\\//g, "/")),
      name: title,
      saleType: /sealed/i.test(html.slice(Math.max(0, match.index - 200), match.index + 80)) ? "sealed_bid" : "auction_online",
      listingStatus: "upcoming",
      state: "IL",
      county: place[1].trim(),
      totalAcres: parseNumber(place[2]),
      auctionDatetimeCt: start,
      auctionDate: start.slice(0, 10),
    }));
  }
  return rows;
}

export function parseHighPointIndex(html: string, pageUrl: string): ParsedOpportunity[] {
  const rows: ParsedOpportunity[] = [];
  const re = /href="(https:\/\/www\.highpointlandcompany\.com\/properties\/[^"]+)"[^>]*title="([^"]+)"/gi;
  for (const match of html.matchAll(re)) {
    const title = match[2];
    const place = illinoisCounty(title);
    if (!place) continue;
    rows.push(blank({
      sourceId: "highpoint",
      sourceName: "High Point Land Company",
      sourceUrl: pageUrl,
      originalListingUrl: match[1],
      name: title,
      saleType: "auction_online",
      listingStatus: "upcoming",
      state: "IL",
      county: place.county,
      totalAcres: statedAcres(title),
    }));
  }
  return rows;
}

export function parseHeartlandIndex(html: string, pageUrl: string): ParsedOpportunity[] {
  const rows: ParsedOpportunity[] = [];
  const cleaned = html.replace(/<style[\s\S]*?<\/style>/gi, " ");
  const re = /href="(https:\/\/www\.hbtbank\.com\/farm\/[^"]+)"[\s\S]{0,400}?<h3[^>]*>([^<]+)<\/h3>[\s\S]{0,500}?([A-Za-z. ]+ County, IL)[\s\S]{0,800}?>([\d,.]+)/gi;
  for (const match of cleaned.matchAll(re)) {
    const place = illinoisCounty(match[3]);
    if (!place) continue;
    rows.push(blank({
      sourceId: "heartland",
      sourceName: "Heartland Bank Ag Services",
      sourceUrl: pageUrl,
      originalListingUrl: match[1],
      name: match[2].trim(),
      saleType: /auction/i.test(match[2]) ? "auction_live" : "private_treaty",
      listingStatus: "active",
      state: "IL",
      county: place.county,
      totalAcres: parseNumber(match[4]),
      sellerType: statedSeller(match[2]),
    }));
  }
  return rows;
}

export function parseFieldLevelIndex(html: string, pageUrl: string): ParsedOpportunity[] {
  const rows: ParsedOpportunity[] = [];
  const heading = /([A-Z][A-Za-z0-9 .'-]{2,60}?):\s*([A-Za-z.]+)\s+(?:Co\.|County)/g;
  const text = pageText(html);
  const heads = [...text.matchAll(heading)];
  for (let i = 0; i < heads.length; i++) {
    const head = heads[i];
    const name = head[1].replace(/\s+/g, " ").trim();
    if (/farmland|for sale|auctions|sold/i.test(name)) continue;
    const countyRaw = head[2].replace(/\.$/, "").replace(/^Samgamon$/i, "Sangamon");
    const county = countyRaw;
    const start = head.index ?? 0;
    const end = heads[i + 1]?.index ?? Math.min(text.length, start + 900);
    const block = text.slice(start, end);
    const acres = statedAcres(block) ?? statedAcres(name);
    if (acres == null) continue;
    const sold = /\bSOLD\b/.test(block) || /for \$[\d,]+ per acre/i.test(block);
    const pending = /\bpending\b/i.test(block);
    rows.push(blank({
      sourceId: "fieldlevel",
      sourceName: "Field Level Agriculture",
      sourceUrl: pageUrl,
      originalListingUrl: `${pageUrl}#${encodeURIComponent(name)}`,
      name,
      saleType: statedSaleType(block) ?? "private_treaty",
      listingStatus: sold ? "sold" : pending ? "pending" : /no sale/i.test(block) ? "active" : statedStatus(block),
      state: "IL",
      county,
      townshipSectionRange: townshipSectionRange(block),
      totalAcres: acres,
      tillableAcres: statedTillable(block, acres),
      productivityIndex: statedPi(block),
      pricePerAcre: sold ? null : statedAskPerAcre(block),
      auctionDate: statedDate(block),
      farmLeaseStatus: statedLease(block),
      sellerType: statedSeller(`${name} ${block}`),
      soldPricePerAcre: sold ? firstSoldAsk(block) : null,
      notes: block.slice(0, NOTES_LIMIT),
    }));
  }
  return rows;
}

function firstSoldAsk(text: string): number | null {
  const m = text.match(/\$([\d,]+)\s+per acre/i);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function discoverIllinoisLinks(html: string, pageUrl: string, pattern: RegExp): string[] {
  const urls = new Set<string>();
  for (const match of html.matchAll(/href="([^"]+)"/gi)) {
    const url = abs(pageUrl, match[1]);
    if (pattern.test(url)) urls.add(url.split("#")[0]);
  }
  return [...urls];
}

export const SOURCING_ADAPTERS: SourcingAdapter[] = [
  {
    id: "sullivan",
    label: "Sullivan Auctioneers",
    group: "major",
    seedPages: ["https://sullivanauctioneers.com/", "https://sullivanauctioneers.com/land-listings"],
    discover: (html) => [...new Set([...html.matchAll(/href="(\/auction\/[^"?#]+)"/gi)].map((m) => `https://sullivanauctioneers.com${m[1]}`))].filter((u) => !/equipment|tractor/i.test(u)),
    parseDetail: (html, url) => {
      const parsed = parseSullivan(html, url);
      return parsed ? fromListing("sullivan", "Sullivan Auctioneers", "https://sullivanauctioneers.com/", parsed) : null;
    },
    detailLimit: 20,
  },
  {
    id: "firstmid",
    label: "First Mid Ag Services",
    group: "major",
    seedPages: ["https://www.firstmidag.com/farms-for-sale/", "https://www.firstmidag.com/illinois-farms-for-sale/"],
    discover: (html) => [...new Set([...html.matchAll(/href="(https:\/\/www\.firstmidag\.com\/listing\/[^"?#]+)"/gi)].map((m) => m[1]))],
    parseDetail: (html, url) => {
      const parsed = parseFirstMid(html, url);
      if (!parsed?.county) return null;
      return fromListing("firstmid", "First Mid Ag Services", "https://www.firstmidag.com/farms-for-sale/", parsed);
    },
    detailLimit: 20,
  },
  {
    id: "hertz",
    label: "Hertz Real Estate Services",
    group: "major",
    seedPages: ["https://www.hertz.ag/real-estate/auctions"],
    parseIndex: parseHertzIndex,
    readDetailPages: true,
    detailLimit: 10,
  },
  {
    id: "farmersnational",
    label: "Farmers National Company",
    group: "major",
    seedPages: [],
    sitemapUrls: [
      "https://www.farmersnational.com/real-estate/sitemaps-1-section-fncRealEstateProperties-4-sitemap-p1.xml",
      "https://www.farmersnational.com/real-estate/sitemaps-1-section-fncRealEstateProperties-4-sitemap-p2.xml",
      "https://www.farmersnational.com/real-estate/sitemaps-1-section-fncRealEstateProperties-4-sitemap-p3.xml",
      "https://www.farmersnational.com/real-estate/sitemaps-1-section-fncRealEstateProperties-4-sitemap-p4.xml",
      "https://www.farmersnational.com/real-estate/sitemaps-1-section-fncRealEstateProperties-4-sitemap-p5.xml",
    ],
    parseDetail: (html, url) => parseGenericDetail("farmersnational", "Farmers National Company", "https://www.farmersnational.com/real-estate/properties", html, url),
    detailLimit: 20,
  },
  {
    id: "peoples",
    label: "Peoples Company",
    group: "major",
    seedPages: ["https://peoplescompany.com/listings?state=IL"],
    discover: (html, pageUrl) => discoverIllinoisLinks(html, pageUrl, /peoplescompany\.com\/listings\/(?:land|auction)-[^"]*illinois/i),
    parseDetail: (html, url) => parseGenericDetail("peoples", "Peoples Company", "https://peoplescompany.com/listings?state=IL", html, url),
    detailLimit: 10,
  },
  {
    id: "highpoint",
    label: "High Point Land Company",
    group: "major",
    seedPages: ["https://www.highpointlandcompany.com/land/auctions/"],
    parseIndex: parseHighPointIndex,
    readDetailPages: true,
    detailLimit: 10,
  },
  {
    id: "heartland",
    label: "Heartland Bank Ag Services",
    group: "major",
    seedPages: ["https://www.hbtbank.com/business/agricultural-services/farms-for-sale/"],
    parseIndex: parseHeartlandIndex,
    readDetailPages: true,
    detailLimit: 10,
  },
  {
    id: "schrader",
    label: "Schrader Real Estate & Auction",
    group: "major",
    seedPages: ["https://www.schraderauction.com/auctions/farm_ranch"],
    discover: (html, pageUrl) => discoverIllinoisLinks(html, pageUrl, /schraderauction\.com\/auctions\/[^"]*illinois/i),
    parseDetail: (html, url) => parseGenericDetail("schrader", "Schrader Real Estate & Auction", "https://www.schraderauction.com/auctions/farm_ranch", html, url),
    detailLimit: 8,
  },
  {
    id: "worrell",
    label: "Worrell Land Services",
    group: "major",
    seedPages: ["https://worrell-landservices.com/listings/auctions/"],
    discover: (html, pageUrl) => discoverIllinoisLinks(html, pageUrl, /worrell-landservices\.com\/(?!listings|real-estate|feed)[^"]*(?:illinois|-il\/)/i),
    parseDetail: (html, url) => parseGenericDetail("worrell", "Worrell Land Services", "https://worrell-landservices.com/listings/auctions/", html, url),
    detailLimit: 8,
  },
  {
    id: "mgw",
    label: "Martin, Goodrich & Waddell",
    group: "major",
    seedPages: ["https://mgw.us.com/real-estate/"],
    discover: (html, pageUrl) => discoverIllinoisLinks(html, pageUrl, /mgw\.us\.com\/listings\//i),
    parseDetail: (html, url) => parseGenericDetail("mgw", "Martin, Goodrich & Waddell", "https://mgw.us.com/real-estate/", html, url),
    detailLimit: 8,
  },
  {
    id: "fieldlevel",
    label: "Field Level Agriculture",
    group: "local",
    seedPages: ["https://fieldlevelag.com/forsale"],
    parseIndex: parseFieldLevelIndex,
  },
  {
    id: "ranchandfarm",
    label: "Ranch & Farm Auctions",
    group: "aggregator",
    seedPages: ["https://ranchandfarmauctions.com/auctions?state=IL"],
    discover: (html, pageUrl) => discoverIllinoisLinks(html, pageUrl, /ranchandfarmauctions\.com\/auction-event\/[^"]*-il-/i),
    parseDetail: (html, url) => parseGenericDetail("ranchandfarm", "Ranch & Farm Auctions", "https://ranchandfarmauctions.com/auctions?state=IL", html, url),
    detailLimit: 8,
  },
];

/** Sources checked live and recorded as coverage gaps when they block or hide listings. */
export const KNOWN_GAPS: { id: string; label: string; reason: string }[] = [
  { id: "landandfarm", label: "Land And Farm", reason: "HTTP 403 to the identified crawler" },
  { id: "landwatch", label: "LandWatch", reason: "HTTP 403 to the identified crawler" },
  { id: "landcom", label: "Land.com", reason: "HTTP 403 to the identified crawler" },
  { id: "landsearch", label: "LandSearch", reason: "HTTP 403 to the identified crawler" },
  { id: "farmflip", label: "FarmFlip", reason: "HTTP 403 to the identified crawler" },
  { id: "acrevalue", label: "AcreValue", reason: "HTTP 403 to the identified crawler" },
  { id: "countrylife", label: "Country Life Today", reason: "robots.txt does not allow crawling its listings" },
  { id: "landbrokermls", label: "LandBrokerMLS", reason: "HTTP 429 rate limited" },
  { id: "halderman", label: "Halderman", reason: "Upcoming-auction page renders listings with JavaScript; HTML has no listing links" },
  { id: "murraywise", label: "Murray Wise Associates", reason: "Site says the firm now operates under Peoples Company" },
  { id: "busey", label: "Busey Farm Brokerage", reason: "Listings are PDF brochures, not structured listing pages" },
];

/** Listing pages changed in the last `days` days, oldest first, so a saved position always moves toward newer pages. */
export function recentFarmersNational(xml: string, now = new Date(), days = 30): { url: string; changed: string }[] {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  return [...xml.matchAll(/<loc>(https:\/\/www\.farmersnational\.com\/real-estate\/properties\/l-\d+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)]
    .map((m) => ({ url: m[1], changed: new Date(m[2]).toISOString() }))
    .filter((row) => row.changed >= since)
    .sort((a, b) => a.changed.localeCompare(b.changed) || a.url.localeCompare(b.url));
}

/** Fill gaps in a calendar row from its own listing page. The calendar wins where both state a fact. */
export function withDetail(row: ParsedOpportunity, html: string): ParsedOpportunity {
  const detail = parseGenericDetail(row.sourceId, row.sourceName, row.sourceUrl, html, row.originalListingUrl, row.totalAcres);
  if (!detail || (detail.county && row.county && normalizeCounty(detail.county) !== normalizeCounty(row.county))) return row;
  const merged = { ...detail };
  for (const [key, value] of Object.entries(row)) {
    if (value != null && !(Array.isArray(value) && value.length === 0)) Object.assign(merged, { [key]: value });
  }
  const closed = detail.listingStatus === "sold" || detail.listingStatus === "pending" || detail.listingStatus === "expired";
  return { ...merged, listingStatus: closed ? detail.listingStatus : row.listingStatus };
}
