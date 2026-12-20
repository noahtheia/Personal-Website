import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { nfciFamily, treasuryYields, vixHistory } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Financial conditions · Macro · Analytics",
  description:
    "A financial conditions index built from the Chicago Fed NFCI, the S&P 500, the VIX, Treasury real yields and the broad dollar.",
};

export default function FinancialConditionsPage() {
  const s = macroSnapshots();
  const pillar = pillarView("financial");

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Financial conditions"
        lede="How easy it is to borrow, raise money and take risk in the United States, against the last 10 years: the Chicago Fed's 105-measure index of risk, credit and leverage, stock prices and volatility, Treasury yields after inflation, and the dollar."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Financial indicators"
        subtitle="United States · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Scores point so that positive means easier: a higher NFCI, VIX, real yield or
            dollar, or a rise in yields, pulls the index down, and shows red here when it is above its own trend. Monthly
            averages; the current month averages the days so far.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      <Figure
        title="Chicago Fed financial conditions"
        subtitle="NFCI and subindexes · monthly average, 0 is the average since 1971, positive is tighter"
        caption={
          <p>
            The National Financial Conditions Index weighs 105 measures of money markets, debt and equity markets and the banking
            system. Risk tracks volatility and funding stress, credit tracks borrowing costs and lending standards, leverage tracks
            debt and equity cushions. Chicago Fed.
          </p>
        }
      >
        <MacroLineChart model={nfciFamily(s)} />
      </Figure>

      <Figure
        title="Rates"
        subtitle="United States · monthly average, percent"
        caption={
          <p>
            Effective federal funds rate, 2-year and 10-year Treasury constant-maturity yields, and the 10-year
            inflation-indexed (TIPS) yield. Federal Reserve H.15.
          </p>
        }
      >
        <MacroLineChart model={treasuryYields(s)} />
      </Figure>

      <Figure
        title="Volatility"
        subtitle="Cboe VIX · monthly average of daily closes"
        caption={<p>The market&apos;s expected volatility of the S&amp;P 500 over the next 30 days, from option prices. Cboe.</p>}
      >
        <MacroLineChart model={vixHistory(s)} />
      </Figure>

      <SourceList lines={pillar.sources} />
    </div>
  );
}
