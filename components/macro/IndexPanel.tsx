// A pillar's composite index: the latest reading and its change, its history
// since 2010, and what each component adds to it this month.

import type { PillarView } from "@/lib/macro-pillars";
import { periodLabel } from "@/lib/macro-series";
import { MacroLineChart } from "./MacroLineChart";

function signed(v: number | null, digits = 2): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  return v > 0 ? `+${body}` : v < 0 ? `−${body}` : body;
}

/** A pillar, or a signal page's own index built the same way. */
type IndexOwner = Pick<PillarView, "title" | "color" | "positive" | "negative" | "index"> & { key: string };

export function IndexPanel({ pillar }: { pillar: IndexOwner }) {
  const { index } = pillar;
  const latest = index.latest;
  const above = latest ? Math.round((latest.breadth / 100) * latest.n) : 0;
  // Weights are shown only when some components count for more than others.
  const shares = index.components.map((c) => c.share);
  const weighted = shares.length > 1 && Math.max(...shares) - Math.min(...shares) > 0.005;
  return (
    <section aria-labelledby={`${pillar.key}-index`} className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div>
          <h2 id={`${pillar.key}-index`} className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: pillar.color }} />
            {pillar.title} index
          </h2>
          {latest ? (
            <>
              <p className="mt-2 font-display text-5xl font-semibold tabular-nums tracking-tight text-fg">
                {signed(latest.value)}
                <span className="ml-1 text-2xl text-muted">σ</span>
              </p>
              <p className="mt-1 font-display text-lg font-semibold text-fg">{index.word}</p>
              <p className="mt-1 text-[12px] leading-snug text-fg-soft">
                {periodLabel(latest.date)}. Positive means {pillar.positive}; negative, {pillar.negative}.
              </p>
              <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-rule pt-3 text-[11px]">
                {(
                  [
                    ["1 mo", index.change.m1],
                    ["3 mo", index.change.m3],
                    ["12 mo", index.change.m12],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label}>
                    <dt className="text-muted">{label}</dt>
                    <dd className="font-semibold tabular-nums text-fg">{signed(v)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-[11px] text-muted">
                {above} of {latest.n} components above trend
                {latest.n < index.count ? ` (${index.count - latest.n} not yet reporting)` : ""}.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">Not enough data for a reading.</p>
          )}
        </div>
        <div>
          <MacroLineChart
            height={210}
            model={{
              id: `${pillar.key}-index-history`,
              label: `${pillar.title} index since 2010, in standard deviations from trend`,
              unit: "σ",
              digits: 2,
              refs: [{ value: 0, label: "" }],
              series: [{ key: pillar.key, label: `${pillar.title} index`, color: pillar.color, points: index.points.map((p) => [p.date, p.value]) }],
            }}
          />
        </div>
      </div>

      {index.components.length ? (
        <div className="mt-5 border-t border-rule pt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            What each component adds, {latest ? periodLabel(latest.date) : ""}
          </h3>
          <ul className="mt-2 divide-y divide-rule">
            {index.components.map((c) => {
              const w = (Math.min(3, Math.abs(c.score)) / 3) * 50;
              return (
                <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1.5 text-[12px] sm:grid-cols-[minmax(0,19rem)_5.5rem_minmax(0,1fr)_3rem]">
                  <span className="flex min-w-0 items-baseline gap-1.5" title={`${c.label} (${c.measure})${weighted ? `, ${Math.round(c.share * 100)}% of the index` : ""}`}>
                    <span className="min-w-0 truncate text-fg">
                      {c.label} <span className="text-[10px] text-muted">{c.measure}</span>
                    </span>
                    {weighted ? <span className="shrink-0 text-[10px] tabular-nums text-muted">{Math.round(c.share * 100)}%</span> : null}
                  </span>
                  <span className="text-right tabular-nums text-fg-soft sm:text-left">
                    {c.display}
                    {c.estimated ? (
                      <span className="ml-1 text-[10px] text-muted" title="A nowcast standing in until the official figure is published">
                        est.
                      </span>
                    ) : null}
                    {c.carried ? (
                      <span className="ml-1 text-[10px] text-muted" title={`Latest print is ${periodLabel(c.date)}, carried forward`}>
                        {periodLabel(c.date).replace(/ \d{4}$/, "").replace(/^\d+ /, "")}
                      </span>
                    ) : null}
                    <span className="ml-2 font-semibold text-fg sm:hidden">{signed(c.score)}</span>
                  </span>
                  <span className="relative col-span-2 h-3 sm:col-span-1" aria-hidden>
                    <span className="absolute inset-y-0 left-1/2 w-px bg-rule-strong" />
                    <span
                      className="absolute inset-y-0.5 rounded-sm"
                      style={{
                        background: pillar.color,
                        width: `${w}%`,
                        left: c.score >= 0 ? "50%" : `${50 - w}%`,
                      }}
                    />
                  </span>
                  <span className="hidden text-right font-semibold tabular-nums text-fg sm:block">{signed(c.score)}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[10px] text-muted">
            Bars run from −3 to +3 standard deviations. Right pushes the index up, left pulls it down. A month name marks a
            print carried forward until the next release.
            {weighted ? " Percentages are each component's weight in the index; a bar's pull on the index is its length times that weight." : ""}
            {index.components.some((c) => c.estimated) ? " “est.” marks a nowcast standing in until the official figure is published." : ""}
            {index.missing.length ? ` No reading yet: ${index.missing.join(", ")}.` : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
}
