import type { Metadata } from "next";
import { AnalogProfile } from "@/components/macro/AnalogProfile";
import { Figure } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { analogsView, macroRetrieved, macroSnapshots } from "@/lib/macro-data";
import { periodLabel } from "@/lib/macro-series";
import { analogDistance } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "What happened next · Macro · Analytics",
  description:
    "The past months whose eight macro index readings looked most like today's, and what stocks, unemployment, inflation, bond yields and recessions did in the 12 months after each.",
};

function show(v: number | null, unit: string, digits: number, kind: string) {
  if (v == null) return "—";
  if (kind === "any") return v >= 0.5 ? "Yes" : "No";
  const body = Math.abs(v).toFixed(digits);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${body}${unit}`;
}

/** Which pillars a month before their start is compared without. */
function lateNote(view: ReturnType<typeof analogsView>): string {
  if (!view.lateStarts.length) return "";
  const parts = view.lateStarts.map((p) => `${p.title.toLowerCase()} starts in ${periodLabel(p.from)}`);
  return ` ${parts.join("; ").replace(/^./, (c) => c.toUpperCase())}, so earlier months are compared on the indexes they have.`;
}

function share(v: number | null) {
  return v == null ? "—" : `${Math.round(v * 100)}%`;
}

export default function AnalogsPage() {
  const s = macroSnapshots();
  const view = analogsView();
  const kinds = view.outcomes.map((o) => o.kind);

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="What happened next"
        lede="The months since 1970 whose eight index readings sit closest to today's, and what followed in the next 12 months. A way to ask whether the current mix of growth, jobs, prices, money and policy has a precedent, and how that precedent turned out."
      />

      <Figure
        title="Today against the closest months"
        subtitle="Eight indexes · standard deviations from each component's own trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Closeness is the root-mean-square gap across the indexes a month has, in
            standard deviations; each pick is at least a year from a closer one, so the five are separate episodes. Today is
            each index&apos;s latest month ({[...new Set(view.today.map((t) => periodLabel(t.date)))].join(", ")}).
            {lateNote(view)}
          </p>
        }
      >
        <AnalogProfile today={view.today} analogs={view.analogs} />
      </Figure>

      <Figure
        title="What followed"
        subtitle="The 12 months after each close month, against every month in the search"
        caption={
          <p>
            S&amp;P 500 price change; changes in the unemployment rate, core CPI inflation (year over year) and the 10-year
            Treasury yield, in percentage points; and whether any of the 12 months fell in an NBER recession. The base rate
            averages all {view.window.months} months searched ({periodLabel(view.window.from)} to {periodLabel(view.window.to)}).
            Five months are a small sample, and the 1970s and 1980s ran on different inflation, policy and financial
            regimes: a precedent, not a forecast.
          </p>
        }
      >
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[560px] text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
                <th className="py-2 pr-3 font-semibold">Month</th>
                <th className="px-2 py-2 text-right font-semibold">Distance</th>
                {view.outcomes.map((o) => (
                  <th key={o.id} className="px-2 py-2 text-right font-semibold">
                    {o.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.analogs.map((a) => (
                <tr key={a.month} className="border-t border-rule">
                  <td className="py-1.5 pr-3 text-fg">{periodLabel(a.month)}</td>
                  <td className="px-2 py-1.5 text-right text-fg-soft">{a.distance.toFixed(2)}σ</td>
                  {a.outcomes.map((v, i) => (
                    <td key={view.outcomes[i].id} className="px-2 py-1.5 text-right text-fg">
                      {show(v, view.outcomes[i].unit, view.outcomes[i].digits, kinds[i])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-rule-strong">
                <th className="py-1.5 pr-3 text-left font-semibold text-fg">Average of the five</th>
                <td />
                {view.analogMean.map((v, i) => (
                  <td key={view.outcomes[i].id} className="px-2 py-1.5 text-right font-semibold text-fg">
                    {kinds[i] === "any" ? share(v) : show(v, view.outcomes[i].unit, view.outcomes[i].digits, kinds[i])}
                  </td>
                ))}
              </tr>
              <tr className="border-t border-rule">
                <th className="py-1.5 pr-3 text-left font-normal text-fg-soft">Every month searched</th>
                <td />
                {view.baseMean.map((v, i) => (
                  <td key={view.outcomes[i].id} className="px-2 py-1.5 text-right text-fg-soft">
                    {kinds[i] === "any" ? share(v) : show(v, view.outcomes[i].unit, view.outcomes[i].digits, kinds[i])}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </Figure>

      <Figure
        title="How alike each month was"
        subtitle="Distance from today's readings, standard deviations · lower is more alike"
        caption={
          <p>
            Every month from {periodLabel(view.window.from)} to {periodLabel(view.window.to)}. The search stops two years short
            of today, since recent months resemble the present simply by being recent, and needs 12 months of outcomes after
            each. Further back the indexes rest on fewer components, as many series start later: a month counts once each index
            has at least a third of its components, against half on the pillar pages, and needs {view.minPillars} of the eight
            indexes. Shaded: NBER recessions.
          </p>
        }
      >
        <MacroLineChart model={analogDistance(s, view)} />
      </Figure>

      <section className="mt-8 text-[11px] leading-relaxed text-muted">
        <h2 className="font-display text-base font-semibold text-fg">Sources</h2>
        <p className="mt-3">
          The eight indexes and their sources are on the pillar pages. Outcomes: S&amp;P 500 month-end closes (Yahoo Finance);
          unemployment rate and core CPI (BLS); 10-year Treasury yield (Federal Reserve H.15); recession months (NBER, via the
          New York Fed).
        </p>
      </section>
    </div>
  );
}
