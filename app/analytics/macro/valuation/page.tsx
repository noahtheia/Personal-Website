import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { RichChip, ValuationTable, ordinalSuffix } from "@/components/macro/ValuationTable";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, valuationView } from "@/lib/macro-data";
import { equityToGdp, equityYieldGap, housingValuation, termPremiumHistory } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Valuation · Macro · Analytics",
  description:
    "Where US stocks, bonds, housing and commodities sit in their own history: equity value to GDP and to profits, the stock-bond yield gap, real yields and the term premium, real house prices and price-to-rent, and real oil and gold.",
};

export default function ValuationPage() {
  const s = macroSnapshots();
  const view = valuationView();

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Valuation"
        lede="How expensive US assets are against their own past: stocks against GDP, profits and real bond yields; bonds by their real yield and term premium; housing against prices and rents; and oil and gold after inflation. Valuation says little about the next few months, more about the next ten years."
      />

      <section aria-labelledby="valuation-summary" className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="grid gap-6 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
          <div>
            <h2 id="valuation-summary" className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Across the four
            </h2>
            <p className="mt-2 font-display text-5xl font-semibold tabular-nums tracking-tight text-fg">
              {view.rich}
              <span className="ml-1 text-2xl text-muted">{ordinalSuffix(view.rich)}</span>
            </p>
            <p className="mt-1 font-display text-lg font-semibold text-fg">{view.word}</p>
            <p className="mt-1 text-[12px] leading-snug text-fg-soft">
              Average percentile of stocks, bonds, housing and commodities, each the average of its measures. 100 would be the
              dearest on record for every measure.
            </p>
          </div>
          <ul className="grid grid-cols-2 gap-3 self-start text-[12px] md:border-l md:border-rule md:pl-6">
            {view.groups.map((g) => (
              <li key={g.label}>
                <p className="text-muted">{g.label}</p>
                <p className="mt-1 flex items-center gap-2">
                  <RichChip rich={g.rich} title={`${g.label}: average percentile of its measures`} />
                  <span className="text-[11px] text-fg-soft">{g.rows.length} measures</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Figure
        title="Valuation measures"
        subtitle="United States · latest reading against its own history"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Histories differ in length: equity measures from 1960, the term premium
            from 1961, TIPS yields from 2003, the CPI-adjusted commodity prices from 1985 and house prices from 1991. A percentile only
            compares a measure with its own past, and the past includes regimes (high inflation, zero rates) that may not
            return.
          </p>
        }
      >
        <ValuationTable groups={view.groups} />
      </Figure>

      <Figure
        title="Stocks against the economy"
        subtitle="United States · market value of nonfinancial corporate equity, percent of GDP"
        caption={
          <p>
            Federal Reserve financial accounts (Z.1, table L.103) at the end of each quarter over BEA nominal GDP. Includes
            closely held companies. Dashed line: the median since 1960. Shaded: NBER recessions.
          </p>
        }
      >
        <MacroLineChart model={equityToGdp(s)} />
      </Figure>

      <Figure
        title="Stocks against bonds"
        subtitle="United States · profit yield on stocks and the 10-year real yield, percent"
        caption={
          <p>
            Profit yield: after-tax domestic nonfinancial corporate profits (BEA, with inventory and capital consumption
            adjustments) over the market value of nonfinancial equity. Real yield: 10-year TIPS. The gap between them is the
            extra return stocks offer over safe real bonds.
          </p>
        }
      >
        <MacroLineChart model={equityYieldGap(s)} />
      </Figure>

      <Figure
        title="The term premium"
        subtitle="United States · 10-year Treasury term premium, percent"
        caption={
          <p>
            Adrian-Crump-Moench model, New York Fed: the part of the 10-year yield above the expected average of short rates
            over the decade. A low or negative premium makes long bonds dear. Shaded: NBER recessions.
          </p>
        }
      >
        <MacroLineChart model={termPremiumHistory(s)} />
      </Figure>

      <Figure
        title="Housing"
        subtitle="United States · house prices relative to consumer prices and to rents, January 2000 = 100"
        caption={<p>FHFA purchase-only house price index over the CPI, and over the CPI&apos;s rent of primary residence.</p>}
      >
        <MacroLineChart model={housingValuation(s)} />
      </Figure>

      <SourceList lines={view.sources} />
    </div>
  );
}
