import type { FarmlandDb } from "./types.ts";

export function emptyDb(): FarmlandDb {
  return {
    listings: [],
    comps: [],
    counties: [],
    piTierValues: [],
    modelVersions: [],
    valuations: [],
    scrapePages: [],
    forwardPredictions: [],
    backtests: [],
  };
}
