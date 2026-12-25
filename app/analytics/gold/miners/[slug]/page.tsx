import type { Metadata } from "next";
import Link from "next/link";
import { AssetViewTable } from "@/components/miners/AssetViewTable";
import { ReturnsSection } from "@/components/miners/ReturnsSection";
import { asOfLabel, findCeo } from "@/lib/gold-miner-history";
import { notFound } from "next/navigation";
import { formatDay } from "@/lib/inflation-stats";
import { DEFAULT_DISCOUNT, assetWords, heldValue, mineColors, money, multiple, num, pct, usdM, usdOz, type Source } from "@/lib/gold-miners";
import { getMiner, minerPrices, spotModel } from "@/lib/gold-miners-data";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) return {};
  return {
    title: `${company.name} (${company.ticker}) · Gold miners`,
    description: `${company.name}: overview, ${assetWords(company.tier).one}-by-${assetWords(company.tier).one} NAV model and management.`,
  };
}

function Card({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-sm border border-rule bg-surface">
      <div className="flex items-baseline justify-between gap-2 border-b border-rule px-4 py-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
        {aside ? <span className="text-[10px] text-muted">{aside}</span> : null}
      </div>
      <div className="px-4 py-2">{children}</div>
    </section>
  );
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-rule text-[12px]">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-fg-soft">{label}</dt>
          <dd className="text-right font-semibold tabular-nums text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SourceLink({ source }: { source: Source | null | undefined }) {
  if (!source?.url) return null;
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-fg-soft">
      {source.title}
      {source.date ? `, ${source.date}` : ""} ↗
    </a>
  );
}

const range = (r: [number, number] | null | undefined, prefix = "") =>
  r ? `${prefix}${num(r[0])}–${prefix}${num(r[1])}` : "—";

/** The reserves text, labelled as attributable unless it says so itself, with a single full stop. */
const reservesNote = (basis: string) =>
  `${/^attributable/i.test(basis) ? "" : "Attributable gold; "}${basis.trim().replace(/\.+$/, "")}.`;

