import type { Metadata } from "next";
import { BreakevenChart } from "@/components/BreakevenChart";
import { CpiContributionsChart } from "@/components/CpiContributionsChart";
import { InflationHeatmap } from "@/components/InflationHeatmap";
import { Figure, SourceLink, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import weightsJson from "@/data/cpi-relative-importance.json";
import { buildContributionsView, type WeightBook } from "@/lib/cpi-contributions";
import { buildAnalyticsView } from "@/lib/inflation-stats";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { coreMeasures } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Inflation · Macro · Analytics",
  description:
    "An inflation index built from US consumer, producer and import prices, inflation expectations and 16 markets' CPI, with the Cleveland Fed's nowcasts filling months not yet published, headline CPI heatmaps, core measures, CPI contributors and daily breakevens.",
};

export default function InflationPage() {
  const s = macroSnapshots();
  const snapshot = s.inflation;
  const pillar = pillarView("inflation");
  const view = buildAnalyticsView(snapshot);
  const weights = weightsJson as WeightBook;
  const cpiContribs = snapshot.cpiContributions?.indexes && buildContributionsView(weights, snapshot.cpiContributions.indexes);
  const core = coreMeasures(s);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Inflation"
        lede="Whether prices are running hot or cool against their own recent history: US consumer, producer and import prices, what households and bond markets expect, and headline inflation in 16 markets."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Inflation indicators"
        subtitle="United States and global · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Each reading is scored against its own prior 120 months with a robust z-score
            (distance from the median in units of the median absolute deviation), so one extreme stretch such as 2021–22 does
            not flatten every later reading. Core PCE comes out about two weeks after CPI; until it does, and for CPI before its
            own release, the index counts the month at the Cleveland Fed&rsquo;s nowcast, marked &ldquo;est.&rdquo; above.
            Sources are listed at the foot of the page.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      <Figure
        title="Headline and core inflation"
        subtitle="United States · year-over-year change"
        caption={
          <p>
            CPI series are the BLS seasonally adjusted CPI-U; core PCE is the BEA price index for personal consumption
            expenditures less food and energy, the measure the Federal Reserve targets at 2%. Services less shelter is the
            &ldquo;supercore&rdquo; measure: services prices excluding rent and owners&apos; equivalent rent.
          </p>
        }
      >
        <MacroLineChart model={core} />
      </Figure>

      <Figure
        title="Headline consumer prices"
        subtitle="16 markets · year-over-year change"
        caption={
          <>
            <p>
              Data as of {view.heatmap.asOf}. Snapshot retrieved {view.heatmap.retrieved}.
            </p>
            <p className="mt-1">{view.heatmap.method}</p>
          </>
        }
      >
        <InflationHeatmap heatmap={view.heatmap} />
      </Figure>

      {cpiContribs && snapshot.cpiContributions ? (
        <Figure
          title="Contributors to headline CPI inflation"
          subtitle="United States · percentage-point contribution to year-over-year change"
          caption={
            <>
              <SourceLink href={snapshot.cpiContributions.sourceUrl}>{snapshot.cpiContributions.source}</SourceLink>
              {" — "}
              {snapshot.cpiContributions.sourceDetail} Weights: <SourceLink href={weights.sourceUrl}>BLS relative importance</SourceLink>{" "}
              (December CPI-U, committed in <code className="text-[10px]">data/cpi-relative-importance.json</code>). Latest month{" "}
              {cpiContribs.latest ?? "—"}. Mean absolute residual vs headline {cpiContribs.meanAbsResidual.toFixed(2)} pp (max{" "}
              {cpiContribs.maxAbsResidual.toFixed(2)} pp).
              {cpiContribs.notes.map((n) => (
                <span key={n}> {n}</span>
              ))}
            </>
          }
        >
          <CpiContributionsChart view={cpiContribs} />
        </Figure>
      ) : null}

      {view.breakevens ? (
        <Figure
          title="Market-implied inflation (daily)"
          subtitle="United States · 5-year, 10-year, and 5y5y forward"
          caption={
            <>
              <SourceLink href={view.breakevens.sourceUrl}>{view.breakevens.source}</SourceLink>
              {" — "}
              {view.breakevens.sourceDetail} Changes are versus the last print on or before seven days earlier and one calendar
              month earlier, in percentage points.
            </>
          }
        >
          <BreakevenChart panel={view.breakevens} />
        </Figure>
      ) : null}

      <SourceList
        lines={pillar.sources.filter((l) => !l.sourceUrl.startsWith("/"))}
        extra={view.heatmap.lines.map((line) => (
          <li key={`cpi-${line.name}`}>
            <span className="font-medium text-fg-soft">{line.name} CPI.</span> <SourceLink href={line.sourceUrl}>{line.source}</SourceLink>
            {" — "}
            {line.sourceDetail} Latest {line.latestLabel}. History from {line.historyLabel}.{line.note ? ` ${line.note}` : ""}
          </li>
        ))}
      />
    </div>
  );
}
