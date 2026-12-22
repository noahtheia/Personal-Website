import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FundSubNav } from "@/components/nav/FundSubNav";
import { ReturnModel } from "@/components/nav/rvii/ReturnModel";
import { PageHeader } from "@/components/site/PageHeader";
import { fundCloses, getFund, hasReturnModel, trackedFunds } from "@/lib/nav-data";
import { defaultState, simBundle } from "@/lib/rvii-returns/view";

export const dynamicParams = false;

/** Only funds with a return model get this page; today that is RVII. */
export function generateStaticParams() {
  return trackedFunds()
    .filter((f) => hasReturnModel(f.slug))
    .map((f) => ({ fund: f.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ fund: string }> }): Promise<Metadata> {
  const { fund: slug } = await params;
  const fund = getFund(slug);
  if (!fund || !hasReturnModel(slug)) return {};
  return {
    title: `${fund.name} (${fund.ticker}) return model · Analytics`,
    description: `A per-share return model for ${fund.name}, which buys Y Combinator Demo Day seed rounds: what an IPO buyer and a buyer at today's price get back over 15 years after every fee, the odds of a 15% IRR across 1,000 simulated portfolios, and the price a buyer needs for it.`,
  };
}

export default async function NavReturnsPage({ params }: { params: Promise<{ fund: string }> }) {
  const { fund: slug } = await params;
  const fund = getFund(slug);
  if (!fund || slug !== "rvii") notFound();
  const rvii = fundCloses("rvii");
  // RVI only adds its line to the price chart; without its closes the chart draws RVII alone.
  const rvi = fundCloses("rvi");
  if (!rvii.length) notFound();
  const latest = rvii[rvii.length - 1];
  // The default state's simulations run here, so the static page already shows their numbers.
  const initialSim = simBundle(defaultState(latest));

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · NAV trackers"
        title={fund.name}
        lede={
          <>
            A model of what a share of {fund.ticker} returns over 15 years after every fee. It turns on one assumption, the
            valuation the fund pays in Y Combinator&apos;s Demo Day rounds; the fund&apos;s terms come from its prospectus and
            filings, and its share prices from the daily closes the NAV tracker uses.
          </>
        }
      />
      <FundSubNav slug={fund.slug} name={fund.name} active="returns" className="mt-3" />
      <ReturnModel rvii={rvii} rvi={rvi} latest={latest} initialSim={initialSim} />
    </div>
  );
}
