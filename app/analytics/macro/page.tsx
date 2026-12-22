import type { Metadata } from "next";
import Link from "next/link";
import { Figure } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { SignalCards, SignalsDigest, VerdictStrip, WhatMoved } from "@/components/macro/OverviewDigest";
import { RegimeChart } from "@/components/macro/RegimeChart";
import { RegimeFilesNotice } from "@/components/macro/regime/NoRegimeData";
import { Swatch } from "@/components/macro/regime/ui";
import { PageHeader } from "@/components/site/PageHeader";
import {
  allPillarViews,
  commodityView,
  macroRetrieved,
  policyView,
  recessionView,
  revisionView,
  scorecardView,
  valuationView,
} from "@/lib/macro-data";
import { PILLARS, type PillarView } from "@/lib/macro-pillars";
import { dayLabel, monthLabel, periodLabel } from "@/lib/macro-series";
import { quadrantOf } from "@/lib/macro-regime";
import { indexPanels, indexTable, pillarColor, regimeTrail } from "@/lib/macro-views";
import { NAME_COLOR, NAME_LABEL, SIGNALS_ROUTES, fmtMonth, fmtRegimeP } from "@/lib/regime/labels";
import type { NameId } from "@/lib/regime/types";
import { asOfItems, getHistory, getLog, getNow, getRecord, liveRecord, loneAssetFloor, mainDraws, modalOf, pricingFine, regimeFileProblems, regimeProblems, verdictFacts } from "@/lib/regime/view";
import type { TargetId } from "@/lib/regime/types";

export const metadata: Metadata = {
  title: "Macro · Analytics",
  description:
    "Eight macro indexes, growth, labor, consumer, housing, inflation, liquidity, financial conditions and fiscal, each built from the indicators that drive it and scored against its own trend, with this month's tested signals, the regime, what markets price against the data, recession risk, the policy stance, commodity pressure and valuation.",
};

function signed(v: number | null, digits = 2): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  // A value that rounds to zero prints unsigned ("0.00σ", never "−0.00σ").
  if (Number(body) === 0) return body;
  return v > 0 ? `+${body}` : `−${body}`;
}

function Spark({ pillar }: { pillar: PillarView }) {
  const pts = pillar.index.points.slice(-60);
  if (pts.length < 2) return null;
  const W = 220;
  const H = 44;
  const lo = Math.min(-1, ...pts.map((p) => p.value));
  const hi = Math.max(1, ...pts.map((p) => p.value));
  const y = (v: number) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
  const x = (i: number) => 2 + (i / (pts.length - 1)) * (W - 4);
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-11 w-full" role="img" aria-label={`${pillar.title} index, last five years`} preserveAspectRatio="none">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#0a1628" strokeOpacity="0.3" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <polyline
        points={pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")}
        fill="none"
        stroke={pillar.color}
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={x(pts.length - 1)} cy={y(last.value)} r="2.5" fill={pillar.color} />
    </svg>
  );
}

function Card({ pillar }: { pillar: PillarView }) {
  const meta = PILLARS.find((p) => p.key === pillar.key)!;
  const { index } = pillar;
  const latest = index.latest;
  const top = index.components[0];
  const bottom = index.components[index.components.length - 1];
  return (
    <Link
      href={meta.href}
      className="group flex flex-col rounded-sm border border-rule bg-surface p-4 no-underline transition-colors hover:border-rule-strong hover:no-underline"
    >
      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
        <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: pillar.color }} />
        {pillar.title}
      </span>
      <span className="mt-2 font-display text-4xl font-semibold tabular-nums tracking-tight text-fg">
        {latest ? signed(latest.value) : "—"}
        <span className="ml-1 text-xl text-muted">σ</span>
      </span>
      <span className="mt-0.5 text-[13px] font-semibold text-fg">{index.word}</span>
      <span className="mt-0.5 text-[11px] text-muted">
        {latest ? periodLabel(latest.date) : ""} · 3 mo {signed(index.change.m3)} · 12 mo {signed(index.change.m12)}
      </span>
      <Spark pillar={pillar} />
      <span className="mt-3 space-y-0.5 border-t border-rule pt-2 text-[11px] leading-snug text-fg-soft">
        {top ? (
          <span className="block">
            <span className="text-muted">Pushing up:</span> {top.label} {top.display}
          </span>
        ) : null}
        {bottom && bottom !== top ? (
          <span className="block">
            <span className="text-muted">Pulling down:</span> {bottom.label} {bottom.display}
          </span>
        ) : null}
      </span>
      <span className="mt-auto pt-3 text-[12px] font-medium text-fg-soft group-hover:text-fg">
        {pillar.title} tracker <span aria-hidden>→</span>
      </span>
    </Link>
  );
}