export default async function MinerOverview({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const company = getMiner(slug);
  if (!company) notFound();
  const result = spotModel(company);
  const prices = minerPrices();
  const colors = mineColors(result);
  const ceo = findCeo(company.management.people);
  const producing = company.mines.filter((m) => m.stage === "Producing").length;
  const g = company.results.guidance2026;
  const ytd = company.results.ytd2026;
  const mines = [...result.mines].sort((a, b) => b.value - a.value);
  const maxValue = Math.max(1, ...mines.map((m) => Math.max(0, m.value)));
  const totalValue = mines.reduce((a, m) => a + Math.max(0, m.value), 0) || 1;
  const cap = company.capital;
  const words = assetWords(company.tier);
  const royalty = company.tier === "Royalty";
  const anyHeld = mines.some((m) => heldValue(company, m) != null);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <section>
          <h2 className="font-display text-xl font-semibold tracking-tight">The business</h2>
          <div className="mt-2 space-y-3 text-[14px] leading-relaxed text-fg-soft">
            {company.description.split(/\n+/).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          <section>
            <h2 className="font-display text-lg font-semibold tracking-tight">Why own it</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-soft marker:text-muted">
              {company.thesis.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="font-display text-lg font-semibold tracking-tight">Risks</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-soft marker:text-muted">
              {company.risks.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </section>
        </div>

        <section>
          <h2 className="font-display text-lg font-semibold tracking-tight">What to watch</h2>
          <table className="mt-2 w-full text-[13px]">
            <tbody className="divide-y divide-rule border-y border-rule">
              {company.catalysts.map((c, i) => (
                <tr key={i}>
                  <th scope="row" className="w-36 whitespace-nowrap py-1.5 pr-3 text-left align-top text-[12px] font-semibold text-fg">
                    {c.when}
                  </th>
                  <td className="py-1.5 text-fg-soft">{c.event}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-lg font-semibold tracking-tight">{words.Many}</h2>
            <Link href={`/analytics/gold/miners/${slug}/model#mines`} className="text-[12px]">
              Full model →
            </Link>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[36rem] text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                  <th scope="col" className="py-1.5 pr-2 text-left font-semibold">{royalty ? "Asset" : "Mine"}</th>
                  <th scope="col" className="px-2 py-1.5 text-left font-semibold">Stage</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">Own</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">{royalty ? "2026E GEO koz" : "2026E koz"}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">Value</th>
                  <th scope="col" className="w-28 py-1.5 pl-2 text-left font-semibold">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {mines.map((m) => {
                  const koz2026 = m.years.find((y) => y.year === 2026)?.koz ?? 0;
                  const held = heldValue(company, m);
                  return (
                    <tr key={m.key}>
                      <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                        <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: colors[m.key] }} />
                        <Link href={`/analytics/gold/miners/${slug}/model#mine-${m.key}`} className="font-semibold text-fg no-underline hover:underline">
                          {m.mine.name}
                        </Link>
                        <span className="block pl-4 text-[10px] text-muted">
                          {[m.mine.region, m.mine.country].filter(Boolean).join(", ")}
                        </span>
                      </th>
                      <td className="px-2 py-1.5 text-fg-soft">
                        {m.mine.stage}
                        {m.mine.stage !== "Producing" && m.firstYear ? <span className="text-muted"> · {m.firstYear}</span> : null}
                      </td>
                      <td className="px-2 py-1.5 text-right">{num(m.mine.ownershipPct, m.mine.ownershipPct % 1 ? 1 : 0)}%</td>
                      <td className="px-2 py-1.5 text-right">{koz2026 ? num(koz2026) : "—"}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{usdM(held ?? m.value)}</td>
                      <td className="py-1.5 pl-2">
                        {held != null ? (
                          <span className="text-[11px] text-muted">other asset</span>
                        ) : (
                          <span className="flex items-center gap-1.5">
                            <span aria-hidden className="inline-block h-1.5 rounded-sm" style={{ width: `${(Math.max(0, m.value) / maxValue) * 4.5}rem`, background: colors[m.key] }} />
                            <span className="text-[11px] text-muted">{pct(Math.max(0, m.value) / totalValue, 0)}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-[10px] text-muted">
            Value is the {words.one}&apos;s risked, after-tax NAV at US${num(prices.gold.price)} gold and a {(DEFAULT_DISCOUNT * 100).toFixed(0)}% discount rate, after build capital.
            {anyHeld ? " Properties marked other asset have no mine plan and are valued separately; see the model page." : ""}
          </p>
        </section>

        {company.assetView ? (
          <section>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-semibold tracking-tight">Value without a mine plan</h2>
              <Link href={`/analytics/gold/miners/${slug}/model#assets`} className="text-[12px]">
                How each line is valued →
              </Link>
            </div>
            <p className="mb-2 mt-1 text-[13px] leading-relaxed text-fg-soft">{company.assetView.intro}</p>
            <AssetViewTable view={company.assetView} sharesM={cap.sharesDilutedM ?? cap.sharesBasicM} quote={prices.quotes[slug] ?? null} compact />
          </section>
        ) : null}

        <ReturnsSection company={company} />
      </div>

      <aside className="space-y-4">
        <Card title="Business">
          <Rows
            rows={[
              ["CEO", ceo?.name ?? "—"],
              [`Producing ${words.many}`, `${producing} of ${company.mines.length}`],
              [royalty ? "2025 GEOs" : "2025 production", company.results.production2025Koz != null ? `${num(company.results.production2025Koz)} koz` : "—"],
              [royalty ? "2025 cash cost" : "2025 AISC", company.results.aisc2025 != null ? `${usdOz(company.results.aisc2025)}/oz` : "—"],
              ["2026 guidance", g?.productionKoz ? `${range(g.productionKoz)} koz` : "—"],
              [royalty ? "2026 cost guidance" : "2026 AISC guidance", g?.aisc ? range(g.aisc, "US$") : "—"],
              ...(ytd?.productionKoz != null
                ? ([[`To ${formatDay(ytd.through)}`, `${num(ytd.productionKoz)} koz${ytd.aisc ? ` · ${usdOz(ytd.aisc)}` : ""}`]] as [string, string][])
                : []),
              ["Reserve life", result.reserveLifeYears != null ? `${num(result.reserveLifeYears, 1)} years` : "—"],
            ]}
          />
          {g?.status ? <p className="mt-1 text-[11px] leading-snug text-muted">{g.status}</p> : null}
          <p className="mt-1 text-[10px]">
            <SourceLink source={company.results.source} />
          </p>
        </Card>

        <Card title="Valuation" aside={`Gold US$${num(prices.gold.price)}`}>
          <Rows
            rows={[
              ["NAV / share", money(result.navPerShare, "USD")],
              ["Price / NAV", multiple(result.priceToNav)],
              ["FCF yield 2027", pct(result.fcfYield[2027])],
              ["FCF yield 2028", pct(result.fcfYield[2028])],
              ["EV / reserve oz", usdOz(result.evPerReserveOz)],
              ["EV / resource oz", usdOz(result.evPerResourceOz)],
              ["NAV", result.modelled ? usdM(result.nav) : "—"],
            ]}
          />
          <p className="mt-1 text-[10px] text-muted">
            {result.modelled
              ? "Free cash flow before interest; yield on market cap. Resource ounces are measured, indicated and inferred, reserves included."
              : "No resource or study to model yet, so NAV and cash flow yields are left empty; see the project notes."}
          </p>
        </Card>

        <Card title="Capital structure" aside={asOfLabel(cap.asOf)}>
          <Rows
            rows={[
              ["Shares, basic", cap.sharesBasicM != null ? `${num(cap.sharesBasicM, 1)}M` : "—"],
              ["Shares, diluted", cap.sharesDilutedM != null ? `${num(cap.sharesDilutedM, 1)}M` : "—"],
              ["Market cap", usdM(result.marketCap)],
              ["Cash", usdM(cap.cashMusd)],
              ["Debt", usdM(cap.debtMusd)],
              ...(cap.investmentsMusd ? ([["Listed investments", usdM(cap.investmentsMusd)]] as [string, string][]) : []),
              ["Enterprise value", usdM(result.enterpriseValue)],
            ]}
          />
          {cap.note ? <p className="mt-1 text-[11px] leading-snug text-muted">{cap.note}</p> : null}
          <p className="mt-1 text-[10px]">
            <SourceLink source={cap.source} />
          </p>
        </Card>

        <Card title="Reserves and resources" aside={company.reserves.asOf ? asOfLabel(company.reserves.asOf) : undefined}>
          <Rows
            rows={[
              ["Proven and probable", company.reserves.provenProbableMoz != null ? `${num(company.reserves.provenProbableMoz, 2)} Moz` : "—"],
              ["Measured and indicated", company.reserves.measuredIndicatedMoz != null ? `${num(company.reserves.measuredIndicatedMoz, 2)} Moz` : "—"],
              ["Inferred", company.reserves.inferredMoz != null ? `${num(company.reserves.inferredMoz, 2)} Moz` : "—"],
            ]}
          />
          {company.reserves.basis ? <p className="mt-1 text-[11px] leading-snug text-muted">{reservesNote(company.reserves.basis)}</p> : null}
          <p className="mt-1 text-[10px]">
            <SourceLink source={company.reserves.source} />
          </p>
        </Card>

        <Card title="Listings">
          <p className="text-[12px] text-fg-soft">{company.listings.join(" · ")}</p>
          <p className="mt-1 text-[11px] text-muted">{company.legalName}</p>
        </Card>
      </aside>
    </div>
  );
}
