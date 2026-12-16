import type { Metadata } from "next";
import Link from "next/link";
import { YieldHistoryChart } from "@/components/miners/YieldHistoryChart";
import { YieldIndexChart } from "@/components/miners/YieldIndexChart";
import { PageHeader } from "@/components/site/PageHeader";
import { formatDay } from "@/lib/inflation-stats";
import { FIXED_GOLD, MIN_SHARE_SCALE, countAt } from "@/lib/gold-miner-market";
import { DEFAULT_DISCOUNT, num } from "@/lib/gold-miners";
import { YIELD_GROUPS, compsRows, minerDaily, minerPrices, researchedAt, yieldHistoryData } from "@/lib/gold-miners-data";

export const metadata: Metadata = {
  title: "Gold miners market analytics · Analytics",
  description:
    "How the market prices the gold miners over time: the sector's implied free cash flow yield, day by day, for the next twelve months and each year to 2030, from share prices and the gold price.",
};

/** Basis points as a percent with a true minus sign. */
const bp = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "−" : ""}${Math.abs(v / 100).toFixed(1)}%`);
const ppChange = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? "" : `${a - b >= 0 ? "+" : "−"}${Math.abs((a - b) / 100).toFixed(1)} pp`;

export default function GoldMarketPage() {
  const history = yieldHistoryData();
  const daily = minerDaily();
  const rows = compsRows();
  const prices = minerPrices();
  const { dates, gold } = history;
  const last = dates.length - 1;
  // A year back, or the first day if the window is shorter.
  const yearAgo = Math.max(0, dates.findLastIndex((d) => d <= `${Number(dates[last].slice(0, 4)) - 1}${dates[last].slice(4)}`));
  const all = history.groups.All;
  const ntmNow = all.lines.NTM[last];
  const ntmThen = all.lines.NTM[yearAgo];
  const fixedThen = all.lines[FIXED_GOLD][yearAgo];
  const goldChange = gold[last] / gold[yearAgo] - 1;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Market analytics"
        lede="How the market prices the gold miners over time. Each day's share prices and gold price, run through today's mine-by-mine model, give the sector's implied free cash flow yield for the next twelve months and for each year to 2030."
      />

      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:grid-cols-4">
        {[
          ["Median NTM FCF yield", bp(ntmNow), `${ppChange(ntmNow, ntmThen)} on ${formatDay(dates[yearAgo])} (${bp(ntmThen)})`],
          [
            "A year ago at today's gold",
            bp(fixedThen),
            `Share prices of ${formatDay(dates[yearAgo])}, gold at US$${num(history.todayGold)}`,
          ],
          ["Gold", `US$${num(gold[last])}/oz`, `${goldChange >= 0 ? "+" : "−"}${Math.abs(goldChange * 100).toFixed(1)}% on the year`],
          ["Companies in the median", String(countAt(all.n, last)), `Prices to ${formatDay(dates[last])}`],
        ].map(([label, value, detail]) => (
          <div key={label} className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">{label}</dt>
            <dd className="mt-0.5 font-semibold tabular-nums text-fg">{value}</dd>
            <dd className="text-[10px] text-muted">{detail}</dd>
          </div>
        ))}
      </dl>

      <section className="mt-6 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Implied free cash flow yield over time</h2>
          <p className="text-[11px] text-muted">Median across companies, daily since {formatDay(dates[0])}</p>
        </div>
        <div className="mt-3">
          <YieldHistoryChart data={history} groups={YIELD_GROUPS} />
        </div>
        <p className="mt-3 max-w-3xl text-[11px] leading-relaxed text-muted">
          Each day, every company&apos;s model free cash flow at that day&apos;s gold price (held flat) over its market value that
          day; the line is the median of the group. Next twelve months blends this year and next by the share of the year left.
          The dashed line holds gold at today&apos;s US${num(history.todayGold)}, so only share prices move it: when it sits above
          the solid line, gold has run ahead of the shares; below it, the shares have run ahead of gold.
        </p>
      </section>

      <section className="mt-6 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Today&apos;s yield by year and tier</h2>
          <p className="text-[11px] text-muted">Median across companies, next three years</p>
        </div>
        <div className="mt-3">
          <YieldIndexChart rows={rows} gold={prices.gold.price} />
        </div>
        <p className="mt-2 max-w-3xl text-[11px] leading-relaxed text-muted">
          The same measure at today&apos;s prices, by tier and listing. Developers sit below zero while they spend build
          capital. Company detail is in the{" "}
          <Link href="/analytics/gold/miners">miners comps</Link>.
        </p>
      </section>

      <section className="mt-8 max-w-3xl space-y-3 border-t border-rule pt-4 text-[12px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the history is built</h2>
        <p>
          <span className="font-semibold text-fg">Cash flow</span> is the comps model&apos;s company free cash flow for the year:
          attributable ounces times gold, less AISC, streams, tax at the operating margin, build capital and corporate costs,
          before interest and unrisked. It is run on a US$25 grid of gold prices and read off at each day&apos;s close, so a day
          with gold at US$2,700 values the year&apos;s ounces at US$2,700. The discount rate ({(DEFAULT_DISCOUNT * 100).toFixed(0)}%
          by default) does not enter: these are undiscounted cash flows for a single year.
        </p>
        <p>
          <span className="font-semibold text-fg">Market value</span> is each day&apos;s close, converted to US dollars at that
          day&apos;s exchange rate, times shares outstanding then: today&apos;s diluted count scaled by the company&apos;s reported
          share counts, each held from its balance-sheet date until the next. A company counts only from the first day it had at
          least {Math.round(MIN_SHARE_SCALE * 100)}% of today&apos;s shares, since before a merger or a transforming raise
          today&apos;s mine plans describe a different company; the tooltip shows how many companies each day&apos;s median covers.
        </p>
        <p>
          <span className="font-semibold text-fg">Steps in small groups.</span> A median can jump when a company joins a group,
          most of all for developers, who split between those mid-build (deeply negative) and those still before construction
          (near zero), with little in between. When Gold X2 began trading on 8 September 2026, the developer 2028 median moved
          from about −13% to −5% on one extra company, not on a change in prices. Hover the line to see the count change.
        </p>
        <p>
          <span className="font-semibold text-fg">What it is not.</span> Mine plans, costs, balance sheets and share counts are
          today&apos;s research ({formatDay(researchedAt())}), not what was known on each day, so this traces how the market&apos;s
          pricing of today&apos;s estimates has moved, not a record of past forecasts. Today&apos;s cost guidance includes
          gold-linked royalties and recent inflation, so run at the lower gold prices of early 2025 it squeezes margins harder
          than costs then did, and the early fixed-year lines read low. The window starts in January 2025, the model&apos;s
          first year.
        </p>
        <p>
          Share prices, FX, share counts and gold (COMEX front month) are from {daily.source}, refreshed daily. These are model
          outputs for research, not investment advice.
        </p>
      </section>
    </div>
  );
}
