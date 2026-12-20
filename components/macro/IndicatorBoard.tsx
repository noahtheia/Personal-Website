// A pillar's indicators in one table: the latest reading, where it stood three
// and twelve months earlier, how far it sits from its own 10-year trend (the
// same green-to-red scale as the heatmaps), and five years of history.

import { legendGradient, rgbAt } from "@/lib/inflation-stats";
import type { BoardGroup, BoardRow } from "@/lib/macro-pillars";

const SPARK_W = 96;
const DARK = "#0a1628";
const LIGHT = "#ffffff";

function luminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** Dark or white text, whichever contrasts more with the fill. */
function inkOn(rgb: [number, number, number]): string {
  const l = luminance(rgb);
  const darkL = luminance([10, 22, 40]);
  return (l + 0.05) / (darkL + 0.05) >= 1.05 / (l + 0.05) ? DARK : LIGHT;
}
const SPARK_H = 24;

function Sparkline({ row, color }: { row: BoardRow; color: string }) {
  const pts = row.spark;
  if (pts.length < 2) return <span className="text-muted">—</span>;
  const values = pts.map(([, v]) => v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const [y0, m0] = pts[0][0].split("-").map(Number);
  const [y1, m1] = pts[pts.length - 1][0].split("-").map(Number);
  const months = Math.max(1, (y1 - y0) * 12 + (m1 - m0));
  const xy = pts.map(([d, v]) => {
    const [y, m] = d.split("-").map(Number);
    const x = 2 + (((y - y0) * 12 + (m - m0)) / months) * (SPARK_W - 4);
    const yy = SPARK_H - 3 - ((v - lo) / span) * (SPARK_H - 6);
    return [x, yy] as const;
  });
  const last = xy[xy.length - 1];
  return (
    <svg width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} role="img" aria-label={`${row.label}, last five years`}>
      <title>{`${row.label}: five-year range ${values.length ? `${lo.toFixed(2)} to ${hi.toFixed(2)}` : ""}`}</title>
      <polyline points={xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2" fill={color} />
    </svg>
  );
}

function ZChip({ row, years }: { row: BoardRow; years: number }) {
  if (row.z == null) {
    return (
      <span className="text-muted" title={`Too little history for a ${years}-year comparison`}>
        —
      </span>
    );
  }
  const rgb = rgbAt(Math.max(-2, Math.min(2, row.z)));
  const dir = row.z > 0 ? "above" : "below";
  return (
    <span
      className="inline-block min-w-[3.25rem] rounded-sm px-1.5 py-0.5 text-center font-medium tabular-nums"
      style={{ background: `rgb(${rgb.join(",")})`, color: inkOn(rgb) }}
      title={`${Math.abs(row.z).toFixed(2)} robust standard deviations ${dir} its own prior ${years} years`}
    >
      {row.z > 0 ? "+" : row.z < 0 ? "−" : ""}
      {Math.abs(row.z).toFixed(1)}
    </span>
  );
}

export function IndicatorBoard({
  groups,
  color,
  index = true,
  years = 10,
}: {
  groups: BoardGroup[];
  color: string;
  /** Rows can feed an index (marks them, adds the key). */
  index?: boolean;
  /** Years of history each reading is scored against. */
  years?: number;
}) {
  const notes = groups.flatMap((g) => g.rows.filter((r) => r.note).map((r) => r));
  const noteIndex = new Map(notes.map((r, i) => [r.id, i + 1]));
  return (
    <div>
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className="w-full min-w-[640px] text-[12px]">
          <thead>
            <tr className="border-b border-rule-strong text-left text-[10px] font-semibold uppercase tracking-wider text-muted">
              <th className="py-2 pr-3 font-semibold">Indicator</th>
              <th className="px-2 py-2 text-right font-semibold">Latest</th>
              <th className="px-2 py-2 font-semibold">As of</th>
              <th className="px-2 py-2 text-right font-semibold">3 mo ago</th>
              <th className="px-2 py-2 text-right font-semibold">1 yr ago</th>
              <th className="px-2 py-2 text-center font-semibold" title={`Robust z-score against the indicator's own prior ${years} years`}>
                vs {years}-yr trend
              </th>
              <th className="py-2 pl-2 font-semibold">5 years</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.label}>
              <tr>
                <th colSpan={7} className="pb-1 pt-4 text-left text-[10px] font-semibold uppercase tracking-wider text-fg-soft">
                  {group.label}
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr key={row.id} className="border-t border-rule align-middle">
                  <td className="py-1.5 pr-3">
                    <span className="flex items-baseline gap-1.5">
                      {index ? (
                        <span
                          aria-hidden
                          className="inline-block h-1.5 w-1.5 shrink-0 -translate-y-px rounded-full"
                          style={row.inIndex ? { background: color } : { boxShadow: "inset 0 0 0 1px #c9c3b4" }}
                        />
                      ) : null}
                      <span>
                        <span className="text-fg">{row.label}</span>
                        {noteIndex.has(row.id) ? <sup className="ml-0.5 text-[9px] text-muted">{noteIndex.get(row.id)}</sup> : null}
                        <span className="ml-1.5 text-[10px] text-muted">{row.measure}</span>
                        {row.inIndex ? <span className="sr-only"> (in the index)</span> : null}
                      </span>
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-fg">{row.latest}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-muted">{row.date}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-fg-soft">{row.ago3 ?? "—"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-fg-soft">{row.ago12 ?? "—"}</td>
                  <td className="px-2 py-1.5 text-center text-[11px]">
                    <ZChip row={row} years={years} />
                  </td>
                  <td className="py-1 pl-2">
                    <Sparkline row={row} color={color} />
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted">
        {index ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: color }} /> Feeds the index
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ boxShadow: "inset 0 0 0 1px #c9c3b4" }} /> Shown for context
            </span>
          </>
        ) : null}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-6 rounded-sm" style={{ background: legendGradient() }} />
          Below · near · above its own 10-year trend
        </span>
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
