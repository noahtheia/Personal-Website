import { normalizeCounty } from "../counties.ts";
import type { Opportunity, ParsedOpportunity } from "./types.ts";

export function acresClose(a: number | null, b: number | null): boolean {
  if (a == null || b == null || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= 0.01;
}

function normPlace(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function dedupeKey(row: Pick<ParsedOpportunity, "county" | "townshipSectionRange" | "pins" | "totalAcres" | "auctionDate">): string {
  const county = normalizeCounty(row.county ?? "").toLowerCase();
  const place = row.pins.length ? [...row.pins].sort().join("+") : normPlace(row.townshipSectionRange);
  const acres = row.totalAcres != null ? row.totalAcres.toFixed(2) : "";
  return [county, place, acres, row.auctionDate ?? ""].join("|");
}

function tokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !["farm", "auction", "acres", "county", "illinois", "land", "sale"].includes(w)),
  );
}

export function fuzzyMatch(a: ParsedOpportunity, b: Pick<Opportunity, "county" | "totalAcres" | "auctionDate" | "name" | "pins" | "townshipSectionRange">): boolean {
  if (normalizeCounty(a.county ?? "") !== normalizeCounty(b.county ?? "")) return false;
  if (!acresClose(a.totalAcres, b.totalAcres)) return false;
  if (a.pins.length && b.pins.length && a.pins.some((pin) => b.pins.includes(pin))) return true;
  if (a.townshipSectionRange && b.townshipSectionRange && normPlace(a.townshipSectionRange) === normPlace(b.townshipSectionRange)) {
    if (!a.auctionDate || !b.auctionDate || a.auctionDate === b.auctionDate) return true;
  }
  if (a.auctionDate && b.auctionDate && a.auctionDate !== b.auctionDate) return false;
  const left = tokens(a.name);
  const right = tokens(b.name);
  let overlap = 0;
  for (const token of left) if (right.has(token)) overlap += 1;
  return overlap >= 1 || (!a.auctionDate && !b.auctionDate);
}

export function findDuplicate(rows: Opportunity[], incoming: ParsedOpportunity): Opportunity | undefined {
  const key = dedupeKey(incoming);
  const sameUrl = !incoming.originalListingUrl.includes("#") && !/\/forsale\/?$/.test(incoming.originalListingUrl);
  return rows.find((row) => row.dedupeKey === key || fuzzyMatch(incoming, row) || (sameUrl && row.sourceUrls.includes(incoming.originalListingUrl)));
}
