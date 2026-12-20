import type { Metadata } from "next";
import { MacroHeatmap } from "@/components/InflationHeatmap";
import { Figure, SourceLink, SourceList } from "@/components/macro/Figure";
import { IndexPanel } from "@/components/macro/IndexPanel";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { StackedAreaChart } from "@/components/macro/StackedAreaChart";
import { RealPolicyRatesHeatmap } from "@/components/RealPolicyRatesHeatmap";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, pillarView } from "@/lib/macro-data";
import { periodLabel } from "@/lib/macro-series";
import { centralBankStack, creditHeatmap, g4Levels, moneyGrowth, netLiquidity } from "@/lib/macro-views";
import { buildRealPolicyHeatmap } from "@/lib/real-policy-rates";

export const metadata: Metadata = {
  title: "Liquidity · Macro · Analytics",
  description:
    "A global liquidity index built from central bank balance sheets, G4 broad money, Fed net liquidity, bank and private credit, and real policy rates.",
};

const AREA_NAMES: Record<string, string> = {
  KR: "Korea", ID: "Indonesia", PH: "the Philippines", PE: "Peru", IN: "India", TH: "Thailand", MY: "Malaysia", BR: "Brazil",
  MX: "Mexico", CL: "Chile", AR: "Argentina", TR: "Türkiye", ZA: "South Africa", SA: "Saudi Arabia", AE: "the UAE", KW: "Kuwait",
  IL: "Israel", SE: "Sweden", NO: "Norway", DK: "Denmark", CZ: "Czechia", PL: "Poland", HU: "Hungary", SG: "Singapore",
  HK: "Hong Kong", NZ: "New Zealand", AU: "Australia", CA: "Canada", CH: "Switzerland", GB: "the United Kingdom",
};

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function tn(v: number): string {
  return `$${(v / 1000).toFixed(2)} trillion`;
}

export default function LiquidityPage() {
  const s = macroSnapshots();
  const pillar = pillarView("liquidity");
  const cb = centralBankStack(s);
  const money = moneyGrowth(s);
  const levels = g4Levels(s);
  const net = netLiquidity(s);
  const credit = creditHeatmap(s);
  const policy = s.inflation.policyRates;
  const realPolicy = policy && buildRealPolicyHeatmap(s.inflation, policy);
  const cbYoy = cb?.yoy[cb.yoy.length - 1];

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Liquidity"
        lede="How freely money and credit are flowing against their own recent history: the balance sheets of 34 central banks, broad money in the four largest currency areas, the Fed's net liquidity, bank and private credit, and what policy rates are after inflation."
      />

      <IndexPanel pillar={pillar} />

      <Figure
        title="Liquidity indicators"
        subtitle="Global, G4 and United States · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. A higher real policy rate pulls the index down: it shows red here when it is
            above its own trend, which is tighter money.
          </p>
        }
      >
        <IndicatorBoard groups={pillar.board} color={pillar.color} />
      </Figure>

      {cb ? (
        <Figure
          title="Central bank balance sheets"
          subtitle={`${cb.reporters} central banks · total assets in US dollar trillions · month end`}
          caption={
            <p>
              <SourceLink href="https://data.bis.org/topics/CBTA">BIS central bank total assets</SourceLink>, converted to US
              dollars at each month-end exchange rate, so a weaker dollar alone lifts the total. Through {periodLabel(cb.end)}, the
              last month the Fed, Eurosystem, Bank of Japan and People&apos;s Bank of China have all reported
              {cb.carried.length ? `; ${list(cb.carried.map((a) => AREA_NAMES[a] ?? a))} repeat their last report` : ""}.
              {cbYoy ? ` Like-for-like growth over the past year: ${cbYoy[1] > 0 ? "+" : ""}${cbYoy[1].toFixed(1)}%.` : ""}
            </p>
          }
        >
          <StackedAreaChart model={cb} />
        </Figure>
      ) : null}

      {money && levels ? (
        <Figure
          title="G4 broad money"
          subtitle="US, euro area and Japan M2, UK M4 · US dollar trillions and growth year over year"
          caption={
            <p>
              Each economy&apos;s money stock converted at that month&apos;s average exchange rate (ECB euro reference rates). In
              dollars, growth mixes money creation with currency moves; at constant exchange rates (each currency held at its{" "}
              {periodLabel(money.end)} rate) it shows money creation alone. China&apos;s M2 is not included: neither the People&apos;s
              Bank nor the statistics bureau publishes it in a form this site can fetch automatically. Federal Reserve H.6, ECB, Bank
              of Japan and Bank of England.
            </p>
          }
        >
          <StackedAreaChart model={levels} height={220} />
          <div className="mt-6 border-t border-rule pt-4">
            <MacroLineChart model={money} height={200} />
          </div>
        </Figure>
      ) : null}

      {net ? (
        <Figure
          title="Fed net liquidity"
          subtitle="United States · US dollar trillions · weekly"
          caption={
            <p>
              Net liquidity is the Fed&apos;s balance sheet less the two accounts that drain cash from markets: the Treasury&apos;s
              account at the Fed and reverse repos. {net.latest ? `Week of ${periodLabel(net.latest.date)}: assets ${tn(net.latest.assets)}, Treasury account ${tn(net.latest.tga)}, reverse repos ${tn(net.latest.rrp)}, net ${tn(net.latest.net)}.` : ""}{" "}
              Reverse repos include foreign official accounts as well as the overnight facility. Federal Reserve H.4.1.
            </p>
          }
        >
          <MacroLineChart model={net} />
        </Figure>
      ) : null}

      <Figure
        title="Private credit growth"
        subtitle="15 markets · credit to households and non-financial companies · year-over-year change"
        caption={
          <>
            <p>
              Data as of {credit.asOf}. Snapshot retrieved {macroRetrieved()}.
            </p>
            <p className="mt-1">{credit.method}</p>
          </>
        }
      >
        <MacroHeatmap
          heatmap={credit}
          legendLeft="Slower than trend"
          legendRight="Faster than trend"
          legendCaption="← Credit growing →"
          footnote="Quarterly columns run from 2012; the last eight quarters are labeled. BIS total credit statistics are published about five months after the quarter ends."
          srCaption={`Private credit growth, year-over-year, quarterly from 2012 through ${credit.asOf}. Hatched cells are not yet published.`}
          ariaLabel="Private credit growth heatmap. Arrow keys move between cells."
        />
      </Figure>

      {realPolicy && policy ? (
        <Figure
          title="Real policy rates"
          subtitle="Policy rate minus headline CPI year-over-year · percentage points"
          caption={
            <>
              <SourceLink href={policy.sourceUrl}>{policy.source}</SourceLink>
              {" — "}
              {policy.sourceDetail} Retrieved {realPolicy.retrieved}. {realPolicy.method}
            </>
          }
        >
          <RealPolicyRatesHeatmap heatmap={realPolicy} />
        </Figure>
      ) : null}

      <SourceList lines={pillar.sources.filter((l) => !l.sourceUrl.startsWith("/"))} />
    </div>
  );
}
