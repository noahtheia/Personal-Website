import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { NowcastAccuracyFigure, NowcastFigure } from "@/components/macro/NowcastPanel";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, nowcastView, pillarView } from "@/lib/macro-data";
import { leadingIndicators, outputGrowth, regionalSurveys } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Growth · Macro · Analytics",
  description:
    "A growth index built from GDP, real income and spending, hours worked, the Chicago Fed and Philadelphia Fed activity indexes, the Atlanta Fed's GDPNow, industrial production, capacity utilization and regional surveys, with OECD leading indicators and business confidence in 14 economies, and the Atlanta Fed and New York Fed GDP nowcasts for the quarter in progress.",
};

export default function GrowthPage() {
  const s = macroSnapshots();
  const pillar = pillarView("growth");
  const nowcast = nowcastView();

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Growth"
        lede="How fast the economy is running against its pace over the last 20 years: GDP, household income before government transfers, consumer spending, hours worked, the Chicago Fed's 85-indicator activity index, two real-time trackers (the Philadelphia Fed's daily business conditions index and the Atlanta Fed's GDPNow), industry (factory output, capacity use and regional surveys, which share one component's weight), and leading indicators and business confidence in 14 economies. Until BEA publishes a quarter, GDP counts at GDPNow's estimate. Below the index, the Atlanta Fed's and New York Fed's running estimates of this quarter's GDP."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Growth indicators"
        subtitle={`United States and global · latest reading against its own ${pillar.window / 12}-year trend`}
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Every reading here pushes the index up when it is higher. GDP is quarterly; until BEA publishes
            a quarter the index counts it at GDPNow&apos;s latest estimate (BEA&apos;s advance estimate once out), marked “est.” above.
            GDPNow is also a component in its own right: it weights the monthly releases the way GDP does and reads them weeks
            sooner. The New York Fed&apos;s nowcast is shown for context; its history is too short to score.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} years={pillar.window / 12} />
      </Figure>

      {nowcast ? <NowcastFigure view={nowcast} /> : null}

      <Figure
        title="Output and income"
        subtitle="United States · year-over-year change, percent"
        caption={
          <p>
            Industrial production (Federal Reserve G.17), real GDP (BEA, quarterly) and real personal income excluding current
            transfer receipts (BEA, monthly). The 2020 lockdown and reopening run far off the usual range.
          </p>
        }
      >
        <MacroLineChart model={outputGrowth(s)} />
      </Figure>

      <Figure
        title="Regional manufacturing surveys"
        subtitle="New York and Philadelphia · general conditions, three-month average"
        caption={
          <p>
            Diffusion indexes: the share of manufacturers reporting better conditions less the share reporting worse, seasonally
            adjusted. New York Fed Empire State Manufacturing Survey; Philadelphia Fed Manufacturing Business Outlook Survey.
          </p>
        }
      >
        <MacroLineChart model={regionalSurveys(s)} />
      </Figure>

      <Figure
        title="Leading indicators"
        subtitle="OECD composite leading indicators · 100 is each economy's trend"
        caption={
          <p>
            Built to anticipate turning points in activity six to nine months ahead; above 100 and rising means growth is
            expected to pick up. The euro area line is the OECD&apos;s aggregate for France, Germany, Italy and Spain.
          </p>
        }
      >
        <MacroLineChart model={leadingIndicators(s)} />
      </Figure>

      {nowcast ? <NowcastAccuracyFigure view={nowcast} /> : null}

      <SourceList lines={pillar.sources} />
    </div>
  );
}
