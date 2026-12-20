"use client";

// Growth index against inflation index, month by month: a connected scatter
// over four quadrants (overheating, goldilocks, stagflation risk, slowdown).
// Older months fade; hovering a dot reads that month.

import { useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
import { periodLabel } from "@/lib/macro-series";
import { REGIMES, regimeOf, type RegimePoint } from "@/lib/macro-regime";

/** Width to draw at before the container is measured (server render), and the widest it draws. */
const FALLBACK_W = 560;
const MAX_W = 640;
const PAD = { l: 46, r: 22, t: 16, b: 40 };
const GRID = "#e5e1d6";
const INK = "#5a6478";
const DOT = "#0a1628";

const sig = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}σ`;

export function RegimeChart({ trail, growthColor, inflationColor }: { trail: RegimePoint[]; growthColor: string; inflationColor: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the container's real pixel width, so text is 10px on a phone as on a desktop.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const W = Math.min(MAX_W, measured || FALLBACK_W);
  const H = Math.round(W * 0.75);
  if (trail.length < 2) return <p className="text-sm text-muted">Not enough overlapping months.</p>;

  // Each axis spans the trail and zero, with room on both sides of zero so all four quadrants show.
  const axisFor = (values: number[]) => {
    const lo = Math.min(0, ...values);
    const hi = Math.max(0, ...values);
    const pad = Math.max(0.2, (hi - lo) * 0.15);
    return stepAxis(Math.min(lo - pad, -0.4), Math.max(hi + pad, 0.4), 5);
  };
  const ax = axisFor(trail.map((p) => p.growth));
  const ay = axisFor(trail.map((p) => p.inflation));
  const x = scaleLinear({ domain: [ax.lo, ax.hi], range: [PAD.l, W - PAD.r] });
  const y = scaleLinear({ domain: [ay.lo, ay.hi], range: [H - PAD.b, PAD.t] });
  const tick = (v: number, digits: number) => (v === 0 ? "0" : `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(digits)}σ`);
  const last = trail[trail.length - 1];
  const shown = hover == null ? last : trail[hover];
  const regime = regimeOf(shown.growth, shown.inflation);
  const opacity = (i: number) => 0.18 + (0.82 * i) / (trail.length - 1);
  const corner = (key: keyof typeof REGIMES, right: boolean, top: boolean) => (
    <text
      x={right ? W - PAD.r - 6 : PAD.l + 6}
      y={top ? PAD.t + 14 : H - PAD.b - 8}
      textAnchor={right ? "end" : "start"}
      fill={INK}
      fontSize="11"
      fontWeight="600"
    >
      {REGIMES[key].label}
    </text>
  );

  return (
    <div ref={boxRef}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[640px]" role="img" aria-label={`Growth index against inflation index, the last ${trail.length} months, ending ${periodLabel(last.date)}: growth ${sig(last.growth)}, inflation ${sig(last.inflation)}, ${regimeOf(last.growth, last.inflation).label}.`} onPointerLeave={() => setHover(null)}>
        {ax.ticks.map((v) => (
          <g key={`x${v}`}>
            <line x1={x(v)} x2={x(v)} y1={PAD.t} y2={H - PAD.b} stroke={GRID} />
            <text x={x(v)} y={H - PAD.b + 14} textAnchor="middle" fill={INK} fontSize="10" className="tabular-nums">
              {tick(v, ax.digits)}
            </text>
          </g>
        ))}
        {ay.ticks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke={GRID} />
            <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fill={INK} fontSize="10" className="tabular-nums">
              {tick(v, ay.digits)}
            </text>
          </g>
        ))}
        <line x1={x(0)} x2={x(0)} y1={PAD.t} y2={H - PAD.b} stroke={DOT} strokeOpacity="0.45" strokeDasharray="3 3" />
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke={DOT} strokeOpacity="0.45" strokeDasharray="3 3" />
        {corner("stagflation", false, true)}
        {corner("overheating", true, true)}
        {corner("slowdown", false, false)}
        {corner("goldilocks", true, false)}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" fill={growthColor} fontSize="11" fontWeight="600">
          Growth index →
        </text>
        <text x={12} y={(PAD.t + H - PAD.b) / 2} textAnchor="middle" fill={inflationColor} fontSize="11" fontWeight="600" transform={`rotate(-90 12 ${(PAD.t + H - PAD.b) / 2})`}>
          Inflation index →
        </text>
        {trail.slice(1).map((p, i) => (
          <line
            key={`seg-${p.date}`}
            x1={x(trail[i].growth)}
            y1={y(trail[i].inflation)}
            x2={x(p.growth)}
            y2={y(p.inflation)}
            stroke={DOT}
            strokeOpacity={opacity(i + 1) * 0.7}
            strokeWidth="1.5"
          />
        ))}
        {trail.map((p, i) => {
          const isLast = i === trail.length - 1;
          const active = hover === i;
          return (
            <g key={p.date}>
              <circle cx={x(p.growth)} cy={y(p.inflation)} r={isLast || active ? 6 : 4} fill={DOT} fillOpacity={active ? 1 : opacity(i)} stroke="#fff" strokeWidth="2" />
              <circle
                cx={x(p.growth)}
                cy={y(p.inflation)}
                r="10"
                fill="transparent"
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                role="img"
                aria-label={`${periodLabel(p.date)}: growth ${sig(p.growth)}, inflation ${sig(p.inflation)}, ${regimeOf(p.growth, p.inflation).label}`}
              />
            </g>
          );
        })}
        {[0, trail.length - 1].map((i) => {
          const p = trail[i];
          // The latest month is named above and to the right of its dot, the first below and to the left, so the two
          // rarely collide; each flips inward near the plot's edge.
          const latest = i === trail.length - 1;
          const right = latest ? x(p.growth) < W - PAD.r - 70 : x(p.growth) < PAD.l + 70;
          const above = latest ? y(p.inflation) > PAD.t + 24 : y(p.inflation) > H - PAD.b - 20;
          return (
            <text
              key={`label-${i}`}
              x={x(p.growth) + (right ? 10 : -10)}
              y={y(p.inflation) + (above ? -9 : 16)}
              textAnchor={right ? "start" : "end"}
              fill={DOT}
              fontSize="10"
              fontWeight={i ? 600 : 400}
              stroke="#ffffff"
              strokeWidth="3"
              strokeLinejoin="round"
              paintOrder="stroke"
              pointerEvents="none"
            >
              {periodLabel(p.date)}
            </text>
          );
        })}
      </svg>
      <p className="mt-1 min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft">
        <span className="text-muted">{periodLabel(shown.date)}</span>
        <span className="mx-1.5 text-rule-strong">·</span>
        <span className="text-muted">Growth </span>
        <span className="font-medium text-fg">{sig(shown.growth)}</span>
        <span className="mx-1.5 text-rule-strong">·</span>
        <span className="text-muted">Inflation </span>
        <span className="font-medium text-fg">{sig(shown.inflation)}</span>
        <span className="mx-1.5 text-rule-strong">·</span>
        <span className="font-medium text-fg">{regime.label}</span>
        <span className="text-muted">: {regime.blurb}</span>
      </p>
      <details className="mt-2 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Month</th>
                <th className="px-2 py-1 text-right font-medium">Growth</th>
                <th className="px-2 py-1 text-right font-medium">Inflation</th>
                <th className="px-2 py-1 font-medium">Quadrant</th>
              </tr>
            </thead>
            <tbody>
              {[...trail].reverse().map((p) => (
                <tr key={p.date} className="border-b border-rule last:border-0">
                  <td className="px-2 py-1 text-fg-soft">{periodLabel(p.date)}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{sig(p.growth)}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{sig(p.inflation)}</td>
                  <td className="px-2 py-1 text-fg-soft">{regimeOf(p.growth, p.inflation).label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
