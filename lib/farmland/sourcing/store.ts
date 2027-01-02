import fs from "node:fs";
import path from "node:path";
import { FarmlandStoreError, isProductionRuntime } from "../errors.ts";
import { supabaseConfigured, supabaseFetchJson } from "./supabase.ts";
import type { Opportunity, SourceHealth, SourcingRunSummary } from "./types.ts";

const LOCAL_PATH = path.join(process.cwd(), ".cache", "farmland", "sourcing.json");

type LocalFile = {
  opportunities: Opportunity[];
  health: SourceHealth[];
  runs: SourcingRunSummary[];
};

function empty(): LocalFile {
  return { opportunities: [], health: [], runs: [] };
}

function localPath(): string {
  return process.env.FARMLAND_SOURCING_PATH || LOCAL_PATH;
}

function refuse(): never {
  throw new FarmlandStoreError(
    "Production cannot use the local sourcing file. Set SUPABASE_URL and SUPABASE_SECRET_KEY and run the sourcing migration.",
    "sourcing local store refused in production",
  );
}

function readLocal(): LocalFile {
  if (isProductionRuntime()) refuse();
  const file = localPath();
  if (!fs.existsSync(file)) return empty();
  return JSON.parse(fs.readFileSync(file, "utf8")) as LocalFile;
}

