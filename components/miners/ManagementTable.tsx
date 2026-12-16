"use client";

// League table of management scores: rank, company, chief executive, the
// total and each pillar. Filter by tier, sort by any column.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { Tier } from "@/lib/gold-miners";
import type { ScoreRow } from "@/lib/gold-miners-data";
import { PILLARS, scoreBand, type PillarKey } from "@/lib/management-score";

type SortKey = "score" | "name" | PillarKey;

const TIERS: (Tier | "All")[] = ["All", "Senior", "Mid-tier", "Junior", "Developer", "Royalty"];
const TIER_LABEL: Record<Tier | "All", string> = {
  All: "All",
  Senior: "Seniors",
  "Mid-tier": "Mid-tiers",
  Junior: "Juniors",
  Developer: "Developers",
  Royalty: "Royalty & streaming",
};
const SHORT: Record<PillarKey, string> = {
  capital: "Capital",
  returns: "Returns",
  execution: "Execution",
  alignment: "Alignment",
  integrity: "Integrity",
  experience: "Experience",
};

/** Cell shade for a pillar score: darker further from 5, red below, green above. */
function shade(v: number | undefined): string {
  if (v == null) return "";
  if (v >= 7.5) return "bg-[#d7eadc]";
  if (v >= 6.5) return "bg-[#eaf4ec]";
  if (v < 3.5) return "bg-[#f1d3d0]";
  if (v < 4.5) return "bg-[#f8e7e5]";
  return "";
}

export function ManagementTable({ rows }: { rows: ScoreRow[] }) {
  const router = useRouter();
  const [tier, setTier] = useState<Tier | "All">("All");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "score", dir: -1 });

  const shown = useMemo(() => {
    const list = rows.filter((r) => tier === "All" || r.tier === tier);
    const value = (r: ScoreRow): string | number | null =>
      sort.key === "name" ? r.name : sort.key === "score" ? r.score : (r.pillars[sort.key] ?? null);
    return [...list].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * sort.dir;
      return ((va as number) - (vb as number)) * sort.dir || a.name.localeCompare(b.name);
    });
  }, [rows, tier, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" ? 1 : -1 }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : "");
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");

  const head = (key: SortKey, label: string, title?: string, align: "left" | "right" = "right") => (
    <th scope="col" aria-sort={ariaSort(key)} title={title} className={`px-2 py-2 font-semibold ${align === "left" ? "text-left" : "text-right"}`}>
      <button type="button" onClick={() => toggleSort(key)} className="uppercase tracking-wider hover:text-fg">
        {label}
        {arrow(key)}
      </button>
    </th>
  );

  return (
    <div>
      <div role="group" aria-label="Filter by size" className="flex flex-wrap items-center gap-1.5">
        {TIERS.map((t) => {
          const count = t === "All" ? rows.length : rows.filter((r) => r.tier === t).length;
          if (!count) return null;
          return (
            <button
              key={t}
              type="button"
              aria-pressed={tier === t}
              onClick={() => setTier(t)}
              className={`rounded-sm border px-2.5 py-1 text-[11px] ${
                tier === t ? "border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:border-rule-strong hover:text-fg"
              }`}
            >
              {TIER_LABEL[t]}
              <span className={`ml-1.5 tabular-nums ${tier === t ? "opacity-70" : "text-muted"}`}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 overflow-x-auto rounded-sm border border-rule">
        <table className="w-full min-w-[60rem] border-collapse text-[12px] tabular-nums">
          <thead>
            <tr className="border-b border-rule bg-bg text-[10px] uppercase tracking-wider text-muted">
              <th scope="col" className="w-10 px-2 py-2 text-right font-semibold">
                #
              </th>
              <th scope="col" aria-sort={ariaSort("name")} className="sticky left-0 z-10 bg-bg px-3 py-2 text-left font-semibold">
                <button type="button" onClick={() => toggleSort("name")} className="uppercase tracking-wider hover:text-fg">
                  Company{arrow("name")}
                </button>
              </th>
              {head("score", "Score", "Management score, 1 to 10")}
              {PILLARS.map((p) => head(p.key, SHORT[p.key], `${p.label} (${Math.round(p.weight * 100)}%): ${p.blurb}`))}
              <th scope="col" className="px-3 py-2 text-left font-semibold" title="Documented governance flags: severe / moderate / minor">
                Flags
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const href = `/analytics/gold/miners/${r.slug}/management`;
              const flagText = [
                r.flags.severe ? `${r.flags.severe} severe` : "",
                r.flags.moderate ? `${r.flags.moderate} moderate` : "",
                r.flags.minor ? `${r.flags.minor} minor` : "",
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <tr
                  key={r.slug}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a")) return;
                    router.push(href);
                  }}
                  className="group cursor-pointer border-b border-rule last:border-b-0 hover:bg-bg"
                >
                  <td className="px-2 py-2 text-right text-muted">{sort.key === "score" && sort.dir === -1 && tier === "All" ? r.rank : i + 1}</td>
                  <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal group-hover:bg-bg">
                    <Link href={href} className="font-semibold text-fg no-underline hover:underline">
                      {r.name}
                    </Link>
                    <span className="ml-1.5 text-[10px] text-muted">{r.ticker}</span>
                    <span className="block text-[10px] text-muted">
                      {r.tier}
                      {r.ceo ? ` · ${r.ceo}` : ""}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    <span className="inline-flex items-center gap-2" title={scoreBand(r.score)}>
                      <span aria-hidden className="relative hidden h-1.5 w-16 rounded-sm bg-rule sm:inline-block">
                        <span className="absolute inset-y-0 left-0 rounded-sm bg-fg" style={{ width: `${r.score * 10}%` }} />
                      </span>
                      <span className="w-8 text-right text-[13px] font-semibold text-fg">
                        {r.score.toFixed(1)}
                        {r.capped ? <sup className="ml-0.5 text-[9px] text-[#b23a3a]" title="Capped by integrity">c</sup> : null}
                      </span>
                    </span>
                  </td>
                  {PILLARS.map((p) => {
                    const v = r.pillars[p.key];
                    return (
                      <td key={p.key} className={`px-2 py-2 text-right ${shade(v)} ${v == null ? "text-muted" : "text-fg"}`}>
                        {v == null ? "—" : v.toFixed(1)}
                      </td>
                    );
                  })}
                  <td className={`whitespace-nowrap px-3 py-2 text-left text-[11px] ${r.flags.severe ? "text-[#b23a3a]" : r.flags.moderate ? "text-[#9a6b00]" : "text-muted"}`}>
                    {flagText || "None"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-muted">
        {shown.length} of {rows.length} teams · click a column to sort · click a company for its management profile · green marks a pillar
        at 6.5 or more, red below 4.5 · “c”: total capped by integrity · “—” under Returns: record too short to score
      </p>
    </div>
  );
}
