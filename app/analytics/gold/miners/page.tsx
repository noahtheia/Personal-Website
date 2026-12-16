import type { Metadata } from "next";
import { CompsTable } from "@/components/miners/CompsTable";
import { YieldIndexChart } from "@/components/miners/YieldIndexChart";
import { PageHeader } from "@/components/site/PageHeader";
import { formatDay } from "@/lib/inflation-stats";
import { COUNTRY_HAIRCUT, DEFAULT_DISCOUNT, DEFAULT_HAIRCUT, STAGE_PROBABILITY, num } from "@/lib/gold-miners";
import { compsRows, minerPrices, researchedAt } from "@/lib/gold-miners-data";

export const metadata: Metadata = {
  title: "Gold miners comps · Analytics",
  description:
    "Gold producers, developers and royalty companies listed on US exchanges, the TSX and the TSX Venture, side by side: market value, production, costs, reserves, and a mine-by-mine NAV at today's gold price.",
};

function haircutBands(): string {
  const bands = new Map<number, string[]>();
  for (const [country, cut] of Object.entries(COUNTRY_HAIRCUT)) bands.set(cut, [...(bands.get(cut) ?? []), country]);
  return [...bands.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([cut, list]) => `${Math.round(cut * 100)}%: ${list.join(", ")}`)
    .join("; ");
}

export default function GoldMinersPage() {
  const rows = compsRows();
  const prices = minerPrices();
  const stages = Object.entries(STAGE_PROBABILITY)
    .map(([stage, p]) => `${stage} ${Math.round(p * 100)}%`)
    .join(", ");

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Gold miners"
        lede="Gold producers, developers and royalty companies listed in New York and Toronto, side by side, each valued mine by mine (or stream by stream) at today's gold price. Click a company for its overview, model and management."
      />

      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:grid-cols-4">
        {[
          ["Gold price", `US$${num(prices.gold.price, 0)}/oz`, `${prices.gold.label}, ${formatDay(prices.gold.asOf)}`],
          ["Discount rate", `${(DEFAULT_DISCOUNT * 100).toFixed(0)}% real`, "Change it on any Model tab"],
          ["Share prices", formatDay(prices.retrievedAt.slice(0, 10)), prices.source],
          ["Company figures", formatDay(researchedAt()), "Latest results, guidance and reserves"],
        ].map(([label, value, detail]) => (
          <div key={label} className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">{label}</dt>
            <dd className="mt-0.5 font-semibold text-fg">{value}</dd>
            <dd className="text-[10px] text-muted">{detail}</dd>
          </div>
        ))}
      </dl>

      <section className="mt-6 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Sector free cash flow yield</h2>
          <p className="text-[11px] text-muted">Median across companies, next three years</p>
        </div>
        <div className="mt-3">
          <YieldIndexChart rows={rows} gold={prices.gold.price} />
        </div>
        <p className="mt-2 max-w-3xl text-[11px] leading-relaxed text-muted">
          Each company&apos;s model free cash flow for the year (after tax, build capital and corporate costs, at today&apos;s gold
          price held flat) over its market value today; the line is the median of the companies in the group, so one outlier
          does not move it. Developers sit below zero while they spend build capital. Pick a listing to see one market&apos;s index.
        </p>
      </section>

      <section className="mt-6">
        <CompsTable rows={rows} />
      </section>

      <section className="mt-8 max-w-3xl space-y-3 border-t border-rule pt-4 text-[12px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the NAV is built</h2>
        <p>
          Each mine runs year by year through 2045: attributable ounces times the gold price, less AISC (by-product basis, which
          includes sustaining capital), less any gold stream, less tax on the operating margin, less a country haircut. The
          result is discounted to the latest balance-sheet date at {(DEFAULT_DISCOUNT * 100).toFixed(0)}%, build capital not
          inside AISC is netted off, and mines not yet producing are scaled by the chance they get built. Company NAV adds
          other assets and net cash and takes off corporate costs that sit outside AISC. Production stops at the end of stated
          reserves unless the profile says why it runs longer, so companies with long records of replacing reserves screen
          expensive here.
        </p>
        <p>
          <span className="font-semibold text-fg">Royalty and streaming companies</span> run through the same model, one asset per
          stream or royalty: the gold-equivalent ounces they receive, less the transfer price they pay (a fixed price per ounce,
          a share of spot, or nothing for a royalty), less tax and the haircut of the mine&apos;s country, with deposits still owed on
          unbuilt mines as build capital. Their production and AISC columns show gold-equivalent ounces and cash cost per ounce.
        </p>
        <p>
          <span className="font-semibold text-fg">ROIC and TSR are reported history, not model output.</span> ROIC 4y is operating
          profit after the year&apos;s effective tax rate over the average of opening and closing invested capital (equity plus
          debt, cash not netted off), summed over the last four fiscal years so a year on very little capital does not dominate. TSR 3y is the annualized change in the
          dividend-adjusted share price in US dollars. Developers show negative ROIC while they spend on studies and construction.
          Each profile compares ROIC with its tier and, on the Management tab, measures returns under the current chief executive.
        </p>
        <p>
          <span className="font-semibold text-fg">Site judgment, editable on each Model tab.</span> Country haircut on after-tax
          cash flow: {haircutBands()}; anything else {Math.round(DEFAULT_HAIRCUT * 100)}%. Chance of production by stage: {stages}.
        </p>
        <p>
          Production, costs, reserves, balance sheets and management come from company results, guidance, reserve statements and
          technical reports, gathered from press releases and filings; where a figure is an estimate the profile says so. Share
          prices, FX and gold are from {prices.source}; Toronto, London and Sydney quotes are converted to US dollars at the day&apos;s rate.
          These are model outputs for research, not investment advice.
        </p>
      </section>
    </div>
  );
}
