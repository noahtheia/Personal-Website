import type { Metadata } from "next";
import Link from "next/link";
import { Figure, SourceList } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { GapTable } from "@/components/macro/MarketGaps";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, marketViews } from "@/lib/macro-data";

export const metadata: Metadata = {
  title: "Markets vs macro · Macro · Analytics",
  description:
    "Where market prices and the macro data disagree: growth priced by stocks, credit and copper against the growth index, inflation priced by breakevens and commodities against the inflation index, and the rate path priced by the 2-year yield against a Taylor rule.",
};

const CAPTIONS: Record<string, string> = {
  growth:
    "Markets: the mean of four market moves, each scored against its own prior 10 years: the S&P 500's 6-month total return, high-yield bonds' 6-month return less 7–10 year Treasuries', small caps' less the S&P 500's, and the 6-month change in the copper/gold price ratio. The growth index is the growth page's, extended back before 2010 on fewer components.",
  inflation:
    "Markets: the mean of three readings, each scored against its own prior 10 years: the 10-year breakeven inflation rate (the 10-year Treasury yield less the 10-year TIPS yield), its 6-month change, and the 6-month return on a broad commodity index. Breakevens start in 2003, so the market side, which needs five years of history, starts in 2008.",
  policy:
    "Priced by markets: the 2-year Treasury yield less the effective fed funds rate, roughly where markets expect policy to average over two years compared with today. Taylor rule: a 1993 Taylor rule with the Laubach-Williams neutral rate and output gap and core PCE inflation, less fed funds. The neutral rate and output gap are estimated with hindsight, so the rule's history is cleaner than it looked at the time.",
};

export default function MarketsPage() {
  const view = marketViews();
  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Markets vs macro"
        lede="What market prices imply about growth, inflation and interest rates, set against what the data show. A wide gap means one of them is likely to move toward the other; which one is the question a position takes a view on."
      />

      <Figure
        title="Where markets and the data disagree"
        subtitle="Latest month · markets less data"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. For growth and inflation both sides are in standard deviations from their own
            trends, so they share a scale. Whether a gap has paid to bet on is on the{" "}
            <Link href="/analytics/macro/track-record" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
              signal track record
            </Link>{" "}
            page, which tests each gap against what 14 assets returned next.
          </p>
        }
      >
        <GapTable gaps={view.gaps} />
      </Figure>

      {view.gaps.map((g, i) => (
        <Figure
          key={g.id}
          id={`gap-${g.id}`}
          title={g.id === "policy" ? "Policy path: priced and by the rule" : `${g.label}: priced by markets and in the data`}
          subtitle={g.id === "policy" ? "Percentage points above or below the fed funds rate" : "Standard deviations from each one's own trend"}
          caption={<p>{CAPTIONS[g.id]}</p>}
        >
          <MacroLineChart model={view.charts[i]} />
        </Figure>
      ))}

      <SourceList lines={view.sources.gaps} />
    </div>
  );
}
