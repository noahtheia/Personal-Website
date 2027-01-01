import type { Listing } from "../types.ts";

export type ParsedListing = Partial<Listing> & {
  url: string;
  name: string;
  source: string;
};

export type SourceAdapter = {
  id: string;
  label: string;
  listingUrl: RegExp;
  discover: (html: string, pageUrl: string) => string[];
  seedPages: string[];
  parse: (html: string, url: string) => ParsedListing | null;
};
