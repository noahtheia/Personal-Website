import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { commodityView, macroRetrieved, macroSnapshots } from "@/lib/macro-data";
import { commodityIndexes, gasPrices, oilPrices, supplyChainPressure } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Commodities and supply chains · Macro · Analytics",
  description:
    "A commodity pressure index from World Bank energy, food, metals and fertilizer prices and the New York Fed's Global Supply Chain Pressure Index, with oil, gas, metals and grain prices.",
};

export default function CommoditiesPage() {
  const s = macroSnapshots();
  const view = commodityView();

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Commodities and supply chains"
        lede="Price pressure upstream of the consumer: what energy, food, metals and fertilizer cost against the last 10 years, and how strained global supply chains are. These tend to move months before consumer prices do."
      />

      <IndexPanel pillar={view} />

      <Figure
        title="Commodity indicators"
        subtitle="World · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. The index scores the year-over-year change in four World Bank price indexes
            and the level of supply-chain pressure, each against its own prior 10 years, and averages them like the pillar
            indexes. Prices are monthly averages in nominal US dollars.
          </p>
        }
      >
        <IndicatorBoard groups={view.board} color={view.color} />
      </Figure>

      <Figure
        title="Commodity price indexes"
        subtitle="World · World Bank indexes, nominal US dollars, 2010 = 100"
        caption={<p>World Bank Pink Sheet: energy (oil, gas, coal), food, metals and minerals, and fertilizers, weighted by trade.</p>}
      >
        <MacroLineChart model={commodityIndexes(s)} />
      </Figure>

      <Figure title="Crude oil" subtitle="World · Brent and WTI, dollars per barrel, monthly average" caption={<p>World Bank Pink Sheet.</p>}>
        <MacroLineChart model={oilPrices(s)} />
      </Figure>

      <Figure
        title="Natural gas"
        subtitle="Europe and United States · TTF and Henry Hub, dollars per million British thermal units"
        caption={<p>World Bank Pink Sheet. European gas trades as imported LNG; US gas is priced at home, so the gap tracks shipping and supply shocks.</p>}
      >
        <MacroLineChart model={gasPrices(s)} />
      </Figure>

      <Figure
        title="Supply chain pressure"
        subtitle="World · New York Fed Global Supply Chain Pressure Index, standard deviations from average"
        caption={
          <p>
            27 measures: shipping and air freight costs, and delivery times, backlogs and purchased inventories from
            manufacturing surveys in the US, euro area, China, Japan, Korea, Taiwan and the UK, with demand effects removed.
            Shaded: NBER recessions.
          </p>
        }
      >
        <MacroLineChart model={supplyChainPressure(s)} />
      </Figure>

      <SourceList lines={view.sources} />
    </div>
  );
}
