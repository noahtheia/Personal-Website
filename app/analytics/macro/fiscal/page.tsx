import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { deficitHistory, fiscalImpulse, receiptsAndSpending } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Fiscal · Macro · Analytics",
  description:
    "A fiscal index built from the US federal deficit, its change, and the growth of federal spending and receipts, with the Monthly Treasury Statement as an early read.",
};

export default function FiscalPage() {
  const s = macroSnapshots();
  const pillar = pillarView("fiscal");

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Fiscal"
        lede="How much the federal budget adds to demand, against the last 10 years: the size of the deficit and how fast it is changing, and how quickly spending and tax receipts are growing. Quarterly, from the national accounts, with the Treasury's monthly statement as an early read."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Fiscal indicators"
        subtitle="United States · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. A positive score means more support: a wider or widening deficit, faster
            spending growth or slower revenue growth. The index moves with each quarter&apos;s national accounts; the Treasury rows
            are context.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      <Figure
        title="The deficit"
        subtitle="United States · federal deficit, percent of GDP"
        caption={
          <p>
            Current federal spending less current receipts in the national accounts (BEA table 3.2, quarterly at an annual
            rate; capital transfers such as the 2017 repatriation tax are left out) and the Treasury&apos;s cash deficit summed
            over the last 12 months (Monthly Treasury Statement, from 2014), both over nominal GDP.
          </p>
        }
      >
        <MacroLineChart model={deficitHistory(s)} />
      </Figure>

      <Figure
        title="Fiscal impulse"
        subtitle="United States · change in the deficit over four quarters, percentage points of GDP"
        caption={
          <p>
            Above zero, the deficit is wider than a year earlier and the budget is adding to demand; below zero, it is taking
            demand away. BEA national accounts.
          </p>
        }
      >
        <MacroLineChart model={fiscalImpulse(s)} />
      </Figure>

      <Figure
        title="Spending, receipts and interest"
        subtitle="United States · federal government, percent of GDP, quarterly"
        caption={<p>Current expenditures, current receipts and interest payments of the federal government. BEA national accounts, table 3.2.</p>}
      >
        <MacroLineChart model={receiptsAndSpending(s)} />
      </Figure>

      <SourceList lines={pillar.sources} />
    </div>
  );
}
