"use client";

import { useMemo, useRef, useState } from "react";
import { LegendChip, LegendHint, useHiddenSet } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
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

const HEADLINE = "headline";
const SEGMENT_IDS: string[] = SEGMENTS.map((s) => s.id);

function monthLabel(d: string): string {
  const [y, m] = d.split("-");
  return `${m}/${y.slice(2)}`;
}

export function CpiContributionsChart({ view }: { view: View }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const vis = useHiddenSet();
  const { hidden } = vis;
  const headlineOn = !hidden.has(HEADLINE);

  const model = useMemo(() => {
    const months = view.months;
    const innerW = months.length * (BAR_W + GAP) + GAP;
    const shown = SEGMENTS.filter((s) => !hidden.has(s.id));
    const vals = months.flatMap((m) => {
      const segs = shown.map((s) => m.segments[s.id]).filter((v): v is number => v != null);
      const pos = segs.filter((v) => v > 0).reduce((a, b) => a + b, 0);
      const neg = segs.filter((v) => v < 0).reduce((a, b) => a + b, 0);
      return hidden.has(HEADLINE) ? [pos, neg] : [pos, neg, m.headlineYoy ?? 0];
    });
    let lo = Math.min(0, ...vals);
    let hi = Math.max(0, ...vals);
    const pad = Math.max((hi - lo) * 0.08, 0.1);
    lo = lo < 0 ? lo - pad : lo;
    hi += pad;
    const axis = stepAxis(lo, hi, 5);
    const y = scaleLinear({
      domain: [axis.lo, axis.hi],
      range: [HEIGHT - PAD.b, PAD.t],
    });
    const y0 = y(0);
    const ticks = axis.ticks.map((value) => ({ value, y: y(value) }));
    const digits = Math.max(1, axis.digits);
    return { months, innerW, y, y0, ticks, digits, shown };
  }, [view, hidden]);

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
                  className="fill-muted text-[10px] tabular-nums"
                >
                  {t.value.toFixed(model.digits)}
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
              for (const seg of model.shown) {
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
                  {headlineOn && m.headlineYoy != null ? (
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
                      className="fill-muted text-[10px]"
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
                <tr key={s.id} className={hidden.has(s.id) ? "opacity-40" : undefined}>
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

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {SEGMENTS.map((s) => (
          <LegendChip
            key={s.id}
            on={vis.isOn(s.id)}
            onToggle={() => vis.toggle(s.id)}
            onOnly={() => vis.only(s.id, SEGMENT_IDS)}
            color={s.bar}
            label={s.label}
          />
        ))}
        <LegendChip
          on={headlineOn}
          onToggle={() => vis.toggle(HEADLINE)}
          color="#0a1628"
          shape="triangle"
          label="Headline YoY"
        />
        {hidden.size ? (
          <button
            type="button"
            onClick={() => vis.reset()}
            className="px-1 text-[11px] text-fg-soft underline decoration-dotted underline-offset-2 hover:text-fg"
          >
            Show all
          </button>
        ) : null}
      </div>
      <div className="mt-1">
        <LegendHint />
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
                  <li key={s.id} className={hidden.has(s.id) ? "opacity-40" : undefined}>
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