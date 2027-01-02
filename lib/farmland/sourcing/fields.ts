import { isIllinoisCounty, normalizeCounty } from "../counties.ts";
import { htmlToText } from "../ingest/http.ts";
import type { LeaseStatus, OpportunityListingStatus, OpportunitySaleType, SellerKind } from "./types.ts";

const MONTHS: Record<string, string> = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
  jan: "01", feb: "02", mar: "03", apr: "04", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

export function pageText(html: string): string {
  return htmlToText(html);
}

export function parseNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(/,/g, "").replace(/[±+]/g, "").replace(/\.$/, ""));
  return Number.isFinite(n) ? n : null;
}

export function firstNumber(text: string, re: RegExp): number | null {
  const m = text.match(re);
  return m ? parseNumber(m[1]) : null;
}

/** PI only when the page states a productivity index. */
export function statedPi(text: string): number | null {
  return (
    firstNumber(text, /productivity index\s*\(PI\)\s*(?:of|is|:)?\s*([\d.]+)/i) ??
    firstNumber(text, /\b(?:soil\s+)?PI(?:\s+rating)?\s*(?:of|is|:)?\s*([\d.]+)/i) ??
    firstNumber(text, /([\d.]+)\s+(?:soil\s+)?PI\b/i)
  );
}

/** Tillable acres only when the page states them. */
export function statedTillable(text: string): number | null {
  return (
    firstNumber(text, /([\d,.]+)\s+(?:FSA\s+)?tillable acres/i) ??
    firstNumber(text, /([\d,.]+)\s+(?:NHEL\s+)?cropland acres/i) ??
    firstNumber(text, /tillable acres[:\s]+([\d,.]+)/i)
  );
}

export function statedAcres(text: string): number | null {
  const n =
    firstNumber(text, /([\d,.]+)\s*(?:\+\/-|±)\s*(?:tax(?:able)?\s+|total\s+)?acres?\b/i) ??
    firstNumber(text, /([\d,.]+)\s*(?:tax(?:able)?\s+)?acres?\b/i) ??
    firstNumber(text, /acres[:\s]+([\d,.]+)/i);
  if (n == null || n <= 0 || n > 5000) return null;
  return n;
}

export function statedLease(text: string): LeaseStatus {
  if (/\bopen (?:tenancy|lease)\b|\blease is open\b|\bno tenant\b/i.test(text)) return "open";
  if (/\bleased\b|\btenant in place\b|\bcash lease\b/i.test(text)) return "leased";
  return null;
}

export function statedSeller(text: string): SellerKind {
  if (/\bforeclos|\blender\b|\bbank[- ]owned\b/i.test(text)) return "lender";
  if (/\bestate\b|\bheirs\b|\bexecutor\b/i.test(text)) return "estate";
  if (/\btrust\b/i.test(text)) return "trust";
  if (/\bcounty\b.*\bsurplus\b|\bgovernment\b|\bUSDA\b/i.test(text)) return "government";
  return null;
}

export function statedSaleType(text: string): OpportunitySaleType | null {
  if (/sealed bid/i.test(text)) return "sealed_bid";
  if (/online auction|virtual|online only|online bidding/i.test(text)) return "auction_online";
  if (/auction/i.test(text)) return "auction_live";
  if (/asking|for sale|private/i.test(text)) return "private_treaty";
  return null;
}

export function statedStatus(text: string): OpportunityListingStatus {
  if (/status\s+sold\b|\bsold!/i.test(text)) return "sold";
  if (/status\s+pending\b/i.test(text)) return "pending";
  if (/\bexpired\b|\bwithdrawn\b/i.test(text)) return "expired";
  if (/status\s+available\b/i.test(text)) return "active";
  if (/auction/i.test(text)) return "upcoming";
  return "active";
}

export function statedSoldPrice(text: string): number | null {
  return firstNumber(text, /sold for\s+\$?([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*acre/i);
}

export function statedAskPerAcre(text: string): number | null {
  return (
    firstNumber(text, /asking\s+\$?([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*acre/i) ??
    firstNumber(text, /\$([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*acres?/i)
  );
}

export function statedDate(text: string): string | null {
  const labeled = text.match(/auction date[:\s]+(?:[A-Za-z]+day,?\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i);
  if (labeled) return isoDate(labeled[3] ?? "2027", MONTHS[labeled[1].toLowerCase()], labeled[2]);
  const long = text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(202[6-9])/i);
  if (long) return isoDate(long[3], MONTHS[long[1].toLowerCase()], long[2]);
  const short = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i);
  if (short) return isoDate(short[3], MONTHS[short[1].toLowerCase()], short[2]);
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (slash) {
    const year = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return isoDate(year, slash[1].padStart(2, "0"), slash[2]);
  }
  return null;
}

function isoDate(year: string, month: string | undefined, day: string): string | null {
  if (!month) return null;
  return `${year}-${month}-${day.padStart(2, "0")}`;
}

export function illinoisCounty(text: string): { county: string; state: "IL" } | null {
  const countyName = String.raw`((?:De Witt|Rock Island|Jo Daviess|La Salle|St\.? Clair)|[A-Z][a-z]+|[A-Z]{2,})`;
  const patterns = [
    new RegExp(String.raw`${countyName}\s+County,\s*(?:IL|Illinois)\b`, "i"),
    new RegExp(String.raw`${countyName}\s+Co\.?,?\s*IL\b`, "i"),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && isIllinoisCounty(m[1])) return { county: normalizeCounty(m[1]), state: "IL" };
  }
  if (/\bIllinois\b|\bIL\b/.test(text)) {
    const bare = text.match(new RegExp(String.raw`${countyName}\s+County\b`, "i"));
    if (bare && isIllinoisCounty(bare[1])) return { county: normalizeCounty(bare[1]), state: "IL" };
  }
  return null;
}

export function looksOutsideIllinois(text: string): boolean {
  if (illinoisCounty(text)) return false;
  return /\b(?:Iowa|Indiana|Missouri|Nebraska|Wisconsin|Minnesota|Kansas|Ohio|IA|IN|MO|NE|WI|MN|KS|OH)\b/.test(text);
}

export function townshipSectionRange(text: string): string | null {
  const m = text.match(/Section\s+(\d+)\s*,?\s*Township\s+(\d+\s*[NS])\s*,?\s*Range\s+(\d+\s*[EW])/i);
  if (m) return `Sec ${m[1]} T${m[2].replace(/\s+/g, "")} R${m[3].replace(/\s+/g, "")}`;
  const township = text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+Township\b/);
  return township ? `${township[1]} Township` : null;
}

export function statedPins(text: string): string[] {
  return [...text.matchAll(/\b\d{2}-\d{2}-\d{3}-\d{3}\b/g)].map((m) => m[0]);
}

export function restrictedOwnership(state: string | null | undefined): boolean {
  return ["IA", "KS", "ND", "SD", "MN"].includes((state ?? "").toUpperCase());
}
