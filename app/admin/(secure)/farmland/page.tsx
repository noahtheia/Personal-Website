import Link from "next/link";
import { championOf } from "@/lib/farmland/engine";
import { money, pct } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { ErrorBanner } from "./ErrorBanner";

export const dynamic = "force-dynamic";

export default async function FarmlandListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ county?: string; seller?: string; pass?: string; sort?: string }>;
}) {
  const q = await searchParams;
  const { db, error } = await loadDbForPage();
  const champion = db.modelVersions.find((m) => m.role === "champion") ?? (db.listings.length ? championOf(db) : null);
  const valuations = new Map(
    db.valuations.filter((v) => !champion || v.modelVersionId === champion.id).map((v) => [v.listingId, v]),
  );

  let rows = db.listings.map((listing) => ({ listing, valuation: valuations.get(listing.id) ?? null }));
  if (q.county) rows = rows.filter((r) => r.listing.county === q.county);
  if (q.seller) rows = rows.filter((r) => r.listing.sellerType === q.seller);
  if (q.pass === "pass") rows = rows.filter((r) => r.valuation?.flags.pass);
  if (q.pass === "fail") rows = rows.filter((r) => r.valuation && !r.valuation.flags.pass);

  const sort = q.sort ?? "name";
  rows.sort((a, b) => {
    if (sort === "county") return a.listing.county.localeCompare(b.listing.county);
    if (sort === "acres") return (b.listing.acres ?? 0) - (a.listing.acres ?? 0);
    if (sort === "maxbid") return (b.valuation?.maxBidPerAcre ?? 0) - (a.valuation?.maxBidPerAcre ?? 0);
    if (sort === "date") return (b.listing.auctionDate ?? "").localeCompare(a.listing.auctionDate ?? "");
    return a.listing.name.localeCompare(b.listing.name);
  });

  const counties = [...new Set(db.listings.map((l) => l.county))].sort();
  const sellers = [...new Set(db.listings.map((l) => l.sellerType))].sort();

  return (
    <div>
      <ErrorBanner error={error ?? undefined} />
      <p className="text-sm text-muted">
        {db.listings.length} listings · {db.comps.length} comps · champion {champion ? `v${champion.version}` : "none"} · store {process.env.SUPABASE_URL ? "Supabase" : "local"}
      </p>
      {db.listings.length === 0 ? (
        <p className="mt-6 text-sm">
          No listings yet. Open <Link href="/admin/farmland/import">Import</Link> and load the auction CSV, screen JSON, and rent notes.
        </p>
      ) : null}

      <form className="mt-4 flex flex-wrap gap-2 font-sans text-xs">
        <select name="county" defaultValue={q.county ?? ""} className="rounded-sm border border-rule bg-[var(--bg)] px-2 py-1">
          <option value="">All counties</option>
          {counties.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select name="seller" defaultValue={q.seller ?? ""} className="rounded-sm border border-rule bg-[var(--bg)] px-2 py-1">
          <option value="">All sellers</option>
          {sellers.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select name="pass" defaultValue={q.pass ?? ""} className="rounded-sm border border-rule bg-[var(--bg)] px-2 py-1">
          <option value="">Pass or fail</option>
          <option value="pass">Pass</option>
          <option value="fail">Fail</option>
        </select>
        <select name="sort" defaultValue={sort} className="rounded-sm border border-rule bg-[var(--bg)] px-2 py-1">
          <option value="name">Sort: name</option>
          <option value="county">Sort: county</option>
          <option value="acres">Sort: acres</option>
          <option value="maxbid">Sort: max bid</option>
          <option value="date">Sort: date</option>
        </select>
        <button className="rounded-sm border border-rule px-2 py-1" type="submit">Filter</button>
      </form>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[960px] border-collapse text-left font-sans text-xs">
          <thead>
            <tr className="border-b border-rule-strong text-muted">
              <th className="py-2 pr-3">Listing</th>
              <th className="py-2 pr-3">County</th>
              <th className="py-2 pr-3">Acres</th>
              <th className="py-2 pr-3">PI</th>
              <th className="py-2 pr-3">Ask</th>
              <th className="py-2 pr-3">Fair value</th>
              <th className="py-2 pr-3">Rent</th>
              <th className="py-2 pr-3">Yield</th>
              <th className="py-2 pr-3">Max bid</th>
              <th className="py-2 pr-3">IRR</th>
              <th className="py-2 pr-3">Screen</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ listing, valuation }) => (
              <tr key={listing.id} className="border-b border-rule">
                <td className="py-2 pr-3">
                  <Link href={`/admin/farmland/listings/${listing.id}`} className="!text-fg no-underline hover:!text-accent">
                    {listing.name}
                  </Link>
                  <div className="text-muted">{listing.sellerType} · {listing.source}</div>
                </td>
                <td className="py-2 pr-3">{listing.county}</td>
                <td className="py-2 pr-3">{listing.acres ?? "—"}</td>
                <td className="py-2 pr-3">{listing.pi ?? "—"}</td>
                <td className="py-2 pr-3">{money(listing.askingPricePerAcre)}</td>
                <td className="py-2 pr-3">{money(valuation?.fairValuePerAcre)}</td>
                <td className="py-2 pr-3">{money(valuation?.expectedRentPerAcre)}</td>
                <td className="py-2 pr-3">{pct(valuation?.yieldAtAsking ?? valuation?.yieldAtFairValue)}</td>
                <td className="py-2 pr-3">{money(valuation?.maxBidPerAcre)}</td>
                <td className="py-2 pr-3">{pct(valuation?.irrAtAsking ?? valuation?.irrAtFairValue)}</td>
                <td className="py-2 pr-3">{valuation ? (valuation.flags.pass ? "Pass" : "Fail") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
