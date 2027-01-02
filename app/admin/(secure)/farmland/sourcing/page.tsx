import Link from "next/link";
import { money, num } from "@/lib/farmland/format";
import { userFacingError } from "@/lib/farmland/errors";
import { KNOWN_GAPS, SOURCING_ADAPTERS } from "@/lib/farmland/sourcing/adapters";
import { loadHealth, loadOpportunities } from "@/lib/farmland/sourcing/store";
import { loadUpgradeAssumptions } from "@/lib/farmland/sourcing/settings";
import { ErrorBanner } from "../ErrorBanner";
import { NewSinceVisit } from "./NewSinceVisit";

export const dynamic = "force-dynamic";

export default async function SourcingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; county?: string; triage?: string; flagged?: string; status?: string; power?: string; energy?: string; upgrade?: string }>;
}) {
  const q = await searchParams;
  let opportunities: Awaited<ReturnType<typeof loadOpportunities>> = [];
  let health: Awaited<ReturnType<typeof loadHealth>> = [];
  let error = q.error ?? null;
  const assumptions = await loadUpgradeAssumptions();
  try {
    opportunities = await loadOpportunities();
    health = await loadHealth();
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
  if (q.upgrade === "1") rows = rows.filter((row) => row.score?.upgradeFlag);
  rows = [...rows].sort((a, b) => (b.score?.worthALook ?? 0) - (a.score?.worthALook ?? 0));
  const counties = [...new Set(opportunities.map((row) => row.county).filter(Boolean))].sort() as string[];
  const healthById = new Map(health.map((row) => [row.sourceId, row]));

  return (
    <div>
      <ErrorBanner error={error ?? undefined} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Sourcing</h2>
          <p className="text-xs text-muted">New Illinois opportunities, scored with the champion model. Missing PI, tillable acres, and lease status stay blank.</p>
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
          <option value="">All listing status</option>
          {["upcoming", "active", "pending", "sold", "expired"].map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" name="flagged" value="1" defaultChecked={q.flagged === "1"} /> Worth a look</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="power" value="1" defaultChecked={q.power === "1"} /> Near power</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="energy" value="1" defaultChecked={q.energy === "1"} /> Energy lease</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="upgrade" value="1" defaultChecked={q.upgrade === "1"} /> Upgrade potential</label>
        <button className="border px-2 py-1" type="submit">Filter</button>
      </form>

      <div className="overflow-x-auto">
        <table className="w-full text-left font-sans text-xs">
          <thead>
            <tr className="border-b text-muted">
              <th className="py-1 pr-2">Score</th>
              <th className="py-1 pr-2">Farm</th>
              <th className="py-1 pr-2">County</th>
              <th className="py-1 pr-2">Acres</th>
              <th className="py-1 pr-2">Auction</th>
              <th className="py-1 pr-2">Max bid</th>
              <th className="py-1 pr-2">Power</th>
              <th className="py-1 pr-2">Energy</th>
              <th className="py-1 pr-2">Triage</th>
              <th className="py-1 pr-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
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
                <td className="py-1.5 pr-2">{money(row.score?.maxBidPerAcre)}</td>
                <td className="py-1.5 pr-2">{row.score?.power ? `${row.score.power.substationMiles ?? "—"} mi · ${row.score.power.lineClass}` : "—"}</td>
                <td className="py-1.5 pr-2">{row.score?.energyLeases?.map((lease) => lease.type.replace("_", " ")).join(", ") || "—"}</td>
                <td className="py-1.5 pr-2">{row.triageStatus}</td>
                <td className="py-1.5 pr-2">{row.listingStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="mt-3 text-xs text-muted">{opportunities.length === 0 ? "No opportunities yet. Run ingest after the sourcing migration." : "No opportunities match these filters."}</p> : null}
      </div>

      <section className="mt-8">
        <h3 className="font-display text-lg font-semibold">Upgrade and energy assumptions</h3>
        <p className="mt-1 text-xs text-muted">Editable defaults, not measured costs. ISPFMRA 2026 middle-third rents and solar survey ranges are the starting values.</p>
        <form action="/api/admin/farmland/sourcing/settings" method="post" className="mt-2 grid grid-cols-2 gap-2 font-sans text-xs sm:grid-cols-4">
          {([
            ["tileCostPerAcre", "Tile cost $/ac"],
            ["limeCostPerAcre", "Lime cost $/ac"],
            ["conversionCostPerAcre", "Conversion cost $/ac"],
            ["waterwayCostPerAcre", "Waterway cost $/ac"],
            ["rentExcellent", "Excellent rent $/ac"],
            ["rentGood", "Good rent $/ac"],
            ["rentAverage", "Average rent $/ac"],
            ["rentFair", "Fair rent $/ac"],
            ["solarRentLow", "Solar rent low $/ac/yr"],
            ["solarRentHigh", "Solar rent high $/ac/yr"],
            ["windRentLow", "Wind rent low $/turbine/yr"],
            ["windRentHigh", "Wind rent high $/turbine/yr"],
            ["batteryRentLow", "Battery rent $/ac/yr"],
            ["energyCapRate", "Energy lease cap rate"],
          ] as const).map(([key, label]) => (
            <label key={key}>{label}<input name={key} type="number" step="any" defaultValue={assumptions[key]} className="mt-1 w-full border px-2 py-1" /></label>
          ))}
          <button className="border px-2 py-1" type="submit">Save assumptions</button>
        </form>
      </section>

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
