export const dynamic = "force-dynamic";

export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <div className="max-w-2xl space-y-6">
      <p className="text-sm text-muted">
        Seed files stay off the public site. Upload them here after signing in. CSV import, screen JSON, and rent notes are all admin-only.
      </p>
      {error ? (
        <p className="rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-2 font-sans text-xs text-[var(--negative)]">
          {error}
        </p>
      ) : null}
      <form action="/api/admin/farmland/import" method="post" encType="multipart/form-data" className="space-y-3 font-sans text-xs">
        <label className="block">Auction results CSV
          <input type="file" name="comps" accept=".csv,text/csv" className="mt-1 block" />
        </label>
        <label className="block">Lead screen JSON
          <input type="file" name="screen" accept=".json,application/json" className="mt-1 block" />
        </label>
        <label className="block">County cash rent notes
          <input type="file" name="rents" accept=".md,text/markdown,text/plain" className="mt-1 block" />
        </label>
        <label className="block">Listings CSV
          <input type="file" name="listings" accept=".csv,text/csv" className="mt-1 block" />
        </label>
        <button className="rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1.5 font-semibold" type="submit">Import and value</button>
      </form>
      <form action="/api/admin/farmland/ingest" method="post">
        <button className="rounded-sm border border-rule px-3 py-1.5 font-sans text-xs" type="submit">Run Sullivan and First Mid ingestion</button>
      </form>
      <form action="/api/admin/farmland/listing" method="post" className="grid grid-cols-2 gap-2 font-sans text-xs">
        <h2 className="col-span-2 font-display text-base font-semibold">Add a listing</h2>
        <input name="name" placeholder="Name" required className="rounded-sm border border-rule px-2 py-1" />
        <input name="county" placeholder="County" required className="rounded-sm border border-rule px-2 py-1" />
        <input name="acres" placeholder="Acres" type="number" step="any" className="rounded-sm border border-rule px-2 py-1" />
        <input name="pi" placeholder="PI" type="number" step="any" className="rounded-sm border border-rule px-2 py-1" />
        <input name="ask" placeholder="Ask $/acre" type="number" step="any" className="rounded-sm border border-rule px-2 py-1" />
        <input name="url" placeholder="URL" className="rounded-sm border border-rule px-2 py-1" />
        <select name="sellerType" className="rounded-sm border border-rule px-2 py-1">
          <option value="estate">Estate</option>
          <option value="trust">Trust</option>
          <option value="no_sale">No sale</option>
          <option value="unknown">Unknown</option>
        </select>
        <button className="rounded-sm border border-rule px-3 py-1" type="submit">Add listing</button>
      </form>
    </div>
  );
}
