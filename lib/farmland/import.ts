import { DEFAULT_ASSUMPTIONS } from "./assumptions.ts";
import { driveHours, normalizeCounty, normalizeLandUse, normalizeSellerType, piTier, regionForCounty } from "./counties.ts";
import { newId, nowIso, slugUrl } from "./ids.ts";
import { median } from "./math.ts";
import type {
  Comp,
  CountyRef,
  FarmlandDb,
  Listing,
  ModelVersion,
  PiTier,
  PiTierValue,
  SellerType,
} from "./types.ts";

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = (r[i] ?? "").trim();
    });
    return obj;
  });
}

export function parseAuctionCsv(text: string): Comp[] {
  return parseCsv(text).map((row, i) => {
    const county = normalizeCounty(row.county);
    const source = row.src || row.source || "import";
    const auction = row.auction || `row-${i + 1}`;
    const tract = row.tract || "1";
    return {
      id: `${source}:${auction}:${tract}`.toLowerCase(),
      source,
      auction,
      tract,
      county,
      region: row.region || regionForCounty(county),
      saleDate: row.date,
      seller: row.seller || null,
      sellerType: normalizeSellerType(row.sellerType || row.seller),
      acres: num(row.acres),
      pi: num(row.pi),
      pricePerAcre: num(row.price) ?? 0,
      nTracts: num(row.ntracts),
      method: row.method || null,
      landUse: normalizeLandUse(row.land),
      countyMedian: num(row.cmed),
      url: row.url || null,
      actualRentPerAcre: num(row.rent),
      tillableAcres: num(row.tillableAcres || row.till || row.tillable),
    } satisfies Comp;
  }).filter((c) => c.pricePerAcre > 0 && c.saleDate);
}

export function parseScreenJson(text: string): Listing[] {
  const data = JSON.parse(text) as Array<Record<string, unknown>>;
  const now = nowIso();
  return data.map((row) => {
    const name = String(row.name ?? row.id ?? "Listing");
    const sourceGuess = name.includes("Sullivan")
      ? "Sullivan"
      : name.includes("First Mid")
        ? "First Mid"
        : name.includes("Hertz")
          ? "Hertz"
          : name.includes("Busey")
            ? "Busey"
            : "screen";
    const sellerType: SellerType = /estate/i.test(name)
      ? "estate"
      : /trust/i.test(name)
        ? "trust"
        : /no sale/i.test(name)
          ? "no_sale"
          : "unknown";
    return {
      id: String(row.id ?? newId("lst")),
      source: sourceGuess,
      sourceId: String(row.id ?? ""),
      url: typeof row.url === "string" ? row.url : null,
      name,
      county: normalizeCounty(String(row.county ?? "")),
      township: typeof row.township === "string" ? row.township : null,
      acres: num(row.acres),
      tillableAcres: num(row.till),
      pi: num(row.pi),
      csr: num(row.csr),
      saleType: /no sale/i.test(name) ? "no_sale" : "auction",
      sellerType,
      sellerName: name,
      auctionDate: typeof row.date === "string" ? row.date : null,
      auctionMethod: null,
      askingPricePerAcre: num(row.ask),
      leaseStatus: null,
      tileNotes: null,
      crpNotes: null,
      windNotes: null,
      buildingNotes: null,
      motivationFlags: sellerType === "unknown" ? [] : [sellerType],
      landUse: "unknown",
      status: "upcoming",
      actualSalePricePerAcre: null,
      actualRentPerAcre: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
    } satisfies Listing;
  });
}

export function parseRentMarkdown(text: string): Map<string, { cash: number | null; irrigated: number | null; pasture: number | null }> {
  const out = new Map<string, { cash: number | null; irrigated: number | null; pasture: number | null }>();
  for (const line of text.split("\n")) {
    const m = line.match(/^\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|/);
    if (!m) continue;
    const county = normalizeCounty(m[1]);
    if (!county || county === "County") continue;
    const parseMoney = (s: string) => {
      const t = s.trim();
      if (!t || t === "-") return null;
      return num(t.replace("$", ""));
    };
    out.set(county, { cash: parseMoney(m[2]), irrigated: parseMoney(m[3]), pasture: parseMoney(m[4]) });
  }
  return out;
}

export function parseListingsCsv(text: string): Listing[] {
  const now = nowIso();
  return parseCsv(text).map((row) => ({
    id: row.id || newId("lst"),
    source: row.source || "manual",
    sourceId: row.sourceId || null,
    url: row.url || null,
    name: row.name || "Untitled listing",
    county: normalizeCounty(row.county),
    township: row.township || null,
    acres: num(row.acres),
    tillableAcres: num(row.tillableAcres || row.tillable),
    pi: num(row.pi),
    csr: num(row.csr),
    saleType: (row.saleType as Listing["saleType"]) || "unknown",
    sellerType: normalizeSellerType(row.sellerType),
    sellerName: row.sellerName || null,
    auctionDate: row.auctionDate || null,
    auctionMethod: row.auctionMethod || null,
    askingPricePerAcre: num(row.askingPricePerAcre || row.ask),
    leaseStatus: row.leaseStatus || null,
    tileNotes: row.tileNotes || null,
    crpNotes: row.crpNotes || null,
    windNotes: row.windNotes || null,
    buildingNotes: row.buildingNotes || null,
    motivationFlags: (row.motivationFlags || "").split("|").map((s) => s.trim()).filter(Boolean),
    landUse: normalizeLandUse(row.landUse),
    status: (row.status as Listing["status"]) || "upcoming",
    actualSalePricePerAcre: num(row.actualSalePricePerAcre),
    actualRentPerAcre: num(row.actualRentPerAcre),
    notes: row.notes || null,
    createdAt: now,
    updatedAt: now,
  }));
}

