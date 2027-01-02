import { championOf } from "../engine.ts";
import { newId, nowIso } from "../ids.ts";
import { politeFetch } from "../ingest/http.ts";
import { loadDb, saveDb } from "../store.ts";
import { KNOWN_GAPS, recentFarmersNational, SOURCING_ADAPTERS, withDetail } from "./adapters.ts";
import { sendFlaggedDigest } from "./alerts.ts";
import { dedupeKey, findDuplicate } from "./dedupe.ts";
import { feedSoldOpportunity } from "./feedback.ts";
import { scoreOpportunity } from "./score.ts";
import { loadDeals, loadUnderwriting } from "./settings.ts";
import { loadHealth, loadOpportunities, saveHealth, saveOpportunities, saveRun } from "./store.ts";
import type { Opportunity, ParsedOpportunity, SourceGroup, SourceHealth, SourcingAdapter, SourcingRunSummary } from "./types.ts";

/** Leaves room for one slow page, scoring, and saving inside the 60-second function limit. */
const TIME_BUDGET_MS = 36_000;

export function sourceDue(group: SourceGroup, lastCheckedAt: string | null, now = new Date()): boolean {
  if (!lastCheckedAt) return true;
  const ageH = (now.getTime() - Date.parse(lastCheckedAt)) / 36e5;
  const month = now.getUTCMonth() + 1;
  const peak = month >= 11 || month <= 3;
  if (group === "major") return peak ? ageH >= 12 : ageH >= 84;
  if (group === "aggregator") return ageH >= 20;
  return ageH >= 144;
}

