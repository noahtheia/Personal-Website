import Link from "next/link";
import { errorHistogram } from "@/lib/farmland/metrics";
import { money, pct } from "@/lib/farmland/format";
import { loadDbForPage } from "@/lib/farmland/load-page";
import { ErrorBanner } from "../ErrorBanner";
import { JobProgress } from "../JobProgress";
import { listBacktestRuns, loadBacktestPoints } from "@/lib/farmland/backtest-store";
import { summarizeErrors } from "@/lib/farmland/metrics";
import type { BacktestReport, FarmlandDb, MetricSummary } from "@/lib/farmland/types";

export const dynamic = "force-dynamic";

export default async function AccuracyPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; job?: string }>;
}) {
  const { error: actionError, job } = await searchParams;
  const { db, error } = await loadDbForPage();
  const champion = db.modelVersions.find((m) => m.role === "champion");
  const challenger = db.modelVersions.find((m) => m.method === "v3-knn-calibrated" && m.role === "challenger")
    ?? db.modelVersions.find((m) => m.role === "challenger");
  const bt = champion ? latest(db, champion.id) : null;
  const challBt = challenger ? latest(db, challenger.id) : null;
  if (bt && bt.walkForward.points.length === 0) {
    bt.walkForward.points = await loadBacktestPoints(bt.id, "walk_forward");
  }
  if (challBt && challBt.walkForward.points.length === 0) {
    challBt.walkForward.points = await loadBacktestPoints(challBt.id, "walk_forward");
  }
  const history = await listBacktestRuns(12);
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
      <ErrorBanner error={actionError ?? error ?? undefined} />
      <JobProgress jobId={job} />
      <form action="/api/admin/farmland/backtest" method="post">
        <button className="rounded-sm border border-[var(--accent-warm)] bg-[var(--accent-warm)] px-3 py-1.5 font-sans text-xs font-semibold" type="submit">
          Run backtest
        </button>
        <span className="ml-2 font-sans text-xs text-muted">Re-runs v1 and v2 on the comps already stored. Does not re-import.</span>
      </form>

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
        <h2 className="font-display text-lg font-semibold">Champion vs challenger</h2>
        <p className="mt-1 text-xs text-muted">Same sales, walk-forward. Promote only if the challenger wins MdAPE without worse coverage calibration.</p>
        <CompareTable
          leftLabel={champion ? `v${champion.version} champion` : "Champion"}
          rightLabel={challenger ? `v${challenger.version} challenger` : "Challenger"}
          left={wf}
          right={challBt?.walkForward}
        />
        {challenger?.method.startsWith("v3") ? <GoLiveBars report={challBt?.walkForward} /> : null}
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Walk-forward backtest {champion ? `· v${champion.version}` : ""}</h2>
        <p className="mt-1 text-xs text-muted">Each sale is valued with only earlier comps. Leave-one-out MdAPE: {pct(bt?.leaveOneOut.metrics.mdape)}.</p>
        <MetricGrid metrics={wf?.metrics} loo={bt?.leaveOneOut.metrics.mdape} />
        {wf?.rentMetrics ? (
          <p className="mt-3 text-xs">Rent MdAPE {pct(wf.rentMetrics.mdape)} on {wf.rentMetrics.n} known rents.</p>
        ) : (
          <p className="mt-3 text-xs text-muted">No listing-level actual rents are in the current dataset, so the rent backtest is waiting on known leases.</p>
        )}
      </section>

      <section>
        <h2 className="font-display text-lg font-semibold">Backtest history</h2>
        <ul className="mt-2 font-sans text-xs">
          {(history.length ? history : db.backtests.slice().reverse().slice(0, 12).map((run) => ({
            id: run.id,
            modelVersionId: run.modelVersionId,
            ranAt: run.ranAt,
            walkMdape: run.walkForward.metrics.mdape,
            looMdape: run.leaveOneOut.metrics.mdape,
          }))).map((run) => (
            <li key={run.id}>{run.ranAt.slice(0, 16)} · {run.modelVersionId} · walk-forward {run.walkMdape == null ? "—" : `${(run.walkMdape * 100).toFixed(1)}%`} · leave-one-out {run.looMdape == null ? "—" : `${(run.looMdape * 100).toFixed(1)}%`}</li>
          ))}
        </ul>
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
        <SegmentCompare left={wf} right={challBt?.walkForward} />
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

function GoLiveBars({ report }: { report?: BacktestReport }) {
  const crop = report?.segments.find((row) => row.dimension === "landUse" && row.segment === "cropland");
  const months = report?.trend.filter((row) => row.n >= 30) ?? [];
  const monthBiasOk = months.length > 0 && months.every((row) => row.bias != null && Math.abs(row.bias) <= 0.08);
  const bars = [
    ["Cropland bias within ±3%", crop?.bias != null && Math.abs(crop.bias) <= 0.03],
    ["Cropland MdAPE ≤ 10%", crop?.mdape != null && crop.mdape <= 0.10],
    ["Cropland within 10% ≥ 50%", crop?.within10 != null && crop.within10 >= 0.50],
    ["68% interval coverage near 68%", report?.metrics.intervalCoverage != null && Math.abs(report.metrics.intervalCoverage - 0.68) <= 0.05],
    ["Months with ≥30 sales stay within 8% bias", monthBiasOk],
  ] as const;
  return (
    <ul className="mt-3 font-sans text-xs">
      {bars.map(([label, pass]) => (
        <li key={label}>{pass ? "Pass" : "Fail"} · {label}</li>
      ))}
      <li className="text-muted">95% band coverage is measured in the v3 evaluation notes. Segments under 30 sales are not scored.</li>
    </ul>
  );
}

function latest(db: FarmlandDb, modelVersionId: string) {
  return db.backtests.filter((b) => b.modelVersionId === modelVersionId).at(-1) ?? null;
}

function CompareTable({
  leftLabel,
  rightLabel,
  left,
  right,
}: {
  leftLabel: string;
  rightLabel: string;
  left?: BacktestReport;
  right?: BacktestReport;
}) {
  const rows: Array<[string, string, string]> = [
    ["n", String(left?.metrics.n ?? "—"), String(right?.metrics.n ?? "—")],
    ["MdAPE", pct(left?.metrics.mdape), pct(right?.metrics.mdape)],
    ["MAPE", pct(left?.metrics.mape), pct(right?.metrics.mape)],
    ["Bias", pct(left?.metrics.bias), pct(right?.metrics.bias)],
    ["Within 10%", pct(left?.metrics.within10), pct(right?.metrics.within10)],
    ["Coverage", pct(left?.metrics.intervalCoverage), pct(right?.metrics.intervalCoverage)],
    ["Claimed", pct(left?.metrics.claimedCoverage), pct(right?.metrics.claimedCoverage)],
  ];
  return (
    <table className="mt-2 w-full text-left font-sans text-xs">
      <thead><tr className="border-b border-rule text-muted"><th className="py-1">Metric</th><th>{leftLabel}</th><th>{rightLabel}</th></tr></thead>
      <tbody>
        {rows.map(([label, a, b]) => (
          <tr key={label} className="border-b border-rule"><td className="py-1">{label}</td><td>{a}</td><td>{b}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function SegmentCompare({ left, right }: { left?: BacktestReport; right?: BacktestReport }) {
  const dims = new Set(["landUse", "piTier", "size"]);
  const keys = new Map<string, { dimension: string; segment: string }>();
  for (const report of [left, right]) {
    for (const row of report?.segments ?? []) {
      if (!dims.has(row.dimension)) continue;
      keys.set(`${row.dimension}|${row.segment}`, { dimension: row.dimension, segment: row.segment });
    }
  }
  const find = (report: BacktestReport | undefined, dimension: string, segment: string) =>
    report?.segments.find((s) => s.dimension === dimension && s.segment === segment);
  return (
    <table className="mt-2 w-full text-left font-sans text-xs">
      <thead>
        <tr className="border-b border-rule text-muted">
          <th className="py-1">Dimension</th><th>Segment</th><th>v1 n</th><th>v1 MdAPE</th><th>v1 bias</th><th>v2 n</th><th>v2 MdAPE</th><th>v2 bias</th>
        </tr>
      </thead>
      <tbody>
        {[...keys.values()].map(({ dimension, segment }) => {
          const a = find(left, dimension, segment);
          const b = find(right, dimension, segment);
          return (
            <tr key={`${dimension}-${segment}`} className="border-b border-rule">
              <td className="py-1">{dimension}</td>
              <td>{segment}</td>
              <td>{a?.n ?? "—"}</td>
              <td>{pct(a?.mdape)}</td>
              <td>{pct(a?.bias)}</td>
              <td>{b?.n ?? "—"}</td>
              <td>{pct(b?.mdape)}</td>
              <td>{pct(b?.bias)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MetricGrid({ metrics, loo }: { metrics?: MetricSummary; loo?: number | null }) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 font-sans text-xs sm:grid-cols-4">
      <Stat label="Sales scored" value={String(metrics?.n ?? 0)} />
      <Stat label="MdAPE" value={pct(metrics?.mdape)} />
      <Stat label="Bias" value={pct(metrics?.bias)} />
      <Stat label="Within 10%" value={pct(metrics?.within10)} />
      <Stat label="Within 5%" value={pct(metrics?.within5)} />
      <Stat label="Within 15%" value={pct(metrics?.within15)} />
      <Stat label="Interval coverage" value={pct(metrics?.intervalCoverage)} />
      <Stat label="LOO MdAPE" value={pct(loo)} />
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
