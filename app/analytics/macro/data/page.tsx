import type { Metadata } from "next";
import { Figure } from "@/components/macro/Figure";
import { StatusIcon } from "@/components/macro/SignalBoard";
import { PageHeader } from "@/components/site/PageHeader";
import {
  DATASETS,
  LIMIT_DAYS,
  PERSISTENT_FAILURE_DAYS,
  SOURCE_LIMIT_DAYS,
  STATUS_ORDER,
  bySource,
  dataFreshness,
  needsAttention,
  statusCounts,
  type FreshnessStatus,
  type SeriesFreshness,
} from "@/lib/data-status";
import { macroSnapshots } from "@/lib/macro-data";
import { periodLabel, type Freq } from "@/lib/macro-series";
import type { Status } from "@/lib/macro-signals";

export const metadata: Metadata = {
  title: "Data status · Macro · Analytics",
  description:
    "Every series behind the macro pages: the period its latest figure covers, whether that is as recent as its source usually manages, and whether the daily fetch is working.",
};

// Ages count to the time of rendering, so render again at most hourly.
export const revalidate = 3600;

const STATUS_META: Record<FreshnessStatus, { label: string; icon: Status; detail: string }> = {
  current: { label: "Current", icon: "clear", detail: "Fetched cleanly; latest figure within its source's usual lag" },
  late: { label: "Late", icon: "watch", detail: "Fetched cleanly, but older than its source usually runs" },
  retrying: { label: "Retrying", icon: "watch", detail: `Last fetch failed, for under ${PERSISTENT_FAILURE_DAYS} days; showing the last good data` },
  failing: { label: "Failing", icon: "warning", detail: `Fetch has failed for ${PERSISTENT_FAILURE_DAYS} days or more; showing old data` },
};

const FREQ_LABEL: Record<Freq, string> = { D: "Daily", W: "Weekly", M: "Monthly", Q: "Quarterly" };

const DATASET_LABEL = Object.fromEntries(DATASETS.map((d) => [d.key, d.label]));

function day(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function age(row: SeriesFreshness): string {
  if (row.ageDays == null) return "—";
  return row.ageDays < 0 ? "under way" : `${row.ageDays} d`;
}

function StatusChip({ status }: { status: FreshnessStatus }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-fg">
      <StatusIcon status={STATUS_META[status].icon} />
      {STATUS_META[status].label}
    </span>
  );
}

function why(row: SeriesFreshness): string {
  if (row.failure) {
    const days = Math.floor(row.failure.days);
    const since = days < 1 ? "since the latest run" : `since ${day(row.failure.since)} (${days} day${days === 1 ? "" : "s"})`;
    return `Fetch failing ${since}: ${row.failure.message}`;
  }
  if (row.ageDays == null) return "No data on file.";
  return `${row.ageDays} days since the period ended; ${FREQ_LABEL[row.freq].toLowerCase()} ${row.source} data is usually out within ${row.limitDays}.`;
}

const TH = "px-2 py-2 font-semibold";
const TD = "px-2 py-1.5 align-top";

function Count({ n }: { n: number }) {
  return n ? <>{n}</> : <span className="text-muted">—</span>;
}

