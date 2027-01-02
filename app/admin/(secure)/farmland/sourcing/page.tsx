import Link from "next/link";
import { money, num, pct } from "@/lib/farmland/format";
import { userFacingError } from "@/lib/farmland/errors";
import { KNOWN_GAPS, SOURCING_ADAPTERS } from "@/lib/farmland/sourcing/adapters";
import { loadHealth, loadOpportunities } from "@/lib/farmland/sourcing/store";
import { computeReturns } from "@/lib/farmland/returns";
import { loadUnderwriting } from "@/lib/farmland/sourcing/settings";
import { DEFAULT_UNDERWRITING } from "@/lib/farmland/underwriting";
import { ErrorBanner } from "../ErrorBanner";
import { RETURN_STATUS } from "../ReturnPanel";
import { NewSinceVisit } from "./NewSinceVisit";

export const dynamic = "force-dynamic";

export default async function SourcingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; county?: string; triage?: string; flagged?: string; status?: string; power?: string; energy?: string; lever?: string; target?: string }>;
}) {
  const q = await searchParams;
  let opportunities: Awaited<ReturnType<typeof loadOpportunities>> = [];
  let health: Awaited<ReturnType<typeof loadHealth>> = [];
  let error = q.error ?? null;
  let assumptions = DEFAULT_UNDERWRITING;
  try {
    [opportunities, health, assumptions] = await Promise.all([loadOpportunities(), loadHealth(), loadUnderwriting()]);
  } catch (err) {
    error = userFacingError(err);
  }

  let rows = opportunities;
  if (q.county) rows = rows.filter((row) => row.county === q.county);
  if (q.triage) rows = rows.filter((row) => row.triageStatus === q.triage);
  if (q.flagged === "1") rows = rows.filter((row) => row.score?.flagged);
  if (q.status) rows = rows.filter((row) => row.listingStatus === q.status);
  if (q.power === "1") rows = rows.filter((row) => row.score?.nearPower);
  if (q.energy === "1") rows = rows.filter((row) => row.score?.hasEnergyLease);
  if (q.lever === "1") rows = rows.filter((row) => row.score?.hasLever);
  if (!q.status) rows = rows.filter((row) => row.listingStatus !== "expired" && row.listingStatus !== "sold");
  rows = [...rows].sort((a, b) => (b.score?.worthALook ?? 0) - (a.score?.worthALook ?? 0));
  let farms = rows.map((row) => ({
    row,
    returns: row.score?.returnInputs ? computeReturns(row.score.returnInputs, assumptions, { askingPricePerAcre: row.pricePerAcre }) : null,
  }));
  if (q.target === "1") farms = farms.filter(({ returns }) => returns?.status === "meets" || returns?.status === "meets with work");
  const counties = [...new Set(opportunities.map((row) => row.county).filter(Boolean))].sort() as string[];
  const healthById = new Map(health.map((row) => [row.sourceId, row]));

  return (
    <div>
      <ErrorBanner error={error ?? undefined} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Sourcing</h2>
          <p className="text-xs text-muted">Illinois farms for sale. Bids are the most you can pay per acre and still earn {pct(assumptions.targetReturn)} a year before improvements. Farms already sold or expired are hidden unless you pick that status.</p>
        </div>
        <form action="/api/admin/farmland/sourcing/ingest" method="post">
          <button className="rounded-sm bg-[var(--accent)] px-3 py-1.5 font-sans text-xs text-white" type="submit">Run ingest now</button>
        </form>
      </div>

      <form className="mb-4 flex flex-wrap gap-2 font-sans text-xs" method="get">
        <select name="county" defaultValue={q.county ?? ""} className="border px-2 py-1">
          <option value="">All counties</option>
          {counties.map((county) => <option key={county} value={county}>{county}</option>)}
        </select>
        <select name="triage" defaultValue={q.triage ?? ""} className="border px-2 py-1">
          <option value="">All triage</option>
          {["new", "reviewing", "pursue", "pass", "bid", "won", "lost"].map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <select name="status" defaultValue={q.status ?? ""} className="border px-2 py-1">
          <option value="">Open listings</option>
          {["upcoming", "active", "pending", "sold", "expired"].map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" name="flagged" value="1" defaultChecked={q.flagged === "1"} /> Worth a look</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="power" value="1" defaultChecked={q.power === "1"} /> Near power</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="energy" value="1" defaultChecked={q.energy === "1"} /> Energy lease</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="lever" value="1" defaultChecked={q.lever === "1"} /> Work to do</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="target" value="1" defaultChecked={q.target === "1"} /> Meets target</label>
        <button className="border px-2 py-1" type="submit">Filter</button>
      </form>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-left font-sans text-xs">
          <thead>
            <tr className="border-b text-muted">
              <th className="py-1 pr-2">Score</th>
              <th className="py-1 pr-2">Farm</th>
              <th className="py-1 pr-2">County</th>
              <th className="py-1 pr-2">Acres</th>
              <th className="py-1 pr-2">Auction</th>
              <th className="py-1 pr-2">Ask</th>
              <th className="py-1 pr-2">Fair value</th>
              <th className="py-1 pr-2">Farm-only bid</th>
              <th className="py-1 pr-2">Return</th>
              <th className="py-1 pr-2">Target</th>
              <th className="py-1 pr-2">Power</th>
              <th className="py-1 pr-2">Energy</th>
              <th className="py-1 pr-2">Triage</th>
              <th className="py-1 pr-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {farms.map(({ row, returns }) => (
              <tr key={row.id} className="border-b align-top">
                <td className="py-1.5 pr-2">{row.score?.worthALook ?? "—"}</td>
                <td className="py-1.5 pr-2">
                  <Link href={`/admin/farmland/sourcing/${row.id}`}>{row.name}</Link>
                  <NewSinceVisit firstSeen={row.dateFirstSeen} />
                  <div className="text-muted">{row.sourceName}</div>
                </td>
                <td className="py-1.5 pr-2">{row.county ?? "—"}</td>
                <td className="py-1.5 pr-2">{num(row.totalAcres, 2)}</td>
                <td className="py-1.5 pr-2">{row.auctionDate ?? "—"}</td>
                <td className="py-1.5 pr-2">{money(row.pricePerAcre)}</td>
                <td className="py-1.5 pr-2">{money(row.score?.fairValuePerAcre)}</td>
                <td className="py-1.5 pr-2">{money(returns?.farmOnlyBidPerAcre)}</td>
                <td className="py-1.5 pr-2">{returns?.ok ? <>{pct(returns.withLevers)}<div className="text-muted">{returns.status === "no price" ? "at fair value" : "at ask"}</div></> : "—"}</td>
                <td className="py-1.5 pr-2">{returns ? RETURN_STATUS[returns.status] : "Run ingest"}</td>
                <td className="py-1.5 pr-2">{row.score?.power ? `${row.score.power.substationMiles ?? "—"} mi · ${row.score.power.lineClass}` : "—"}</td>
                <td className="py-1.5 pr-2">{row.score?.energyLeases?.map((lease) => lease.type.replace("_", " ")).join(", ") || "—"}</td>
                <td className="py-1.5 pr-2">{row.triageStatus}</td>
                <td className="py-1.5 pr-2">{row.listingStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {farms.length === 0 ? <p className="mt-3 text-xs text-muted">{opportunities.length === 0 ? "No opportunities yet. Run ingest after the sourcing migration." : "No opportunities match these filters."}</p> : null}
      </div>

      <section className="mt-8">
        <h3 className="font-display text-lg font-semibold">Source health</h3>
        <table className="mt-2 w-full text-left font-sans text-xs">
          <thead>
            <tr className="border-b text-muted">
              <th className="py-1 pr-2">Source</th>
              <th className="py-1 pr-2">Group</th>
              <th className="py-1 pr-2">Last check</th>
              <th className="py-1 pr-2">Count</th>
              <th className="py-1 pr-2">Result</th>
            </tr>
          </thead>
          <tbody>
            {[...SOURCING_ADAPTERS.map((adapter) => ({ id: adapter.id, label: adapter.label, group: adapter.group })), ...KNOWN_GAPS.map((gap) => ({ id: gap.id, label: gap.label, group: "gap" }))].map((source) => {
              const row = healthById.get(source.id);
              return (
                <tr key={source.id} className="border-b">
                  <td className="py-1 pr-2">{source.label}</td>
                  <td className="py-1 pr-2">{source.group}</td>
                  <td className="py-1 pr-2">{row?.lastCheckedAt?.slice(0, 16) ?? "—"}</td>
                  <td className="py-1 pr-2">{row?.lastCount ?? "—"}</td>
                  <td className="py-1 pr-2">{row?.lastStatus === "ok" ? "ok" : row?.lastError ?? "not checked"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
