import { loadDbForPage } from "@/lib/farmland/load-page";
import { DEFAULT_ASSUMPTIONS } from "@/lib/farmland/assumptions";
import { ErrorBanner } from "../ErrorBanner";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const loaded = await loadDbForPage();
  const db = loaded.db;
  const champion = db.modelVersions.find((m) => m.role === "champion");
  const a = champion?.assumptions ?? DEFAULT_ASSUMPTIONS;
  return (
    <div className="max-w-2xl">
      <ErrorBanner error={error ?? loaded.error ?? undefined} />
      <p className="text-sm text-muted">
        Saving creates a new challenger. The champion stays in place until you promote the challenger on the Models page.
      </p>
      <form action="/api/admin/farmland/settings" method="post" className="mt-4 grid grid-cols-2 gap-3 font-sans text-xs">
        <Field name="minGrossYield" label="Gross yield floor" value={a.minGrossYield} />
        <Field name="minGrossIrr" label="Gross IRR hurdle" value={a.minGrossIrr} />
        <Field name="baseAppreciation" label="Base appreciation" value={a.baseAppreciation} />
        <Field name="maxAppreciation" label="Max appreciation" value={a.maxAppreciation} />
        <Field name="holdYears" label="Hold years" value={a.holdYears} />
        <Field name="closingCostPct" label="Closing cost" value={a.closingCostPct} />
        <Field name="saleCostPct" label="Sale cost" value={a.saleCostPct} />
        <Field name="blendWeightComps" label="Comp blend weight" value={a.blendWeightComps} />
        <Field name="minPurchaseDiscount" label="Min discount for yield exception" value={a.minPurchaseDiscount} />
        <Field name="maxDriveHours" label="Max drive hours" value={a.maxDriveHours} />
        <label className="col-span-2 flex items-center gap-2">
          <input type="checkbox" name="realizeDiscountAtResale" defaultChecked={a.realizeDiscountAtResale} />
          Allow appraisal-backed discount realized at resale
        </label>
        <label className="col-span-2 flex items-center gap-2">
          <input type="checkbox" name="requirePreferredSeller" defaultChecked={a.requirePreferredSeller} />
          Require estate, trust, or no-sale seller
        </label>
        <button className="col-span-2 rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1.5 font-semibold" type="submit">
          Save as challenger
        </button>
      </form>
      <form action="/api/admin/farmland/revalue" method="post" className="mt-4">
        <button className="rounded-sm border border-rule px-3 py-1.5 font-sans text-xs" type="submit">Revalue listings and rerun backtests</button>
      </form>
    </div>
  );
}

function Field({ name, label, value }: { name: string; label: string; value: number }) {
  return (
    <label className="block">
      {label}
      <input name={name} type="number" step="any" defaultValue={value} className="mt-1 w-full rounded-sm border border-rule px-2 py-1" />
    </label>
  );
}
