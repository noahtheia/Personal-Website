import Link from "next/link";
import { notFound } from "next/navigation";
import { money, num, pct } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { userFacingError } from "@/lib/farmland/errors";
import { buildReturnInputs, croplandValue, EMPTY_DEAL, listingClues } from "@/lib/farmland/return-inputs";
import { loadDeals, loadUnderwriting } from "@/lib/farmland/sourcing/settings";
import { DEFAULT_UNDERWRITING } from "@/lib/farmland/underwriting";
import { ErrorBanner } from "../../ErrorBanner";
import { priceFromQuery, ReturnPanel } from "../../ReturnPanel";

export const dynamic = "force-dynamic";

export default async function ListingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; price?: string }>;
}) {
  const { id } = await params;
  const { error, price } = await searchParams;
  const loaded = await loadDbForPage();
  const db = loaded.db;
  if (loaded.error) {
    return <ErrorBanner error={loaded.error} />;
  }
  const listing = db.listings.find((l) => l.id === id);
  if (!listing) notFound();
  const champion = db.modelVersions.find((m) => m.role === "champion");
  const valuation = db.valuations.find((v) => v.listingId === listing.id && (!champion || v.modelVersionId === champion.id));
  let assumptions = DEFAULT_UNDERWRITING;
  let deal = EMPTY_DEAL;
  let settingsError: string | null = null;
  try {
    const [loadedAssumptions, deals] = await Promise.all([loadUnderwriting(), loadDeals()]);
    assumptions = loadedAssumptions;
    deal = deals.get(listing.id) ?? EMPTY_DEAL;
  } catch (err) {
    settingsError = userFacingError(err);
  }
  const inputs = valuation && champion
    ? buildReturnInputs({
        listing,
        fairValuePerAcre: valuation.fairValuePerAcre,
        croplandValuePerAcre: croplandValue(listing, { comps: db.comps, counties: db.counties, piTierValues: db.piTierValues, model: champion }),
        counties: db.counties,
        model: champion,
        clues: listingClues(listing),
        deal,
      })
    : null;
  const forward = db.forwardPredictions.filter((p) => p.listingId === listing.id);

  return (
    <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
      <section className="min-w-0">
        <ErrorBanner error={error ?? settingsError ?? undefined} />
        <p className="text-xs text-muted"><Link href="/admin/farmland">Listings</Link> / {listing.id}</p>
        <h2 className="mt-1 font-display text-xl font-semibold">{listing.name}</h2>
        <p className="mt-1 text-sm text-muted">
          {listing.county}{listing.township ? ` · ${listing.township}` : ""} · {listing.sellerType} · {listing.status}
        </p>
        {listing.url ? <p className="mt-1 text-xs"><a href={listing.url} target="_blank" rel="noreferrer">{listing.url}</a></p> : null}

        <dl className="mt-4 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
          <Item label="Acres" value={num(listing.acres, 2)} />
          <Item label="Tillable" value={num(listing.tillableAcres, 2)} />
          <Item label="PI" value={num(listing.pi, 1)} />
          <Item label="Ask / acre" value={money(listing.askingPricePerAcre)} />
          <Item label="Auction" value={listing.auctionDate ?? "—"} />
          <Item label="Method" value={listing.auctionMethod ?? "—"} />
          <Item label="Lease" value={listing.leaseStatus ?? "—"} />
          <Item label="Land use" value={listing.landUse} />
          <Item label="Actual sale" value={money(listing.actualSalePricePerAcre)} />
        </dl>

        {valuation ? (
          <div className="mt-6">
            <h3 className="font-display text-lg font-semibold">Valuation · model v{valuation.assumptionVersion}</h3>
            <p className="mt-1 text-xs text-muted">
              Expected error band from the backtest for similar segments: ±{pct(valuation.expectedErrorPct)}
              {valuation.expectedErrorLow != null ? ` (${money(valuation.expectedErrorLow)}–${money(valuation.expectedErrorHigh)})` : ""}
            </p>
            <dl className="mt-3 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
              <Item label="Fair value / acre" value={money(valuation.fairValuePerAcre)} />
              <Item label="Confidence range" value={`${money(valuation.fairValueLow)} – ${money(valuation.fairValueHigh)}`} />
              <Item label="$ / PI point" value={num(valuation.dollarsPerPi, 1)} />
              <Item label="Tier value" value={money(valuation.tierValuePerAcre)} />
              <Item label="Expected rent" value={money(valuation.expectedRentPerAcre)} />
            </dl>
            <p className="mt-2 text-xs text-muted">{valuation.dollarsPerPiSource} · {valuation.rentSource}</p>
            {valuation.v3 ? (
              <dl className="mt-3 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
                <Item label="As-is fair value / acre" value={money(valuation.v3.asIsFairValuePerAcre)} />
                <Item label="Energy lease value / acre" value={money(valuation.v3.energyLeaseValuePerAcre)} />
                <Item label="Location precision" value={valuation.v3.locationPrecision} />
              </dl>
            ) : null}
            {valuation.flags.inBuyBox ? null : <p className="mt-2 text-xs text-[var(--negative)]">Outside the drive-time limit from Chicago.</p>}
            {valuation.notes.filter((n) => !/IRR hurdle/.test(n)).map((n) => <p key={n} className="mt-1 text-xs text-muted">{n}</p>)}

            {inputs ? <ReturnPanel farmId={listing.id} kind="listings" inputs={inputs} assumptions={assumptions} askingPricePerAcre={listing.askingPricePerAcre} testPricePerAcre={priceFromQuery(price)} deal={deal} /> : null}
          </div>
        ) : (
          <p className="mt-6 text-sm text-muted">No valuation yet. Import data or run a revalue from Settings.</p>
        )}
      </section>

      <aside className="space-y-6">
        <section>
          <h3 className="font-display text-base font-semibold">Comps used</h3>
          <ul className="mt-2 divide-y divide-rule text-xs">
            {(valuation?.compsUsed ?? []).map((c) => (
              <li key={c.id} className="py-2">
                {c.county} · {c.saleDate} · {num(c.acres, 1)} ac · PI {num(c.pi, 1)} · {money(c.pricePerAcre)}/ac
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3 className="font-display text-base font-semibold">Forward prediction</h3>
          {forward.length === 0 ? <p className="mt-2 text-xs text-muted">No frozen prediction yet.</p> : (
            <ul className="mt-2 space-y-2 text-xs">
              {forward.map((p) => (
                <li key={p.id} className="rounded-sm border border-rule p-2">
                  Frozen {p.predictedAt.slice(0, 10)} · {money(p.predictedPricePerAcre)}
                  {p.actualPricePerAcre != null ? ` · actual ${money(p.actualPricePerAcre)} · error ${pct(p.pctError)}` : " · awaiting result"}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="font-display text-base font-semibold">Record sale result</h3>
          <form action="/api/admin/farmland/result" method="post" className="mt-2 space-y-2 font-sans text-xs">
            <input type="hidden" name="listingId" value={listing.id} />
            <label className="block">Actual $/acre
              <input name="price" type="number" step="1" required className="mt-1 w-full rounded-sm border border-rule px-2 py-1" />
            </label>
            <label className="block">Actual rent / acre
              <input name="rent" type="number" step="1" className="mt-1 w-full rounded-sm border border-rule px-2 py-1" />
            </label>
            <button className="rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1 font-semibold" type="submit">Save result</button>
          </form>
        </section>
      </aside>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
