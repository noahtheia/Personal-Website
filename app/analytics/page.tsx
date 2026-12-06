import { BreakevenChart } from "@/components/BreakevenChart";
import { InflationHeatmap } from "@/components/InflationHeatmap";
import snapshotJson from "@/data/inflation.json";
import { buildAnalyticsView, type InflationSnapshot } from "@/lib/inflation-stats";

export const metadata = {
  title: "Global inflation",
  description:
    "Headline consumer prices for 16 markets, colored against each market's own 10-year trend, plus daily US breakeven inflation.",
};

export default function AnalyticsPage() {
  const view = buildAnalyticsView(snapshotJson as InflationSnapshot);

  return (
    <div>
      <header className="border-b border-rule pb-4">
        <p className="eyebrow">Macro</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          Global inflation
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          Headline consumer prices against each market&apos;s own trend, and the
          inflation rate priced by the Treasury market each day.
        </p>
      </header>

      <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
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
