import type { Metadata } from "next";
import Link from "next/link";
import { Figure } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { allPillarViews, macroRetrieved } from "@/lib/macro-data";
import { PILLARS, type PillarView } from "@/lib/macro-pillars";
import { periodLabel } from "@/lib/macro-series";
import { indexHistory } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Macro · Analytics",
  description:
    "Four macro indexes, inflation, labor, housing and liquidity, each built from the indicators that drive it and scored against its own 10-year trend.",
};

function signed(v: number | null, digits = 2): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  return v > 0 ? `+${body}` : v < 0 ? `−${body}` : body;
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

export default function MacroOverviewPage() {
  const pillars = allPillarViews();
  const history = indexHistory(pillars);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Macro"
        lede="Four indexes, one per part of the economy that moves markets: whether prices run hot, how tight the labor market is, how busy housing is, and how freely money and credit flow. Each is scored against its own 10-year trend, so zero is normal for the past decade."
      />

      <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {pillars.map((p) => (
          <Card key={p.key} pillar={p} />
        ))}
      </div>

      <Figure
        title="The four indexes since 2010"
        subtitle="Standard deviations from each component's own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Each index ends at the latest month at least half its components have
            reported; later releases are shown on the pillar pages.
          </p>
        }
      >
        <MacroLineChart model={history} height={280} />
      </Figure>

      <section className="mt-8 rounded-sm border border-rule bg-surface p-4 text-[13px] leading-relaxed text-fg-soft sm:p-5">
        <h2 className="font-display text-lg font-semibold text-fg">How the indexes work</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5">
          <li>
            <span className="font-medium text-fg">Pick the indicators.</span> Each pillar reads 6 to 11 indicators that cover its
            ground from different angles: for labor, hiring, slack, churn, pay and hours; for liquidity, central banks, money,
            credit and real rates. Every pillar includes one global reading built from 13 to 16 markets.
          </li>
          <li>
            <span className="font-medium text-fg">Score each one against its own history.</span> The latest reading is compared with
            the indicator&apos;s prior 10 years using a robust z-score: the distance from the median, in units of the median
            absolute deviation scaled to match a standard deviation. Robust scoring keeps one extreme stretch, such as the 2020
            lockdown or the 2022 inflation spike, from flattening the decade after it. Scores are clipped at ±3.
          </li>
          <li>
            <span className="font-medium text-fg">Point them the same way.</span> Signs are set so a positive score always means
            the same thing for the pillar: hotter prices, a tighter labor market, more housing activity, easier liquidity.
            Unemployment, layoffs, months&apos; supply, mortgage rates and real policy rates count negatively.
          </li>
          <li>
            <span className="font-medium text-fg">Average them.</span> The index is the equal-weight mean of the components with a
            reading that month. A component that publishes late or quarterly stands in with its last print for up to three months
            (six for quarterly BIS data). A month needs at least half the components to have a value.
          </li>
        </ol>
        <p className="mt-3">
          Read the result as &ldquo;how unusual is this, compared with the last 10 years&rdquo;. Because each index averages
          indicators that rarely all move together, a reading beyond ±1 means most of them agree; all four pillars got there in
          2021–22. The indexes describe conditions, not forecasts, and a pillar can sit above trend for years when the trend
          itself was unusual.
        </p>
      </section>
    </div>
  );
}
