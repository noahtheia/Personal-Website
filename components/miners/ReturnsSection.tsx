// Overview section: return on invested capital against the tier, trailing
// shareholder returns against GDX and gold, and cash paid out. Server-rendered.

import { RoicChart } from "@/components/miners/RoicChart";
import { cashReturned, fiscalLabel, monthLabel, pooledRoic, recent, TSR_WINDOWS, trailingReturns, type Return } from "@/lib/gold-miner-history";
import { fxToUsd, historyFor, minerHistory, roicFor, roicPeers } from "@/lib/gold-miners-data";
import { pct, usdM, type MinerCompany, type Tier } from "@/lib/gold-miners";

export const TIER_PLURAL: Record<Tier, string> = {
  Senior: "Seniors",
  "Mid-tier": "Mid-tiers",
  Junior: "Juniors",
  Developer: "Developers",
  Royalty: "Royalty & streaming",
};

/** Percentage points, signed: +3.2 pp. */
export function pp(a: number | null | undefined, b: number | null | undefined): string {
  if (a == null || b == null) return "—";
  const d = (a - b) * 100;
  return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pp`;
}

const tone = (v: number | null | undefined) => (v == null ? "text-muted" : v < 0 ? "text-[#b23a3a]" : "text-fg");

export function ReturnsSection({ company }: { company: MinerCompany }) {
  const h = historyFor(company.slug);
  if (!h) return null;
  const { benchmarks, source } = minerHistory();
  const roic = roicFor(company.slug);
  const peers = roicPeers(company.tier);
  const tierLabel = TIER_PLURAL[company.tier];
  const avg = pooledRoic(roic);
  const fx = h.fundamentals ? fxToUsd(h.fundamentals.currency) : null;
  const years = recent(h.fundamentals?.years ?? []);
  const cash = fx != null ? cashReturned(years, fx) : [];
  const anyCash = cash.some((c) => c.dividendsUsd + c.buybacksUsd > 0);
  const tsr = {
    company: trailingReturns(h.monthlyUsd),
    gdx: trailingReturns(benchmarks.gdx.monthlyUsd),
    gold: trailingReturns(benchmarks.gold.monthlyUsd),
  };
  const asOf = h.monthlyUsd.at(-1)?.[0];
  const first = h.monthlyUsd[0]?.[0];
  const rows: { label: string; r: Record<(typeof TSR_WINDOWS)[number], Return | null>; strong?: boolean }[] = [
    { label: company.ticker, r: tsr.company, strong: true },
    { label: "GDX", r: tsr.gdx },
    { label: "Gold", r: tsr.gold },
  ];

  return (
    <section id="returns">
      <h2 className="font-display text-lg font-semibold tracking-tight">Returns on capital and to shareholders</h2>
      <p className="mt-1 text-[12px] text-fg-soft">
        {avg != null ? (
          <>
            Return on invested capital was <span className="font-semibold text-fg">{pct(avg)}</span> over the last{" "}
            {roic.filter((r) => r.roic != null).length} reported fiscal years taken together
            {peers.average.median != null ? (
              <>
                , against a median of {pct(peers.average.median)} for the {peers.average.n} {tierLabel.toLowerCase()} covered
              </>
            ) : null}
            .
          </>
        ) : (
          "No return on invested capital could be worked out from the reported financials."
        )}
        {company.tier === "Developer"
          ? " Developers have little or no operating profit yet, so their ROIC mostly reflects study and construction spending against the equity raised to fund it."
          : null}
      </p>

      {roic.length ? (
        <div className="mt-3">
          <RoicChart
            bars={roic.map((r) => ({
              fy: r.fy,
              company: r.roic,
              peer: peers.byYear[r.year]?.median ?? null,
              peerN: peers.byYear[r.year]?.n ?? 0,
            }))}
            companyLabel={company.ticker}
            peerLabel={`${tierLabel} median`}
            pooled={avg}
          />
        </div>
      ) : null}

      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <div className="min-w-0">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Total shareholder return, a year</h3>
          <table className="mt-1.5 w-full text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                <th scope="col" className="py-1 pr-2 text-left font-semibold">
                  US$
                </th>
                {TSR_WINDOWS.map((w) => (
                  <th key={w} scope="col" className="px-1.5 py-1 text-right font-semibold">
                    {w}y
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className={`py-1.5 pr-2 text-left ${row.strong ? "font-semibold text-fg" : "font-normal text-fg-soft"}`}>
                    {row.label}
                  </th>
                  {TSR_WINDOWS.map((w) => (
                    <td key={w} className={`whitespace-nowrap px-1.5 py-1.5 text-right ${row.strong ? "font-semibold" : ""} ${tone(row.r[w]?.annualized)}`}>
                      {pct(row.r[w]?.annualized ?? null)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="text-[11px]">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted">
                  vs GDX
                </th>
                {TSR_WINDOWS.map((w) => (
                  <td key={w} className={`whitespace-nowrap px-1.5 py-1.5 text-right ${tone(tsr.company[w] && tsr.gdx[w] ? tsr.company[w]!.annualized - tsr.gdx[w]!.annualized : null)}`}>
                    {pp(tsr.company[w]?.annualized, tsr.gdx[w]?.annualized)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="mt-1 text-[10px] text-muted">
            GDX is the VanEck gold miners ETF. Annualized beyond one year, dividends reinvested{asOf ? `, to ${monthLabel(asOf)} (month to date)` : ""}.
            {first && first > "2016-01" ? ` Share price history starts ${monthLabel(first)}.` : ""}
          </p>
        </div>

        <div className="min-w-0">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Cash returned and free cash flow</h3>
          {cash.length ? (
            <table className="mt-1.5 w-full text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                  <th scope="col" className="py-1 pr-2 text-left font-semibold">
                    US$M
                  </th>
                  <th scope="col" className="px-1.5 py-1 text-right font-semibold">
                    Dividends
                  </th>
                  <th scope="col" className="px-1.5 py-1 text-right font-semibold">
                    Buybacks
                  </th>
                  <th scope="col" className="px-1.5 py-1 text-right font-semibold">
                    FCF
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {cash.map((c, i) => {
                  const fcf = years[i]?.fcf;
                  return (
                    <tr key={c.fy}>
                      <th scope="row" className="py-1.5 pr-2 text-left font-normal text-fg-soft">
                        {fiscalLabel(c.fy)}
                      </th>
                      <td className="px-1.5 py-1.5 text-right">{c.dividendsUsd ? usdM(c.dividendsUsd) : "—"}</td>
                      <td className="px-1.5 py-1.5 text-right">{c.buybacksUsd ? usdM(c.buybacksUsd) : "—"}</td>
                      <td className={`px-1.5 py-1.5 text-right ${tone(fcf)}`}>{fcf != null && fx != null ? usdM(fcf * fx) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="mt-1.5 text-[12px] text-fg-soft">No reported cash flow statement.</p>
          )}
          <p className="mt-1 text-[10px] text-muted">
            {anyCash ? "" : "No dividends or buybacks in these years. "}
            {h.fundamentals && h.fundamentals.currency !== "USD"
              ? `Reported in ${h.fundamentals.currency}; shown at today's rate.`
              : "Reported in US$."}
          </p>
        </div>
      </div>

      <p className="mt-3 text-[10px] leading-relaxed text-muted">
        ROIC is operating profit (EBIT) after the year&apos;s effective tax rate, over the average of opening and closing invested
        capital (equity plus debt, with cash not netted off); over several years it is total profit over total capital, so a
        year on very little capital does not dominate. The tier median counts each covered company with a fiscal year
        ending in that calendar year, shown where at least three report. Financials and prices are from {source}; reported figures
        cover the last four fiscal years only. The Management tab measures the record under the current chief executive.
      </p>
    </section>
  );
}
