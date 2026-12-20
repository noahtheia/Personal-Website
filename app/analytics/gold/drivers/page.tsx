import type { Metadata } from "next";
import Link from "next/link";
import { GoldDriversChart } from "@/components/GoldDriversChart";
import { Figure, SourceLink } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import goldJson from "@/data/gold-reserves.json";
import { buildGoldFlowsView, type GoldReservesSnapshot } from "@/lib/gold-flows";
import { DRIVERS, FIT, GOLD_INK, PART_COLORS, ROLLING_MONTHS, buildGoldDrivers } from "@/lib/gold-drivers";
import { macroRetrieved, macroSnapshots } from "@/lib/macro-data";
import { periodLabel } from "@/lib/macro-series";

export const metadata: Metadata = {
  title: "Macro drivers · Gold · Analytics",
  description:
    "Gold against the macro forces it used to follow: the 10-year real yield, the dollar and breakeven inflation, how much of each year's move they explain, and central bank buying.",
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function signed(n: number, digits: number, unit = ""): string {
  const body = Math.abs(n).toFixed(digits);
  const sign = Number(body) === 0 ? "" : n > 0 ? "+" : "−";
  return `${sign}${body}${unit}`;
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-sm border border-rule bg-surface p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-fg">{value}</div>
      <p className="mt-1 text-[11px] leading-snug text-muted">{detail}</p>
    </div>
  );
}

