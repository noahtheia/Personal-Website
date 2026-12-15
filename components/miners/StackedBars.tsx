"use client";

import { useMemo, useState } from "react";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { stepAxis } from "@/lib/chart-helpers";

export type BarSeries = { key: string; label: string; color: string; values: number[] };

const HEIGHT = 240;
const PAD = { l: 52, r: 10, t: 28, b: 24 };
const INK = "#0a1628";

/**
 * Stacked bars by year, positives up and negatives down, with legend keys that
 * switch series on and off. `total` draws a tick at the net of shown series.
 */
export function StackedBars({
  years,
  series,
  format,
  unit,
  total,
  label,
  markYear,
}: {
  years: number[];
  series: BarSeries[];
  format: (v: number) => string;
  unit: string;
  total?: string;
  label: string;
  /** Years before this are drawn faded (e.g. actuals vs model). */
  markYear?: number;
}) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>();
  const vis = useHiddenSet();
  const { hidden } = vis;
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(320, width ?? 720);
  const keys = series.map((s) => s.key);

  const model = useMemo(() => {
    const shown = series.filter((s) => !hidden.has(s.key));
    const ups = years.map((_, i) => shown.reduce((a, s) => a + Math.max(0, s.values[i]), 0));
    const downs = years.map((_, i) => shown.reduce((a, s) => a + Math.min(0, s.values[i]), 0));
    const nets = years.map((_, i) => shown.reduce((a, s) => a + s.values[i], 0));
    const axis = stepAxis(Math.min(0, ...downs), Math.max(0, ...ups) || 1, 5);
    const plotH = HEIGHT - PAD.t - PAD.b;
    const y = (v: number) => PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * plotH;
    const slot = (W - PAD.l - PAD.r) / years.length;
    const barW = Math.max(3, Math.min(28, slot * 0.7));
    const bars = years.map((year, i) => {
      let up = 0;
      let down = 0;
      const segs = shown
        .filter((s) => s.values[i] !== 0)
        .map((s) => {
          const v = s.values[i];
          const from = v >= 0 ? up : down;
          if (v >= 0) up += v;
          else down += v;
          const to = v >= 0 ? up : down;
          return { key: s.key, color: s.color, y: Math.min(y(from), y(to)), h: Math.abs(y(from) - y(to)) };
        });
      return { year, x: PAD.l + i * slot + (slot - barW) / 2, segs, net: nets[i] };
    });
    return { shown, axis, y, slot, barW, bars, nets };
  }, [series, hidden, years, W]);

  const labelEvery = years.length > 12 ? (W < 560 ? 5 : 2) : 1;
  const h = hover != null ? model.bars[hover] : null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {series.map((s) => (
          <LegendChip
            key={s.key}
            on={vis.isOn(s.key)}
            onToggle={() => vis.toggle(s.key)}
            onOnly={() => vis.only(s.key, keys)}
            color={s.color}
            label={s.label}
          />
        ))}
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
      <div ref={boxRef} className="relative mt-2">
        <svg
          viewBox={`0 0 ${W} ${HEIGHT}`}
          width={W}
          height={HEIGHT}
          className="block max-w-full"
          role="img"
          aria-label={label}
          onPointerLeave={() => setHover(null)}
        >
          <text x={PAD.l - 8} y={PAD.t - 16} textAnchor="end" className="fill-muted text-[10px]">
            {unit}
          </text>
          {model.axis.ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={model.y(t)}
                y2={model.y(t)}
                className="stroke-rule"
                strokeWidth={t === 0 ? 1 : 0.6}
                strokeDasharray={t === 0 ? undefined : "2 3"}
              />
              <text x={PAD.l - 8} y={model.y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] tabular-nums">
                {format(t)}
              </text>
            </g>
          ))}
          {model.bars.map((b, i) => (
            <g key={b.year} opacity={markYear && b.year < markYear ? 0.45 : 1}>
              <rect
                x={PAD.l + i * model.slot}
                y={PAD.t}
                width={model.slot}
                height={HEIGHT - PAD.t - PAD.b}
                fill={hover === i ? "rgba(10,22,40,0.05)" : "transparent"}
                onPointerEnter={() => setHover(i)}
                onPointerMove={() => setHover(i)}
              />
              {b.segs.map((s) => (
                <rect key={s.key} x={b.x} y={s.y} width={model.barW} height={Math.max(0.5, s.h)} fill={s.color} pointerEvents="none" />
              ))}
              {total && model.shown.length > 1 && b.segs.length ? (
                <line
                  x1={b.x - 2}
                  x2={b.x + model.barW + 2}
                  y1={model.y(b.net)}
                  y2={model.y(b.net)}
                  stroke={INK}
                  strokeWidth={2}
                  pointerEvents="none"
                />
              ) : null}
              {i % labelEvery === 0 ? (
                <text x={b.x + model.barW / 2} y={HEIGHT - 8} textAnchor="middle" className="fill-muted text-[10px] tabular-nums">
                  {labelEvery > 1 ? `’${String(b.year).slice(2)}` : b.year}
                </text>
              ) : null}
            </g>
          ))}
          {!model.shown.length ? (
            <text x={W / 2} y={HEIGHT / 2} textAnchor="middle" className="fill-muted text-[12px]">
              Nothing selected. Turn on a key above.
            </text>
          ) : null}
        </svg>
        {h ? (
          <div
            className="pointer-events-none absolute top-0 z-10 w-56 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] shadow-sm"
            style={{ left: Math.min(Math.max(0, h.x + model.barW + 8), W - 230) }}
          >
            <div className="font-semibold text-fg">{h.year}</div>
            <ul className="mt-1 space-y-0.5 tabular-nums">
              {model.shown
                .filter((s) => s.values[hover!] !== 0)
                .map((s) => (
                  <li key={s.key} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-fg-soft">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: s.color }} />
                      <span className="truncate">{s.label}</span>
                    </span>
                    <span className="text-fg">{format(s.values[hover!])}</span>
                  </li>
                ))}
            </ul>
            {total ? (
              <div className="mt-1 flex justify-between border-t border-rule pt-1 font-semibold tabular-nums text-fg">
                <span>{hidden.size ? `${total} of shown` : total}</span>
                <span>{format(h.net)}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
