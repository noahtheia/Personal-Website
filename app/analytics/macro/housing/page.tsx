import type { Metadata } from "next";
import { MacroHeatmap } from "@/components/InflationHeatmap";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { housePriceHeatmap, housingActivity, mortgageRates } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Housing · Macro · Analytics",
  description:
    "A housing index built from US starts, permits, new home sales, inventory, house prices and mortgage rates, with house price growth across 15 markets.",
};

export default function HousingPage() {
  const s = macroSnapshots();
  const pillar = pillarView("housing");
  const heatmap = housePriceHeatmap(s);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Housing"
        lede="How busy housing is against its own recent history: what gets built and sold in the United States, how much is left on the market, what it costs to finance, and how house prices are moving in 15 markets."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Housing indicators"
        subtitle="United States and global · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Higher months&apos; supply and mortgage rates pull the index down; a high
            reading on either shows red here because it is above its own trend.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      <Figure
        title="Construction and sales"
        subtitle="United States · thousands of units, seasonally adjusted annual rate"
        caption={<p>New privately owned housing units started and authorized by permits, and new single-family houses sold. U.S. Census Bureau.</p>}
      >
        <MacroLineChart model={housingActivity(s)} />
      </Figure>

      <Figure
        title="Mortgage rates"
        subtitle="United States · weekly average, percent"
        caption={<p>Freddie Mac Primary Mortgage Market Survey: average rates on conforming fixed-rate mortgages offered to borrowers with strong credit.</p>}
      >
        <MacroLineChart model={mortgageRates(s)} />
      </Figure>

      <Figure
        title="House prices"
        subtitle="15 markets · year-over-year change, nominal"
        caption={
          <>
            <p>
              Data as of {heatmap.asOf}. Snapshot retrieved {macroRetrieved()}.
            </p>
            <p className="mt-1">{heatmap.method}</p>
          </>
        }
      >
        <MacroHeatmap
          heatmap={heatmap}
          legendLeft="Slower than trend"
          legendRight="Faster than trend"
          legendCaption="← House prices rising →"
          footnote="Quarterly columns run from 2012; the last eight quarters are labeled. Each market's color compares the reading with that market's own prior 40 quarters, so a fast-rising market is red only if it is fast for that market."
          srCaption={`Residential property prices, year-over-year, quarterly from 2012 through ${heatmap.asOf}. Hatched cells are not yet published.`}
          ariaLabel="House price growth heatmap. Arrow keys move between cells."
        />
      </Figure>

      <SourceList lines={pillar.sources} />
    </div>
  );
}