export function mergeParsed(existing: Opportunity | undefined, parsed: ParsedOpportunity, now: string): Opportunity {
  // A calendar row has no listing text. It cannot reopen a farm whose own page said it was closed.
  const closed = existing?.listingStatus === "sold" || (parsed.notes == null && (existing?.listingStatus === "pending" || existing?.listingStatus === "expired"));
  const listingStatus = existing && closed && (parsed.listingStatus === "upcoming" || parsed.listingStatus === "active") ? existing.listingStatus : parsed.listingStatus;
  const statusHistory = existing?.statusHistory ? [...existing.statusHistory] : [];
  if (existing && existing.listingStatus !== listingStatus) {
    statusHistory.push({ at: now, from: existing.listingStatus, to: listingStatus });
  }
  const sourceUrls = [...new Set([...(existing?.sourceUrls ?? []), parsed.originalListingUrl])];
  return {
    ...parsed,
    id: existing?.id ?? newId("opp"),
    dedupeKey: dedupeKey(parsed),
    sourceUrls,
    tillableAcres: parsed.tillableAcres ?? (existing?.tillableAcres || null),
    productivityIndex: parsed.productivityIndex ?? existing?.productivityIndex ?? null,
    farmLeaseStatus: parsed.farmLeaseStatus ?? existing?.farmLeaseStatus ?? null,
    pricePerAcre: parsed.pricePerAcre ?? existing?.pricePerAcre ?? null,
    soldPricePerAcre: parsed.soldPricePerAcre ?? existing?.soldPricePerAcre ?? null,
    totalAcres: parsed.totalAcres ?? existing?.totalAcres ?? null,
    auctionDate: parsed.auctionDate ?? existing?.auctionDate ?? null,
    sellerType: parsed.sellerType ?? existing?.sellerType ?? null,
    notes: parsed.notes ?? existing?.notes ?? null,
    listingStatus,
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

type Collected = { rows: ParsedOpportunity[]; cursor: string | null };

/** What is left of a list after the saved position. Starts over when the position is unknown or was the last item. */
export function remainingAfter<T>(items: T[], cursor: string | null, keyOf: (item: T) => string): T[] {
  const at = cursor ? items.findIndex((item) => keyOf(item) === cursor) : -1;
  return at < 0 || at === items.length - 1 ? items : items.slice(at + 1);
}

/** Visit items until the limit or the deadline. Returns the position to continue from, or null once the list is finished. */
async function visit<T>(items: T[], keyOf: (item: T) => string, opts: { cursor: string | null; limit: number; deadline: number }, each: (item: T) => Promise<void>): Promise<string | null> {
  const left = remainingAfter(items, opts.cursor, keyOf);
  let last = opts.cursor;
  let done = 0;
  for (const item of left) {
    if (done >= opts.limit || Date.now() > opts.deadline) break;
    await each(item);
    last = keyOf(item);
    done += 1;
  }
  return done >= left.length ? null : last;
}

/** One bad page is skipped. It must not hide the other listings from the same firm. */
async function pageOrNull(url: string): Promise<string | null> {
  try {
    const page = await politeFetch(url);
    return page.status < 400 ? page.html : null;
  } catch {
    return null;
  }
}

async function collect(adapter: SourcingAdapter, health: SourceHealth | undefined, deadline: number): Promise<Collected> {
  const rows: ParsedOpportunity[] = [];
  const saved = health?.cursor ?? null;
  const limit = adapter.detailLimit ?? 8;

  if (adapter.sitemapUrls?.length) {
    const recent: { url: string; changed: string }[] = [];
    for (const sitemap of adapter.sitemapUrls) {
      const page = await politeFetch(sitemap);
      if (page.status >= 400) throw new Error(`HTTP ${page.status} for ${sitemap}`);
      recent.push(...recentFarmersNational(page.html));
    }
    recent.sort((a, b) => a.changed.localeCompare(b.changed) || a.url.localeCompare(b.url));
    const start = saved?.includes("|") ? saved : null;
    let position = start;
    for (const item of recent.filter((row) => !position || `${row.changed}|${row.url}` > position).slice(0, limit)) {
      if (Date.now() > deadline) break;
      const html = await pageOrNull(item.url);
      // This position never comes back around, so stop at a failed page and retry it next run. Skip it if it is the first page tried.
      if (html == null && position !== start) break;
      position = `${item.changed}|${item.url}`;
      const parsed = html ? adapter.parseDetail?.(html, item.url) : null;
      if (parsed?.state === "IL" && parsed.county) rows.push(parsed);
    }
    return { rows, cursor: position };
  }

  const discovered: string[] = [];
  const indexed: ParsedOpportunity[] = [];
  for (const seed of adapter.seedPages) {
    const page = await politeFetch(seed);
    if (page.status >= 400) throw new Error(`HTTP ${page.status} for ${seed}`);
    if (adapter.parseIndex) indexed.push(...adapter.parseIndex(page.html, seed));
    if (adapter.discover) discovered.push(...adapter.discover(page.html, seed));
  }

  let cursor: string | null = null;
  if (indexed.length && adapter.readDetailPages) {
    const detailed = new Map<ParsedOpportunity, ParsedOpportunity>();
    cursor = await visit(indexed, (row) => row.originalListingUrl, { cursor: saved, limit, deadline }, async (row) => {
      const html = await pageOrNull(row.originalListingUrl);
      if (html) detailed.set(row, withDetail(row, html));
    });
    rows.push(...indexed.map((row) => detailed.get(row) ?? row));
  } else rows.push(...indexed);

  const parseDetail = adapter.parseDetail;
  if (discovered.length && parseDetail) {
    cursor = await visit([...new Set(discovered)], (url) => url, { cursor: saved, limit, deadline }, async (url) => {
      const html = await pageOrNull(url);
      const parsed = html ? parseDetail(html, url) : null;
      if (parsed?.county && (parsed.state == null || parsed.state === "IL")) rows.push(parsed);
    });
  }
  return { rows, cursor };
}

/** An auction that has passed without a stated price is over, whatever the page still says. */
export function settleStatus(parsed: ParsedOpportunity, today: string): ParsedOpportunity {
  const open = parsed.listingStatus === "upcoming" || parsed.listingStatus === "active";
  return open && parsed.auctionDate && parsed.auctionDate < today ? { ...parsed, listingStatus: "expired" } : parsed;
}

export async function runSourcing(opts: { trigger: string; force?: boolean; budgetMs?: number } ): Promise<SourcingRunSummary> {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? TIME_BUDGET_MS);
  const now = nowIso();
  const db = await loadDb();
  const champion = championOf(db);
  const [underwriting, deals] = await Promise.all([loadUnderwriting(), loadDeals()]);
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

  // A half-read list is due again at once. A sitemap position is kept forever, so it does not count as half-read.
  const due = SOURCING_ADAPTERS.filter((adapter) => opts.force || (!adapter.sitemapUrls && health.get(adapter.id)?.cursor != null) || sourceDue(adapter.group, health.get(adapter.id)?.lastCheckedAt ?? null));
  // Each firm is a different site with its own crawl delay, so firms are read side by side and pages within a firm one at a time.
  const fetched = await Promise.all(
    due.map((adapter) =>
      collect(adapter, health.get(adapter.id), deadline).then(
        (collected) => ({ adapter, collected, error: null as unknown }),
        (error: unknown) => ({ adapter, collected: null, error }),
      ),
    ),
  );

  const today = now.slice(0, 10);
  for (const { adapter, collected, error } of fetched) {
    const previous = health.get(adapter.id);
    try {
      if (!collected) throw error;
      for (const found of collected.rows) {
        if (!found.county) continue;
        const parsed = settleStatus(found, today);
        const existing = findDuplicate(opportunities, parsed);
        // A farm first seen after it sold or expired is not an opportunity.
        if (!existing && (parsed.listingStatus === "sold" || parsed.listingStatus === "expired")) continue;
        const merged = mergeParsed(existing, parsed, now);
        const wasFlagged = existing?.score?.flagged ?? false;
        merged.score = scoreOpportunity(merged, db, champion, new Date(), underwriting, deals.get(merged.id));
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
  opportunities = opportunities.map((row) => {
    if ((row.listingStatus === "upcoming" || row.listingStatus === "active") && row.auctionDate && row.auctionDate < today && row.dateLastChecked < now) {
      return { ...row, listingStatus: "expired", statusHistory: [...row.statusHistory, { at: now, from: row.listingStatus, to: "expired" }] };
    }
    return row;
  });

  // Farms scored before returns existed, or on an earlier champion, are brought up to date without waiting for their page to be read again.
  for (const row of opportunities) {
    if ((!row.score?.returnInputs || row.score.modelVersionId !== champion.id) && row.listingStatus !== "sold" && row.listingStatus !== "expired") {
      row.score = scoreOpportunity(row, db, champion, new Date(), underwriting, deals.get(row.id));
    }
  }

  await saveOpportunities(opportunities);
  await saveHealth([...health.values()]);
  summary.finishedAt = nowIso();
  summary.flaggedNew = newlyFlagged.length;
  await saveRun(summary);
  await sendFlaggedDigest(newlyFlagged);
  return summary;
}

/** Re-score one farm, or every open farm after the return target or costs change. */
export async function rescore(id?: string): Promise<void> {
  const [db, rows, underwriting, deals] = await Promise.all([loadDb(), loadOpportunities(), loadUnderwriting(), loadDeals()]);
  const champion = championOf(db);
  const targets = rows.filter((row) => (id ? row.id === id : row.listingStatus !== "sold" && row.listingStatus !== "expired"));
  if (id && targets.length === 0) throw new Error("Opportunity not found");
  for (const row of targets) row.score = scoreOpportunity(row, db, champion, new Date(), underwriting, deals.get(row.id));
  await saveOpportunities(rows);
}
