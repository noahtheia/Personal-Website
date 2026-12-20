import type { Metadata } from "next";
import Link from "next/link";
import { Figure, SourceList } from "@/components/macro/Figure";
import { RecordMatrix, ReliableList } from "@/components/macro/TrackRecord";
import { PageHeader } from "@/components/site/PageHeader";
import { macroRetrieved, marketViews } from "@/lib/macro-data";
import { RECORD_LAG, RELIABLE_T } from "@/lib/signal-record";

export const metadata: Metadata = {
  title: "Signal track record · Macro · Analytics",
  description:
    "How well each macro index, its recent change and each market-versus-macro gap lined up with what 14 assets returned next, over 3 and 12 months since 1990, and where the signals that pass the bar stand now.",
};

/** Two-sided normal tail beyond RELIABLE_T: the share of pure-noise pairs that would clear |t|. */
const CHANCE = 0.0124;

export default function TrackRecordPage() {
  const view = marketViews();
  const { short, long } = view.record;
  const passing = view.reliable.length;
  const tested = short.tested + long.tested;
  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Signal track record"
        lede="Which of the macro signals on this site have lined up with what assets returned next. Each index, its 3-month change and each market-versus-macro gap is tested against 14 assets over the following 3 and 12 months. Most relationships are weak: macro conditions explain little of short-run returns, and the few that pass the bar here deserve weight only where they make economic sense."
      />

      <Figure
        title="Signals that pass the bar, and where they stand now"
        subtitle={`${passing} of ${tested} signal, asset and horizon tests · return over cash, annualized`}
        caption={
          <>
            <p>
              A pair is listed when, over 3 or 12 months, the rank correlation&apos;s t-statistic is at least {RELIABLE_T} in size
              and both halves of the sample agree on its sign. With {tested} tests, chance alone would let about{" "}
              {Math.round(tested * CHANCE)} through, so treat any one of them with care; those that pass at both horizons and have
              an economic reason behind them are the ones to weigh. An asterisk marks a correlation that does not pass at that
              horizon.
            </p>
            <p className="mt-1">
              &ldquo;After readings like it&rdquo; is the average annualized return over cash in the months after the signal sat in
              the same third of its history as today, over the 12-month horizon where that passes and otherwise 3 months.
              Historical averages, not forecasts or advice; see the{" "}
              <Link href="/disclosures" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
                disclosures
              </Link>
              .
            </p>
          </>
        }
      >
        <ReliableList pairs={view.reliable} />
      </Figure>

      {[short, long].map((record) => (
        <Figure
          key={record.horizon}
          id={`record-${record.horizon}`}
          title={`Every signal against every asset, next ${record.horizon} months`}
          subtitle="Rank correlation with the return over cash · hover a cell for detail"
          caption={
            <p>
              Snapshot retrieved {macroRetrieved()}. Each cell is the rank (Spearman) correlation between a signal&apos;s monthly
              reading and the asset&apos;s return over 3-month Treasury bills in the {record.horizon} months starting a month
              later ({RECORD_LAG} month allowed for the data to come out), from 1990 or the asset&apos;s first month. Overlapping
              windows count as one observation per {record.horizon} months in the t-statistic. The indexes use today&apos;s data, revised
              since the time, and are extended back before 2010 on fewer components, so this flatters them somewhat; the{" "}
              <Link href="/analytics/macro#how-much-first-readings-move" className="underline decoration-dotted underline-offset-2 hover:text-fg-soft">
                daily log
              </Link>{" "}
              will build a real-time record.
            </p>
          }
        >
          <RecordMatrix view={record} assets={view.assets} />
        </Figure>
      ))}

      <SourceList lines={view.sources.record} />
    </div>
  );
}
