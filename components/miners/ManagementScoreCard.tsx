// Management tab: the 1-10 management score with its scale, rank and the
// six pillars behind it. Server-rendered; evidence opens in <details>.

import Link from "next/link";
import { TIER_PLURAL } from "@/components/miners/ReturnsSection";
import { monthLabel, shiftMonth } from "@/lib/gold-miner-history";
import { pct, type MinerCompany, type PillarAssessment } from "@/lib/gold-miners";
import { managementScore, managementScores } from "@/lib/gold-miners-data";
import {
  ANCHORS,
  FULL_RECORD_MONTHS,
  POINTS_PER_SCORE,
  INTEGRITY_HEADROOM,
  PILLARS,
  pillarInfo,
  scoreBand,
  type PillarKey,
} from "@/lib/management-score";

const at = (s: number) => `${((s - 1) / 9) * 100}%`;

export function median(values: number[]): number | null {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
};

const years = (months: number) => (months >= 24 ? `${(months / 12).toFixed(1)} years` : `${months} months`);

/** The 1-10 track with the anchors, this company, its tier median and the sector median. */
export function ScoreScale({
  score,
  name,
  tierMedian,
  tierLabel,
  allMedian,
  allCount,
}: {
  score: number;
  name: string;
  tierMedian: number | null;
  tierLabel: string;
  allMedian: number | null;
  allCount: number;
}) {
  return (
    <div className="pt-7">
      <div className="relative h-2 rounded-full bg-gradient-to-r from-[#e8c4c0] via-rule to-[#c2dcc9]">
        {allMedian != null ? (
          <span aria-hidden className="absolute -top-1.5 h-5 w-0 border-l border-dashed border-muted" style={{ left: at(allMedian) }} />
        ) : null}
        {tierMedian != null ? (
          <span aria-hidden className="absolute -top-1.5 h-5 w-0.5 -translate-x-1/2 bg-fg-soft" style={{ left: at(tierMedian) }} />
        ) : null}
        <span
          aria-hidden
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-fg shadow-sm"
          style={{ left: at(score) }}
        />
        <span
          className="absolute -top-7 -translate-x-1/2 whitespace-nowrap rounded-sm bg-fg px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-bg"
          style={{ left: `clamp(1.25rem, ${at(score)}, calc(100% - 1.25rem))` }}
        >
          {score.toFixed(1)}
        </span>
      </div>
      <div className="relative mt-1.5 h-4 text-[10px] tabular-nums text-muted">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <span key={n} className={`absolute ${n === 1 ? "" : n === 10 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: at(n) }}>
            {n}
          </span>
        ))}
      </div>
      <div className="relative h-8 text-[10px] leading-tight text-fg-soft">
        {ANCHORS.map((a) => (
          <span
            key={a.score}
            title={a.detail}
            className={`absolute max-w-[9rem] ${a.score === 1 ? "" : a.score === 10 ? "-translate-x-full text-right" : "-translate-x-1/2 text-center"}`}
            style={{ left: at(a.score) }}
          >
            <span className="font-semibold text-fg">{a.label}</span>
          </span>
        ))}
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-fg" />
          {name} {score.toFixed(1)}
        </span>
        {tierMedian != null ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-3 w-0.5 bg-fg-soft" />
            {tierLabel} median {tierMedian.toFixed(1)}
          </span>
        ) : null}
        {allMedian != null ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-3 w-0 border-l border-dashed border-muted" />
            All {allCount} companies median {allMedian.toFixed(1)}
          </span>
        ) : null}
      </p>
    </div>
  );
}

function Bar({ score }: { score: number }) {
  return (
    <span aria-hidden className="relative inline-block h-1.5 w-20 rounded-sm bg-rule">
      <span className="absolute inset-y-0 left-0 rounded-sm bg-fg" style={{ width: `${score * 10}%` }} />
      <span className="absolute inset-y-[-2px] w-px bg-muted" style={{ left: "50%" }} />
    </span>
  );
}

function Evidence({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <details className="mt-1.5 group">
      <summary className="cursor-pointer select-none text-[11px] text-muted hover:text-fg-soft">Evidence ({items.length})</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-fg-soft">
        {items.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </details>
  );
}

export function ManagementScoreCard({ company }: { company: MinerCompany }) {
  const s = managementScore(company);
  const a = company.management.assessment;
  if (!s || !a) return null;
  const rows = managementScores();
  const row = rows.find((r) => r.slug === company.slug);
  const tierLabel = TIER_PLURAL[company.tier];
  const tierMedian = median(rows.filter((r) => r.tier === company.tier).map((r) => r.score));
  const allMedian = median(rows.map((r) => r.score));
  const share = new Map(s.pillars.map((p) => [p.key, p.share]));
  const r = s.returns;
  const ceoSurname = s.ceo?.split(/\s+/).at(-1) ?? "the chief executive";

  const returnsText = (() => {
    if (!r || !s.tsr) {
      return s.ceo
        ? `Not scored: the record under ${s.ceo} is too short or the start date is not known, so the other pillars carry the weight.`
        : "Not scored: no chief executive record to measure, so the other pillars carry the weight.";
    }
    const parts = [
      `Since ${monthLabel(shiftMonth(s.from!, 1))}, ${years(r.months)} under ${ceoSurname}, the shares returned ${pct(s.tsr.company, 0)} against ${pct(s.tsr.gdx, 0)} for GDX, ${r.relative! >= 0 ? "ahead" : "behind"} by ${pct(Math.abs(r.relative!))}${r.months >= 12 ? " a year" : ""}.`,
    ];
    if (s.roic) {
      parts.push(
        `ROIC over ${s.roic.years} fiscal year${s.roic.years === 1 ? "" : "s"} in office was ${pct(s.roic.company)} against a ${tierLabel.toLowerCase()} median of ${pct(s.roic.peers)}.`,
      );
    }
    if (r.months < FULL_RECORD_MONTHS) {
      parts.push(`A record this short counts for ${Math.round((r.weight / pillarInfo("returns").weight) * 100)}% of the pillar's full weight.`);
    }
    return parts.join(" ");
  })();

  const returnsEvidence = r
    ? [
        `Relative return score ${r.tsrScore?.toFixed(1)}: 5 for matching GDX, a point for each ${Math.round(POINTS_PER_SCORE * 100)}% a year ahead or behind`,
        ...(r.roicScore != null ? [`ROIC score ${r.roicScore.toFixed(1)}: 5 for the tier median, a point for each ${Math.round(POINTS_PER_SCORE * 100)} pp above or below`] : []),
        ...(r.roicScore != null ? ["Pillar = 60% relative return + 40% ROIC"] : []),
      ]
    : [];

  const pillarRow = (key: PillarKey) => {
    const info = pillarInfo(key);
    const researched = key === "returns" ? null : (a.pillars[key] as PillarAssessment | undefined);
    const score = key === "returns" ? (r ? r.score : null) : (researched?.score ?? null);
    const used = share.get(key);
    return (
      <li key={key} className="grid gap-x-5 gap-y-1.5 py-3 sm:grid-cols-[11rem_8.5rem_minmax(0,1fr)]">
        <div>
          <p className="text-[13px] font-semibold text-fg">{info.label}</p>
          <p className="text-[11px] text-muted">
            {used != null ? `${Math.round(used * 100)}% of the score` : "Not counted"}
            {key === "returns" ? " · computed" : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {score != null ? (
            <>
              <Bar score={score} />
              <span className="text-[15px] font-semibold tabular-nums text-fg">{score.toFixed(1)}</span>
            </>
          ) : (
            <span className="text-[13px] text-muted">—</span>
          )}
        </div>
        <div className="text-[12.5px] leading-relaxed text-fg-soft">
          <p>{key === "returns" ? returnsText : researched?.why}</p>
          <Evidence items={key === "returns" ? returnsEvidence : (researched?.evidence ?? [])} />
        </div>
      </li>
    );
  };

  return (
    <section id="score" className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule pb-2">
        <h2 className="font-display text-xl font-semibold tracking-tight">Management score</h2>
        {row ? (
          <p className="text-[12px] text-fg-soft">
            <span className="tabular-nums">{ordinal(row.rank)}</span> of {rows.length} companies ·{" "}
            <span className="tabular-nums">{ordinal(row.tierRank)}</span> of {row.tierCount} {tierLabel.toLowerCase()} ·{" "}
            <Link href="/analytics/gold/management" className="text-fg-soft">
              all scores
            </Link>
          </p>
        ) : null}
      </div>

      <div className="mt-4 grid gap-x-8 gap-y-4 md:grid-cols-[12rem_minmax(0,1fr)]">
        <div>
          <p className="font-display text-5xl font-semibold tabular-nums tracking-tight text-fg">
            {s.score.toFixed(1)}
            <span className="ml-1 text-xl font-normal text-muted">/ 10</span>
          </p>
          <p className="mt-1 text-[13px] font-semibold text-fg">{scoreBand(s.score)}</p>
          {s.capped ? (
            <p className="mt-1 text-[11px] leading-snug text-[#b23a3a]">
              Capped at integrity + {INTEGRITY_HEADROOM}; the pillars alone give {s.uncapped.toFixed(1)}.
            </p>
          ) : null}
        </div>
        <div>
          <ScoreScale
            score={s.score}
            name={company.name}
            tierMedian={tierMedian}
            tierLabel={tierLabel}
            allMedian={allMedian}
            allCount={rows.length}
          />
        </div>
      </div>

      <p className="mt-4 max-w-3xl text-[13px] leading-relaxed text-fg">{a.summary}</p>

      <ol className="mt-4 divide-y divide-rule border-t border-rule">{PILLARS.map((p) => pillarRow(p.key))}</ol>

      <p className="mt-3 border-t border-rule pt-2 text-[11px] leading-relaxed text-muted">
        10 is Warren Buffett, 5 an average public company team, 1 Sam Bankman-Fried or Adam Neumann. Five pillars are our judgment from
        public filings and press, researched {a.asOf}; shareholder returns are computed from prices. The total is capped at the
        integrity score plus {INTEGRITY_HEADROOM}. An opinion for research, not investment advice.{" "}
        <Link href="/analytics/gold/management#method" className="text-muted">
          How the score works
        </Link>
      </p>
    </section>
  );
}
