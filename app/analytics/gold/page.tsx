import type { Metadata } from "next";
import { GoldFlowsChart } from "@/components/GoldFlowsChart";
import { GoldFlowsHeatmap } from "@/components/GoldFlowsHeatmap";
import { GoldHoldingsChart } from "@/components/GoldHoldingsChart";
import { PageHeader } from "@/components/site/PageHeader";
import goldJson from "@/data/gold-reserves.json";
import { formatMonth } from "@/lib/inflation-stats";
import {
  COMPLETE_COVERAGE,
  GOLD_SERIES,
  HOLDINGS_START,
  MAX_PINNED,
  buildGoldFlowsView,
  buildGoldHeatmap,
  buildGoldHoldingsView,
  type GoldReservesSnapshot,
} from "@/lib/gold-flows";

export const metadata: Metadata = {
  title: "Gold · Analytics",
  description:
    "Central bank gold holdings over time and monthly purchases and sales by country, from the official holdings central banks report to the IMF.",
};

const linkClass = "underline decoration-dotted underline-offset-2 hover:text-fg-soft";

export default function GoldAnalyticsPage() {
  const snapshot = goldJson as GoldReservesSnapshot;
  const flows = buildGoldFlowsView(snapshot);
  const heatmap = flows ? buildGoldHeatmap(snapshot, flows.end) : null;
  const holdings = flows ? buildGoldHoldingsView(snapshot, flows) : null;

  const source = (
    <>
      <a href={snapshot.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {snapshot.source}, {snapshot.dataset}
      </a>
      {" — "}
      {snapshot.sourceDetail}
    </>
  );

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Central bank gold"
        lede="How much gold central banks hold, and how much they add or take out each month, from the holdings they report to the IMF."
      />

      {holdings ? (
        <figure className="mt-10 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">Central bank gold holdings</div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              Official gold reserves, end of month · tonnes or change on a year earlier
            </div>
          </figcaption>
          <div className="mt-4">
            <GoldHoldingsChart view={holdings} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <p>
              The dark line adds up every central bank&rsquo;s reported holdings, from {formatMonth(HOLDINGS_START, "long")}{" "}
              (the first month Uzbekistan appears in the IMF data). A bank that has not reported a month is counted at
              its last reported holdings, so the total does not drop when a country files late or stops reporting; the
              hover card says how much of each month is carried that way. The dashed stretch is the months marked
              partial in the purchases chart below. Add up to {MAX_PINNED} central banks with the picker to plot their own
              reported holdings; each key turns its line on or off, and the axis rescales to what is shown. Switch to change on
              a year earlier to plot each line as the percentage change from the same month a year before (the hover card
              adds the change in tonnes); a bank&rsquo;s line breaks where either month was not reported. Data through{" "}
              {formatMonth(holdings.end, "long")}. Retrieved {holdings.retrieved}.
            </p>
            <p className="mt-1">{source}</p>
          </figcaption>
        </figure>
      ) : null}

      {flows ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">Net central bank gold purchases</div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              Monthly change in official gold holdings · tonnes
            </div>
          </figcaption>
          <div className="mt-4">
            <GoldFlowsChart view={flows} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <p>
              Each bar stacks the month-over-month change in reported holdings: additions above zero, reductions
              below, with the dark line at the net change. {GOLD_SERIES.map((s) => s.label).join(", ")} are shown on
              their own; every other reporter is grouped in gray. A month counts as complete once the countries that
              have reported it account for {Math.round(COMPLETE_COVERAGE * 100)}% of the gross flows those countries
              usually report (judged on the same months a year earlier); later months are faded until the rest file,
              and their totals will move. Data through {formatMonth(flows.end, "long")}, last complete month{" "}
              {flows.lastComplete ? formatMonth(flows.lastComplete, "long") : "—"}. Retrieved {flows.retrieved}.
            </p>
            <p className="mt-1">
              These are changes in reported holdings, so they also pick up swaps, deposits, and reclassifications,
              and they leave out gold that central banks buy without reporting it. That is why they run well below
              the World Gold Council&rsquo;s estimates, which add surveyed unreported buying.
              {flows.stoppedNote ? ` ${flows.stoppedNote}` : ""}
            </p>
            <p className="mt-1">{source}</p>
          </figcaption>
        </figure>
      ) : (
        <p className="mt-10 text-sm text-muted">No gold reserve snapshot is available yet.</p>
      )}

      {heatmap ? (
        <figure className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
          <figcaption className="border-b border-rule pb-3">
            <div className="font-display text-lg font-semibold text-fg">Purchases and sales by country</div>
            <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted">
              Change in official gold holdings · tonnes
            </div>
          </figcaption>
          <div className="mt-4">
            <GoldFlowsHeatmap heatmap={heatmap} />
          </div>
          <figcaption className="mt-4 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
            <p>{heatmap.method}</p>
            <p className="mt-1">
              {source} Retrieved {heatmap.retrieved}.
            </p>
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}
