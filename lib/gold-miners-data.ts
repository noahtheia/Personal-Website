// Server-side access to the committed gold miners research and prices.
import minersJson from "@/data/gold-miners.json";
import pricesJson from "@/data/gold-miner-prices.json";
import {
  compsRow,
  defaultInputs,
  modelCompany,
  type CompanyResult,
  type CompsRow,
  type MinerCompany,
  type MinerPrices,
  type MinersFile,
  type Quote,
} from "@/lib/gold-miners";

const miners = minersJson as unknown as MinersFile;
const prices = pricesJson as unknown as MinerPrices;

export function minerPrices(): MinerPrices {
  return prices;
}

export function researchedAt(): string {
  return miners.researchedAt;
}

export function allMiners(): MinerCompany[] {
  return miners.companies;
}

export function getMiner(slug: string): MinerCompany | null {
  return miners.companies.find((c) => c.slug === slug) ?? null;
}

export function quoteFor(slug: string): Quote | null {
  return prices.quotes[slug] ?? null;
}

/** The company valued at today's gold price and the default assumptions. */
export function spotModel(company: MinerCompany): CompanyResult {
  return modelCompany(company, defaultInputs(prices.gold.price), quoteFor(company.slug));
}

export function compsRows(): CompsRow[] {
  return miners.companies.map((c) => compsRow(c, spotModel(c), quoteFor(c.slug)));
}
