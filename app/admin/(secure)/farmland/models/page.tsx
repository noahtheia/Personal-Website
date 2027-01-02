import { pct } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { ErrorBanner } from "../ErrorBanner";
import { JobProgress } from "../JobProgress";

export const dynamic = "force-dynamic";

export default async function ModelsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; job?: string }>;
}) {
  const { error, job } = await searchParams;
  const loaded = await loadDbForPage();
  const db = loaded.db;
  const versions = db.modelVersions.slice().sort((a, b) => b.version - a.version);
  return (
    <div>
      <ErrorBanner error={error ?? loaded.error ?? undefined} />
      <JobProgress jobId={job} />
      <p className="text-sm text-muted">Every assumption or method change creates a version. Challengers are backtested on the same sales as the champion. Promotion is refused unless the challenger beats champion walk-forward MdAPE without worse coverage calibration. Prior champion backtests stay in history.</p>
      <form action="/api/admin/farmland/backtest" method="post" className="mt-3">
        <button className="rounded-sm border border-rule px-3 py-1.5 font-sans text-xs" type="submit">Run backtest</button>
      </form>
      <form action="/api/admin/farmland/refit" method="post" className="mt-3">
        <button className="rounded-sm border border-rule px-3 py-1.5 font-sans text-xs" type="submit">Refit calibrated parameters as a challenger</button>
      </form>
      <table className="mt-4 w-full text-left font-sans text-xs">
        <thead>
          <tr className="border-b border-rule-strong text-muted">
            <th className="py-2">Version</th>
            <th>Role</th>
            <th>Walk-forward MdAPE</th>
            <th>Bias</th>
            <th>LOO MdAPE</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {versions.map((m) => {
            const bt = db.backtests.filter((b) => b.modelVersionId === m.id).at(-1);
            return (
              <tr key={m.id} className="border-b border-rule">
                <td className="py-2">v{m.version} · {m.name}</td>
                <td>{m.role}</td>
                <td>{pct(bt?.walkForward.metrics.mdape)}</td>
                <td>{pct(bt?.walkForward.metrics.bias)}</td>
                <td>{pct(bt?.leaveOneOut.metrics.mdape)}</td>
                <td>
                  {m.role === "challenger" ? (
                    <form action="/api/admin/farmland/promote" method="post">
                      <input type="hidden" name="modelId" value={m.id} />
                      <button className="rounded-sm border border-rule px-2 py-1" type="submit">Promote</button>
                    </form>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="mt-8 font-display text-base font-semibold">Accuracy by version</h2>
      <div className="mt-3 flex items-end gap-2">
        {versions.slice().reverse().map((m) => {
          const mdape = db.backtests.filter((b) => b.modelVersionId === m.id).at(-1)?.walkForward.metrics.mdape ?? 0;
          return (
            <div key={m.id} className="flex w-12 flex-col items-center gap-1 font-sans text-[10px]">
              <div className="w-8 bg-[var(--accent-warm)]" style={{ height: `${Math.max(4, mdape * 400)}px` }} />
              v{m.version}
            </div>
          );
        })}
      </div>
    </div>
  );
}
