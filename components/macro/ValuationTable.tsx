// Where each valuation measure sits in its own history: the latest reading,
// the share of past readings it is dearer than (on the heatmaps' cool-to-hot
// scale, with the number always printed), the median, and the full history.

import { legendGradient, rgbAt } from "@/lib/inflation-stats";
import type { ValuationGroup, ValuationRow } from "@/lib/macro-signals";

const W = 120;
const H = 26;

/** "st", "nd", "rd" or "th" for a whole number. */
export function ordinalSuffix(n: number): string {
  const r = n % 100;
  if (r >= 11 && r <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}

const ordinal = (n: number) => `${n}${ordinalSuffix(n)}`;

export function richRgb(rich: number): [number, number, number] {
  return rgbAt(Math.max(-2, Math.min(2, (rich - 50) / 25)));
}

function inkFor([r, g, b]: [number, number, number]): string {
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#0a1628" : "#ffffff";
}

export function RichChip({ rich, title }: { rich: number; title?: string }) {
  const rgb = richRgb(rich);
  return (
    <span
      className="inline-block min-w-[3.5rem] rounded-sm px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums"
      style={{ background: `rgb(${rgb.join(",")})`, color: inkFor(rgb) }}
      title={title}
    >
      {ordinal(rich)}
    </span>
  );
}

function History({ row }: { row: ValuationRow }) {
  const pts = row.spark;
  if (pts.length < 2) return null;
  const values = pts.map(([, v]) => v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const sortedValues = [...values].sort((a, b) => a - b);
  const med = sortedValues[Math.floor(sortedValues.length / 2)];
  const x = (i: number) => 2 + (i / (pts.length - 1)) * (W - 4);
  const y = (v: number) => H - 3 - ((v - lo) / span) * (H - 6);
  const last = pts[pts.length - 1];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${row.label} since ${row.since}, median dashed`}>
      <line x1="0" x2={W} y1={y(med)} y2={y(med)} stroke="#0a1628" strokeOpacity="0.35" strokeDasharray="2 2" />
      <polyline points={pts.map(([, v], i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke="#3d5a80" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx={x(pts.length - 1)} cy={y(last[1])} r="2.2" fill="#3d5a80" />
    </svg>
  );
}

export function ValuationTable({ groups }: { groups: ValuationGroup[] }) {
  const notes = groups.flatMap((g) => g.rows.filter((r) => r.note));
  const noteIndex = new Map(notes.map((r, i) => [r.id, i + 1]));
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[640px] text-[12px]">
          <thead>
            <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
              <th className="py-2 pr-3 font-semibold">Measure</th>
              <th className="px-2 py-2 text-right font-semibold">Latest</th>
              <th className="px-2 py-2 font-semibold">As of</th>
              <th className="px-2 py-2 text-center font-semibold" title="Share of the measure's own history that the latest reading is dearer than">
                Percentile
              </th>
              <th className="px-2 py-2 text-right font-semibold">Median</th>
              <th className="py-2 pl-2 font-semibold">History</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.label}>
              <tr>
                <th colSpan={6} className="pb-1 pt-4 text-left text-[10px] font-semibold uppercase tracking-wider text-fg-soft">
                  <span className="inline-flex items-center gap-2">
                    {g.label}
                    <RichChip rich={g.rich} title={`${g.label}: average percentile of its measures`} />
                  </span>
                </th>
              </tr>
              {g.rows.map((row) => (
                <tr key={row.id} className="border-t border-rule align-middle">
                  <td className="py-1.5 pr-3">
                    <span className="text-fg">{row.label}</span>
                    {noteIndex.has(row.id) ? <sup className="ml-0.5 text-[9px] text-muted">{noteIndex.get(row.id)}</sup> : null}
                    <span className="ml-1.5 text-[10px] text-muted">{row.measure}</span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-fg">{row.latest}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-muted">{row.date}</td>
                  <td className="px-2 py-1.5 text-center">
                    <RichChip
                      rich={row.rich}
                      title={`Dearer than ${row.rich}% of readings since ${row.since}${row.sign < 0 ? " (a lower yield or premium is dearer)" : ""}`}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-fg-soft">{row.median}</td>
                  <td className="py-1 pl-2">
                    <span className="flex items-center gap-2">
                      <History row={row} />
                      <span className="whitespace-nowrap text-[10px] text-muted">since {row.since}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-6 rounded-sm" style={{ background: legendGradient() }} />
          Cheap · middle · dear against its own history
        </span>
        <span>Percentile: share of past readings the latest is dearer than. For yields and premiums, lower is dearer.</span>
      </div>
      {notes.length ? (
        <ol className="mt-3 space-y-0.5 text-[10px] leading-relaxed text-muted">
          {notes.map((r) => (
            <li key={r.id}>
              <sup>{noteIndex.get(r.id)}</sup> {r.label}: {r.note}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
