"use client";

// Growth against inflation, month by month: a connected scatter over four
// quadrants, each described only by which side of trend the two indexes sit
// on. The site's one set of regime names belongs to the Signals engine
// (lib/regime/labels.ts); this chart does not name regimes. One trail per
// source. Older months fade; hovering a dot reads that month.

import { Fragment, useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
import { periodLabel } from "@/lib/macro-series";
import { QUADRANTS, quadrantOf, type RegimePoint, type Side } from "@/lib/macro-regime";

/** Width to draw at before the container is measured (server render), and the widest it draws. */
const FALLBACK_W = 560;
const MAX_W = 640;
const PAD = { l: 52, r: 22, t: 16, b: 40 };
const GRID = "#e5e1d6";
const INK = "#5a6478";
const AXIS = "#0a1628";

export type RegimeTrail = { key: string; label: string; color: string; points: RegimePoint[] };

const sig = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}σ`;

export function RegimeChart({
  trails,
  growthColor,
  inflationColor,
  xLabel = "Growth index →",
  yLabel = "Inflation index →",
}: {
  trails: RegimeTrail[];
  growthColor: string;
  inflationColor: string;
  xLabel?: string;
  yLabel?: string;
}) {
  const [hover, setHover] = useState<{ t: number; i: number } | null>(null);
  // Draw at the container's real pixel width, so text is 10px on a phone as on a desktop.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const W = Math.min(MAX_W, measured || FALLBACK_W);
  const H = Math.round(W * 0.75);
  const shownTrails = trails.filter((t) => t.points.length >= 2);
  if (!shownTrails.length) return <p className="text-sm text-muted">Not enough overlapping months.</p>;
  const many = shownTrails.length > 1;
  const all = shownTrails.flatMap((t) => t.points);

  // Each axis spans every trail and zero, with room on both sides of zero so all four quadrants show.
  const axisFor = (values: number[]) => {
    const lo = Math.min(0, ...values);
    const hi = Math.max(0, ...values);
    const pad = Math.max(0.2, (hi - lo) * 0.15);
    return stepAxis(Math.min(lo - pad, -0.4), Math.max(hi + pad, 0.4), 5);
  };
  const ax = axisFor(all.map((p) => p.growth));
  const ay = axisFor(all.map((p) => p.inflation));
  const x = scaleLinear({ domain: [ax.lo, ax.hi], range: [PAD.l, W - PAD.r] });
  const y = scaleLinear({ domain: [ay.lo, ay.hi], range: [H - PAD.b, PAD.t] });
  const tick = (v: number, digits: number) => (v === 0 ? "0" : `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(digits)}σ`);
  const opacity = (i: number, n: number) => 0.18 + (0.82 * i) / Math.max(1, n - 1);
  // Corner labels in neutral words, two lines each: which side of trend growth and inflation sit on.
  const corner = (growth: Side, inflation: Side) => {
    const right = growth === "above";
    const top = inflation === "above";
    const tx = right ? W - PAD.r - 6 : PAD.l + 6;
    const ty = top ? PAD.t + 13 : H - PAD.b - 21;
    return (
      <text
        key={`${growth}-${inflation}`}
        x={tx}
        y={ty}
        textAnchor={right ? "end" : "start"}
        fill={INK}
        fontSize="10"
        fontWeight="600"
        stroke="#ffffff"
        strokeWidth="3"
        strokeLinejoin="round"
        paintOrder="stroke"
        pointerEvents="none"
      >
        <tspan x={tx}>Growth {growth} trend</tspan>
        <tspan x={tx} dy="13">
          inflation {inflation} trend
        </tspan>
      </text>
    );
  };
  const describe = (t: RegimeTrail, p: RegimePoint) =>
    `${many ? `${t.label}, ` : ""}${periodLabel(p.date)}: growth ${sig(p.growth)}, inflation ${sig(p.inflation)}, ${quadrantOf(p.growth, p.inflation).label}`;
  const aria = shownTrails.map((t) => describe(t, t.points[t.points.length - 1])).join("; ");

  // Point labels: each trail's latest month, plus the first month when there is one trail. With two trails the
  // second trail's label goes below its dot, so labels for nearby dots do not stack.
  const labels = shownTrails.flatMap((t, ti) => {
    const last = t.points.length - 1;
    const picks = many ? [last] : [0, last];
    return picks.map((i) => {
      const p = t.points[i];
      const latest = i === last;
      const px = x(p.growth);
      const py = y(p.inflation);
      const right = latest ? px < W - PAD.r - 90 : px < PAD.l + 70;
      const wantAbove = many ? ti === 0 : latest;
      const above = wantAbove ? py > PAD.t + 24 : py > H - PAD.b - 20;
      const text = many ? `${t.label} · ${periodLabel(p.date)}` : periodLabel(p.date);
      return { key: `${t.key}-${i}`, x: px + (right ? 10 : -10), y: py + (above ? -9 : 16), anchor: (right ? "start" : "end") as "start" | "end", text, bold: latest, color: many ? t.color : AXIS };
    });
  });

  const shown = hover ? { t: shownTrails[hover.t], p: shownTrails[hover.t].points[hover.i] } : null;

  return (
    <div ref={boxRef}>
      {many ? (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
          {shownTrails.map((t) => (
            <li key={t.key} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
              {t.label}
            </li>
          ))}
        </ul>
      ) : null}
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[640px]" role="img" aria-label={`Growth against inflation, the last ${shownTrails[0].points.length} months. ${aria}.`} onPointerLeave={() => setHover(null)}>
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
        <line x1={x(0)} x2={x(0)} y1={PAD.t} y2={H - PAD.b} stroke={AXIS} strokeOpacity="0.45" strokeDasharray="3 3" />
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke={AXIS} strokeOpacity="0.45" strokeDasharray="3 3" />
        {QUADRANTS.map(([g, i]) => corner(g, i))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" fill={AXIS} fontSize="11" fontWeight="600">
          <tspan fill={growthColor} aria-hidden="true">■ </tspan>
          {xLabel}
        </text>
        <text x={10} y={(PAD.t + H - PAD.b) / 2} textAnchor="middle" fill={AXIS} fontSize="11" fontWeight="600" transform={`rotate(-90 10 ${(PAD.t + H - PAD.b) / 2})`}>
          <tspan fill={inflationColor} aria-hidden="true">■ </tspan>
          {yLabel}
        </text>
        {shownTrails.map((t, ti) => (
          <g key={t.key}>
            {t.points.slice(1).map((p, i) => (
              <line
                key={`seg-${p.date}`}
                x1={x(t.points[i].growth)}
                y1={y(t.points[i].inflation)}
                x2={x(p.growth)}
                y2={y(p.inflation)}
                stroke={t.color}
                strokeOpacity={opacity(i + 1, t.points.length) * 0.7}
                strokeWidth="1.5"
              />
            ))}
            {t.points.map((p, i) => {
              const isLast = i === t.points.length - 1;
              const active = hover?.t === ti && hover.i === i;
              return (
                <g key={p.date}>
                  <circle cx={x(p.growth)} cy={y(p.inflation)} r={isLast || active ? 6 : 4} fill={t.color} fillOpacity={active ? 1 : opacity(i, t.points.length)} stroke="#fff" strokeWidth="2" />
                  <circle
                    cx={x(p.growth)}
                    cy={y(p.inflation)}
                    r="10"
                    fill="transparent"
                    onPointerEnter={() => setHover({ t: ti, i })}
                    onFocus={() => setHover({ t: ti, i })}
                    onBlur={() => setHover(null)}
                    tabIndex={0}
                    role="img"
                    aria-label={describe(t, p)}
                  />
                </g>
              );
            })}
          </g>
        ))}
        {labels.map((l) => (
          <text
            key={l.key}
            x={l.x}
            y={l.y}
            textAnchor={l.anchor}
            fill={l.color}
            fontSize="10"
            fontWeight={l.bold ? 600 : 400}
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinejoin="round"
            paintOrder="stroke"
            pointerEvents="none"
          >
            {l.text}
          </text>
        ))}
      </svg>
      <div className="mt-1 min-h-[1.25rem] space-y-0.5 text-[11px] tabular-nums text-fg-soft">
        {(shown ? [shown] : shownTrails.map((t) => ({ t, p: t.points[t.points.length - 1] }))).map(({ t, p }) => {
          const quadrant = quadrantOf(p.growth, p.inflation);
          return (
            <p key={t.key}>
              {many ? <span className="font-medium text-fg">{t.label} </span> : null}
              <span className="text-muted">{periodLabel(p.date)}</span>
              <span className="mx-1.5 text-rule-strong">·</span>
              <span className="text-muted">Growth </span>
              <span className="font-medium text-fg">{sig(p.growth)}</span>
              <span className="mx-1.5 text-rule-strong">·</span>
              <span className="text-muted">Inflation </span>
              <span className="font-medium text-fg">{sig(p.inflation)}</span>
              <span className="mx-1.5 text-rule-strong">·</span>
              <span className="text-muted">{quadrant.label}</span>
            </p>
          );
        })}
      </div>
      <details className="mt-2 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Month</th>
                {shownTrails.map((t) => (
                  <Fragment key={t.key}>
                    <th className="px-2 py-1 text-right font-medium">{many ? `${t.label}: growth` : "Growth"}</th>
                    <th className="px-2 py-1 text-right font-medium">{many ? `${t.label}: inflation` : "Inflation"}</th>
                    <th className="px-2 py-1 font-medium">{many ? `${t.label}: quadrant` : "Quadrant"}</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...new Set(all.map((p) => p.date))]
                .sort()
                .reverse()
                .map((date) => (
                  <tr key={date} className="border-b border-rule last:border-0">
                    <td className="px-2 py-1 text-fg-soft">{periodLabel(date)}</td>
                    {shownTrails.map((t) => {
                      const p = t.points.find((q) => q.date === date);
                      return (
                        <Fragment key={t.key}>
                          <td className="px-2 py-1 text-right text-fg-soft">{p ? sig(p.growth) : "—"}</td>
                          <td className="px-2 py-1 text-right text-fg-soft">{p ? sig(p.inflation) : "—"}</td>
                          <td className="px-2 py-1 text-fg-soft">{p ? quadrantOf(p.growth, p.inflation).label : "—"}</td>
                        </Fragment>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
