// Every management score on the 1-10 scale, one row per tier, with the
// anchors marked. Dots that would overlap stack into lanes. Server-rendered;
// each dot links to the company's management tab.

import Link from "next/link";
import type { Tier } from "@/lib/gold-miners";
import type { ScoreRow } from "@/lib/gold-miners-data";
import { ANCHORS } from "@/lib/management-score";

const TIERS: Tier[] = ["Senior", "Mid-tier", "Junior", "Developer", "Royalty"];
const LABEL: Record<Tier, string> = {
  Senior: "Seniors",
  "Mid-tier": "Mid-tiers",
  Junior: "Juniors",
  Developer: "Developers",
  Royalty: "Royalty & streaming",
};
const at = (s: number) => ((s - 1) / 9) * 100;
/** Scores closer than this share a lane only if they do not touch. */
const MIN_GAP = 0.16;
const LANE = 9;

function lanes(rows: ScoreRow[]): { row: ScoreRow; lane: number }[] {
  const ends: number[] = [];
  return [...rows]
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .map((row) => {
      let lane = ends.findIndex((e) => row.score - e >= MIN_GAP);
      if (lane < 0) lane = ends.length;
      ends[lane] = row.score;
      return { row, lane };
    });
}

const middle = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function ScoreStrip({ rows }: { rows: ScoreRow[] }) {
  return (
    <figure>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <div />
        <div className="relative h-8 text-[10px] leading-tight">
          {ANCHORS.map((a) => (
            <span
              key={a.score}
              title={a.detail}
              className={`absolute bottom-0 ${a.score === 1 ? "" : a.score === 10 ? "-translate-x-full text-right" : "-translate-x-1/2 text-center"}`}
              style={{ left: `${at(a.score)}%` }}
            >
              <span className="font-semibold text-fg">{a.label}</span>
              <span className="block text-muted">{a.score}</span>
            </span>
          ))}
        </div>
        {TIERS.map((tier) => {
          const group = rows.filter((r) => r.tier === tier);
          if (!group.length) return null;
          const placed = lanes(group);
          const height = Math.max(1, ...placed.map((p) => p.lane + 1)) * LANE + 10;
          const med = middle(group.map((r) => r.score));
          return (
            <div key={tier} className="contents">
              <div className="flex flex-col justify-center border-t border-rule py-2 text-[12px]">
                <span className="font-semibold text-fg">{LABEL[tier]}</span>
                <span className="text-[10px] tabular-nums text-muted">
                  {group.length} · median {med.toFixed(1)}
                </span>
              </div>
              <div className="relative border-t border-rule" style={{ height }}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <span
                    key={n}
                    aria-hidden
                    className={`absolute inset-y-0 w-px ${n === 5 ? "bg-rule-strong" : "bg-rule"}`}
                    style={{ left: `${at(n)}%` }}
                  />
                ))}
                <span aria-hidden className="absolute inset-y-0.5 w-[3px] -translate-x-1/2 rounded-sm bg-[#1f2a44]/35" style={{ left: `${at(med)}%` }} />
                {placed.map(({ row, lane }) => (
                  <Link
                    key={row.slug}
                    href={`/analytics/gold/miners/${row.slug}/management`}
                    title={`${row.name}: ${row.score.toFixed(1)}`}
                    aria-label={`${row.name}, management score ${row.score.toFixed(1)}`}
                    className={`absolute h-2 w-2 -translate-x-1/2 rounded-full border border-surface hover:scale-150 ${
                      row.flags.severe ? "bg-[#b23a3a]" : row.flags.moderate ? "bg-[#c08a00]" : "bg-fg"
                    }`}
                    style={{ left: `${at(row.score)}%`, top: 5 + lane * LANE }}
                  />
                ))}
              </div>
            </div>
          );
        })}
        <div />
        <div className="relative h-4 border-t border-rule text-[10px] tabular-nums text-muted">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <span key={n} className={`absolute top-0.5 ${n === 1 ? "" : n === 10 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${at(n)}%` }}>
              {n}
            </span>
          ))}
        </div>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 rounded-full bg-fg" />
          Company (hover for name, click for profile)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 rounded-full bg-[#c08a00]" />
          Moderate governance flag
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 rounded-full bg-[#b23a3a]" />
          Severe flag
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-3 w-[3px] rounded-sm bg-[#1f2a44]/35" />
          Tier median
        </span>
      </figcaption>
    </figure>
  );
}