export default function DataStatusPage() {
  const now = new Date();
  const snaps = macroSnapshots();
  const rows = dataFreshness(snaps, now);
  const counts = statusCounts(rows);
  const problems = needsAttention(rows);
  const sources = bySource(rows);
  const checked = now.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  const overrides = Object.entries(SOURCE_LIMIT_DAYS).flatMap(([source, byFreq]) =>
    Object.entries(byFreq).map(([freq, days]) => `${FREQ_LABEL[freq as Freq].toLowerCase()} ${source} ${days}`),
  );

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Macro"
        title="Data status"
        lede={
          <>
            Every series behind the macro pages: the period its latest figure covers, whether that is as recent as its source
            usually manages, and whether the daily fetch is working. Checked {checked} UTC.
          </>
        }
      />

      <section aria-label="Summary" className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
        {STATUS_ORDER.slice()
          .reverse()
          .map((s) => (
            <div key={s} className="rounded-sm border border-rule bg-surface p-4">
              <StatusChip status={s} />
              <div className="mt-2 font-display text-3xl font-semibold tabular-nums text-fg">{counts[s]}</div>
              <p className="mt-1 text-[11px] leading-snug text-muted">{STATUS_META[s].detail}</p>
            </div>
          ))}
      </section>

      <Figure
        title="Needs attention"
        subtitle={`${problems.length} of ${rows.length} series · worst first`}
        caption={
          <p>
            A fetch that fails keeps the last good figures on the pages, so a failure shows here rather than as a gap. The daily
            update job fails once a fetch has failed {PERSISTENT_FAILURE_DAYS} days running; a late series only warns, since it is
            usually waiting on its source.
          </p>
        }
      >
        {problems.length ? (
          <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[720px] text-[12px]">
              <thead>
                <tr className="border-b border-rule-strong text-left text-[10px] uppercase tracking-wider text-muted">
                  <th className={`${TH} pl-0`}>Status</th>
                  <th className={TH}>Series</th>
                  <th className={TH}>Latest</th>
                  <th className={`${TH} text-right`}>Age</th>
                  <th className={TH}>Why</th>
                </tr>
              </thead>
              <tbody>
                {problems.map((r) => (
                  <tr key={`${r.dataset}:${r.id}`} className="border-b border-rule last:border-0">
                    <td className={`${TD} pl-0`}>
                      <StatusChip status={r.status} />
                    </td>
                    <td className={TD}>
                      <div className="font-medium text-fg">{r.name}</div>
                      <div className="text-[11px] text-muted">
                        {r.source} · {DATASET_LABEL[r.dataset]}
                      </div>
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>{r.latest ? periodLabel(r.latest) : "—"}</td>
                    <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{age(r)}</td>
                    <td className={`${TD} max-w-[22rem] text-fg-soft`}>{why(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-fg-soft">Every series is current and every fetch worked.</p>
        )}
      </Figure>

      <Figure
        title="By source"
        subtitle="Series per source and their status · median age of the latest figure"
        caption={<p>Age is the number of days from the end of a series&apos;s latest period to now.</p>}
      >
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[560px] text-[12px] tabular-nums">
            <thead>
              <tr className="border-b border-rule-strong text-left text-[10px] uppercase tracking-wider text-muted">
                <th className={`${TH} pl-0`}>Source</th>
                <th className={`${TH} text-right`}>Series</th>
                {STATUS_ORDER.slice()
                  .reverse()
                  .map((s) => (
                    <th key={s} className={`${TH} text-right`}>
                      {STATUS_META[s].label}
                    </th>
                  ))}
                <th className={`${TH} text-right`}>Median age</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.source} className="border-b border-rule last:border-0">
                  <td className={`${TD} pl-0 font-medium text-fg`}>{s.source}</td>
                  <td className={`${TD} text-right`}>{s.total}</td>
                  {STATUS_ORDER.slice()
                    .reverse()
                    .map((st) => (
                      <td key={st} className={`${TD} text-right`}>
                        <Count n={s.counts[st]} />
                      </td>
                    ))}
                  <td className={`${TD} text-right`}>{s.medianAgeDays == null ? "—" : `${Math.max(0, s.medianAgeDays)} d`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Figure>

      <Figure
        title="Every series"
        subtitle={`${rows.length} series in ${DATASETS.length} files · open a file to list its series`}
        caption={
          <p>
            &ldquo;Changed&rdquo; is when a series&apos;s figures last changed, which for a monthly series is usually its last
            release, not its last fetch.
          </p>
        }
      >
        <div className="space-y-2">
          {DATASETS.map((d) => {
            const list = rows.filter((r) => r.dataset === d.key);
            const c = statusCounts(list);
            const issues = list.length - c.current;
            return (
              <details key={d.key} className="rounded-sm border border-rule">
                <summary className="flex cursor-pointer select-none flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-[12px] hover:bg-bg">
                  <span className="font-medium text-fg">{d.label}</span>
                  <span className="text-muted">
                    {list.length} series · {d.file} · file changed {day(snaps[d.key].generatedAt)}
                  </span>
                  <span className="ml-auto">
                    {issues ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-fg">
                        <StatusIcon status={c.failing ? "warning" : "watch"} />
                        {issues} to check
                      </span>
                    ) : (
                      <StatusChip status="current" />
                    )}
                  </span>
                </summary>
                <div className="overflow-x-auto border-t border-rule px-3 pb-2">
                  <table className="w-full min-w-[640px] text-[12px] tabular-nums">
                    <thead>
                      <tr className="border-b border-rule text-left text-[10px] uppercase tracking-wider text-muted">
                        <th className={`${TH} pl-0`}>Series</th>
                        <th className={TH}>Source</th>
                        <th className={TH}>Frequency</th>
                        <th className={TH}>Latest</th>
                        <th className={`${TH} text-right`}>Age</th>
                        <th className={TH}>Changed</th>
                        <th className={`${TH} pr-0`}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((r) => (
                        <tr key={r.id} className="border-b border-rule last:border-0">
                          <td className={`${TD} pl-0`}>
                            <span className="text-fg">{r.name}</span> <span className="text-[11px] text-muted">{r.id}</span>
                          </td>
                          <td className={`${TD} text-fg-soft`}>{r.source}</td>
                          <td className={`${TD} text-fg-soft`}>{FREQ_LABEL[r.freq]}</td>
                          <td className={`${TD} whitespace-nowrap`}>{r.latest ? periodLabel(r.latest) : "—"}</td>
                          <td className={`${TD} whitespace-nowrap text-right`}>{age(r)}</td>
                          <td className={`${TD} whitespace-nowrap text-fg-soft`}>{day(r.changedAt)}</td>
                          <td className={`${TD} pr-0`}>
                            <StatusChip status={r.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
        </div>
      </Figure>

      <section className="mt-8 max-w-[40rem] text-[12px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the check works</h2>
        <p className="mt-2">
          A series is late when more days have passed since its latest period ended than its source usually needs to publish,
          with room for a release that slips: {LIMIT_DAYS.D} days for daily data, {LIMIT_DAYS.W} for weekly, {LIMIT_DAYS.M} for
          monthly and {LIMIT_DAYS.Q} for quarterly. Sources that gather national figures get longer: {overrides.join(", ")} days.
          Unemployment months filled by carrying an earlier print forward do not count as new data.
        </p>
        <p className="mt-2">
          The daily update job records when each failing fetch first failed. Once one has failed {PERSISTENT_FAILURE_DAYS} days in
          a row, the job&apos;s check step (<code>npm run data:check</code>) fails and lists it in the run summary. This page
          applies the same rules when it renders, at most hourly.
        </p>
      </section>
    </div>
  );
}
