"use client";

import { useMemo, useRef, useState } from "react";
import { makeYTicks, niceBounds, scaleLinear } from "@/lib/chart-helpers";
import {
  SEGMENTS,
  type ContributionMonth,
  type ContributionSegmentId,
} from "@/lib/cpi-contributions";

type View = {
  from: string;
  latest: string | null;
  months: ContributionMonth[];
  inset50y: Record<ContributionSegmentId, number | null>;
  callouts: { jun2022: string | null; latest: string | null };
  meanAbsResidual: number;
  maxAbsResidual: number;
  notes: string[];
};

const BAR_W = 14;
const GAP = 3;
const HEIGHT = 280;
const PAD = { l: 40, r: 8, t: 16, b: 36 };

function monthLabel(d: string): string {
  const [y, m] = d.split("-");
  return `${m}/${y.slice(2)}`;
}

export function CpiContributionsChart({ view }: { view: View }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const model = useMemo(() => {
    const months = view.months;
    const innerW = months.length * (BAR_W + GAP) + GAP;
    const vals = months.flatMap((m) => {
      const segs = Object.values(m.segments).filter((v): v is number => v != null);
      const pos = segs.filter((v) => v > 0).reduce((a, b) => a + b, 0);
      const neg = segs.filter((v) => v < 0).reduce((a, b) => a + b, 0);
      return [pos, neg, m.headlineYoy ?? 0];
    });
    const lo = Math.min(-2, ...vals);
    const hi = Math.max(2, ...vals);
    const bounds = niceBounds(lo, hi, { padFrac: 0.08 });
    const y = scaleLinear({
      domain: [bounds.lo, bounds.hi],
      range: [HEIGHT - PAD.b, PAD.t],
    });
    const y0 = y(0);
    const ticks = makeYTicks(bounds.lo, bounds.hi, 5, y);
    return { months, innerW, y, y0, ticks, bounds };
  }, [view]);

  const hovered = hover == null ? null : model.months[hover];

  return (
    <div className="relative">
      <div className="flex flex-col gap-4 lg:flex-row">
        <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto">
          <svg
            viewBox={`0 0 ${PAD.l + model.innerW + PAD.r} ${HEIGHT}`}
            style={{ width: Math.max(320, PAD.l + model.innerW + PAD.r), height: HEIGHT }}
            role="img"
            aria-label="Stacked contributions to US headline CPI year over year"
            onPointerLeave={() => setHover(null)}
          >
            {model.ticks.map((t) => (
              <g key={t.value}>
                <line
                  x1={PAD.l}
                  x2={PAD.l + model.innerW}
                  y1={t.y}
                  y2={t.y}
                  className="stroke-rule"
                  strokeWidth={t.value === 0 ? 1 : 0.5}
                  strokeDasharray={t.value === 0 ? undefined : "2 3"}
                />
                <text
                  x={PAD.l - 6}
                  y={t.y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-muted text-[9px] tabular-nums"
                >
                  {t.value.toFixed(1)}
                </text>
              </g>
            ))}
            <line
              x1={PAD.l}
              x2={PAD.l + model.innerW}
              y1={model.y0}
              y2={model.y0}
              className="stroke-fg"
              strokeWidth={1}
            />
            {model.months.map((m, i) => {
              const x = PAD.l + GAP + i * (BAR_W + GAP);
              let yPos = model.y0;
              let yNeg = model.y0;
              const stackPos: { id: ContributionSegmentId; h: number; y: number }[] = [];
              const stackNeg: { id: ContributionSegmentId; h: number; y: number }[] = [];
              for (const seg of SEGMENTS) {
                const v = m.segments[seg.id];
                if (v == null || Math.abs(v) < 1e-6) continue;
                const h = Math.abs(model.y0 - model.y(v));
                if (v >= 0) {
                  stackPos.push({ id: seg.id, h, y: yPos - h });
                  yPos -= h;
                } else {
                  stackNeg.push({ id: seg.id, h, y: yNeg });
                  yNeg += h;
                }
              }
              return (
                <g
                  key={m.date}
                  onPointerEnter={() => setHover(i)}
                  onPointerMove={() => setHover(i)}
                  opacity={m.gap ? 0.35 : 1}
                >
                  {stackPos.map((b) => (
                    <rect
                      key={`${m.date}-${b.id}-p`}
                      x={x}
                      y={b.y}
                      width={BAR_W}
                      height={b.h}
                      fill={SEGMENTS.find((s) => s.id === b.id)!.bar}
                    />
                  ))}
                  {stackNeg.map((b) => (
                    <rect
                      key={`${m.date}-${b.id}-n`}
                      x={x}
                      y={b.y}
                      width={BAR_W}
                      height={b.h}
                      fill={SEGMENTS.find((s) => s.id === b.id)!.bar}
                      opacity={0.85}
                    />
                  ))}
                  {m.gap ? (
                    <rect
                      x={x}
                      y={PAD.t}
                      width={BAR_W}
                      height={HEIGHT - PAD.t - PAD.b}
                      fill="url(#cpi-hatch)"
                      pointerEvents="none"
                    />
                  ) : null}
                  {m.headlineYoy != null ? (
                    <polygon
                      points={`${x + BAR_W / 2},${model.y(m.headlineYoy) - 5} ${x + BAR_W / 2 - 4},${model.y(m.headlineYoy) + 3} ${x + BAR_W / 2 + 4},${model.y(m.headlineYoy) + 3}`}
                      className="fill-fg"
                      pointerEvents="none"
                    />
                  ) : null}
                  {(i === 0 || m.date.endsWith("-01") || m.date.endsWith("-07")) && (
                    <text
                      x={x + BAR_W / 2}
                      y={HEIGHT - 8}
                      textAnchor="middle"
                      className="fill-muted text-[8px]"
                    >
                      {monthLabel(m.date)}
                    </text>
                  )}
                </g>
              );
            })}
            <defs>
              <pattern id="cpi-hatch" patternUnits="userSpaceOnUse" width="4" height="4">
                <path d="M0,4 L4,0" className="stroke-muted" strokeWidth={0.75} />
              </pattern>
            </defs>
          </svg>
        </div>

        <div className="w-full shrink-0 rounded-sm border border-rule p-3 text-[11px] lg:w-44">
          <div className="font-semibold uppercase tracking-wider text-muted">50y avg contrib.</div>
          <table className="mt-2 w-full tabular-nums">
            <tbody>
              {SEGMENTS.map((s) => (
                <tr key={s.id}>
                  <td className="py-0.5 pr-2">
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ background: s.bar }} />
                    {s.short}
                  </td>
                  <td className="py-0.5 text-right">
                    {view.inset50y[s.id] != null ? view.inset50y[s.id]!.toFixed(2) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {SEGMENTS.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5 text-[10px] text-muted">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.bar }} />
            {s.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5 text-[10px] text-muted">
          <span className="inline-block h-0 w-0 border-x-4 border-b-[6px] border-x-transparent border-b-fg" />
          Headline YoY
        </span>
      </div>

      {hovered ? (
        <div className="mt-2 rounded-sm border border-rule bg-surface px-3 py-2 text-[11px] tabular-nums shadow-sm">
          <div className="font-semibold text-fg">{hovered.date}</div>
          {hovered.gap ? (
            <p className="mt-1 text-muted">No published NSA CPI (BLS gap).</p>
          ) : (
            <>
              <p className="mt-1">
                Headline <span className="font-semibold">{hovered.headlineYoy?.toFixed(2)}%</span>
                {hovered.residual != null && Math.abs(hovered.residual) >= 0.05 ? (
                  <span className="text-muted"> · residual {hovered.residual.toFixed(2)} pp</span>
                ) : null}
              </p>
              <ul className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-muted sm:grid-cols-3">
                {SEGMENTS.map((s) => (
                  <li key={s.id}>
                    {s.short}: {hovered.segments[s.id]?.toFixed(2) ?? "—"}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}