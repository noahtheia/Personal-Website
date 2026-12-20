import type { Metadata } from "next";
import { Figure, SourceLink, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { UnemploymentHeatmap } from "@/components/UnemploymentHeatmap";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { openingsVsUnemployed } from "@/lib/macro-views";
import { buildUnemploymentHeatmap } from "@/lib/unemployment-stats";

export const metadata: Metadata = {
  title: "Labor · Macro · Analytics",
  description:
    "A labor market index built from US payrolls, unemployment, job openings, quits, layoffs, wages and hours, and unemployment across 13 markets.",
};

export default function LaborPage() {
  const s = macroSnapshots();
  const pillar = pillarView("labor");
  const block = s.inflation.unemployment;
  const heatmap = block && buildUnemploymentHeatmap(block);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Labor"
        lede="How tight the labor market is against its own recent history: hiring, slack, churn, pay and hours in the United States, and unemployment across 13 markets."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Labor indicators"
        subtitle="United States and global · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. The color is the reading&apos;s own position against its prior 10 years, so a
            low unemployment rate shows green even though it pushes the index up. Gaps in late 2025 are months the BLS did not
            publish during the federal shutdown.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      <Figure
        title="Job openings and unemployed people"
        subtitle="United States · millions, seasonally adjusted"
        caption={
          <p>
            Openings above the number of unemployed mean more vacancies than people looking: the post-pandemic peak reached two
            openings per unemployed person. JOLTS job openings and CPS unemployment level, both from the BLS.
          </p>
        }
      >
        <MacroLineChart model={openingsVsUnemployed(s)} />
      </Figure>

      {heatmap && block ? (
        <Figure
          title="Unemployment rates"
          subtitle="Harmonised / national · percent"
          caption={
            <>
              <SourceLink href={block.sourceUrl}>{block.source}</SourceLink>
              {" — "}
              {block.sourceDetail} Retrieved {heatmap.retrieved}. {heatmap.method}
            </>
          }
        >
          <UnemploymentHeatmap heatmap={heatmap} />
        </Figure>
      ) : null}

      <SourceList lines={pillar.sources} />
    </div>
  );
}
