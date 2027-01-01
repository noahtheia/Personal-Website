import { checkFarmlandHealth } from "@/lib/farmland/store";
import { logFarmlandError, userFacingError } from "@/lib/farmland/errors";

export const dynamic = "force-dynamic";

export default async function FarmlandHealthPage() {
  let report: Awaited<ReturnType<typeof checkFarmlandHealth>> | null = null;
  let error: string | null = null;
  try {
    report = await checkFarmlandHealth();
  } catch (err) {
    logFarmlandError("health-page", err);
    error = userFacingError(err);
  }

  return (
    <div className="max-w-2xl space-y-4 font-sans text-xs">
      <p className="text-sm text-muted">
        This check reports whether the named env vars are set. It never prints secret values.
      </p>
      {error ? <Banner text={error} /> : null}
      {report ? (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <Item label="Runtime" value={report.production ? "production" : "development"} />
            <Item label="Store" value={report.storeMode} />
            <Item label="Key kind" value={report.keyKind} />
            <Item label="Supabase reachable" value={yesNo(report.supabaseReachable)} />
            <Item label="Schema farmland exposed" value={yesNo(report.schemaExposed)} />
            <Item label="store_snapshot readable" value={yesNo(report.tableReadable)} />
            <Item label="store_snapshot writable" value={yesNo(report.tableWritable)} />
          </dl>
          <h2 className="font-display text-base font-semibold">Env vars present</h2>
          <ul className="divide-y divide-rule border-y border-rule">
            {Object.entries(report.env).map(([name, present]) => (
              <li key={name} className="flex justify-between py-1.5">
                <code>{name}</code>
                <span>{present ? "set" : "missing"}</span>
              </li>
            ))}
          </ul>
          {report.notes.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5">
              {report.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function yesNo(value: boolean | null): string {
  if (value == null) return "not checked";
  return value ? "yes" : "no";
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Banner({ text }: { text: string }) {
  return (
    <p className="rounded-sm border border-[var(--negative)] bg-[#fdecea] px-3 py-2 text-[var(--negative)]">
      {text}
    </p>
  );
}
