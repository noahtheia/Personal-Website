import type { LandUse, PiTier, SellerType, SizeBucket } from "./types.ts";

const COUNTY_ALIASES: Record<string, string> = {
  lasalle: "La Salle",
  "la salle": "La Salle",
  mcdonough: "McDonough",
  mclean: "McLean",
  mchenry: "McHenry",
  dewitt: "De Witt",
  "de witt": "De Witt",
  "deWitt": "De Witt",
  stclair: "St. Clair",
  "st clair": "St. Clair",
  "st. clair": "St. Clair",
  rockisland: "Rock Island",
  "rock island": "Rock Island",
  jodaviess: "Jo Daviess",
  "jo daviess": "Jo Daviess",
  dekalb: "DeKalb",
};

export function isIllinoisCounty(name: string | null | undefined): boolean {
  const county = normalizeCounty(name);
  return Boolean(county && DRIVE_HOURS[county] != null);
}

export function normalizeCounty(name: string | null | undefined): string {
  if (!name) return "";
  const trimmed = name.replace(/\s+county$/i, "").trim();
  const key = trimmed.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
  if (COUNTY_ALIASES[key] || COUNTY_ALIASES[key.replace(/\s/g, "")]) {
    return COUNTY_ALIASES[key] ?? COUNTY_ALIASES[key.replace(/\s/g, "")];
  }
  return trimmed
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ")
    .replace(/\bMc([a-z])/g, (_, c: string) => `Mc${c.toUpperCase()}`);
}

export function piTier(pi: number | null | undefined): PiTier {
  if (pi == null || !Number.isFinite(pi)) return "unknown";
  if (pi >= 133) return "excellent";
  if (pi >= 117) return "good";
  if (pi >= 100) return "average";
  return "fair";
}

export function sizeBucket(acres: number | null | undefined): SizeBucket {
  if (acres == null || !Number.isFinite(acres)) return "unknown";
  if (acres < 80) return "<80 ac";
  if (acres <= 160) return "80-160 ac";
  return ">160 ac";
}

export function normalizeSellerType(raw: string | null | undefined): SellerType {
  const s = (raw ?? "").toLowerCase();
  if (!s) return "unknown";
  if (s.includes("no sale") || s.includes("no-sale")) return "no_sale";
  if (s.includes("estate") && s.includes("trust")) return "estate_trust";
  if (s.includes("estate") || /\b(?:heirs|executor)\b/.test(s)) return "estate";
  if (s.includes("trust")) return "trust";
  if (s.includes("llc") || s.includes("inc") || s.includes("corp")) return "llc";
  if (s.includes("other")) return "other";
  if (s.includes("unknown")) return "unknown";
  return "individual";
}

export function normalizeLandUse(raw: string | null | undefined): LandUse {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("mix")) return "mixed";
  if (s.includes("pasture") || s.includes("timber") || s.includes("recreat")) return "pasture";
  if (s.includes("crop") || s.includes("till")) return "cropland";
  return "unknown";
}

export function regionForCounty(county: string): string {
  const c = normalizeCounty(county);
  const west = new Set([
    "Adams", "Brown", "Calhoun", "Fulton", "Hancock", "Henderson", "Knox",
    "McDonough", "Mercer", "Pike", "Schuyler", "Warren", "Hancock",
  ]);
  const north = new Set([
    "Boone", "Bureau", "Carroll", "Cook", "DeKalb", "DuPage", "Grundy",
    "Henry", "Jo Daviess", "Kane", "Kendall", "Lake", "La Salle", "Lee",
    "McHenry", "Ogle", "Putnam", "Rock Island", "Stephenson", "Whiteside",
    "Will", "Winnebago",
  ]);
  if (west.has(c)) return "West";
  if (north.has(c)) return "North";
  return "Central";
}

/** Rough drive hours from downtown Chicago. Used only as a buy-box screen. */
export const DRIVE_HOURS: Record<string, number> = {
  Cook: 0.4, DuPage: 0.6, Lake: 0.8, Will: 0.8, Kane: 0.9, McHenry: 1.1,
  Kendall: 1.1, Grundy: 1.3, "La Salle": 1.6, DeKalb: 1.4, Boone: 1.6,
  Winnebago: 1.7, Ogle: 1.8, Lee: 1.9, Bureau: 2.1, Putnam: 2.0, Livingston: 1.8,
  Kankakee: 1.3, Iroquois: 1.8, Ford: 2.1, Champaign: 2.4, Vermilion: 2.6,
  McLean: 2.3, Woodford: 2.6, Tazewell: 2.8, Peoria: 2.9, Marshall: 2.5,
  Stark: 2.7, Knox: 3.2, Warren: 3.4, Henderson: 3.6, Mercer: 3.3, Henry: 2.8,
  "Rock Island": 3.0, Whiteside: 2.4, Carroll: 2.6, "Jo Daviess": 3.0,
  Stephenson: 2.3, Piatt: 2.6, Macon: 3.0, "De Witt": 2.7, Logan: 3.1,
  Sangamon: 3.4, Menard: 3.5, Cass: 3.8, Morgan: 3.8, Scott: 4.0, Greene: 4.3,
  Macoupin: 4.2, Montgomery: 4.0, Christian: 3.6, Shelby: 3.6, Moultrie: 3.2,
  Douglas: 2.8, Coles: 3.3, Edgar: 3.2, Clark: 3.6, Cumberland: 3.6,
  Effingham: 3.8, Fayette: 4.1, Bond: 4.4, Madison: 4.6, Jersey: 4.6,
  Calhoun: 4.8, Pike: 4.4, Adams: 4.6, Brown: 4.3, Schuyler: 4.0, Fulton: 3.5,
  Mason: 3.4, Hancock: 4.3, McDonough: 3.8, "St. Clair": 4.8, Monroe: 5.0,
  Randolph: 5.2, Washington: 4.6, Clinton: 4.5, Marion: 4.3, Clay: 4.2,
  Richland: 4.4, Jasper: 4.0, Crawford: 4.2, Lawrence: 4.6, Wayne: 4.8,
  Edwards: 4.8, Wabash: 4.8, Jefferson: 4.6, Franklin: 5.0, Perry: 5.0,
  Jackson: 5.4, Williamson: 5.4, Saline: 5.4, Gallatin: 5.4, White: 5.0,
  Hamilton: 5.0, Union: 5.8, Johnson: 5.8, Pope: 5.8, Hardin: 5.6,
  Alexander: 6.2, Pulaski: 6.0, Massac: 5.8,
};

export function driveHours(county: string): number | null {
  return DRIVE_HOURS[normalizeCounty(county)] ?? null;
}

export function isPreferredSeller(sellerType: SellerType): boolean {
  return sellerType === "estate" || sellerType === "trust" || sellerType === "estate_trust" || sellerType === "no_sale";
}