export default function GoldDriversPage() {
  const snaps = macroSnapshots();
  const reserves = goldJson as GoldReservesSnapshot;
  const flows = buildGoldFlowsView(reserves);
  const cbNet: [string, number][] = flows
    ? flows.months.filter((m) => flows.lastComplete && m.date <= flows.lastComplete).map((m) => [m.date, m.net])
    : [];
  const view = buildGoldDrivers(snaps, cbNet);
  if (!view) {
    return (
      <div>
        <PageHeader eyebrow="Analytics · Gold" title="Gold and its macro drivers" />
        <p className="mt-8 text-sm text-fg-soft">The macro snapshots do not yet hold enough history to fit the drivers.</p>
      </div>
    );
  }

  const { latest, returns, levels, years } = view;
  const fitSpan = `${FIT.from.slice(0, 4)} to ${FIT.to.slice(0, 4)}`;
  const since = years.filter((y) => Number(y.year) >= 2022);
  const unexplainedSince = since.reduce((s, y) => s + y.other, 0);
  const perPoint = 100 * (Math.exp(levels.b) - 1);
  const parts = [
    ...DRIVERS.map((d) => ({ key: d.key, label: d.label, color: PART_COLORS[d.key] })),
    { key: "trend", label: "Trend", color: PART_COLORS.trend },
    { key: "other", label: "Not explained", color: PART_COLORS.other },
  ];
  const partial = years[years.length - 1]?.partial ? years[years.length - 1] : null;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Gold and its macro drivers"
        lede={
          <>
            For years gold moved against US real interest rates and the dollar. From 2022 it held its ground and then climbed
            while real yields rose, and those drivers now explain little of what it does. This page measures how much, using the macro
            tracker&apos;s data, next to the central bank buying on the{" "}
            <Link href="/analytics/gold" className="underline decoration-dotted underline-offset-2 hover:text-fg">
              central banks page
            </Link>
            .
          </>
        }
      />

      <section aria-label="Latest readings" className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Gold"
          value={usd(latest.gold)}
          detail={`${periodLabel(latest.month)} average per ounce${latest.goldChange12 != null ? ` · ${signed(latest.goldChange12, 0, "%")} on a year earlier` : ""}`}
        />
        <Stat
          label="10-year real yield"
          value={`${latest.realYield.toFixed(2)}%`}
          detail={`${periodLabel(latest.month)} average${latest.realYieldChange12 != null ? ` · ${signed(latest.realYieldChange12, 2, " pts")} on a year earlier` : ""}`}
        />
        <Stat
          label="Price real yields imply"
          value={usd(latest.implied)}
          detail={`Gold is ${signed(latest.gap, 0, "%")} above it, on the ${fitSpan} relationship`}
        />
        <Stat
          label="Central bank buying"
          value={view.buying ? `${Math.round(view.buying.tonnes).toLocaleString("en-US")} t` : "—"}
          detail={view.buying ? `Net purchases reported to the IMF, 12 months to ${periodLabel(view.buying.month)}` : "No complete months on file"}
        />
      </section>

      <Figure
        title="What moved gold each year"
        subtitle={`Percent change in the year · split by driver, using sensitivities fitted over ${fitSpan}`}
        caption={
          <>
            <p>
              Each part is a driver&apos;s monthly changes in the year times gold&apos;s sensitivity to it, fitted on monthly data
              from {periodLabel(FIT.from)} to {periodLabel(FIT.to)}: a 1-point rise in the 10-year real yield in a month went with
              gold {signed(returns.beta.realYield, 1, "%")}, a 1% rise in the broad dollar with {signed(returns.beta.dollar, 2, "%")},
              and a 1-point rise in 10-year breakeven inflation with {signed(returns.beta.breakeven, 1, "%")}. Together they
              explained {Math.round(returns.r2 * 100)}% of gold&apos;s monthly moves over that time. Trend is the fit&apos;s average
              rise when the drivers stand still ({signed(returns.alpha * 12, 1, "%")} a year); not explained is the rest.
              {since.length
                ? ` From 2022 on, the unexplained part adds up to ${signed(unexplainedSince, 0, " points")}.`
                : ""}
            </p>
            <p className="mt-1">
              Changes compare monthly averages, December to December; parts are in log terms, scaled to add up to the simple
              change.{partial ? ` *${partial.year} runs to ${periodLabel(partial.to)}.` : ""}
            </p>
          </>
        }
      >
        <GoldDriversChart years={years} parts={parts} actualColor={GOLD_INK} />
      </Figure>

      <Figure
        title="Gold against the price real yields imply"
        subtitle="Dollars per ounce in today's money · monthly average"
        caption={
          <p>
            The implied price comes from fitting the logarithm of gold in today&apos;s dollars to the 10-year real yield over{" "}
            {fitSpan} (R² {levels.r2.toFixed(2)}): each 1-point rise in the real yield went with gold {signed(perPoint, 0, "%")}.
            Until 2022 gold stayed between {signed(levels.fitGap[0], 0, "%")} and {signed(levels.fitGap[1], 0, "%")} of it. Gold in today&apos;s dollars is deflated by US CPI to its
            latest month. Real yield: the Fed&apos;s H.15 10-year TIPS yield.
          </p>
        }
      >
        <MacroLineChart model={view.levelChart} />
      </Figure>

      <Figure
        title="How closely gold has tracked each driver"
        subtitle={`Correlation of monthly changes · trailing ${ROLLING_MONTHS} months`}
        caption={
          <p>
            −1 means gold always fell when the driver rose, +1 that it always rose with it, 0 no relationship. Gold returns are
            monthly log changes; the drivers are the {DRIVERS.map((d) => d.change).join("; the ")}. Breakeven inflation is the
            10-year Treasury yield less the 10-year TIPS yield.
          </p>
        }
      >
        <MacroLineChart model={view.correlationChart} />
      </Figure>

      <Figure
        title="The premium and central bank buying"
        subtitle="Since the end of 2018 · monthly"
        caption={
          <>
            <p>
              Left: gold&apos;s premium over the price the real yield implies (the gap in the chart above). Right: net purchases
              central banks reported to the IMF over the trailing 12 months, through the last month most of them have filed. The
              IMF figures miss buying that is not reported; the World Gold Council&apos;s estimates, which try to include it, put
              central bank demand above 1,000 tonnes a year in 2022, 2023 and 2024. Reported buying alone does not track the
              premium closely, so read the two side by side as context, not as cause and effect.
            </p>
            <p className="mt-1">
              Sources: gold, World Bank Pink Sheet (monthly average); 10-year real and nominal yields, Federal Reserve H.15; broad
              dollar index, Federal Reserve H.10; CPI, BLS; central bank holdings,{" "}
              <SourceLink href={reserves.sourceUrl}>IMF International Liquidity</SourceLink>. Macro snapshot retrieved{" "}
              {macroRetrieved()}; see{" "}
              <Link href="/analytics/macro/data" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
                data status
              </Link>
              .
            </p>
          </>
        }
      >
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
          <div>
            <div className="text-[12px] font-semibold text-fg">Premium over the implied price</div>
            <MacroLineChart model={view.gapChart} width={480} height={200} table={false} hint="Hover to read a month." />
          </div>
          {view.buyingChart ? (
            <div>
              <div className="text-[12px] font-semibold text-fg">Central bank net purchases, 12 months</div>
              <MacroLineChart model={view.buyingChart} width={480} height={200} table={false} hint="Hover to read a month." />
            </div>
          ) : null}
        </div>
      </Figure>
    </div>
  );
}
