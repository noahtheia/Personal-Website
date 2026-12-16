import type { Metadata } from "next";
import Link from "next/link";
import { ManagementTable } from "@/components/miners/ManagementTable";
import { ScoreStrip } from "@/components/miners/ScoreStrip";
import { PageHeader } from "@/components/site/PageHeader";
import { allMiners, managementScores } from "@/lib/gold-miners-data";
import {
  ANCHORS,
  FULL_RECORD_MONTHS,
  INTEGRITY_HEADROOM,
  MAX_COMPUTED,
  PILLARS,
  POINTS_PER_SCORE,
  TSR_SHARE,
  scoreBand,
} from "@/lib/management-score";

export const metadata: Metadata = {
  title: "Gold miner management scores · Analytics",
  description:
    "Every gold miner's management team scored from 1 to 10 on a global scale, where 10 is Warren Buffett and 1 is Sam Bankman-Fried: capital allocation, shareholder returns, execution, alignment, integrity and experience.",
};

const BANDS: [number, string][] = [
  [8.5, "Exceptional"],
  [7, "Strong"],
  [6, "Above average"],
  [4.5, "Average"],
  [3, "Below average"],
  [2, "Poor"],
  [1, "Value destroying"],
];

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export default function ManagementScoresPage() {
  const rows = managementScores();
  const companies = allMiners();
  const asOf = companies.map((c) => c.management.assessment?.asOf).filter((v): v is string => !!v).sort().at(-1);
  const best = rows[0];
  const worst = rows.at(-1);
  const flagged = rows.filter((r) => r.flags.severe || r.flags.moderate).length;
  const med = rows.length ? median(rows.map((r) => r.score)) : null;

  return (
    <div>
      <PageHeader
        eyebrow="Analytics · Gold"
        title="Management scores"
        lede="Every gold miner's management team scored from 1 to 10 on a global scale: 10 is Warren Buffett, 5 an average public company team, 1 Sam Bankman-Fried or Adam Neumann. Six pillars, from how they allocate capital to what their shareholders earned."
      />

      {rows.length ? (
        <>
          <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-rule bg-rule text-[12px] sm:grid-cols-4">
            <div className="bg-surface px-3 py-2.5">
              <dt className="text-[10px] uppercase tracking-wider text-muted">Teams scored</dt>
              <dd className="mt-0.5 text-[17px] font-semibold tabular-nums text-fg">{rows.length}</dd>
              <dd className="text-[11px] text-fg-soft">of {companies.length} companies{asOf ? `, researched ${asOf}` : ""}</dd>
            </div>
            <div className="bg-surface px-3 py-2.5">
              <dt className="text-[10px] uppercase tracking-wider text-muted">Median</dt>
              <dd className="mt-0.5 text-[17px] font-semibold tabular-nums text-fg">{med?.toFixed(1)}</dd>
              <dd className="text-[11px] text-fg-soft">{med != null ? scoreBand(med) : ""}</dd>
            </div>
            <div className="bg-surface px-3 py-2.5">
              <dt className="text-[10px] uppercase tracking-wider text-muted">Highest</dt>
              <dd className="mt-0.5 text-[17px] font-semibold tabular-nums text-fg">{best?.score.toFixed(1)}</dd>
              <dd className="text-[11px] text-fg-soft">
                {best ? <Link href={`/analytics/gold/miners/${best.slug}/management`}>{best.name}</Link> : null}
              </dd>
            </div>
            <div className="bg-surface px-3 py-2.5">
              <dt className="text-[10px] uppercase tracking-wider text-muted">Lowest</dt>
              <dd className="mt-0.5 text-[17px] font-semibold tabular-nums text-fg">{worst?.score.toFixed(1)}</dd>
              <dd className="text-[11px] text-fg-soft">
                {worst ? <Link href={`/analytics/gold/miners/${worst.slug}/management`}>{worst.name}</Link> : null}
                {` · ${flagged} with moderate or severe flags`}
              </dd>
            </div>
          </dl>

          <section className="mt-8 rounded-sm border border-rule bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-2">
              <h2 className="font-display text-base font-semibold text-fg">Where the teams sit</h2>
              <p className="text-[11px] text-muted">One dot per company, by tier</p>
            </div>
            <div className="mt-3">
              <ScoreStrip rows={rows} />
            </div>
          </section>

          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold tracking-tight">League table</h2>
            <div className="mt-3">
              <ManagementTable rows={rows} />
            </div>
          </section>
        </>
      ) : (
        <p className="mt-8 text-[13px] text-fg-soft">No management research yet.</p>
      )}

      <section id="method" className="mt-10 max-w-3xl space-y-3 border-t border-rule pt-4 text-[12.5px] leading-relaxed text-fg-soft">
        <h2 className="font-display text-base font-semibold text-fg">How the score works</h2>
        <p>
          <span className="font-semibold text-fg">The scale is global, not graded on a curve.</span>{" "}
          {ANCHORS.map((a) => `${a.score} is ${a.label === "Average" ? "an average public company team" : a.label}: ${a.detail.toLowerCase()}`).join(". ")}. Gold mining
          is a hard business for per-share value, so most teams land between 4 and 7, and nobody here is a 10.
        </p>
        <div className="overflow-x-auto rounded-sm border border-rule">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-rule bg-bg text-left text-[10px] uppercase tracking-wider text-muted">
                <th scope="col" className="px-3 py-2 font-semibold">
                  Pillar
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Weight
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  What it judges
                </th>
              </tr>
            </thead>
            <tbody>
              {PILLARS.map((p) => (
                <tr key={p.key} className="border-b border-rule last:border-b-0">
                  <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-semibold text-fg">
                    {p.label}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{Math.round(p.weight * 100)}%</td>
                  <td className="px-3 py-2">{p.blurb}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          <span className="font-semibold text-fg">Five pillars are researched judgments.</span> For each team we read the company&apos;s
          leadership pages, latest proxy circular or remuneration report, filings and press, then score capital allocation, execution and
          candour, alignment, integrity and governance, and experience from 1 to 10 against written anchors, with the reasons and evidence
          shown on each company&apos;s Management tab. Flags are documented facts only (regulator actions, related-party dealings, legal
          cases and their outcomes), each with a source.
        </p>
        <p>
          <span className="font-semibold text-fg">Shareholder returns are computed.</span> Total return in US dollars with dividends
          reinvested, from the month before the chief executive took over, against the GDX gold miners ETF: 5 for matching GDX, a point for
          each {(POINTS_PER_SCORE * 100).toFixed(0)}% a year ahead or behind. For producers and royalty companies, pooled ROIC over the fiscal
          years in office against the tier median counts for {Math.round((1 - TSR_SHARE) * 100)}%, a point per{" "}
          {(POINTS_PER_SCORE * 100).toFixed(0)} pp. The pillar tops out at {MAX_COMPUTED}, and it counts in full only after{" "}
          {FULL_RECORD_MONTHS / 12} years in office; a shorter record counts in proportion, and the other pillars carry the rest.
        </p>
        <p>
          <span className="font-semibold text-fg">Integrity comes first.</span> The total is the weighted average, capped at the integrity
          score plus {INTEGRITY_HEADROOM}: a team with a 2 on integrity cannot score above 4 however good its deals. Bands:{" "}
          {BANDS.map(([s, l], i) => `${l} ${i === 0 ? `${s}+` : `from ${s}`}`).join(", ")}.
        </p>
        <p>
          <span className="font-semibold text-fg">What it is not.</span> These are opinions formed from public information as of the research
          date, for research. They are not investment advice, they can be wrong, and teams change: a new chief executive starts with little
          record of their own. Corrections with a source are welcome.
        </p>
      </section>
    </div>
  );
}
