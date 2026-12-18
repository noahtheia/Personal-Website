"use client";

import { useState } from "react";
import { NavChart } from "@/components/nav/NavChart";
import { BASES, dayLabel, pct, premium, usd, usdMillions, type Basis, type Gap } from "@/lib/nav-tracker";
import type { FundView, HoldingRow } from "@/lib/nav-data";

const LEVEL_NOTE: Record<number, string> = {
  1: "Level 1: quoted price",
  2: "Level 2: observable inputs",
  3: "Level 3: the fund's own valuation",
};

/** Signed dollars per share to the tenth of a cent: "+$0.367", "−$0.025". */
const signed = (v: number) => `${v > 0.0005 ? "+" : v < -0.0005 ? "−" : ""}${usd(Math.abs(v), 3)}`;

function ImpactBar({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.min(1, Math.abs(value) / max) * 50 : 0;
  return (
    <span aria-hidden className="relative block h-2 w-full">
      <span className="absolute inset-y-0 left-1/2 w-px bg-rule-strong" />
      <span
        className="absolute inset-y-0 rounded-[1px]"
        style={{
          width: `${w}%`,
          left: value >= 0 ? "50%" : `${50 - w}%`,
          background: value >= 0 ? "var(--positive)" : "var(--negative)",
        }}
      />
    </span>
  );
}

function HoldingsTable({ view, basis, gap }: { view: FundView; basis: Basis; gap: Gap }) {
  const b = view.today[gap][basis];
  const shares = view.quarter.sharesOutstanding;
  const maxImpact = Math.max(...b.rows.map((r) => Math.abs(r.impact)), b.expenses / shares, b.interest / shares);
  const start = view.quarter.netAssets / shares;
  const nameCell = (r: HoldingRow) => (
    <>
      <span className="font-medium text-fg">{r.name}</span>
      {r.level != null && r.method !== "cash" ? (
        <span title={LEVEL_NOTE[r.level]} className="ml-1.5 rounded-sm border border-rule px-1 text-[9px] uppercase tracking-wider text-muted">
          L{r.level}
        </span>
      ) : null}
      <span className="block text-[10px] leading-snug text-muted">{r.classes.join(" · ")}</span>
    </>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[56rem] text-[12px] tabular-nums">
        <thead>
          <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
            <th scope="col" className="py-1.5 pr-2 text-left font-semibold">
              Holding
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Filed value
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Weight
            </th>
            <th scope="col" className="px-2 py-1.5 text-left font-semibold">
              Moved by
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Change
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Estimate
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Weight now
            </th>
            <th scope="col" colSpan={2} className="px-2 py-1.5 text-right font-semibold">
              NAV / share
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {b.rows.map((r) => (
            <tr key={r.key} className="align-top">
              <th scope="row" className="max-w-[16rem] py-1.5 pr-2 text-left font-normal">
                {nameCell(r)}
              </th>
              <td className="px-2 py-1.5 text-right text-fg-soft">{usdMillions(r.value0)}</td>
              <td className="px-2 py-1.5 text-right text-fg-soft">{pct(r.pct0 / 100)}</td>
              <td className="max-w-[18rem] px-2 py-1.5 text-left">
                <span className="text-fg-soft">{r.basisLabel}</span>
                <span className="block text-[10px] leading-snug text-muted" title={r.skipped || undefined}>
                  {r.detail}
                  {r.drift ? <span className="block text-fg-soft">{r.drift}</span> : null}
                  {r.skipped ? <span className="block">{r.skipped}</span> : null}
                </span>
              </td>
              <td className="px-2 py-1.5 text-right text-fg">{r.method === "cash" ? "—" : pct(r.change, 1, true)}</td>
              <td className="px-2 py-1.5 text-right text-fg">{usdMillions(r.value)}</td>
              <td className="px-2 py-1.5 text-right text-fg-soft">{pct(r.pct)}</td>
              <td className="w-24 py-1.5 pl-2 align-middle">
                <ImpactBar value={r.impact} max={maxImpact} />
              </td>
              <td className="w-16 px-2 py-1.5 text-right text-fg">{r.method === "cash" ? "—" : signed(r.impact)}</td>
            </tr>
          ))}
          <tr className="text-fg-soft">
            <th scope="row" colSpan={7} className="py-1.5 pr-2 text-left font-normal">
              Bill interest on the cash since {dayLabel(view.quarter.asOf)}
            </th>
            <td className="w-24 py-1.5 pl-2 align-middle">
              <ImpactBar value={b.interest / shares} max={maxImpact} />
            </td>
            <td className="px-2 py-1.5 text-right text-fg">{signed(b.interest / shares)}</td>
          </tr>
          <tr className="text-fg-soft">
            <th scope="row" colSpan={7} className="py-1.5 pr-2 text-left font-normal">
              Fund expenses accrued at {pct(view.fund.fees.expenseRatio, 2)} a year
            </th>
            <td className="w-24 py-1.5 pl-2 align-middle">
              <ImpactBar value={-b.expenses / shares} max={maxImpact} />
            </td>
            <td className="px-2 py-1.5 text-right text-fg">{signed(-b.expenses / shares)}</td>
          </tr>
          <tr className="text-fg-soft">
            <th scope="row" colSpan={5} className="py-1.5 pr-2 text-left font-normal">
              Receivables less liabilities, held at the filing
            </th>
            <td className="px-2 py-1.5 text-right">{usdMillions(b.other)}</td>
            <td className="px-2 py-1.5 text-right">{pct(b.other / b.netAssets)}</td>
            <td colSpan={2} />
          </tr>
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-rule-strong font-semibold text-fg">
            <th scope="row" className="py-2 pr-2 text-left">
              Net assets
            </th>
            <td className="px-2 py-2 text-right">{usdMillions(view.quarter.netAssets)}</td>
            <td className="px-2 py-2 text-right">100%</td>
            <td className="px-2 py-2 text-left font-normal text-muted">
              NAV {usd(view.quarter.navPerShare)} at {dayLabel(view.quarter.asOf)} → {usd(b.nav)}
            </td>
            <td className="px-2 py-2 text-right">{pct(b.nav / start - 1, 1, true)}</td>
            <td className="px-2 py-2 text-right">{usdMillions(b.netAssets)}</td>
            <td className="px-2 py-2 text-right">100%</td>
            <td />
            <td className="px-2 py-2 text-right">{signed(b.nav - start)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function TrackingTable({ view, basis, gap }: { view: FundView; basis: Basis; gap: Gap }) {
  if (!view.checks.length) return <p className="text-[12px] text-muted">The check needs two filed quarters.</p>;
  const baselines: [string, (c: FundView["checks"][number]) => number | null][] = [["Holding the NAV flat", (c) => c.start]];
  if (view.proxy) baselines.push([`Moving the whole NAV with the ${view.proxy.label}`, (c) => c.proxyOnly]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[44rem] text-[12px] tabular-nums">
        <thead>
          <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
            <th scope="col" className="py-1.5 pr-2 text-left font-semibold">
              Holdings of
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              NAV then
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Reported at next quarter
            </th>
            {BASES.map((x) => (
              <th key={x.id} scope="col" className={`px-2 py-1.5 text-right font-semibold ${x.id === basis ? "text-fg" : ""}`}>
                {x.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {view.checks.map((c) => (
            <tr key={c.from}>
              <th scope="row" className="py-1.5 pr-2 text-left font-normal text-fg-soft">
                {dayLabel(c.from)} → {dayLabel(c.to)}
              </th>
              <td className="px-2 py-1.5 text-right text-fg-soft">{usd(c.start)}</td>
              <td className="px-2 py-1.5 text-right font-semibold text-fg">{usd(c.reported)}</td>
              {BASES.map((x) => {
                const e = c.estimates[gap][x.id];
                return (
                  <td key={x.id} className={`px-2 py-1.5 text-right ${x.id === basis ? "bg-bg font-semibold text-fg" : "text-fg-soft"}`}>
                    {usd(e)} <span className="font-normal text-muted">({pct(e / c.reported - 1, 1, true)})</span>
                  </td>
                );
              })}
            </tr>
          ))}
          {baselines.map(([label, f]) => (
            <tr key={label} className="text-[11px] text-muted">
              <th scope="row" colSpan={3} className="py-1.5 pr-2 text-left font-normal">
                {label}
              </th>
              <td colSpan={BASES.length} className="px-2 py-1.5 text-right">
                {view.checks
                  .map((c) => {
                    const v = f(c);
                    return `${dayLabel(c.to)}: ${v == null ? "—" : `${usd(v)} (${pct(v / c.reported - 1, 1, true)})`}`;
                  })
                  .join(" · ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function NavTracker({ view }: { view: FundView }) {
  const [basis, setBasis] = useState<Basis>("blend");
  const [gap, setGap] = useState<Gap>(view.defaultGap);
  const b = view.today[gap][basis];
  const basisInfo = BASES.find((x) => x.id === basis)!;
  const { price, quarter, fund, proxy } = view;
  const drifting = gap === "proxy" && proxy != null;
  const gaps: { id: Gap; label: string; detail: string }[] = proxy
    ? [
        { id: "hold", label: "Hold last price", detail: "Between prints a holding keeps its last price." },
        {
          id: "proxy",
          label: `Drift with ${proxy.label}`,
          detail: `Between prints a holding moves with the ${proxy.label}, from its last price change (or the filing, if later) until it prints again.`,
        },
      ]
    : [];
  const gapInfo = gaps.find((x) => x.id === gap);
  const start = quarter.netAssets / quarter.sharesOutstanding;
  /** Average absolute miss against the reported NAV, for the selected basis. */
  const miss = (g: Gap) => view.checks.reduce((s, c) => s + Math.abs(c.estimates[g][basis] / c.reported - 1), 0) / (view.checks.length || 1);
  const toEstimate = premium(price.close, b.nav);
  const toReported = premium(price.close, quarter.navPerShare);
  const invested = b.rows.filter((r) => r.method !== "cash");
  const share = (methods: string[]) =>
    invested.filter((r) => methods.includes(r.method)).reduce((s, r) => s + r.value0, 0) / (invested.reduce((s, r) => s + r.value0, 0) || 1);
  const coverage = { priced: share(["secondary", "listed"]), round: share(["round"]), mark: share(["mark"]) };

  const seg = (active: boolean, i: number, n: number) =>
    `border px-2.5 py-1 text-[11px] ${i ? "-ml-px" : "rounded-l-sm"} ${i === n - 1 ? "rounded-r-sm" : ""} ${
      active ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
    }`;

  return (
    <div>
      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:grid-cols-4">
        {[
          [`${fund.ticker} share price`, usd(price.close), `${fund.exchange} close, ${dayLabel(price.date)} · IPO ${usd(fund.ipoPrice)}`],
          [
            "Estimated NAV",
            usd(b.nav),
            `${pct(b.nav / quarter.navPerShare - 1, 1, true)} since ${dayLabel(quarter.asOf)} · ${basisInfo.label}${drifting ? ` · ${proxy.label} drift ${signed(b.drift)}` : ""}`,
          ],
          ["To estimated NAV", pct(toEstimate, 1, true), toEstimate != null && toEstimate < 0 ? "Discount: the shares trade below it" : "Premium: the shares trade above it"],
          ["To reported NAV", pct(toReported, 1, true), `${usd(quarter.navPerShare)} at ${dayLabel(quarter.asOf)}, the latest filed`],
        ].map(([label, value, detail]) => (
          <div key={label} className="bg-surface px-3 py-2.5">
            <dt className="text-[10px] uppercase tracking-wider text-muted">{label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums text-fg">{value}</dd>
            <dd className="text-[10px] leading-snug text-muted">{detail}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-muted">Price holdings by</span>
          <div role="group" aria-label="Price basis" className="flex items-center">
            {BASES.map((x, i) => (
              <button key={x.id} type="button" aria-pressed={basis === x.id} title={x.detail} onClick={() => setBasis(x.id)} className={seg(basis === x.id, i, BASES.length)}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
        {gaps.length ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-muted">Between prints</span>
            <div role="group" aria-label="Between prints" className="flex items-center">
              {gaps.map((x, i) => (
                <button key={x.id} type="button" aria-pressed={gap === x.id} title={x.detail} onClick={() => setGap(x.id)} className={seg(gap === x.id, i, gaps.length)}>
                  {x.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] text-muted">
        {basisInfo.detail} {gapInfo?.detail}
      </p>

      <section className="mt-4 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Share price against estimated NAV</h2>
          <p className="text-[11px] text-muted">Daily since listing, {dayLabel(view.history.dates[0])}</p>
        </div>
        <div className="mt-3">
          <NavChart
            history={view.history}
            quarterNavs={view.quarterNavs}
            basis={basis}
            gap={gap}
            basisLabel={drifting ? `${basisInfo.label} · ${proxy.label} drift` : basisInfo.label}
            ticker={fund.ticker}
          />
        </div>
        <p className="mt-3 max-w-3xl text-[11px] leading-relaxed text-muted">
          Each quarter&apos;s estimate starts at the NAV the fund reported for that quarter end (the open circles) and moves each
          day with its holdings&apos; prices until the next quarter end, where a new line starts from the next reported NAV. The gap
          between where a line ends and the next circle is the estimate&apos;s miss. The dashed line is the latest NAV the fund had
          filed with the SEC on each day, which is what the market could see.
          {drifting
            ? ` With ${proxy.label} drift on, a holding that has not printed moves with the index each day and snaps to its own price when it next prints.`
            : ""}
        </p>
      </section>

      <section className="mt-6 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">From the last filing to today</h2>
          <p className="text-[11px] text-muted">
            {quarter.positions} positions at {dayLabel(quarter.asOf)} · prices to {dayLabel(price.date)}
          </p>
        </div>
        <p className="mt-3 max-w-3xl text-[12px] leading-relaxed text-fg-soft">
          The holdings and fair values the fund filed for {dayLabel(quarter.asOf)}, each moved by its price since then. Of the
          fund&apos;s investments other than cash, {pct(coverage.priced, 0)} by value move with a secondary-market or exchange
          price, {pct(coverage.round, 0)} with their latest priced funding round (no venue quotes them)
          {coverage.mark > 0.0005 ? `, and ${pct(coverage.mark, 0)} stay at the fund's mark` : ""}.
          {drifting
            ? ` Between prints each holding also moves with the ${proxy.label} (${usd(proxy.close, 0)} on ${dayLabel(proxy.date)}), from its last price change or the filing, whichever is later; that drift is ${signed(b.drift)} of the ${signed(b.nav - start)} change per share.`
            : ""}{" "}
          Hover a source line for any price left out.
        </p>
        <div className="mt-3">
          <HoldingsTable view={view} basis={basis} gap={gap} />
        </div>
      </section>

      <section className="mt-6 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
          <h2 className="font-display text-base font-semibold text-fg">Tracking check</h2>
          <p className="text-[11px] text-muted">Each filing carried to the next quarter end</p>
        </div>
        <p className="mt-3 max-w-3xl text-[12px] leading-relaxed text-fg-soft">
          How close each basis came to the NAV the fund went on to report, starting from the quarter before. A new investment
          made during a quarter is invisible until the next filing, so a holding bought and marked up within the quarter shows
          up as a miss.
          {proxy && view.checks.length
            ? ` Over the ${view.checks.length === 1 ? "quarter" : `${view.checks.length} quarters`} checked, ${basisInfo.label} missed by ${pct(miss("hold"), 1)} on average holding the last price between prints, and by ${pct(miss("proxy"), 1)} drifting with the ${proxy.label}.`
            : ""}
        </p>
        <div className="mt-3">
          <TrackingTable view={view} basis={basis} gap={gap} />
        </div>
      </section>
    </div>
  );
}