function writeLocal(data: LocalFile): void {
  if (isProductionRuntime()) refuse();
  const file = localPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

type OppRow = Record<string, unknown>;

function toRow(row: Opportunity): OppRow {
  return {
    id: row.id,
    dedupe_key: row.dedupeKey,
    source_id: row.sourceId,
    source_name: row.sourceName,
    source_url: row.sourceUrl,
    original_listing_url: row.originalListingUrl,
    source_urls: row.sourceUrls,
    name: row.name,
    sale_type: row.saleType,
    listing_status: row.listingStatus,
    triage_status: row.triageStatus,
    state: row.state,
    county: row.county,
    township_section_range: row.townshipSectionRange,
    pins: row.pins,
    total_acres: row.totalAcres,
    tillable_acres: row.tillableAcres,
    tracts: row.tracts,
    productivity_index: row.productivityIndex,
    asking_price_total: row.askingPriceTotal,
    price_per_acre: row.pricePerAcre,
    auction_datetime_ct: row.auctionDatetimeCt,
    auction_date: row.auctionDate,
    bid_deadline_ct: row.bidDeadlineCt,
    buyer_premium_pct: row.buyerPremiumPct,
    farm_lease_status: row.farmLeaseStatus,
    seller_type: row.sellerType,
    agent_name: row.agentName,
    agent_phone: row.agentPhone,
    sold_price_per_acre: row.soldPricePerAcre,
    notes: row.notes,
    notes_manual: row.notesManual,
    override_pi: row.overridePi,
    override_tillable_acres: row.overrideTillableAcres,
    override_rent_per_acre: row.overrideRentPerAcre,
    score: row.score,
    flagged: row.score?.flagged ?? false,
    date_first_seen: row.dateFirstSeen,
    date_last_checked: row.dateLastChecked,
    status_history: row.statusHistory,
    updated_at: new Date().toISOString(),
  };
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fromRow(row: OppRow): Opportunity {
  return {
    id: String(row.id),
    dedupeKey: String(row.dedupe_key ?? ""),
    sourceId: String(row.source_id ?? ""),
    sourceName: String(row.source_name ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    originalListingUrl: String(row.original_listing_url ?? ""),
    sourceUrls: Array.isArray(row.source_urls) ? row.source_urls.map(String) : [],
    name: String(row.name ?? ""),
    saleType: (row.sale_type as Opportunity["saleType"]) ?? null,
    listingStatus: (row.listing_status as Opportunity["listingStatus"]) ?? "upcoming",
    triageStatus: (row.triage_status as Opportunity["triageStatus"]) ?? "new",
    state: (row.state as string) ?? null,
    county: (row.county as string) ?? null,
    townshipSectionRange: (row.township_section_range as string) ?? null,
    pins: Array.isArray(row.pins) ? row.pins.map(String) : [],
    totalAcres: num(row.total_acres),
    tillableAcres: num(row.tillable_acres),
    tracts: num(row.tracts),
    productivityIndex: num(row.productivity_index),
    askingPriceTotal: num(row.asking_price_total),
    pricePerAcre: num(row.price_per_acre),
    auctionDatetimeCt: (row.auction_datetime_ct as string) ?? null,
    auctionDate: row.auction_date ? String(row.auction_date).slice(0, 10) : null,
    bidDeadlineCt: (row.bid_deadline_ct as string) ?? null,
    buyerPremiumPct: num(row.buyer_premium_pct),
    farmLeaseStatus: (row.farm_lease_status as Opportunity["farmLeaseStatus"]) ?? null,
    sellerType: (row.seller_type as Opportunity["sellerType"]) ?? null,
    agentName: (row.agent_name as string) ?? null,
    agentPhone: (row.agent_phone as string) ?? null,
    soldPricePerAcre: num(row.sold_price_per_acre),
    notes: (row.notes as string) ?? null,
    notesManual: (row.notes_manual as string) ?? null,
    overridePi: num(row.override_pi),
    overrideTillableAcres: num(row.override_tillable_acres),
    overrideRentPerAcre: num(row.override_rent_per_acre),
    score: (row.score as Opportunity["score"]) ?? null,
    dateFirstSeen: String(row.date_first_seen ?? ""),
    dateLastChecked: String(row.date_last_checked ?? ""),
    statusHistory: Array.isArray(row.status_history) ? (row.status_history as Opportunity["statusHistory"]) : [],
  };
}

export async function loadOpportunities(): Promise<Opportunity[]> {
  if (supabaseConfigured()) {
    const rows = await supabaseFetchJson<OppRow[]>("sourcing_opportunities?select=*&order=date_last_checked.desc");
    return rows.map(fromRow);
  }
  return readLocal().opportunities;
}

export async function saveOpportunities(rows: Opportunity[]): Promise<void> {
  if (supabaseConfigured()) {
    if (rows.length === 0) return;
    await supabaseFetchJson("sourcing_opportunities", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.map(toRow)),
    });
    return;
  }
  const data = readLocal();
  data.opportunities = rows;
  writeLocal(data);
}

export async function loadHealth(): Promise<SourceHealth[]> {
  if (supabaseConfigured()) {
    const rows = await supabaseFetchJson<Record<string, unknown>[]>("sourcing_source_health?select=*");
    return rows.map((row) => ({
      sourceId: String(row.source_id),
      label: String(row.label ?? ""),
      group: (row.group_name as SourceHealth["group"]) ?? "major",
      lastCheckedAt: (row.last_checked_at as string) ?? null,
      lastSuccessAt: (row.last_success_at as string) ?? null,
      lastStatus: (row.last_status as SourceHealth["lastStatus"]) ?? null,
      lastError: (row.last_error as string) ?? null,
      lastCount: num(row.last_count),
      cursor: (row.cursor as string) ?? null,
    }));
  }
  return readLocal().health;
}

export async function saveHealth(rows: SourceHealth[]): Promise<void> {
  if (supabaseConfigured()) {
    if (rows.length === 0) return;
    await supabaseFetchJson("sourcing_source_health", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows.map((row) => ({
        source_id: row.sourceId,
        label: row.label,
        group_name: row.group,
        last_checked_at: row.lastCheckedAt,
        last_success_at: row.lastSuccessAt,
        last_status: row.lastStatus,
        last_error: row.lastError,
        last_count: row.lastCount,
        cursor: row.cursor,
        updated_at: new Date().toISOString(),
      }))),
    });
    return;
  }
  const data = readLocal();
  data.health = rows;
  writeLocal(data);
}

export async function saveRun(run: SourcingRunSummary): Promise<void> {
  if (supabaseConfigured()) {
    await supabaseFetchJson("sourcing_runs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: run.id,
        started_at: run.startedAt,
        finished_at: run.finishedAt,
        trigger: run.trigger,
        summary: run,
      }),
    });
    return;
  }
  const data = readLocal();
  data.runs = [...data.runs, run].slice(-20);
  writeLocal(data);
}
