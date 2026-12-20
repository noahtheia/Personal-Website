import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { delinquencies, realSpending, sentiment } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Consumer · Macro · Analytics",
  description:
    "A consumer index built from US real spending, real retail sales, real disposable income, sentiment, consumer credit and card delinquencies, with consumer confidence in 14 economies.",
};

export default function ConsumerPage() {
  const s = macroSnapshots();
  const pillar = pillarView("consumer");

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Consumer"
        lede="How strong US households are against their own recent history: what they spend after inflation, what they earn, how they feel, how much they borrow and how many fall behind on their cards, with consumer confidence in 14 economies."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Consumer indicators"
        subtitle={`United States and global · latest reading against its own ${pillar.window / 12}-year trend`}
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Card delinquencies pull the index down; a high rate shows red here because it
            is above its own trend. The saving rate is shown for context and is not scored.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} years={pillar.window / 12} />
      </Figure>

      <Figure
        title="Spending and income"
        subtitle="United States · year-over-year change after inflation, percent, since 2023"
        caption={
          <p>
            Real personal consumption expenditures and real disposable personal income (BEA, chained dollars), and retail and food
            services sales (Census Bureau) divided by the CPI. Starts in 2023, after the 2021 stimulus payments dropped out of the
            year-over-year comparison.
          </p>
        }
      >
        <MacroLineChart model={realSpending(s)} />
      </Figure>

      <Figure
        title="Consumer sentiment"
        subtitle="University of Michigan · index, 1966 = 100"
        caption={
          <p>
            Surveys of Consumers. Sentiment combines households&apos; views of current conditions with their expectations for the
            next year and the next five.
          </p>
        }
      >
        <MacroLineChart model={sentiment(s)} />
      </Figure>

      <Figure
        title="Falling behind"
        subtitle="US commercial banks · share of balances 30 days or more past due, quarterly"
        caption={<p>Delinquency rates on credit card loans and on all consumer loans, seasonally adjusted. Federal Reserve.</p>}
      >
        <MacroLineChart model={delinquencies(s)} />
      </Figure>

      <SourceList lines={pillar.sources} />
    </div>
  );
}