const SECTIONS = [
  { key: "real", title: "Real economy", blurb: "Output, jobs, households and homes." },
  { key: "money", title: "Prices, money and policy", blurb: "Inflation, the flow of money and credit, markets and the budget." },
] as const;

function PanelHeader({ pillar }: { pillar: PillarView }) {
  const latest = pillar.index.latest;
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="flex items-center gap-2 text-[13px] font-semibold text-fg">
        <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: pillar.color }} />
        {pillar.title}
      </span>
      <span className="whitespace-nowrap text-[12px] tabular-nums text-fg">
        <span className="font-semibold">{latest ? `${signed(latest.value)}σ` : "—"}</span>
        <span className="ml-1 text-muted">{latest ? periodLabel(latest.date) : ""}</span>
      </span>
    </div>
  );
}

export default function MacroOverviewPage() {
  const pillars = allPillarViews();
  const panels = indexPanels(pillars);
  const table = indexTable(pillars);
  const trail = regimeTrail(pillars, 24);
  const now = trail[trail.length - 1];
  const quadrant = now ? quadrantOf(now.growth, now.inflation) : null;
  const scorecard = scorecardView();
  const revisions = revisionView();
  // The regime engine's files (spec 7.3): read and formatted only, never computed here.
  const regimeNow = getNow();
  const regimeHistory = getHistory();
  const regimeRecord = getRecord();
  const firstLive = liveRecord(getLog()).since;
  const engineAt = (date: string): { id: NameId; p: number } | null => {
    if (!regimeHistory) return null;
    const i = regimeHistory.months.indexOf(date.slice(0, 7));
    if (i < 0) return null;
    const m = modalOf(regimeHistory.names, i);
    return m.id ? { id: m.id as NameId, p: m.p } : null;
  };
  const display = regimeNow?.regime.display ?? "numeric";
  const engineModal = regimeNow ? regimeNow.regime.names.find((n) => n.id === regimeNow.regime.modal) : null;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Macro"
        lede="Eight indexes, one per part of the economy that moves markets: how fast output grows, how tight the labor market is, how strong consumers are, how busy housing is, whether prices run hot, how freely money and credit flow, how easy financial conditions are, and how much the federal budget adds. Each is scored against its own trend over the last 10 years (20 for growth and consumer), so zero is normal for that stretch."
      />
      <p className="mt-3 text-[12px] text-muted">
        Each card opens that index&apos;s tracker; the signal cards open theirs.{" "}
        <Link href="/analytics/macro/signals" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
          Signals
        </Link>{" "}
        holds this month&apos;s verdict (calls, when any clear the bar), the regime and what markets price against the data;{" "}
        <Link href="/analytics/macro/data" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
          data status
        </Link>{" "}
        shows when each series last updated.
      </p>
      <VerdictStrip now={regimeNow} />

      {SECTIONS.map((section) => (
        <section key={section.key} aria-labelledby={`section-${section.key}`} className="mt-10">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id={`section-${section.key}`} className="font-display text-xl font-semibold text-fg">
              {section.title}
            </h2>
            <p className="text-[12px] text-muted">{section.blurb}</p>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {pillars
              .filter((p) => PILLARS.find((m) => m.key === p.key)!.section === section.key)
              .map((p) => (
                <Card key={p.key} pillar={p} />
              ))}
          </div>
        </section>
      ))}

      <Figure
        title="What moved"
        subtitle="Each index's change in its latest month, largest first, and the components behind it"
        caption={
          <p>
            A component&apos;s share of a move is its change in score divided by the number of components, which is what it added
            to the equal-weight average; the shares add up to the move when the same components reported both months. Each index
            moves on its own latest month, so a quarterly release can move fiscal or growth in a month the others are quiet.
          </p>
        }
      >
        <WhatMoved pillars={pillars} />
      </Figure>

      <section aria-labelledby="section-signals" className="mt-10">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="section-signals" className="scroll-mt-6 font-display text-xl font-semibold text-fg">
            Signals
          </h2>
          <p className="text-[12px] text-muted">This month&apos;s verdict, tested walk-forward since 1972, with the regime and what markets price.</p>
        </div>
        <SignalsDigest
          now={regimeNow}
          asOf={regimeNow ? asOfItems(regimeNow) : []}
          problems={regimeProblems()}
          firstMonth={firstLive}
          facts={verdictFacts(regimeRecord)}
          q={Object.fromEntries((regimeRecord?.targets ?? []).map((t) => [t.id, t.h1.q])) as Partial<Record<TargetId, number>>}
          lone={regimeNow ? loneAssetFloor(regimeRecord, regimeNow.meta.decisionMonth) : null}
          since={(mainDraws(regimeRecord)?.window[0] ?? "1972-01").slice(0, 4)}
          fine={
            regimeNow
              ? {
                  growth: pricingFine(regimeHistory, regimeNow, "growth"),
                  inflation: pricingFine(regimeHistory, regimeNow, "inflation"),
                  policy: pricingFine(regimeHistory, regimeNow, "policy"),
                }
              : undefined
          }
        />
        <RegimeFilesNotice problems={regimeFileProblems()} className="mt-3" />
        <h3 className="mt-6 text-[11px] font-semibold uppercase tracking-wider text-muted">
          Context, not calls <span className="font-normal normal-case tracking-normal">· descriptive readings, each with its own page</span>
        </h3>
        <SignalCards
          recession={recessionView()}
          policy={policyView()}
          commodities={commodityView()}
          valuation={valuationView()}
          regimeRec={regimeNow?.macro.rec ?? null}
        />
      </section>

      <Figure
        title="The eight indexes since 2010"
        subtitle="Standard deviations from each component's own trend · one shared scale"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()} (
            <Link href="/analytics/macro/data" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
              data status
            </Link>
            ). Each index ends at the latest month at least half its components have
            reported, so the panels end at different months. Fiscal moves with the quarterly national accounts.
          </p>
        }
      >
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
          {panels.map(({ pillar, model }) => (
            <div key={pillar.key}>
              <PanelHeader pillar={pillar} />
              <div className="mt-1">
                <MacroLineChart model={model} width={480} height={170} table={false} hint="Hover to read a month." plainLegend />
              </div>
            </div>
          ))}
        </div>
        <details className="mt-3 text-[11px] text-muted">
          <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
          <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-rule">
            <table className="w-full tabular-nums">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-rule text-left">
                  <th className="px-2 py-1 font-medium">Month</th>
                  {pillars.map((p) => (
                    <th key={p.key} className="px-2 py-1 text-right font-medium">
                      {p.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.map((row) => (
                  <tr key={row.date} className="border-b border-rule last:border-0">
                    <td className="px-2 py-1 text-fg-soft">{periodLabel(row.date)}</td>
                    {row.values.map((v, i) => (
                      <td key={pillars[i].key} className="px-2 py-1 text-right text-fg-soft">
                        {v == null ? "—" : `${signed(v)}σ`}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </Figure>

      <Figure
        title="Growth and inflation"
        subtitle={`The growth index against the inflation index · last ${trail.length} months`}
        caption={
          <p>
            Each dot is a month, darker as it gets more recent. To the right growth is above its trend, at the top inflation is.
            The quadrants describe where the two indexes sit relative to the last 10 years, not a forecast, and carry no regime
            names.
            {now && quadrant
              ? ` In ${periodLabel(now.date)} the indexes sat with ${quadrant.label}${
                  Math.abs(now.growth) < 0.25 || Math.abs(now.inflation) < 0.25 ? ", close to the line" : ""
                }.`
              : ""}{" "}
            The named regimes come from the{" "}
            <Link href={SIGNALS_ROUTES.regime} className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
              Signals regime
            </Link>
            , which reads real-time payrolls, industrial production, unemployment and CPI against their own last 10 years, so it
            can sit in a different quadrant from these broader indexes
            {regimeNow && engineModal
              ? ` (${fmtMonth(regimeNow.meta.decisionMonth)}: ${NAME_LABEL[engineModal.id]} ${fmtRegimeP(engineModal.p, display)})`
              : ""}
            .
          </p>
        }
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
          <RegimeChart trails={[{ key: "indexes", label: "Indexes", color: "#0a1628", points: trail }]} growthColor={pillarColor("growth")} inflationColor={pillarColor("inflation")} />
          <div className="text-[12px]">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">The path</h3>
            <table className="mt-2 w-full tabular-nums">
              <thead>
                <tr className="border-b border-rule text-left text-[11px] text-muted">
                  <th className="py-1 font-medium">Month</th>
                  <th className="py-1 pl-2 text-right font-medium">Growth</th>
                  <th className="py-1 pl-2 text-right font-medium">Inflation</th>
                  {regimeHistory ? <th className="py-1 pl-4 font-medium">Signals regime</th> : null}
                </tr>
              </thead>
              <tbody>
                {[0, 3, 6, 12, trail.length - 1]
                  .filter((back, i, all) => back < trail.length && all.indexOf(back) === i)
                  .map((back) => {
                    const p = trail[trail.length - 1 - back];
                    const engine = engineAt(p.date);
                    return (
                      <tr key={p.date} className="border-b border-rule align-top last:border-0">
                        <td className="whitespace-nowrap py-1.5 text-fg-soft">{periodLabel(p.date)}</td>
                        <td className="py-1.5 pl-2 text-right text-fg">{signed(p.growth)}σ</td>
                        <td className="py-1.5 pl-2 text-right text-fg">{signed(p.inflation)}σ</td>
                        {regimeHistory ? (
                          <td className="py-1.5 pl-4 text-fg-soft">
                            {engine ? (
                              <span className="inline-flex items-baseline gap-1.5">
                                <Swatch color={NAME_COLOR[engine.id]} className="translate-y-px" />
                                <span>
                                  {NAME_LABEL[engine.id]} <span className="text-muted">{fmtRegimeP(engine.p, display)}</span>
                                </span>
                              </span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            <p className="mt-3 text-[11px] leading-snug text-muted">
              Growth reads GDP, income, spending, hours, an activity index, industry and leading indicators; inflation reads consumer, producer and import
              prices, expectations and 16 markets. Both are on their own pages.
              {" "}A positive reading is above trend on that axis.
              {regimeHistory
                ? " Signals regime: the regime engine's most likely name for that month in real time, from its history file; a month it has not reached yet shows a dash."
                : ""}
            </p>
          </div>
        </div>
      </Figure>

      <section className="mt-8 rounded-sm border border-rule bg-surface p-4 text-[13px] leading-relaxed text-fg-soft sm:p-5">
        <h2 className="font-display text-lg font-semibold text-fg">How the indexes work</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5">
          <li>
            <span className="font-medium text-fg">Pick the indicators.</span> Each pillar reads 4 to 11 indicators that cover its
            ground from different angles: for growth, GDP, income, spending, hours, two activity indexes, GDPNow, industry and leading indicators; for
            financial conditions, credit stress, stocks, volatility, real yields and the dollar. Six of the eight include a global
            reading built from 13 to 16 markets; financial conditions and fiscal are US only.
          </li>
          <li>
            <span className="font-medium text-fg">Score each one against its own history.</span> The latest reading is compared with
            the indicator&apos;s prior 10 years (20 for growth and consumer, which read growth rates whose trend moves slowly)
            using a robust z-score: the distance from the median, in units of the median
            absolute deviation scaled to match a standard deviation. Robust scoring keeps one extreme stretch, such as the 2020
            lockdown or the 2022 inflation spike, from flattening the decade after it. Scores are clipped at ±3.
          </li>
          <li>
            <span className="font-medium text-fg">Point them the same way.</span> Signs are set so a positive score always means
            the same thing for the pillar: faster growth, a tighter labor market, stronger consumers, more housing activity,
            hotter prices, easier liquidity, easier financial conditions, more fiscal support. Unemployment, layoffs, card
            delinquencies, mortgage rates, real policy rates, the VIX, real yields, the dollar and tax receipts count negatively.
          </li>
          <li>
            <span className="font-medium text-fg">Average them.</span> The index is the mean of the components with a reading
            that month, equally weighted except in growth: there factory output, capacity use and the regional surveys share one
            component&apos;s weight, and the two global surveys another, so manufacturing does not set the index. A component that publishes late or quarterly stands in with its last print for up to three months
            (six for quarterly data). A month needs at least half the components to have a value.
          </li>
          <li>
            <span className="font-medium text-fg">Fill the edge with nowcasts.</span> Until a month or quarter is published,
            growth counts GDP at the Atlanta Fed&apos;s GDPNow estimate, and inflation counts CPI and core PCE at the Cleveland
            Fed&apos;s nowcast. These readings are marked &ldquo;est.&rdquo; on each index panel and do not decide how far the
            index runs.
          </li>
        </ol>
        <p className="mt-3">
          Read the result as &ldquo;how unusual is this, compared with the last 10 (or 20) years&rdquo;. Because each index averages
          indicators that rarely all move together, a reading beyond ±1 means most of them agree. The indexes describe
          conditions, not forecasts, and a pillar can sit above trend for years when the trend itself was unusual.
        </p>
        <h3 className="mt-5 font-display text-base font-semibold text-fg">How closely they track</h3>
        <p className="mt-2">
          Three indexes have an outside measure of the same thing to check against. Each quarter&apos;s average index reading is
          compared with that quarter&apos;s growth in the measure; r² is the share of the measure&apos;s ups and downs the index
          lines up with. The pandemic quarters, 2020 Q1 to 2021 Q1, are left out so a few extreme swings do not set the fit.
          GDPplus is the Philadelphia Fed&apos;s blend of GDP and GDI, which measures the same growth with less noise.
        </p>
        <div className="-mx-4 mt-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[480px] text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
                <th className="py-2 pr-3 font-semibold">Index</th>
                <th className="px-2 py-2 font-semibold">Checked against</th>
                {scorecard[0]?.periods.map((p) => (
                  <th key={p.from} className="whitespace-nowrap px-2 py-2 text-right font-semibold">
                    r² since {p.from.slice(0, 4)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scorecard.map((row) => (
                <tr key={`${row.pillar}-${row.target}`} className="border-t border-rule">
                  <td className="py-1.5 pr-3 text-fg">{PILLARS.find((p) => p.key === row.pillar)?.title}</td>
                  <td className="px-2 py-1.5 text-fg-soft">{row.label}</td>
                  {row.periods.map(({ from, fit }) => (
                    <td key={from} className="px-2 py-1.5 text-right align-top text-fg">
                      {fit ? fit.r2.toFixed(2) : "—"}
                      {/* Sample size and correlation printed, not hidden in a tooltip, so they read on touch too. */}
                      {fit ? (
                        <span className="block whitespace-nowrap text-[10px] text-muted">
                          {fit.n} quarters · r {fit.r.toFixed(2)}
                        </span>
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted">
          Some inputs overlap their check, which flatters those fits a little: the growth index includes GDP&apos;s year-over-year
          change and real consumer spending, and the consumer index includes real consumer spending. Labor, inflation, liquidity, financial conditions and fiscal have no outside series that measures the same thing
          without being one of their inputs.
        </p>
        <h3 id="how-much-first-readings-move" className="mt-5 scroll-mt-6 font-display text-base font-semibold text-fg">
          How much first readings move
        </h3>
        <p className="mt-2">
          A month&apos;s first reading rests on early releases, carried-forward prints and nowcasts, and moves as the rest of the
          data comes in. The site logs each index&apos;s latest reading every day
          {revisions.start ? ` from ${dayLabel(revisions.start)}` : ""}, and compares each month&apos;s first reading with where
          that month stands now.
          {revisions.rows.length
            ? " Typical size is the root mean square (RMS) of the revisions."
            : " The comparison appears here once three months have moved past their first reading."}
        </p>
        {revisions.rows.length ? (
          <div className="-mx-4 mt-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[480px] text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
                  <th className="py-2 pr-3 font-semibold">Index</th>
                  <th className="px-2 py-2 text-right font-semibold">Months</th>
                  <th className="px-2 py-2 text-right font-semibold">Average revision</th>
                  <th className="px-2 py-2 text-right font-semibold">Typical size (RMS)</th>
                  <th className="px-2 py-2 text-right font-semibold">Largest</th>
                </tr>
              </thead>
              <tbody>
                {revisions.rows.map(({ key, title, stats }) => (
                  <tr key={key} className="border-t border-rule">
                    <td className="py-1.5 pr-3 text-fg">{title}</td>
                    <td className="px-2 py-1.5 text-right text-fg-soft">{stats.months}</td>
                    <td className="px-2 py-1.5 text-right text-fg">{signed(stats.mean)}</td>
                    <td className="px-2 py-1.5 text-right text-fg">{stats.rms.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right text-fg-soft">
                      {monthLabel(stats.largest.month)}: {signed(stats.largest.first)} → {signed(stats.largest.now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