function upsertById<T extends { id: string }>(list: T[], item: T): void {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx >= 0) list[idx] = { ...list[idx], ...item };
  else list.push(item);
}

export function rebuildCountyRefs(db: FarmlandDb, rents?: ReturnType<typeof parseRentMarkdown>): void {
  const counties = new Map<string, CountyRef>();
  for (const existing of db.counties) counties.set(normalizeCounty(existing.county), existing);
  const add = (county: string, patch: Partial<CountyRef>) => {
    const key = normalizeCounty(county);
    const prev = counties.get(key) ?? {
      county: key,
      region: regionForCounty(key),
      medianSalePricePerAcre: null,
      usdaCashRent2026: null,
      usdaIrrigatedRent2026: null,
      usdaPastureRent2026: null,
      typicalPi: null,
      driveHoursFromChicago: driveHours(key),
    };
    counties.set(key, { ...prev, ...patch, county: key });
  };
  if (rents) {
    for (const [county, rent] of rents) {
      add(county, {
        usdaCashRent2026: rent.cash,
        usdaIrrigatedRent2026: rent.irrigated,
        usdaPastureRent2026: rent.pasture,
      });
    }
  }
  const byCounty = new Map<string, Comp[]>();
  for (const comp of db.comps) {
    const key = normalizeCounty(comp.county);
    byCounty.set(key, [...(byCounty.get(key) ?? []), comp]);
  }
  for (const listing of db.listings) add(listing.county, {});
  for (const [county, comps] of byCounty) {
    const prices = comps.map((c) => c.pricePerAcre);
    const pis = comps.map((c) => c.pi).filter((v): v is number => v != null);
    const medFromCsv = median(comps.map((c) => c.countyMedian).filter((v): v is number => v != null));
    add(county, {
      region: comps[0]?.region ?? regionForCounty(county),
      medianSalePricePerAcre: medFromCsv ?? median(prices),
      typicalPi: median(pis),
    });
  }
  db.counties = [...counties.values()].sort((a, b) => a.county.localeCompare(b.county));

  const tierBuckets = new Map<string, number[]>();
  for (const comp of db.comps) {
    const tier = piTier(comp.pi);
    if (tier === "unknown") continue;
    const region = comp.region ?? regionForCounty(comp.county);
    const key = `${region}|${tier}`;
    tierBuckets.set(key, [...(tierBuckets.get(key) ?? []), comp.pricePerAcre]);
    tierBuckets.set(`Illinois|${tier}`, [...(tierBuckets.get(`Illinois|${tier}`) ?? []), comp.pricePerAcre]);
  }
  const values: PiTierValue[] = [];
  for (const [key, prices] of tierBuckets) {
    const [region, tier] = key.split("|") as [string, PiTier];
    const m = median(prices);
    if (m != null) values.push({ region, tier, valuePerAcre: m, source: "median of seeded auction comps" });
  }
  db.piTierValues = values;
}

export function ensureChampion(db: FarmlandDb): ModelVersion {
  const champ = db.modelVersions.find((m) => m.role === "champion");
  if (champ) return champ;
  const created: ModelVersion = {
    id: newId("mdl"),
    version: 1,
    name: "v1 champion",
    role: "champion",
    method: "PI-adjusted comps blended with quality-tier values",
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    notes: "Initial transparent model.",
    createdAt: nowIso(),
    promotedAt: nowIso(),
  };
  db.modelVersions.push(created);
  return created;
}

export function importAuctionCsv(db: FarmlandDb, text: string): number {
  const comps = parseAuctionCsv(text);
  for (const comp of comps) upsertById(db.comps, comp);
  rebuildCountyRefs(db);
  return comps.length;
}

export function importScreenJson(db: FarmlandDb, text: string): number {
  const listings = parseScreenJson(text);
  const raw = JSON.parse(text) as Array<Record<string, unknown>>;
  for (const listing of listings) {
    const existing = db.listings.find((l) => l.id === listing.id || (listing.url && l.url && slugUrl(l.url) === slugUrl(listing.url)));
    if (existing) Object.assign(existing, { ...listing, id: existing.id, createdAt: existing.createdAt, updatedAt: nowIso() });
    else db.listings.push(listing);
  }
  rebuildCountyRefs(db);
  for (const row of raw) {
    const county = normalizeCounty(String(row.county ?? ""));
    const med = num(row.med);
    const rent = num(row.rent);
    const ref = db.counties.find((c) => c.county === county);
    if (!ref) continue;
    if (med != null && ref.medianSalePricePerAcre == null) ref.medianSalePricePerAcre = med;
    if (rent != null && ref.usdaCashRent2026 == null) ref.usdaCashRent2026 = rent;
  }
  return listings.length;
}

export function importRentMarkdown(db: FarmlandDb, text: string): number {
  const rents = parseRentMarkdown(text);
  rebuildCountyRefs(db, rents);
  return rents.size;
}

export function importListingsCsv(db: FarmlandDb, text: string): number {
  const listings = parseListingsCsv(text);
  for (const listing of listings) {
    const existing = listing.url
      ? db.listings.find((l) => l.url && slugUrl(l.url) === slugUrl(listing.url!))
      : db.listings.find((l) => l.id === listing.id);
    if (existing) Object.assign(existing, { ...listing, id: existing.id, createdAt: existing.createdAt, updatedAt: nowIso() });
    else db.listings.push(listing);
  }
  rebuildCountyRefs(db);
  return listings.length;
}
