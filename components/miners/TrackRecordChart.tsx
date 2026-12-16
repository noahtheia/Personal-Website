"use client";

import { useMemo, useState } from "react";
import { stepAxis } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { monthLabel, type MonthlySeries } from "@/lib/gold-miner-history";

const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
const HEIGHT = 300;
const PAD = { l: 44, r: 16, t: 22, b: 28 };

export type TrackLine = {
  key: string;
  label: string;
  color: string;
  /** Rebased to 100 at the base month. */
  data: MonthlySeries;
  /** Legend detail, such as the return since the base month. */
  detail?: string;
  bold?: boolean;
};

const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

export function TrackRecordChart({
  lines,
  base,
  baseLabel,
}: {
  lines: TrackLine[];
  /** Month every line is rebased to 100 at; marked on the chart when lines start earlier. */
  base: string;
  baseLabel: string;
}) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(320, measured ?? 900);
  const vis = useHiddenSet();
  const [hover, setHover] = useState<string | null>(null);
  const shown = lines.filter((l) => vis.isOn(l.key) && l.data.length);
  const keys = lines.map((l) => l.key);

  const model = useMemo(() => {
    const months = shown.flatMap((l) => l.data.map(([m]) => m));
    const values = shown.flatMap((l) => l.data.map(([, v]) => v));
    if (!months.length) return null;
    const first = months.reduce((a, b) => (a < b ? a : b));
    const last = months.reduce((a, b) => (a > b ? a : b));
    const i0 = monthIndex(first);
    const span = Math.max(1, monthIndex(last) - i0);
    const axis = stepAxis(Math.min(100, ...values), Math.max(100, ...values), 5);
    const innerW = width - PAD.l - PAD.r;
    const x = (m: string) => PAD.l + ((monthIndex(m) - i0) / span) * innerW;
    const y = (v: number) => PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * (HEIGHT - PAD.t - PAD.b);
    // A tick every year, or every 2, 5 or 10 years to keep labels apart.
    const years = Math.ceil(span / 12);
    const every = [1, 2, 5, 10].find((s) => years / s <= Math.max(3, innerW / 70)) ?? 10;
    const ticks: string[] = [];
    for (let yr = Number(first.slice(0, 4)) + 1; yr <= Number(last.slice(0, 4)); yr++) if (yr % every === 0) ticks.push(`${yr}-01`);
    return { x, y, axis, ticks, first, last, i0, span, innerW };
  }, [shown, width]);

  const path = (data: MonthlySeries) =>
    model ? data.map(([m, v], i) => `${i ? "L" : "M"}${model.x(m).toFixed(1)} ${model.y(v).toFixed(1)}`).join("") : "";

  const monthAt = (clientX: number, svg: SVGSVGElement) => {
    if (!model) return null;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const k = Math.round(((px - PAD.l) / model.innerW) * model.span);
    const i = Math.min(model.span, Math.max(0, k)) + model.i0;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
  };

  const valueOn = (data: MonthlySeries, m: string) => data.find(([mm]) => mm === m)?.[1] ?? null;
  const baseInside = model && base > model.first && base <= model.last;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {lines.map((l) => (
          <LegendChip
            key={l.key}
            on={vis.isOn(l.key)}
            onToggle={() => vis.toggle(l.key)}
            onOnly={() => vis.only(l.key, keys)}
            color={l.color}
            shape="line"
            label={l.label}
            detail={l.detail}
          />
        ))}
        <LegendHint />
      </div>
      <div ref={boxRef} className="relative mt-2">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`Total return in US dollars, rebased to 100 at ${monthLabel(base)}: ${
            shown.map((l) => `${l.label} ${Math.round(l.data.at(-1)?.[1] ?? 0)}`).join(", ") || "nothing selected"
          }.`}
          className="block select-none"
          onPointerMove={(e) => setHover(monthAt(e.clientX, e.currentTarget))}
          onPointerLeave={() => setHover(null)}
        >
          {model ? (
            <>
              {model.axis.ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={width - PAD.r} y1={model.y(t)} y2={model.y(t)} stroke={t === 100 ? MUTED : GRID} />
                  <text x={PAD.l - 6} y={model.y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                    {t}
                  </text>
                </g>
              ))}
              <text x={0} y={PAD.t - 10} fill={MUTED} fontSize="10">
                {`${monthLabel(base)} = 100`}
              </text>
              {model.ticks.map((m) => (
                <g key={m}>
                  <line x1={model.x(m)} x2={model.x(m)} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 4} stroke={MUTED} />
                  <text x={model.x(m)} y={HEIGHT - 9} textAnchor="middle" fill={MUTED} fontSize="10" className="tabular-nums">
                    {m.slice(0, 4)}
                  </text>
                </g>
              ))}
              {baseInside ? (
                <g>
                  <line x1={model.x(base)} x2={model.x(base)} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeDasharray="3 3" strokeOpacity={0.55} />
                  <text
                    x={model.x(base) + (model.x(base) > width * 0.7 ? -5 : 5)}
                    y={PAD.t + 10}
                    textAnchor={model.x(base) > width * 0.7 ? "end" : "start"}
                    fill={INK}
                    stroke="#ffffff"
                    strokeWidth={3}
                    paintOrder="stroke"
                    fontSize="10"
                    fontWeight={600}
                  >
                    {baseLabel}
                  </text>
                </g>
              ) : null}
              {hover ? <line x1={model.x(hover)} x2={model.x(hover)} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeOpacity={0.2} /> : null}
              {[...shown].reverse().map((l) => (
                <path key={l.key} d={path(l.data)} fill="none" stroke={l.color} strokeWidth={l.bold ? 2.5 : 1.75} strokeLinejoin="round" />
              ))}
              {shown.map((l) => {
                const end = l.data.at(-1);
                if (!end || hover) return null;
                return (
                  <circle key={l.key} cx={model.x(end[0])} cy={model.y(end[1])} r={l.bold ? 3.5 : 3} fill={l.color} stroke="#ffffff" strokeWidth={1.5} />
                );
              })}
            </>
          ) : (
            <text x={width / 2} y={HEIGHT / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above.
            </text>
          )}
        </svg>
        {hover && model ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-3 z-20 w-52 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug shadow-sm"
            style={model.x(hover) > width * 0.6 ? { left: model.x(hover) - 12, transform: "translateX(-100%)" } : { left: model.x(hover) + 12 }}
          >
            <div className="font-semibold text-fg">{monthLabel(hover)}</div>
            <ul className="mt-1 space-y-0.5 tabular-nums">
              {shown.map((l) => {
                const v = valueOn(l.data, hover);
                return (
                  <li key={l.key} className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-3 shrink-0" style={{ background: l.color }} />
                    <span className="truncate text-fg-soft">{l.label}</span>
                    <span className="ml-auto text-fg">{v == null ? "—" : v.toFixed(0)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
