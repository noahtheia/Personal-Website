import type { Metadata } from "next";
import { BreakevenChart } from "@/components/BreakevenChart";
import { CpiContributionsChart } from "@/components/CpiContributionsChart";
import { InflationHeatmap } from "@/components/InflationHeatmap";
import { RealPolicyRatesHeatmap } from "@/components/RealPolicyRatesHeatmap";
import { UnemploymentHeatmap } from "@/components/UnemploymentHeatmap";
import { PageHeader } from "@/components/site/PageHeader";
import weightsJson from "@/data/cpi-relative-importance.json";
import snapshotJson from "@/data/inflation.json";
import { buildContributionsView, type WeightBook } from "@/lib/cpi-contributions";
import { buildAnalyticsView, type InflationSnapshot } from "@/lib/inflation-stats";
import { buildRealPolicyHeatmap } from "@/lib/real-policy-rates";
import { buildUnemploymentHeatmap } from "@/lib/unemployment-stats";

export const metadata: Metadata = {
  title: "Analytics",
  description:
    "Headline consumer prices for 16 markets, colored against each market's own 10-year trend, plus daily US breakeven inflation.",
};

export default function AnalyticsPage() {
  const snapshot = snapshotJson as InflationSnapshot;
  const view = buildAnalyticsView(snapshot);
  const weights = weightsJson as WeightBook;
  const cpiContribs =
    snapshot.cpiContributions?.indexes &&
    buildContributionsView(weights, snapshot.cpiContributions.indexes);
  const realPolicy =
    snapshot.policyRates && buildRealPolicyHeatmap(snapshot, snapshot.policyRates);
  const unemploymentHeatmap =
    snapshot.unemployment && buildUnemploymentHeatmap(snapshot.unemployment);

  return (
    <div className="page-wide">
      <PageHeader
        eyebrow="Analytics"
        title="Global inflation"
        lede="Headline consumer prices against each market's own trend, and the inflation rate priced by the Treasury market each day."
      />

      <figure className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <figcaption className="border-b border-rule pb-3">
          <div className="font-display text-lg font-semibold text-fg">Headline consumer prices</div>
          <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
            Year-over-year change
          </div>
        </figcaption>
        <div className="mt-4">
          <InflationHeatmap heatmap={view.heatmap} />
        </div>
        <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
          <p>
            Data as of {view.heatmap.asOf}. Snapshot retrieved {view.heatmap.retrieved}.
          </p>
          <p className="mt-1">{view.heatmap.method}</p>
        </figcaption>
      </figure>

      {realPolicy && snapshot.policyRates ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">Real policy rates</div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              Policy rate minus headline CPI year-over-year · percentage points
            </div>
          </figcaption>
          <div className="mt-4">
            <RealPolicyRatesHeatmap heatmap={realPolicy} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <a
              href={snapshot.policyRates.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
            >
              {snapshot.policyRates.source}
            </a>
            {" — "}
            {snapshot.policyRates.sourceDetail} Retrieved {realPolicy.retrieved}. {realPolicy.method}
          </figcaption>
        </figure>
      ) : null}

      {unemploymentHeatmap && snapshot.unemployment ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">Unemployment rates</div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              Harmonised / national · percent
            </div>
          </figcaption>
          <div className="mt-4">
            <UnemploymentHeatmap heatmap={unemploymentHeatmap} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <a
              href={snapshot.unemployment.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
            >
              {snapshot.unemployment.source}
            </a>
            {" — "}
            {snapshot.unemployment.sourceDetail} Retrieved {unemploymentHeatmap.retrieved}.{" "}
            {unemploymentHeatmap.method}
          </figcaption>
        </figure>
      ) : null}

      {cpiContribs && snapshot.cpiContributions ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">
              Contributors to headline CPI inflation
            </div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              United States · percentage-point contribution to year-over-year change
            </div>
          </figcaption>
          <div className="mt-4">
            <CpiContributionsChart view={cpiContribs} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <a
              href={snapshot.cpiContributions.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
            >
              {snapshot.cpiContributions.source}
            </a>
            {" — "}
            {snapshot.cpiContributions.sourceDetail} Weights:{" "}
            <a
              href={weights.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
            >
              BLS relative importance
            </a>{" "}
            (December CPI-U, committed in{" "}
            <code className="text-[10px]">data/cpi-relative-importance.json</code>). Latest month{" "}
            {cpiContribs.latest ?? "—"}. Mean absolute residual vs headline{" "}
            {cpiContribs.meanAbsResidual.toFixed(2)} pp (max {cpiContribs.maxAbsResidual.toFixed(2)} pp).
            {cpiContribs.notes.map((n) => (
              <span key={n}> {n}</span>
            ))}
          </figcaption>
        </figure>
      ) : null}

      {view.breakevens ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">
              Market-implied inflation (daily)
            </div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              United States · 5-year, 10-year, and 5y5y forward
            </div>
          </figcaption>
          <div className="mt-4">
            <BreakevenChart panel={view.breakevens} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <a
              href={view.breakevens.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
            >
              {view.breakevens.source}
            </a>
            {" — "}
            {view.breakevens.sourceDetail} Changes are versus the last print on or before
            seven days earlier and one calendar month earlier, in percentage points.
          </figcaption>
        </figure>
      ) : null}

      <section className="mt-8 text-[11px] leading-relaxed text-muted">
        <h2 className="font-display text-base font-semibold text-fg">Sources</h2>
        <ul className="mt-3 space-y-1.5">
          {view.heatmap.lines.map((line) => (
            <li key={line.name}>
              <span className="font-medium text-fg-soft">{line.name}.</span>{" "}
              <a
                href={line.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-dotted underline-offset-2 hover:text-fg-soft"
              >
                {line.source}
              </a>
              {" — "}
              {line.sourceDetail} Latest {line.latestLabel}. History from {line.historyLabel}.
              {line.note ? ` ${line.note}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
