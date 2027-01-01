import Link from "next/link";
import { errorHistogram } from "@/lib/farmland/metrics";
import { money, pct } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { ErrorBanner } from "../ErrorBanner";
import { summarizeErrors } from "@/lib/farmland/metrics";

export const dynamic = "force-dynamic";

export default async function AccuracyPage() {
  const { db, error } = await loadDbForPage();
  const champion = db.modelVersions.find((m) => m.role === "champion");
  const bt = champion ? db.backtests.filter((b) => b.modelVersionId === champion.id).at(-1) : null;
  const wf = bt?.walkForward;
  const live = db.forwardPredictions.filter((p) => p.actualPricePerAcre != null);
  const liveMetrics = summarizeErrors(
    live.map((p) => ({
      predicted: p.predictedPricePerAcre,
      actual: p.actualPricePerAcre ?? 0,
      pctError: p.pctError,
      absPctError: p.absPctError,
      inInterval: p.inInterval,
    })),
  );
  const pending = db.forwardPredictions.filter((p) => p.actualPricePerAcre == null);
  const hist = errorHistogram(wf?.points ?? []);
  const maxCount = Math.max(1, ...hist.map((h) => h.count));

  return (
    <div className="space-y-8">
      <ErrorBanner error={error ?? undefined} />
      <section className="rounded-sm border border-[var(--accent-warm)] bg-[#fff8e1] p-4">
        <h2 className="font-display text-lg font-semibold">Live forward record</h2>
        <p className="mt-1 text-xs text-muted">Predictions frozen before the sale. This is the out-of-sample score.</p>
        <div className="mt-3 grid grid-cols-2 gap-3 font-sans text-xs sm:grid-cols-4">
          <Stat label="Resolved" value={String(liveMetrics.n)} />
          <Stat label="MdAPE" value={pct(liveMetrics.mdape)} />
          <Stat label="Bias" value={pct(liveMetrics.bias)} />
          <Stat label="Open predictions" value={String(pending.length)} />
        </div>
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Walk-forward backtest {champion ? `· v${champion.version}` : ""}</h2>
        <p className="mt-1 text-xs text-muted">Each sale is valued with only earlier comps. Leave-one-out MdAPE: {pct(bt?.leaveOneOut.metrics.mdape)}.</p>
        <div className="mt-3 grid grid-cols-2 gap-3 font-sans text-xs sm:grid-cols-4">
          <Stat label="Sales scored" value={String(wf?.metrics.n ?? 0)} />
          <Stat label="MdAPE" value={pct(wf?.metrics.mdape)} />
          <Stat label="Bias" value={pct(wf?.metrics.bias)} />
          <Stat label="Within 10%" value={pct(wf?.metrics.within10)} />
          <Stat label="Within 5%" value={pct(wf?.metrics.within5)} />
          <Stat label="Within 15%" value={pct(wf?.metrics.within15)} />
          <Stat label="Interval coverage" value={pct(wf?.metrics.intervalCoverage)} />
          <Stat label="Claimed coverage" value={pct(wf?.metrics.claimedCoverage)} />
        </div>
        {wf?.rentMetrics ? (
          <p className="mt-3 text-xs">Rent MdAPE {pct(wf.rentMetrics.mdape)} on {wf.rentMetrics.n} known rents.</p>
        ) : (
          <p className="mt-3 text-xs text-muted">No listing-level actual rents are in the current dataset, so the rent backtest is waiting on known leases.</p>
        )}
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Error distribution</h2>
        <div className="mt-3 flex items-end gap-1">
          {hist.map((h) => (
            <div key={h.bin} className="flex w-8 flex-col items-center font-sans text-[10px]">
              <div className="w-6 bg-fg" style={{ height: `${(h.count / maxCount) * 80}px` }} />
              {h.bin}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Segments</h2>
        <table className="mt-2 w-full text-left font-sans text-xs">
          <thead><tr className="border-b border-rule text-muted"><th className="py-1">Dimension</th><th>Segment</th><th>n</th><th>MdAPE</th><th>Bias</th><th>Within 10%</th></tr></thead>
          <tbody>
            {(wf?.segments ?? []).map((s) => (
              <tr key={`${s.dimension}-${s.segment}`} className="border-b border-rule">
                <td className="py-1">{s.dimension}</td>
                <td>{s.segment}</td>
                <td>{s.n}</td>
                <td>{pct(s.mdape)}</td>
                <td>{pct(s.bias)}</td>
                <td>{pct(s.within10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Biggest misses</h2>
        <ul className="mt-2 space-y-1 text-xs">
          {(wf?.misses ?? []).map((m) => (
            <li key={m.compId}>
              {m.saleDate} · {m.county} · predicted {money(m.predicted)} vs actual {money(m.actual)} · {pct(m.pctError)}
              {" · "}
              <Link href="/admin/farmland/comps">comps</Link>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Accuracy over time</h2>
        <table className="mt-2 w-full text-left font-sans text-xs">
          <thead><tr className="text-muted"><th className="py-1">Month</th><th>n</th><th>MdAPE</th><th>Bias</th></tr></thead>
          <tbody>
            {(wf?.trend ?? []).map((t) => (
              <tr key={t.month} className="border-t border-rule">
                <td className="py-1">{t.month}</td>
                <td>{t.n}</td>
                <td>{pct(t.mdape)}</td>
                <td>{pct(t.bias)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-muted">{label}</div>
      <div className="font-display text-lg">{value}</div>
    </div>
  );
}
