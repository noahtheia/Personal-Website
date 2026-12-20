import type { Metadata } from "next";
import { Figure, SourceList } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { SignalBoard, StatusIcon } from "@/components/macro/SignalBoard";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, macroSnapshots, recessionView } from "@/lib/macro-data";
import { coincidentBreadth, lendingStandards, recessionProbability, sahmHistory } from "@/lib/macro-views";

export const metadata: Metadata = {
  title: "Recession risk · Macro · Analytics",
  description:
    "Six US recession warning lights with thresholds set from past recessions: the yield curve, the Sahm rule, the Chicago Fed activity index, bank lending standards, the leading indicator and the coincident indicators the NBER uses.",
};

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export default function RecessionPage() {
  const s = macroSnapshots();
  const view = recessionView();
  const total = view.signals.length;
  const headline =
    view.warnings >= 3
      ? "Several warning lights are on"
      : view.warnings > 0
        ? `${plural(view.warnings, "warning")} on`
        : view.watches > 0
          ? "No warnings; some on watch"
          : "All clear";

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Recession risk"
        lede="Six US warning lights, each with thresholds set from how it behaved before past recessions. Some look a year ahead (the yield curve, lending standards, the leading indicator); others confirm a downturn as it starts (the Sahm rule, the activity index, the coincident indicators)."
      />

      <section aria-labelledby="recession-summary" className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
        <h2 id="recession-summary" className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Where the lights stand
        </h2>
        <p className="mt-2 font-display text-3xl font-semibold tracking-tight text-fg">{headline}</p>
        <p className="mt-1 text-[13px] text-fg-soft">
          {plural(view.warnings, "warning")}, {view.watches} on watch and {total - view.warnings - view.watches} clear, out of {total}.
        </p>
        <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-rule pt-3 text-[12px]">
          {view.signals.map((sig) => (
            <li key={sig.id} className="inline-flex items-center gap-1.5">
              <StatusIcon status={sig.status} />
              <span className="text-fg">{sig.label}</span>
              <span className="tabular-nums text-muted">{sig.display}</span>
            </li>
          ))}
        </ul>
      </section>

      <Figure
        title="The six signals"
        subtitle="United States · latest reading against its watch and warning levels"
        caption={
          <p>
            Snapshot retrieved {macroRetrieved()}. Thresholds are set by hand from the record shown under each signal, not
            fitted by a model; they are a guide to how unusual a reading is, not a forecast. No single signal has called every
            recession without false alarms.
          </p>
        }
      >
        <SignalBoard signals={view.signals} />
      </Figure>

      <Figure
        title="What the yield curve says"
        subtitle="United States · probability of recession 12 months ahead, percent"
        caption={
          <p>
            New York Fed model: a probit on the spread between the 10-year Treasury yield and the 3-month bill, averaged over
            the month. Each point is the probability for that month, implied by the curve a year earlier, so the line runs a
            year past today. Dashed line: the 25% warning level. Shaded: recessions as dated by the NBER.
          </p>
        }
      >
        <MacroLineChart model={recessionProbability(s)} />
      </Figure>

      <Figure
        title="The Sahm rule"
        subtitle="United States · 3-month average unemployment rate less its 12-month low, percentage points"
        caption={<p>Dashed line: 0.5, the level that has marked the start of every recession since 1970. BLS unemployment rate.</p>}
      >
        <MacroLineChart model={sahmHistory(s)} />
      </Figure>

      <Figure
        title="Banks tightening credit"
        subtitle="United States · net percentage of banks tightening lending standards, quarterly survey"
        caption={
          <p>
            Federal Reserve Senior Loan Officer Opinion Survey: the share of banks tightening less the share easing. Above zero,
            credit is getting harder to get. Dated by the survey month (January, April, July, October).
          </p>
        }
      >
        <MacroLineChart model={lendingStandards(s)} />
      </Figure>

      <Figure
        title="Coincident indicators"
        subtitle="United States · how many of four are lower than six months earlier"
        caption={
          <p>
            Payroll employment (BLS), real personal income less transfers, real consumer spending (BEA) and industrial
            production (Federal Reserve): monthly series the NBER weighs when it dates a recession. Real spending starts in
            2007 in the snapshot, so earlier months count three.
          </p>
        }
      >
        <MacroLineChart model={coincidentBreadth(s)} />
      </Figure>

      <SourceList lines={view.sources} />
    </div>
  );
}
