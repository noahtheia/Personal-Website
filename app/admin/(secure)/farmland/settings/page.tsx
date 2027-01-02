import { loadDbForPage } from "@/lib/farmland/load-page";
import { DEFAULT_ASSUMPTIONS } from "@/lib/farmland/assumptions";
import { userFacingError } from "@/lib/farmland/errors";
import { loadUnderwriting } from "@/lib/farmland/sourcing/settings";
import { DEFAULT_UNDERWRITING, UNDERWRITING_GROUPS } from "@/lib/farmland/underwriting";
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
  let underwriting = DEFAULT_UNDERWRITING;
  let settingsError: string | null = null;
  try {
    underwriting = await loadUnderwriting();
  } catch (err) {
    settingsError = userFacingError(err);
  }
  return (
    <div className="max-w-3xl">
      <ErrorBanner error={error ?? loaded.error ?? settingsError ?? undefined} />
      <h2 className="font-display text-xl font-semibold">Return target and costs</h2>
      <p className="mt-1 text-sm text-muted">
        These set every bid and return. They take effect when saved and never change fair value. Starting values are the playbook base case, and most are estimates.
      </p>
      {settingsError ? null : (
        <form action="/api/admin/farmland/underwriting" method="post" className="mt-4 font-sans text-xs">
          {UNDERWRITING_GROUPS.map((group) => (
            <fieldset key={group.title} className="mb-5">
              <legend className="text-sm font-semibold">{group.title}</legend>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {group.fields.map((field) => (
                  <label key={field.key} className="flex flex-col justify-between">
                    {field.label}{field.unit === "percent" ? ", %" : field.unit === "dollars" ? ", $" : ""}
                    <input
                      name={field.key}
                      type="number"
                      step="any"
                      min={field.min}
                      max={field.max}
                      defaultValue={field.unit === "percent" ? Number((underwriting[field.key] * 100).toFixed(4)) : underwriting[field.key]}
                      className="mt-1 w-full rounded-sm border border-rule px-2 py-1"
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <button className="rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1.5 font-semibold" type="submit">Save and recalculate</button>
        </form>
      )}

      <h2 className="mt-10 font-display text-xl font-semibold">Price model</h2>
      <p className="mt-1 text-sm text-muted">
        Saving creates a new challenger. The champion stays in place until you promote the challenger on the Models page.
      </p>
      <form action="/api/admin/farmland/settings" method="post" className="mt-4 grid grid-cols-2 gap-3 font-sans text-xs sm:grid-cols-3">
        <Field name="blendWeightComps" label="Comp blend weight" value={a.blendWeightComps} />
        <Field name="maxDriveHours" label="Max drive hours" value={a.maxDriveHours} />
        <button className="col-span-full justify-self-start rounded-sm border border-rule px-3 py-1.5" type="submit">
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
