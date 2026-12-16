import Link from "next/link";
import { notFound } from "next/navigation";
import { ProfileTabs } from "@/components/miners/ProfileTabs";
import { formatDay } from "@/lib/inflation-stats";
import { asOfLabel } from "@/lib/gold-miner-history";
import { DEFAULT_DISCOUNT, money, multiple, num, usdM } from "@/lib/gold-miners";
import { allMiners, getMiner, managementScore, minerPrices, quoteFor, spotModel } from "@/lib/gold-miners-data";
import { scoreBand } from "@/lib/management-score";

/** Exchange listings for the header, leaving out OTC lines. */
function exchangeListings(listings: string[]): string[] {
  return listings.filter((l) => !/OTC/i.test(l)).slice(0, 3);
}

export const dynamicParams = false;

export function generateStaticParams() {
  return allMiners().map((c) => ({ slug: c.slug }));
}

function RangeBar({ low, high, value }: { low: number; high: number; value: number }) {
  const at = high > low ? Math.min(1, Math.max(0, (value - low) / (high - low))) : 0.5;
  return (
    <span aria-hidden className="relative mt-1 block h-1 w-full rounded-sm bg-rule">
      <span className="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 bg-fg" style={{ left: `calc(${at * 100}% - 1px)` }} />
    </span>
  );
}

export default async function MinerLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) notFound();
  const quote = quoteFor(slug);
  const result = spotModel(company);
  const prices = minerPrices();
  const netCash = result.cash - result.debt;
  const ccy = quote?.currency ?? company.priceCurrency;

  const stats: { label: string; value: React.ReactNode; detail?: React.ReactNode; wide?: boolean }[] = [
    { label: "Market cap", value: usdM(result.marketCap), detail: result.sharesM ? `${num(result.sharesM, 1)}M diluted shares` : undefined },
    { label: "Enterprise value", value: usdM(result.enterpriseValue) },
    company.capital.cashMusd == null
      ? { label: "Net cash", value: "—", detail: "Latest cash balance not found" }
      : { label: netCash >= 0 ? "Net cash" : "Net debt", value: usdM(Math.abs(netCash)), detail: `at ${asOfLabel(company.capital.asOf)}` },
    {
      label: "52-week range",
      value: quote?.low52 != null && quote.high52 != null ? `${money(quote.low52, ccy)} – ${money(quote.high52, ccy)}` : "—",
      detail:
        quote?.low52 != null && quote.high52 != null ? <RangeBar low={quote.low52} high={quote.high52} value={quote.price} /> : undefined,
    },
    { label: "NAV / share", value: result.navPerShare != null ? `US$${num(result.navPerShare, 2)}` : "—", detail: result.modelled ? `Gold US$${num(prices.gold.price)}` : "Nothing to model yet" },
    { label: "P / NAV", value: multiple(result.priceToNav), detail: `Model, ${(DEFAULT_DISCOUNT * 100).toFixed(0)}% discount` },
  ];
  const mgmt = managementScore(company);
  if (mgmt) {
    stats.push({
      label: "Management",
      value: (
        <Link href={`/analytics/gold/miners/${slug}/management`} className="text-fg no-underline hover:underline">
          {mgmt.score.toFixed(1)}
          <span className="font-normal text-muted"> / 10</span>
        </Link>
      ),
      detail: scoreBand(mgmt.score),
      wide: true,
    });
  }

  return (
    <div>
      <p className="text-[12px]">
        <Link href="/analytics/gold/miners" className="text-fg-soft no-underline hover:text-fg hover:underline">
          ← Gold miners
        </Link>
      </p>
      <header className="mt-3 rounded-sm border border-rule bg-surface">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-rule px-4 py-4 sm:px-5">
          <div>
            <p className="eyebrow">
              {[...exchangeListings(company.listings), company.tier].join(" · ")}
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{company.name}</h1>
            <p className="mt-1 text-[12px] text-muted">
              {company.hq}
              {company.website ? (
                <>
                  {" · "}
                  <a href={company.website} target="_blank" rel="noopener noreferrer" className="text-fg-soft">
                    {company.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")} ↗
                  </a>
                </>
              ) : null}
            </p>
          </div>
          <div className="text-right">
            <p className="font-display text-3xl font-semibold tabular-nums tracking-tight">{money(quote?.price, ccy)}</p>
            <p className="text-[11px] text-muted">
              {quote ? (
                <>
                  {quote.symbol} · {ccy}
                  {ccy !== "USD" ? ` · US$${num(quote.priceUsd, 2)}` : ""} · {formatDay(quote.asOf)}
                </>
              ) : (
                "No quote"
              )}
            </p>
          </div>
        </div>
        <dl className={`grid grid-cols-2 gap-px bg-rule sm:grid-cols-3 ${stats.length > 6 ? "lg:grid-cols-7" : "lg:grid-cols-6"}`}>
          {stats.map((s) => (
            <div key={s.label} className={`bg-surface px-4 py-2.5 ${s.wide ? "col-span-2 sm:col-span-3 lg:col-span-1" : ""}`}>
              <dt className="text-[10px] uppercase tracking-wider text-muted">{s.label}</dt>
              <dd className="mt-0.5 text-[14px] font-semibold tabular-nums text-fg">{s.value}</dd>
              {s.detail ? <dd className="text-[10px] text-muted">{s.detail}</dd> : null}
            </div>
          ))}
        </dl>
      </header>
      <div className="mt-5">
        <ProfileTabs slug={slug} />
      </div>
      <div className="mt-6">{children}</div>
    </div>
  );
}
