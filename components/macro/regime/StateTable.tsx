// The state table (spec 2.2, 7.2): the 14 coordinates of this month's state
// vector, grouped by block, each with its z, native reading and observation
// month, its reference frame, the 1- and 3-month change in z, its percentile
// within the frame and a 10-year sparkline. A list of cards on phones.

import type { StateRow } from "@/lib/regime/schema";
import type { CoordId } from "@/lib/regime/types";
import { BLOCK_LABEL, COORD_LABEL, fmtMonth, ordinal, signed, tidy } from "@/lib/regime/labels";
import { ResponsiveTable, ZBar, type Column } from "./evidence";

const FRAME_WORD: Record<StateRow["frame"], string> = {
  trailing120: "vs the last 10 years",
  expanding: "vs history since 1950",
};

/**
 * Ten years of z on a fixed −3..+3 scale with the zero line. Decorative: the
 * row prints today's z, its changes and percentile. No text inside, so nothing
 * scales below the page's type sizes.
 */
export function Spark({ values, label }: { values: (number | null)[]; label: string }) {
  const W = 120;
  const H = 28;
  const n = values.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : 0);
  const y = (v: number) => H / 2 - (Math.max(-3, Math.min(3, v)) / 3) * (H / 2 - 2);
  const segs: string[] = [];
  let cur = "";
  values.forEach((v, i) => {
    if (v == null) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-7 w-full max-w-[9rem]" role="img" aria-label={label}>
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--border-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      {segs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--fg-soft)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

export function StateTable({ state, tails }: { state: StateRow[]; tails: Record<CoordId, (number | null)[]> | null }) {
  const columns: Column<StateRow>[] = [
    {
      key: "coord",
      label: "Coordinate",
      phone: "title",
      className: "text-fg",
      render: (r) => (
        <span>
          <span className="font-medium text-fg">{COORD_LABEL[r.id]}</span>
          <span className="block text-[11px] font-normal text-muted">{FRAME_WORD[r.frame]}</span>
        </span>
      ),
    },
    {
      key: "z",
      label: "z",
      render: (r) => (
        <span className="inline-flex items-center gap-2 whitespace-nowrap">
          <span className="font-semibold tabular-nums text-fg">{signed(r.z, 2)}</span>
          <ZBar z={r.z} />
        </span>
      ),
    },
    { key: "pct", label: "Percentile of z", align: "right", render: (r) => <span className="whitespace-nowrap">{ordinal(r.pct)}</span> },
    { key: "native", label: "Reading", phone: "full", className: "text-fg-soft min-w-[14rem]", render: (r) => tidy(r.native) },
    { key: "obs", label: "Observed", render: (r) => <span className="whitespace-nowrap">{fmtMonth(r.obsMonth)}</span> },
    {
      key: "chg",
      label: "Change in z, 1m · 3m",
      align: "right",
      render: (r) => (
        <span className="whitespace-nowrap">
          {signed(r.d1, 2)} · {signed(r.d3, 2)}
        </span>
      ),
    },
    {
      key: "spark",
      label: "Last 10 years",
      phone: "full",
      render: (r) =>
        tails ? <Spark values={tails[r.id]} label={`${COORD_LABEL[r.id]}, z over the last 10 years, now ${signed(r.z, 2)}`} /> : <span className="text-muted">—</span>,
    },
  ];
  return (
    <ResponsiveTable
      columns={columns}
      rows={state}
      rowKey={(r) => r.id}
      caption="The 14 coordinates of this month's state vector"
      groupOf={(r) => BLOCK_LABEL[r.block]}
      breakpoint="lg"
    />
  );
}
