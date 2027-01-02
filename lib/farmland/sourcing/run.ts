import { championOf } from "../engine.ts";
import { newId, nowIso } from "../ids.ts";
import { politeFetch } from "../ingest/http.ts";
import { loadDb, saveDb } from "../store.ts";
import { KNOWN_GAPS, SOURCING_ADAPTERS } from "./adapters.ts";
import { sendFlaggedDigest } from "./alerts.ts";
import { dedupeKey, findDuplicate } from "./dedupe.ts";
import { feedSoldOpportunity } from "./feedback.ts";
import { scoreOpportunity } from "./score.ts";
import { loadUpgradeAssumptions } from "./settings.ts";
import { loadHealth, loadOpportunities, saveHealth, saveOpportunities, saveRun } from "./store.ts";
import type { Opportunity, ParsedOpportunity, SourceGroup, SourceHealth, SourcingAdapter, SourcingRunSummary } from "./types.ts";

const TIME_BUDGET_MS = 45_000;

export function sourceDue(group: SourceGroup, lastCheckedAt: string | null, now = new Date()): boolean {
  if (!lastCheckedAt) return true;
  const ageH = (now.getTime() - Date.parse(lastCheckedAt)) / 36e5;
  const month = now.getUTCMonth() + 1;
  const peak = month >= 11 || month <= 3;
  if (group === "major") return peak ? ageH >= 12 : ageH >= 84;
  if (group === "aggregator") return ageH >= 20;
  return ageH >= 144;
}

function mergeParsed(existing: Opportunity | undefined, parsed: ParsedOpportunity, now: string): Opportunity {
  const statusHistory = existing?.statusHistory ? [...existing.statusHistory] : [];
  if (existing && existing.listingStatus !== parsed.listingStatus) {
    statusHistory.push({ at: now, from: existing.listingStatus, to: parsed.listingStatus });
  }
  const sourceUrls = [...new Set([...(existing?.sourceUrls ?? []), parsed.originalListingUrl])];
  return {
    ...parsed,
    id: existing?.id ?? newId("opp"),
    dedupeKey: dedupeKey(parsed),
    sourceUrls,
    tillableAcres: parsed.tillableAcres ?? existing?.tillableAcres ?? null,
    productivityIndex: parsed.productivityIndex ?? existing?.productivityIndex ?? null,
    farmLeaseStatus: parsed.farmLeaseStatus ?? existing?.farmLeaseStatus ?? null,
    pricePerAcre: parsed.pricePerAcre ?? existing?.pricePerAcre ?? null,
    soldPricePerAcre: parsed.soldPricePerAcre ?? existing?.soldPricePerAcre ?? null,
    listingStatus: parsed.listingStatus === "upcoming" && existing?.listingStatus === "sold" ? "sold" : parsed.listingStatus,
    triageStatus: existing?.triageStatus ?? "new",
    notesManual: existing?.notesManual ?? null,
    overridePi: existing?.overridePi ?? null,
    overrideTillableAcres: existing?.overrideTillableAcres ?? null,
    overrideRentPerAcre: existing?.overrideRentPerAcre ?? null,
    score: existing?.score ?? null,
    dateFirstSeen: existing?.dateFirstSeen ?? now,
    dateLastChecked: now,
    statusHistory,
  };
}

async function collect(adapter: SourcingAdapter, health: SourceHealth | undefined, deadline: number): Promise<{ rows: ParsedOpportunity[]; cursor: string | null }> {
  const rows: ParsedOpportunity[] = [];
  let cursor = health?.cursor ?? null;
  if (adapter.sitemapUrls?.length) {
    const urls: string[] = [];
    for (const sitemap of adapter.sitemapUrls) {
      if (Date.now() > deadline) break;
      const page = await politeFetch(sitemap);
      if (page.status >= 400) throw new Error(`HTTP ${page.status} for ${sitemap}`);
      for (const loc of page.html.matchAll(/<loc>(https:\/\/www\.farmersnational\.com\/real-estate\/properties\/[^<]+)<\/loc>/g)) {
        urls.push(loc[1]);
      }
    }
    const start = cursor ? Math.max(0, urls.indexOf(cursor) + 1) : 0;
    const slice = urls.slice(start, start + (adapter.detailLimit ?? 8));
    for (const url of slice) {
      if (Date.now() > deadline) break;
      const page = await politeFetch(url);
      cursor = url;
      if (page.status >= 400 || !adapter.parseDetail) continue;
      const parsed = adapter.parseDetail(page.html, url);
      if (parsed?.state === "IL" && parsed.county) rows.push(parsed);
    }
    if (slice.length === 0) cursor = null;
    return { rows, cursor };
  }

  const discovered: string[] = [];
  for (const seed of adapter.seedPages) {
    if (Date.now() > deadline) break;
    const page = await politeFetch(seed);
    if (page.status >= 400) throw new Error(`HTTP ${page.status} for ${seed}`);
    if (adapter.parseIndex) rows.push(...adapter.parseIndex(page.html, seed));
    if (adapter.discover) discovered.push(...adapter.discover(page.html, seed));
  }
  const limit = adapter.detailLimit ?? 8;
  for (const url of [...new Set(discovered)].slice(0, limit)) {
    if (Date.now() > deadline) break;
    if (!adapter.parseDetail) break;
    const page = await politeFetch(url);
    if (page.status >= 400) continue;
    const parsed = adapter.parseDetail(page.html, url);
    if (parsed?.county && (parsed.state == null || parsed.state === "IL")) rows.push(parsed);
  }
  return { rows, cursor: null };
}

