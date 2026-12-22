"use client";

// The two maps behind a regime name (spec 3.1, 3.2, 7.2): growth level ×
// growth momentum (the phase) and inflation level × inflation momentum (hot or
// cool, rising or falling), each with today's 50% and 80% probability regions
// and the last 24 months as a trail. The regions are drawn from the stored
// measurement covariance (regime.measurementCov): where this month's reading
// is likely to sit three months from now, after revisions. Hover, focus or tap
// a month for its readings and the regime it was in at the time. One dot per
// panel is in the tab order; the arrow keys move between months.

import { useRef, useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
import { fmtMonth, signed } from "@/lib/regime/labels";

const PAD = { l: 40, r: 12, t: 12, b: 40 };
const MAX_W = 520;
/** Squared Mahalanobis radius holding 50% and 80% of a 2-D normal: −2 ln(1 − q). */
const R2_50 = -2 * Math.log(0.5);
const R2_80 = -2 * Math.log(0.2);

export type MapQuadrant = { x: 1 | -1; y: 1 | -1; label: string; wash?: string };
export type MapPoint = { month: string; x: number; y: number; then: string };
export type MapPanel = {
  key: string;
  title: string;
  xLabel: string;
  yLabel: string;
  quadrants: MapQuadrant[];
  trail: MapPoint[];
  /** The 2×2 block of the measurement covariance for (x, y): [var x, cov xy, var y], z units. */
  cov: [number, number, number];
};

/** Points on the ellipse {v : (v − μ)ᵀ Σ⁻¹ (v − μ) = r2}, via the Cholesky factor of Σ. */
function ellipse(mx: number, my: number, [a, b, c]: [number, number, number], r2: number): [number, number][] {
  const l11 = Math.sqrt(Math.max(a, 1e-9));
  const l21 = b / l11;
  const l22 = Math.sqrt(Math.max(c - l21 * l21, 1e-9));
  const r = Math.sqrt(r2);
  const pts: [number, number][] = [];
  for (let k = 0; k <= 72; k++) {
    const t = (k / 72) * Math.PI * 2;
    const u = r * Math.cos(t);
    const v = r * Math.sin(t);
    pts.push([mx + l11 * u, my + l21 * u + l22 * v]);
  }
  return pts;
}

function Panel({ panel, span }: { panel: MapPanel; span?: string }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const W = Math.min(MAX_W, measured || 420);
  const H = Math.round(W * 0.86);
  const { trail } = panel;
  const last = trail[trail.length - 1];
  if (!last) return <p className="text-[12px] text-muted">No readings yet.</p>;
  const e80 = ellipse(last.x, last.y, panel.cov, R2_80);
  const e50 = ellipse(last.x, last.y, panel.cov, R2_50);
  const xs = [...trail.map((p) => p.x), ...e80.map((p) => p[0])];
  const ys = [...trail.map((p) => p.y), ...e80.map((p) => p[1])];
  const axisFor = (vals: number[]) => {
    const lo = Math.min(-1, ...vals);
    const hi = Math.max(1, ...vals);
    const pad = (hi - lo) * 0.08;
    return stepAxis(Math.max(-3.2, lo - pad), Math.min(3.2, hi + pad), 5);
  };
  const ax = axisFor(xs);
  const ay = axisFor(ys);
  const x = scaleLinear({ domain: [ax.lo, ax.hi], range: [PAD.l, W - PAD.r] });
  const y = scaleLinear({ domain: [ay.lo, ay.hi], range: [H - PAD.b, PAD.t] });
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)} ${y(b).toFixed(1)}`).join(" ") + "Z";
  const tick = (v: number) => (v === 0 ? "0" : signed(v, ax.digits));
  const tickY = (v: number) => (v === 0 ? "0" : signed(v, ay.digits));
  const opacity = (i: number) => 0.25 + (0.75 * i) / Math.max(1, trail.length - 1);
  const shown = hover != null ? trail[hover] : last;
  const first = trail[0];
  const rove = focusIdx ?? trail.length - 1;
  const onKey = (e: React.KeyboardEvent<SVGCircleElement>, i: number) => {
    const j =
      e.key === "ArrowLeft" || e.key === "ArrowDown" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? trail.length - 1 : null;
    if (j == null) return;
    e.preventDefault();
    const k = Math.max(0, Math.min(trail.length - 1, j));
    setFocusIdx(k);
    dots.current[k]?.focus();
  };

  // Month labels on the first and last dots: the last above its dot; the first takes the first free corner, or is dropped.
  const LW = 48;
  const LH = 11;
  const labelBox = (px: number, py: number, right: boolean, above: boolean) => {
    const x0 = right ? px + 9 : px - 9 - LW;
    const yb = above ? py - 8 : py + 14;
    return { x0, x1: x0 + LW, y0: yb - LH + 2, y1: yb + 2, tx: right ? px + 9 : px - 9, ty: yb, anchor: right ? "start" : "end" };
  };
  const lastPx = x(last.x);
  const lastPy = y(last.y);
  const lastLab = labelBox(lastPx, lastPy, lastPx < W - PAD.r - 70, true);
  const overlaps = (a: { x0: number; x1: number; y0: number; y1: number }, b: { x0: number; x1: number; y0: number; y1: number }) =>
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  const firstPx = x(first.x);
  const firstPy = y(first.y);
  const firstLab =
    trail.length > 1
      ? ([
          [firstPx < W - PAD.r - 70, false],
          [!(firstPx < W - PAD.r - 70), false],
          [firstPx < W - PAD.r - 70, true],
          [!(firstPx < W - PAD.r - 70), true],
        ] as [boolean, boolean][])
          .map(([r, a]) => labelBox(firstPx, firstPy, r, a))
          .find((b) => !overlaps(b, lastLab) && b.x0 >= PAD.l && b.x1 <= W - PAD.r && b.y0 >= PAD.t && b.y1 <= H - PAD.b) ?? null
      : null;

  return (
    <div ref={boxRef}>
      <p className="text-[12px] font-semibold text-fg">{panel.title}</p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 w-full"
        style={{ maxWidth: MAX_W }}
        role="img"
        aria-label={`${panel.title}: ${span ? `${span}, ${trail.length} with data` : `the last ${trail.length} months`}. ${fmtMonth(last.month)}: ${panel.xLabel} ${signed(last.x, 2)}, ${panel.yLabel} ${signed(last.y, 2)}.`}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
      >
        {panel.quadrants.map((q) => {
          const x0 = q.x > 0 ? x(0) : PAD.l;
          const x1 = q.x > 0 ? W - PAD.r : x(0);
          const y0 = q.y > 0 ? PAD.t : y(0);
          const y1 = q.y > 0 ? y(0) : H - PAD.b;
          return q.wash ? <rect key={q.label} x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={q.wash} fillOpacity="0.09" /> : null;
        })}
        {ax.ticks.map((v) => (
          <g key={`x${v}`}>
            <line x1={x(v)} x2={x(v)} y1={PAD.t} y2={H - PAD.b} stroke="var(--border)" strokeWidth="1" />
            <text x={x(v)} y={H - PAD.b + 13} textAnchor="middle" fill="var(--muted)" fontSize="10" className="tabular-nums">
              {tick(v)}
            </text>
          </g>
        ))}
        {ay.ticks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth="1" />
            <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fill="var(--muted)" fontSize="10" className="tabular-nums">
              {tickY(v)}
            </text>
          </g>
        ))}
        <line x1={x(0)} x2={x(0)} y1={PAD.t} y2={H - PAD.b} stroke="var(--fg)" strokeOpacity="0.55" strokeWidth="1" />
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--fg)" strokeOpacity="0.55" strokeWidth="1" />
        {panel.quadrants.map((q) => (
          <text
            key={`l-${q.label}`}
            x={q.x > 0 ? W - PAD.r - 5 : PAD.l + 5}
            y={q.y > 0 ? PAD.t + 13 : H - PAD.b - 6}
            textAnchor={q.x > 0 ? "end" : "start"}
            fill="var(--fg-soft)"
            fontSize="11"
            fontWeight="600"
          >
            {q.label}
          </text>
        ))}
        {/* today's probability regions */}
        <path d={path(e80)} fill="var(--fg)" fillOpacity="0.07" stroke="var(--fg)" strokeOpacity="0.35" strokeWidth="1" />
        <path d={path(e50)} fill="var(--fg)" fillOpacity="0.12" stroke="var(--fg)" strokeOpacity="0.55" strokeWidth="1" />
        {/* trail */}
        {trail.slice(1).map((p, i) => (
          <line
            key={`s-${p.month}`}
            x1={x(trail[i].x)}
            y1={y(trail[i].y)}
            x2={x(p.x)}
            y2={y(p.y)}
            stroke="var(--fg-soft)"
            strokeOpacity={opacity(i + 1) * 0.8}
            strokeWidth="1.5"
          />
        ))}
        {trail.map((p, i) => {
          const isLast = i === trail.length - 1;
          const active = hover === i;
          return (
            <g key={p.month}>
              <circle
                cx={x(p.x)}
                cy={y(p.y)}
                r={isLast || active ? 5 : 3.5}
                fill="var(--fg)"
                fillOpacity={active || isLast ? 1 : opacity(i)}
                stroke="var(--bg-elevated)"
                strokeWidth="2"
              />
              <circle
                ref={(el) => {
                  dots.current[i] = el;
                }}
                cx={x(p.x)}
                cy={y(p.y)}
                r="11"
                fill="transparent"
                tabIndex={i === rove ? 0 : -1}
                role="img"
                aria-label={`${fmtMonth(p.month)}: ${panel.xLabel} ${signed(p.x, 2)}, ${panel.yLabel} ${signed(p.y, 2)}; ${p.then}. Arrow keys move between months.`}
                onPointerEnter={() => setHover(i)}
                onClick={() => setHover(i)}
                onFocus={() => {
                  setHover(i);
                  setFocusIdx(i);
                }}
                onBlur={() => setHover(null)}
                onKeyDown={(e) => onKey(e, i)}
                className="cursor-pointer outline-none focus-visible:stroke-fg focus-visible:[stroke-width:2]"
              />
            </g>
          );
        })}
        {([
          [first, firstLab],
          [last, lastLab],
        ] as const).map(([p, lab], k) => {
          if (!lab) return null;
          return (
            <text
              key={`lab-${k}`}
              x={lab.tx}
              y={lab.ty}
              textAnchor={lab.anchor as "start" | "end"}
              fill="var(--fg)"
              fontSize="10"
              fontWeight={k ? 600 : 400}
              stroke="var(--bg-elevated)"
              strokeWidth="3"
              strokeLinejoin="round"
              paintOrder="stroke"
              pointerEvents="none"
            >
              {fmtMonth(p.month)}
            </text>
          );
        })}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 8} textAnchor="middle" fill="var(--fg-soft)" fontSize="11" fontWeight="600">
          {panel.xLabel} →
        </text>
        <text
          x={11}
          y={(PAD.t + H - PAD.b) / 2}
          textAnchor="middle"
          fill="var(--fg-soft)"
          fontSize="11"
          fontWeight="600"
          transform={`rotate(-90 11 ${(PAD.t + H - PAD.b) / 2})`}
        >
          {panel.yLabel} →
        </text>
      </svg>
      <p className="mt-1 min-h-[2.5rem] text-[11px] leading-relaxed text-fg-soft" aria-live="polite">
        <span className="font-medium text-fg">{fmtMonth(shown.month)}</span>{" "}
        <span className="mx-1 text-rule-strong">·</span>{" "}
        <span className="text-muted">{panel.xLabel} </span>
        <span className="whitespace-nowrap font-medium tabular-nums text-fg">z {signed(shown.x, 2)}</span>{" "}
        <span className="mx-1 text-rule-strong">·</span>{" "}
        <span className="text-muted">{panel.yLabel} </span>
        <span className="whitespace-nowrap font-medium tabular-nums text-fg">z {signed(shown.y, 2)}</span>
        <span className="block text-muted">{shown.then}</span>
      </p>
    </div>
  );
}

export function StateMap({ panels, span }: { panels: MapPanel[]; span?: string }) {
  return (
    <div>
      <div className="grid gap-6 md:grid-cols-2">
        {panels.map((p) => (
          <Panel key={p.key} panel={p} span={span} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-3.5 rounded-[2px] border" style={{ background: "rgba(10,22,40,0.18)", borderColor: "rgba(10,22,40,0.55)" }} />
          50% region
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-3.5 rounded-[2px] border" style={{ background: "rgba(10,22,40,0.07)", borderColor: "rgba(10,22,40,0.35)" }} />
          80% region: where this month&apos;s reading is likely to sit three months from now, after revisions
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-fg" />
          one dot per month, fading with age
        </li>
      </ul>
      <details className="mt-3 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table: {span ?? `the last ${panels[0]?.trail.length ?? 0} months`}</summary>
        <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Month</th>
                {panels.flatMap((p) => [
                  <th key={`${p.key}-x`} className="px-2 py-1 text-right font-medium">
                    {p.xLabel}
                  </th>,
                  <th key={`${p.key}-y`} className="px-2 py-1 text-right font-medium">
                    {p.yLabel}
                  </th>,
                ])}
                <th className="px-2 py-1 font-medium">Regime then</th>
              </tr>
            </thead>
            <tbody>
              {[...(panels[0]?.trail ?? [])].reverse().map((pt) => (
                <tr key={pt.month} className="border-b border-rule last:border-0">
                  <td className="px-2 py-1 text-fg-soft">{fmtMonth(pt.month)}</td>
                  {panels.flatMap((p) => {
                    const q = p.trail.find((t) => t.month === pt.month);
                    return [
                      <td key={`${p.key}-x`} className="px-2 py-1 text-right text-fg-soft">
                        {q ? signed(q.x, 2) : "—"}
                      </td>,
                      <td key={`${p.key}-y`} className="px-2 py-1 text-right text-fg-soft">
                        {q ? signed(q.y, 2) : "—"}
                      </td>,
                    ];
                  })}
                  <td className="px-2 py-1 text-fg-soft">{pt.then}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
