import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { IndicatorBoard } from "@/components/macro/IndicatorBoard";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, policyView } from "@/lib/macro-data";
import { LENS_COLOR } from "@/lib/macro-signals";
import { periodLabel } from "@/lib/macro-series";
import { marketPath, policyVsRule, realVsNeutral } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Policy stance · Macro · Analytics",
  description:
    "Is the Fed tight or loose? The real fed funds rate against two New York Fed estimates of the neutral rate, a Taylor rule with a moving neutral rate, and the path markets expect.",
};

function signed(v: number, digits = 2) {
  const body = Math.abs(v).toFixed(digits);
  return v > 0 ? `+${body}` : v < 0 ? `−${body}` : body;
}

export default function PolicyPage() {
  const s = macroSnapshots();
  const view = policyView();
  const { stance, rule, path, realRate, neutral } = view;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Policy stance"
        lede="Whether the Federal Reserve is leaning against the economy or with it: the policy rate after inflation against estimates of the neutral rate, against a simple rule, and against what bond markets expect next."
      />

      <section aria-labelledby="policy-summary" className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <div className="grid gap-6 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
          <div>
            <h2 id="policy-summary" className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Real rate less neutral
            </h2>
            {stance ? (
              <>
                <p className="mt-2 font-display text-5xl font-semibold tabular-nums tracking-tight text-fg">
                  {signed(stance.value)}
                  <span className="ml-1 text-2xl text-muted">pp</span>
                </p>
                <p className="mt-1 font-display text-lg font-semibold text-fg">{stance.word}</p>
                <p className="mt-1 text-[12px] leading-snug text-fg-soft">
                  {periodLabel(stance.date)}. Above zero, policy is holding demand back; below zero, it is adding to it. Within a
                  quarter point either way counts as near neutral.
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-muted">Not enough data for a reading.</p>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 self-start border-rule text-[12px] md:border-l md:pl-6">
            {realRate ? (
              <div>
                <dt className="text-muted">Real fed funds rate</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-fg">{signed(realRate.value)}%</dd>
                <dd className="text-[11px] text-muted">Fed funds less core PCE inflation, {periodLabel(realRate.date)}</dd>
              </div>
            ) : null}
            {neutral ? (
              <div>
                <dt className="text-muted">Neutral real rate</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-fg">{neutral.value.toFixed(2)}%</dd>
                <dd className="text-[11px] text-muted">
                  Average of {neutral.lw.toFixed(2)}% (LW) and {neutral.hlw.toFixed(2)}% (HLW)
                </dd>
              </div>
            ) : null}
            {rule ? (
              <div>
                <dt className="text-muted">Fed funds less the Taylor rule</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-fg">{signed(rule.value)} pp</dd>
                <dd className="text-[11px] text-muted">
                  Rule rate {rule.taylor.toFixed(2)}%, {periodLabel(rule.date)}
                </dd>
              </div>
            ) : null}
            {path ? (
              <div>
                <dt className="text-muted">2-year yield less fed funds</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-fg">{signed(path.value)} pp</dd>
                <dd className="text-[11px] text-muted">
                  {path.value < -0.1 ? "Markets price cuts" : path.value > 0.1 ? "Markets price hikes" : "Markets price little change"}, {periodLabel(path.date)}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </section>

      <Figure
        title="Policy indicators"
        subtitle="United States · latest reading against its own 10-year trend"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. The trend column says how unusual each reading is for the last decade, not
            whether policy is tight. Neutral-rate estimates are quarterly and revised as new data arrive; the one-sided series
            used here is what the model said with the data available at the time.
          </p>
        }
      >
        <IndicatorBoard groups={view.board} color={LENS_COLOR} index={false} />
      </Figure>

      <Figure
        title="The policy rate and a rule"
        subtitle="United States · effective fed funds rate and a Taylor rule, percent"
        caption={
          <p>
            Taylor (1993) with a moving neutral rate: the Laubach-Williams real neutral rate, plus core PCE inflation, plus half
            the gap between inflation and 2%, plus half the Laubach-Williams output gap. A rule is a yardstick, not what the Fed
            follows; it ignores the floor at zero and risk management. Shaded: NBER recessions.
          </p>
        }
      >
        <MacroLineChart model={policyVsRule(s)} />
      </Figure>

      <Figure
        title="Real rate and neutral"
        subtitle="United States · real fed funds rate and two estimates of the neutral real rate, percent"
        caption={
          <p>
            Real fed funds: the effective rate less core PCE inflation over the past year. Neutral: New York Fed one-sided
            estimates from the Laubach-Williams and Holston-Laubach-Williams models, quarterly and carried through the
            following months.
          </p>
        }
      >
        <MacroLineChart model={realVsNeutral(s)} />
      </Figure>

      <Figure
        title="What markets expect"
        subtitle="United States · 2-year Treasury yield less the fed funds rate, percentage points"
        caption={
          <p>
            The 2-year yield is roughly the average policy rate investors expect over the next two years plus a small premium.
            Below zero, they expect cuts; above zero, hikes. Federal Reserve H.15, monthly averages.
          </p>
        }
      >
        <MacroLineChart model={marketPath(s)} />
      </Figure>

      <SourceList lines={view.sources} />
    </div>
  );
}