export async function runSourcing(opts: { trigger: string; force?: boolean; budgetMs?: number } ): Promise<SourcingRunSummary> {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? TIME_BUDGET_MS);
  const now = nowIso();
  const db = await loadDb();
  const champion = championOf(db);
  const upgradeAssumptions = await loadUpgradeAssumptions();
  let opportunities = await loadOpportunities();
  const healthRows = await loadHealth();
  const health = new Map(healthRows.map((row) => [row.sourceId, row]));
  const summary: SourcingRunSummary = {
    id: newId("srun"),
    startedAt: now,
    finishedAt: now,
    trigger: opts.trigger,
    sources: [],
    upserted: 0,
    flaggedNew: 0,
  };
  const newlyFlagged: Opportunity[] = [];

  for (const gap of KNOWN_GAPS) {
    if (!health.has(gap.id)) {
      health.set(gap.id, {
        sourceId: gap.id,
        label: gap.label,
        group: "aggregator",
        lastCheckedAt: now,
        lastSuccessAt: null,
        lastStatus: "failed",
        lastError: gap.reason,
        lastCount: 0,
        cursor: null,
      });
    }
  }

  const due = SOURCING_ADAPTERS.filter((adapter) => opts.force || sourceDue(adapter.group, health.get(adapter.id)?.lastCheckedAt ?? null));
  due.sort((a, b) => (health.get(a.id)?.lastCheckedAt ?? "").localeCompare(health.get(b.id)?.lastCheckedAt ?? ""));

  for (const adapter of due) {
    if (Date.now() > deadline) {
      summary.sources.push({ sourceId: adapter.id, status: "skipped", count: 0, error: "Time budget reached; next run continues" });
      continue;
    }
    const previous = health.get(adapter.id);
    try {
      const collected = await collect(adapter, previous, deadline);
      for (const parsed of collected.rows) {
        if (!parsed.county) continue;
        const existing = findDuplicate(opportunities, parsed);
        const merged = mergeParsed(existing, parsed, now);
        const wasFlagged = existing?.score?.flagged ?? false;
        merged.score = scoreOpportunity(merged, db, champion, new Date(), upgradeAssumptions);
        if (merged.score.flagged && !wasFlagged) newlyFlagged.push(merged);
        if (existing) opportunities = opportunities.map((row) => (row.id === existing.id ? merged : row));
        else opportunities.push(merged);
        summary.upserted += 1;
        if (feedSoldOpportunity(db, merged)) await saveDb(db);
      }
      health.set(adapter.id, {
        sourceId: adapter.id,
        label: adapter.label,
        group: adapter.group,
        lastCheckedAt: now,
        lastSuccessAt: now,
        lastStatus: "ok",
        lastError: null,
        lastCount: collected.rows.length,
        cursor: collected.cursor,
      });
      summary.sources.push({ sourceId: adapter.id, status: "ok", count: collected.rows.length, error: null });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Source failed";
      health.set(adapter.id, {
        sourceId: adapter.id,
        label: adapter.label,
        group: adapter.group,
        lastCheckedAt: now,
        lastSuccessAt: previous?.lastSuccessAt ?? null,
        lastStatus: "failed",
        lastError: message,
        lastCount: previous?.lastCount ?? null,
        cursor: previous?.cursor ?? null,
      });
      summary.sources.push({ sourceId: adapter.id, status: "failed", count: 0, error: message });
    }
  }

  // Expire upcoming rows whose auction date passed and that were not refreshed.
  const today = now.slice(0, 10);
  opportunities = opportunities.map((row) => {
    if ((row.listingStatus === "upcoming" || row.listingStatus === "active") && row.auctionDate && row.auctionDate < today && row.dateLastChecked < now) {
      return { ...row, listingStatus: "expired", statusHistory: [...row.statusHistory, { at: now, from: row.listingStatus, to: "expired" }] };
    }
    return row;
  });

  await saveOpportunities(opportunities);
  await saveHealth([...health.values()]);
  summary.finishedAt = nowIso();
  summary.flaggedNew = newlyFlagged.length;
  await saveRun(summary);
  await sendFlaggedDigest(newlyFlagged);
  return summary;
}

export async function rescoreOpportunity(id: string): Promise<Opportunity> {
  const db = await loadDb();
  const champion = championOf(db);
  const rows = await loadOpportunities();
  const row = rows.find((item) => item.id === id);
  if (!row) throw new Error("Opportunity not found");
  row.score = scoreOpportunity(row, db, champion, new Date(), await loadUpgradeAssumptions());
  row.dateLastChecked = nowIso();
  await saveOpportunities(rows);
  return row;
}
