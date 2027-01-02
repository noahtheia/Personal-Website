import { money, pct } from "@/lib/farmland/format";
import type { DealInputs } from "@/lib/farmland/return-inputs";
import { computeReturns, sensitivity, type ReturnInputs, type ReturnResult } from "@/lib/farmland/returns";
import type { UnderwritingAssumptions } from "@/lib/farmland/underwriting";

export const RETURN_STATUS: Record<ReturnResult["status"], string> = {
  meets: "Meets target",
  "meets with work": "Meets with work",
  "check facts": "Check facts first",
  short: "Below target",
  "no price": "No price yet",
  incomplete: "Missing facts",
};

/** A positive price from the address bar, or null. */
export function priceFromQuery(raw: string | undefined): number | null {
  const value = Number((raw ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function points(value: number | null): string {
  if (value == null) return "—";
  const rounded = Math.round(value * 1000) / 10;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded).toFixed(1)}`;
}

export function ReturnPanel({
  farmId, kind, inputs, assumptions, askingPricePerAcre, testPricePerAcre, deal,
}: {
  farmId: string;
  kind: "sourcing" | "listings";
  inputs: ReturnInputs;
  assumptions: UnderwritingAssumptions;
  askingPricePerAcre: number | null;
  testPricePerAcre: number | null;
  deal: DealInputs;
}) {
  const result = computeReturns(inputs, assumptions, { askingPricePerAcre, testPricePerAcre });
  const target = pct(assumptions.targetReturn);
  const acres = inputs.totalAcres ?? 0;
  const shareOfValue = (bid: number | null) => (bid != null && result.asIsValuePerAcre ? `${Math.round((bid / result.asIsValuePerAcre) * 100)}% of fair value` : "");
  const growthRows = sensitivity(inputs, assumptions);

  return (
    <div className="mt-6">
      <h3 className="font-display text-lg font-semibold">Return calculator</h3>
      <p className="mt-1 text-xs text-muted">
        Yearly return over {assumptions.holdYears} years with no debt, after property tax, management, and insurance, before income tax. Target {target}.
      </p>

      {!result.ok ? (
        <ul className="mt-3 list-disc pl-5 text-xs">{result.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-1 gap-3 font-sans sm:grid-cols-3">
            <Figure label="Farm-only bid" value={`${money(result.farmOnlyBidPerAcre)} / acre`} detail={`${money((result.farmOnlyBidPerAcre ?? 0) * acres)} total, ${shareOfValue(result.farmOnlyBidPerAcre)}`} />
            <Figure label="Walk-away price" value={`${money(result.walkAwayPerAcre)} / acre`} detail={`${money((result.walkAwayPerAcre ?? 0) * acres)} total, counting improvements below`} />
            <Figure label={`At ${money(result.pricePerAcre)} (${result.priceBasis})`} value={pct(result.withLevers)} detail={`${RETURN_STATUS[result.status]}. First-year income ${pct(result.netYield)} of price`} />
          </dl>
          {result.problems.map((p) => <p key={p} className="mt-2 text-xs text-[var(--negative)]">{p}</p>)}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left font-sans text-xs">
              <thead>
                <tr className="border-b border-rule-strong text-muted">
                  <th className="py-1.5 pr-3">Step</th>
                  <th className="py-1.5 pr-3 text-right">Points added</th>
                  <th className="py-1.5 pr-3 text-right">Return</th>
                  <th className="py-1.5">Basis</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-rule align-top">
                  <td className="py-1.5 pr-3">Buy at fair value, change nothing</td>
                  <td className="py-1.5 pr-3 text-right">—</td>
                  <td className="py-1.5 pr-3 text-right">{pct(result.atFairValue)}</td>
                  <td className="py-1.5 text-muted">{money(result.asIsValuePerAcre)} an acre as it stands</td>
                </tr>
                {result.levers.map((lever) => (
                  <tr key={lever.key} className="border-b border-rule align-top">
                    <td className="py-1.5 pr-3">{lever.label}</td>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-right">{lever.status === "counted" ? points(lever.added) : lever.status === "needs input" ? "Not counted" : "None"}</td>
                    <td className="py-1.5 pr-3 text-right">{lever.status === "counted" ? pct(lever.returnAfter) : ""}</td>
                    <td className="py-1.5 text-muted">{lever.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form method="get" className="mt-3 flex flex-wrap items-end gap-2 font-sans text-xs">
            <label>Test a price per acre
              <input name="price" inputMode="decimal" defaultValue={testPricePerAcre ?? ""} className="mt-1 block w-32 rounded-sm border border-rule px-2 py-1" />
            </label>
            <button className="rounded-sm border border-rule px-3 py-1" type="submit">Show return</button>
          </form>

          {result.energy.length ? (
            <div className="mt-5">
              <h4 className="font-sans text-sm font-semibold">Energy upside, not in either bid</h4>
              <table className="mt-1 w-full border-collapse text-left font-sans text-xs">
                <thead>
                  <tr className="border-b border-rule-strong text-muted">
                    <th className="py-1.5 pr-3">Project</th>
                    <th className="py-1.5 pr-3 text-right">If built</th>
                    <th className="py-1.5 pr-3 text-right">Odds</th>
                    <th className="py-1.5 pr-3 text-right">Weighted</th>
                    <th className="py-1.5">Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {result.energy.map((item) => (
                    <tr key={item.key} className="border-b border-rule align-top">
                      <td className="py-1.5 pr-3">{item.label}</td>
                      <td className="py-1.5 pr-3 text-right">{pct(item.ifBuilt)}</td>
                      <td className="py-1.5 pr-3 text-right">{pct(item.odds, 0)}</td>
                      <td className="py-1.5 pr-3 text-right">{pct(item.weighted)}</td>
                      <td className="py-1.5 text-muted">{item.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-muted">
                {inputs.energyDeveloperSigned ? "The listing states an energy lease. Confirm a grid application is filed." : "No developer is stated, so the low odds apply."} Returns start from the price above with no improvements.
              </p>
            </div>
          ) : null}

          <details className="mt-4 font-sans text-xs">
            <summary className="cursor-pointer">Returns by discount and growth</summary>
            <table className="mt-2 w-full max-w-md">
              <thead><tr className="text-muted"><th className="py-1 text-left">Discount to fair value</th>{(growthRows[0]?.cells ?? []).map((c) => <th key={c.growth} className="text-right">{pct(c.growth)} growth</th>)}</tr></thead>
              <tbody>
                {growthRows.map((row) => (
                  <tr key={row.discount} className="border-t border-rule">
                    <td className="py-1">{pct(row.discount, 0)}</td>
                    {row.cells.map((cell) => <td key={cell.growth} className="py-1 text-right">{pct(cell.value)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      <form action="/api/admin/farmland/deal" method="post" className="mt-5 font-sans text-xs">
        <h4 className="text-sm font-semibold">What you have confirmed</h4>
        <p className="mt-1 text-muted">Improvements count only after you enter them here. Leave unknowns blank.</p>
        <input type="hidden" name="id" value={farmId} />
        <input type="hidden" name="kind" value={kind} />
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <DealField name="wetAcres" label="Wet acres to tile" value={deal.wetAcres} />
          <DealField name="splitAcres" label="Acres to split off" value={deal.splitAcres} />
          <DealField name="splitProceeds" label="Cash from split, after costs" value={deal.splitProceeds} />
          <DealField name="propertyTaxTotal" label="Yearly property tax, total" value={deal.propertyTaxTotal} />
        </div>
        <button className="mt-2 rounded-sm border border-rule px-3 py-1" type="submit">Save and recalculate</button>
      </form>
    </div>
  );
}

function Figure({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="border-t border-rule-strong pt-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">{value}</dd>
      <dd className="text-xs text-muted">{detail}</dd>
    </div>
  );
}

function DealField({ name, label, value }: { name: keyof DealInputs; label: string; value: number | null }) {
  return (
    <label className="flex flex-col justify-between">{label}
      <input name={name} inputMode="decimal" defaultValue={value ?? ""} className="mt-1 w-full rounded-sm border border-rule px-2 py-1" />
    </label>
  );
}
