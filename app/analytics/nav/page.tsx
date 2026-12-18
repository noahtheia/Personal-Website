import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/site/PageHeader";
import { fundSummary, trackedFunds } from "@/lib/nav-data";
import { dayLabel, pct, usd } from "@/lib/nav-tracker";

export const metadata: Metadata = {
  title: "NAV trackers · Analytics",
  description:
    "Listed funds that hold private companies, with their NAV estimated daily from filed holdings and secondary-market prices, against the price their shares trade at.",
};

export default function NavTrackersPage() {
  const rows = trackedFunds()
    .map((f) => fundSummary(f.slug))
    .filter((r): r is NonNullable<typeof r> => r != null);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · NAV trackers"
        title="NAV trackers"
        lede="Listed funds that own private companies report their NAV once a quarter, weeks late, while their shares trade every day. These trackers carry each fund's last filed holdings forward with secondary-market prices to estimate today's NAV, and compare it with the share price."
      />

      <section className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Funds</h2>
          <p className="text-[11px] text-muted">Estimates on the Forge + Clarity basis</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[48rem] text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                <th scope="col" className="py-1.5 pr-2 text-left font-semibold">
                  Fund
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  Share price
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  Estimated NAV
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  To estimate
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  Reported NAV
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  To reported
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  Holdings filed
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {rows.map((r) => (
                <tr key={r.fund.slug}>
                  <th scope="row" className="py-2 pr-2 text-left font-normal">
                    <Link href={`/analytics/nav/${r.fund.slug}`} className="font-medium text-fg">
                      {r.fund.name}
                    </Link>
                    <span className="block text-[10px] text-muted">
                      {r.fund.exchange}: {r.fund.ticker}
                    </span>
                  </th>
                  <td className="px-2 py-2 text-right text-fg">
                    {usd(r.price.close)}
                    <span className="block text-[10px] text-muted">{dayLabel(r.price.date)}</span>
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-fg">{usd(r.estimate)}</td>
                  <td className="px-2 py-2 text-right text-fg">{pct(r.premiumToEstimate, 1, true)}</td>
                  <td className="px-2 py-2 text-right text-fg-soft">
                    {usd(r.reported)}
                    <span className="block text-[10px] text-muted">{dayLabel(r.reportedAsOf)}</span>
                  </td>
                  <td className="px-2 py-2 text-right text-fg-soft">{pct(r.premiumToReported, 1, true)}</td>
                  <td className="px-2 py-2 text-right text-fg-soft">
                    {dayLabel(r.holdingsAsOf)}
                    <span className="block text-[10px] text-muted">filed {dayLabel(r.filed)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8 max-w-3xl space-y-3 border-t border-rule pt-4 text-[12px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the trackers work</h2>
        <p>
          Each fund&apos;s quarterly schedule of investments (SEC Form NPORT-P for a registered fund, Form 10-Q or 10-K for a
          business development company) gives its positions and their fair values. Between filings, each private holding moves
          by the change in its secondary-market price on Forge and Clarity (formerly Hiive), or with its latest priced funding
          round where neither venue quotes it, or stays at the fund&apos;s mark; a holding that has listed moves with its share
          price, and holdings can drift with the Nasdaq-100 until their own price next changes. Cash earns the Treasury bill
          yield, and the fund&apos;s management fee, other expenses and any incentive fee on gains are charged as they accrue,
          so the estimate falls behind the holdings&apos; own moves by what the fund costs. Each fund&apos;s page shows how close
          the method came to the NAV the fund went on to report.
        </p>
        <p>These are estimates for research, not investment advice.</p>
      </section>
    </div>
  );
}
