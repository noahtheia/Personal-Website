import Link from "next/link";
import { notFound } from "next/navigation";
import { money, num, pct } from "@/lib/farmland/format";
import { userFacingError } from "@/lib/farmland/errors";
import { loadOpportunities } from "@/lib/farmland/sourcing/store";
import { EMPTY_DEAL } from "@/lib/farmland/return-inputs";
import { loadDeals, loadUnderwriting } from "@/lib/farmland/sourcing/settings";
import { DEFAULT_UNDERWRITING } from "@/lib/farmland/underwriting";
import { ErrorBanner } from "../../ErrorBanner";
import { priceFromQuery, ReturnPanel } from "../../ReturnPanel";

export const dynamic = "force-dynamic";

export default async function SourcingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; price?: string }>;
}) {
  const { id } = await params;
  const { error, price } = await searchParams;
  let row = null;
  let loadError: string | null = null;
  let assumptions = DEFAULT_UNDERWRITING;
  let deal = EMPTY_DEAL;
  try {
    const [rows, loaded, deals] = await Promise.all([loadOpportunities(), loadUnderwriting(), loadDeals()]);
    row = rows.find((item) => item.id === id) ?? null;
    assumptions = loaded;
    deal = deals.get(id) ?? EMPTY_DEAL;
  } catch (err) {
    loadError = userFacingError(err);
  }
  if (loadError) return <ErrorBanner error={loadError} />;
  if (!row) notFound();
  const score = row.score;
  const inputs = score?.returnInputs;

  return (
    <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
      <section className="min-w-0">
        <ErrorBanner error={error} />
        <p className="text-xs text-muted"><Link href="/admin/farmland/sourcing">Sourcing</Link> / {row.county}</p>
        <h2 className="mt-1 font-display text-xl font-semibold">{row.name}</h2>
        <p className="mt-1 text-sm text-muted">{row.sourceName} · {row.listingStatus} · {row.triageStatus}</p>
        <ul className="mt-2 text-xs">
          {row.sourceUrls.map((url) => (
            <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>
          ))}
        </ul>
        <dl className="mt-4 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
          <Item label="Acres" value={num(row.totalAcres, 2)} />
          <Item label="Tillable" value={num(row.overrideTillableAcres ?? row.tillableAcres, 2)} />
          <Item label="PI" value={num(row.overridePi ?? row.productivityIndex, 1)} />
          <Item label="Ask / acre" value={money(row.pricePerAcre)} />
          <Item label="Auction" value={row.auctionDate ?? "—"} />
          <Item label="Lease" value={row.farmLeaseStatus ?? "—"} />
          <Item label="Seller" value={row.sellerType ?? "—"} />
          <Item label="Sold / acre" value={money(row.soldPricePerAcre)} />
          <Item label="Drive hours" value={num(score?.driveHoursFromChicago, 1)} />
        </dl>

        {score ? (
          <div className="mt-6">
            <h3 className="font-display text-lg font-semibold">Model v{score.modelVersion} · worth a look {score.worthALook}</h3>
            <dl className="mt-3 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
              <Item label="Fair value / acre" value={money(score.fairValuePerAcre)} />
              <Item label="Range" value={`${money(score.fairValueLow)} – ${money(score.fairValueHigh)}`} />
              <Item label="Rent / tillable acre" value={money(score.expectedRentPerTillableAcre)} />
              <Item label="Discount vs fair" value={pct(score.discountVsFairValue)} />
            </dl>
            <ul className="mt-3 list-disc pl-5 text-xs">
              {score.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
            {score.completeness.length ? <p className="mt-2 text-xs text-muted">{score.completeness.join(" · ")}</p> : null}
            {score.cautions?.length ? (
              <ul className="mt-2 list-disc pl-5 text-xs text-[var(--negative)]">{score.cautions.map((item) => <li key={item}>{item}</li>)}</ul>
            ) : null}
            {inputs ? (
              <ReturnPanel farmId={row.id} kind="sourcing" inputs={inputs} assumptions={assumptions} askingPricePerAcre={row.pricePerAcre} testPricePerAcre={priceFromQuery(price)} deal={deal} />
            ) : <p className="mt-6 text-xs text-muted">Scored before returns were added. Save this farm or run ingest to calculate them.</p>}
            <div className="mt-6">
              <h3 className="font-display text-lg font-semibold">Power proximity</h3>
              <p className="mt-1 text-xs text-muted">Option value only. Not included in fair value. Distances use the county centroid unless parcel coordinates are known.</p>
              {score.power ? (
                <dl className="mt-2 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-3">
                  <Item label="Basis" value={score.power.basis} />
                  <Item label="Nearest substation" value={score.power.substationMiles == null ? "—" : `${score.power.substationMiles} mi`} />
                  <Item label="Nearest line" value={score.power.lineMiles == null ? "—" : `${score.power.lineMiles} mi · ${score.power.lineClass}`} />
                  <Item label="Nearest 230 kV+" value={score.power.line230Miles == null ? "—" : `${score.power.line230Miles} mi`} />
                  <Item label="Near power" value={score.power.nearPower ? "yes" : "no"} />
                </dl>
              ) : <p className="mt-2 text-xs text-muted">No county power lookup for this county.</p>}
            </div>
            <div className="mt-6">
              <h3 className="font-display text-lg font-semibold">Energy leases</h3>
              <p className="mt-1 text-xs text-muted">Only leases the listing states. Missing payments stay blank. Pore-space and CO2 leases are a caution, not a boost.</p>
              {score.energyLeases.length ? (
                <ul className="mt-2 text-xs">
                  {score.energyLeases.map((lease) => (
                    <li key={lease.type}>{lease.type.replace("_", " ")} · payment {lease.annualPayment ?? "not stated"} · acres {lease.acresAffected ?? "not stated"} · {lease.expiry ?? "term not stated"}</li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-xs text-muted">No energy lease stated on the listing.</p>}
              {score.energyLeaseValuePerAcre != null ? <p className="mt-2 text-xs">Stated lease income is worth about {money(score.energyLeaseValuePerAcre)} an acre at a {pct(assumptions.energyCapRate)} yield. Not in fair value or bids.</p> : null}
            </div>
            {score.compsUsed.length ? (
              <ul className="mt-3 text-xs text-muted">
                {score.compsUsed.map((comp) => (
                  <li key={comp.id}>{comp.county} {comp.saleDate} · {money(comp.pricePerAcre)}/ac · PI {num(comp.pi, 1)}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>

      <section>
        <h3 className="font-display text-lg font-semibold">Triage and overrides</h3>
        <form action="/api/admin/farmland/sourcing/update" method="post" className="mt-3 grid gap-2 font-sans text-xs">
          <input type="hidden" name="id" value={row.id} />
          <label>Status
            <select name="triage" defaultValue={row.triageStatus} className="mt-1 w-full border px-2 py-1">
              {["new", "reviewing", "pursue", "pass", "bid", "won", "lost"].map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
          </label>
          <label>PI override<input name="pi" defaultValue={row.overridePi ?? ""} className="mt-1 w-full border px-2 py-1" /></label>
          <label>Tillable acres override<input name="tillable" defaultValue={row.overrideTillableAcres ?? ""} className="mt-1 w-full border px-2 py-1" /></label>
          <label>Current lease rent / tillable acre<input name="rent" defaultValue={row.overrideRentPerAcre ?? ""} className="mt-1 w-full border px-2 py-1" /></label>
          <label>Notes<textarea name="notes" defaultValue={row.notesManual ?? ""} className="mt-1 w-full border px-2 py-1" rows={4} /></label>
          <button className="rounded-sm bg-[var(--accent)] px-3 py-1.5 text-white" type="submit">Save and re-score</button>
        </form>
      </section>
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
