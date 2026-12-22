import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FundSubNav } from "@/components/nav/FundSubNav";
import { NavTracker } from "@/components/nav/NavTracker";
import { PageHeader } from "@/components/site/PageHeader";
import { fundView, hasReturnModel, trackedFunds } from "@/lib/nav-data";
import { STALE_DAYS, dayLabel, pct, usd, usdMillions } from "@/lib/nav-tracker";

export const dynamicParams = false;

export function generateStaticParams() {
  return trackedFunds().map((f) => ({ fund: f.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ fund: string }> }): Promise<Metadata> {
  const { fund } = await params;
  const view = fundView(fund);
  if (!view) return {};
  return {
    title: `${view.fund.name} (${view.fund.ticker}) NAV tracker · Analytics`,
    description: `${view.fund.name}'s NAV estimated daily from its filed holdings and secondary-market prices, against its ${view.fund.exchange} share price.`,
  };
}

export default async function NavFundPage({ params }: { params: Promise<{ fund: string }> }) {
  const { fund: slug } = await params;
  const view = fundView(slug);
  if (!view) notFound();
  const { fund, quarter, next } = view;
  const secondary = view.secondary;
  const bdc = fund.holdingsForm === "10-Q";
  const link = "underline decoration-rule-strong underline-offset-2 hover:decoration-fg";

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · NAV trackers"
        title={fund.name}
        lede={
          <>
            {fund.description} It reports its net asset value once a quarter,{" "}
            {bdc ? "about six weeks after the quarter ends (three months after its fiscal year end)" : "about two months after the quarter ends"}.
            Between reports this page{" "}
            {secondary
              ? "moves each holding with its price on the secondary markets where private shares trade"
              : "carries each holding at the fund's last mark, since none of them trades on a secondary market"}
            , charges the fund&apos;s fees as they accrue, and so estimates what the NAV is today and how far the share price sits
            from it.
          </>
        }
      />
      {hasReturnModel(fund.slug) ? <FundSubNav slug={fund.slug} name={fund.name} active="tracker" className="mt-3" /> : null}
      <p className="mt-4 max-w-3xl text-[12px] leading-relaxed text-muted">
        Holdings from the fund&apos;s{" "}
        <a href={quarter.url} className={link}>
          Form {quarter.form} for {dayLabel(quarter.asOf)}
        </a>
        , filed {dayLabel(quarter.filed)}. The next, a {next.form} for {dayLabel(next.quarter)}, is due by {dayLabel(next.due)}; the
        page picks it up the day it is filed. Adviser: {fund.adviser}.{" "}
        <a href={fund.fundUrl} className={link}>
          Fund page
        </a>
        .
      </p>

      <NavTracker view={view} />

      <section className="mt-8 max-w-3xl space-y-3 border-t border-rule pt-4 text-[12px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the estimate is built</h2>
        {bdc ? (
          <p>
            <span className="font-semibold text-fg">Holdings.</span> As a business development company, the fund files its
            schedule of investments with each Form 10-Q (and the 10-K for its fiscal year end), tagged in XBRL: every
            position&apos;s cost, fair value and share of net assets, with the fund&apos;s net assets, shares outstanding (
            {quarter.sharesOutstanding.toLocaleString("en-US")} at {dayLabel(quarter.asOf)}) and NAV per share. A new filing
            replaces the holdings as soon as it appears on EDGAR. Quarters before the fund listed are left out, since the IPO
            changed its size and share count.
          </p>
        ) : (
          <p>
            <span className="font-semibold text-fg">Holdings.</span> Each quarter the fund files Form NPORT-P with the SEC, listing
            every position with its shares, fair value and share of net assets. Its annual and semi-annual shareholder reports
            (N-CSR, N-CSRS) add the shares outstanding ({quarter.sharesOutstanding.toLocaleString("en-US")} at{" "}
            {dayLabel(quarter.asOf)}; {quarter.sharesSource.charAt(0).toLowerCase() + quarter.sharesSource.slice(1)}). A new filing
            replaces the weights as soon as it appears on EDGAR.
          </p>
        )}
        {secondary ? (
          <p>
            <span className="font-semibold text-fg">Prices.</span> Two secondary marketplaces publish a daily indicative price per
            share on their public company pages: the Forge Price (Forge Global) and the Clarity Price (Clarity, formerly Hiive). Each
            holding moves by the percentage change in those prices since the filing date, not to their level: the fund mostly holds
            preferred shares, while secondary prices often reflect common stock or SPV units, so levels can differ for reasons that
            have nothing to do with value. A price that has not changed in {STALE_DAYS} days is dropped as no longer quoted. A
            company with no public price moves with its latest priced funding round as Forge or Clarity list it, and a company with
            neither stays at the fund&apos;s mark. A holding that has listed on an exchange moves with its closing price.
          </p>
        ) : (
          <p>
            <span className="font-semibold text-fg">Prices.</span> None of the fund&apos;s holdings trades on Forge or Clarity or
            has a public funding round, so each stays at the fund&apos;s mark until the next filing (or drifts with the index,
            below). A SAFE turns into shares at the company&apos;s next priced round, usually at a discount or under a valuation
            cap, and that round is when the fund marks it up or down.
          </p>
        )}
        {view.proxy ? (
          <p>
            <span className="font-semibold text-fg">Between prints.</span>{" "}
            {secondary
              ? "Forge prices often sit unchanged for weeks, and funding rounds and the fund's own marks change a few times a year, so a holding's last price can be old news."
              : "The fund's marks change only when it files, so between filings its holdings have no price at all."}{" "}
            With drift on (the default), a holding moves with the {view.proxy.label} ({view.proxy.symbol}) from its last price
            change, or from the filing if that is later, until its own price moves again; it then takes that price and the drift
            starts over.{secondary ? " A price that changes most days, as Clarity's do, barely drifts." : ""} The index stands in
            for the market&apos;s general direction; it is not a measured link between these companies and it, and the tracking
            check shows whether it has helped. Switch to &ldquo;Hold last price&rdquo; to see the estimate without it.
          </p>
        ) : null}
        <p>
          <span className="font-semibold text-fg">Fees.</span> The fund&apos;s fees come out whatever its holdings do, so the
          estimate charges them day by day from the filing, and the NAV falls behind the holdings&apos; own moves (the dotted line
          on the chart). {fund.fees.basis} The management fee accrues on the estimated net assets and other expenses at their
          yearly rate
          {fund.fees.incentive
            ? `; the incentive fee moves with the holdings, setting aside ${pct(fund.fees.incentive.rate, 0)} of any rise in value above cost and releasing it if values fall back`
            : ""}
          . At today&apos;s rates that is {pct(view.running.rate, 2)} of net assets a year, {usd(view.running.perShare)} a share.
        </p>
        <p>
          <span className="font-semibold text-fg">Cash.</span> Cash in the money market fund ({usdMillions(view.running.cash)} at{" "}
          {dayLabel(quarter.asOf)}) earns the 13-week Treasury bill yield each day, {pct(view.running.billYield, 2)} today. Other
          assets and liabilities are held at their filed amounts.
        </p>
        <p>
          <span className="font-semibold text-fg">What it is not.</span> The fund values its Level 3 holdings itself, mostly at the
          price of each company&apos;s latest funding round or tender, so its reported NAV can lag the secondary market in both
          directions{secondary ? <>; the &ldquo;Last round&rdquo; basis approximates that policy</> : null}. Investments made after a filing are funded
          from cash and stay invisible until the next one. Secondary prices are indications from thin markets, and the two venues
          can disagree by tens of percent on the same company. These are estimates for research, not investment advice.
        </p>
        <p>
          Holdings: SEC EDGAR, checked daily. Prices: {secondary ? "Forge and Clarity company pages and " : ""}Yahoo Finance (
          {fund.ticker}
          {fund.issuers.some((i) => i.listed) ? ", listed holdings" : ""}, the bill yield{view.proxy ? ` and the ${view.proxy.label}` : ""}),
          refreshed each weekday. Latest {fund.ticker} close {usd(view.price.close)} on{" "}
          {dayLabel(view.price.date)}. Other funds: <Link href="/analytics/nav">NAV trackers</Link>.
        </p>
      </section>
    </div>
  );
}
