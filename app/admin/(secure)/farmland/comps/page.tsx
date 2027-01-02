import { money, num } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { ErrorBanner } from "../ErrorBanner";

export const dynamic = "force-dynamic";

export default async function CompsPage({
  searchParams,
}: {
  searchParams: Promise<{ county?: string; source?: string }>;
}) {
  const q = await searchParams;
  const { db, error } = await loadDbForPage();
  let rows = db.comps.slice().sort((a, b) => b.saleDate.localeCompare(a.saleDate));
  if (q.county) rows = rows.filter((c) => c.county === q.county);
  if (q.source) rows = rows.filter((c) => c.source === q.source);
  const counties = [...new Set(db.comps.map((c) => c.county))].sort();

  return (
    <div>
      <ErrorBanner error={error ?? undefined} />
      <p className="text-sm text-muted">{rows.length} comparable sales</p>
      <form className="mt-3 flex gap-2 font-sans text-xs">
        <select name="county" defaultValue={q.county ?? ""} className="rounded-sm border border-rule px-2 py-1">
          <option value="">All counties</option>
          {counties.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select name="source" defaultValue={q.source ?? ""} className="rounded-sm border border-rule px-2 py-1">
          <option value="">All sources</option>
          <option>Sullivan</option>
          <option>First Mid</option>
        </select>
        <button className="rounded-sm border border-rule px-2 py-1" type="submit">Filter</button>
      </form>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[880px] text-left font-sans text-xs">
          <thead>
            <tr className="border-b border-rule-strong text-muted">
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">Sale</th>
              <th className="py-2 pr-3">County</th>
              <th className="py-2 pr-3">Acres</th>
              <th className="py-2 pr-3">PI</th>
              <th className="py-2 pr-3">Price</th>
              <th className="py-2 pr-3">$/PI</th>
              <th className="py-2 pr-3">Seller</th>
              <th className="py-2 pr-3">Use</th>
              <th className="py-2 pr-3">Energy lease</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-b border-rule">
                <td className="py-2 pr-3">{c.saleDate}</td>
                <td className="py-2 pr-3">{c.source} · {c.auction} #{c.tract}</td>
                <td className="py-2 pr-3">{c.county}</td>
                <td className="py-2 pr-3">{num(c.acres, 1)}</td>
                <td className="py-2 pr-3">{num(c.pi, 1)}</td>
                <td className="py-2 pr-3">{money(c.pricePerAcre)}</td>
                <td className="py-2 pr-3">{c.pi ? num(c.pricePerAcre / c.pi, 1) : "—"}</td>
                <td className="py-2 pr-3">{c.sellerType}</td>
                <td className="py-2 pr-3">{c.landUse}</td>
                <td className="py-2 pr-3">{c.energyLease == null ? "—" : c.energyLease ? "yes" : "no"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
