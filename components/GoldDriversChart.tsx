"use client";

// Each year's change in gold split into what the real yield, the dollar,
// breakeven inflation and the long-run trend account for, and what they do not:
// stacked bars above and below zero, with gold's actual change as a triangle. Keys
// switch parts on and off; hover or tap a year to read it.

import { useMemo, useState } from "react";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
import type { YearSplit } from "@/lib/gold-drivers";

export type DriverPart = { key: string; label: string; color: string };

/** Width to draw at before the container is measured (server render). */
const FALLBACK_W = 720;
/** Narrowest it draws: below this the chart scrolls sideways rather than squeezing the years together. */
const MIN_W = 600;
const H = 300;
const PAD = { l: 40, r: 8, t: 12, b: 26 };
const ACTUAL = "actual";

function value(y: YearSplit, key: string): number {
  if (key === "trend") return y.trend;
  if (key === "other") return y.other;
  return y.parts[key as keyof YearSplit["parts"]];
}

function pct(v: number, digits = 1): string {
  const body = Math.abs(v).toFixed(digits);
  return `${v > 0 && Number(body) !== 0 ? "+" : v < 0 && Number(body) !== 0 ? "−" : ""}${body}`;
}

export function GoldDriversChart({ years, parts, actualColor }: { years: YearSplit[]; parts: DriverPart[]; actualColor: string }) {
  const vis = useHiddenSet();
  const { hidden } = vis;
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the container's real pixel width (or MIN_W, scrolling), so text is 10px at any width.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const W = Math.max(MIN_W, measured || FALLBACK_W);
  const keys = parts.map((p) => p.key);
  const actualOn = !hidden.has(ACTUAL);

  const model = useMemo(() => {
    const shown = parts.filter((p) => !hidden.has(p.key));
    const extents = years.flatMap((y) => {
      const vals = shown.map((p) => value(y, p.key));
      const pos = vals.filter((v) => v > 0).reduce((a, b) => a + b, 0);
      const neg = vals.filter((v) => v < 0).reduce((a, b) => a + b, 0);
      return hidden.has(ACTUAL) ? [pos, neg] : [pos, neg, y.actual];
    });
    const axis = stepAxis(Math.min(0, ...extents), Math.max(0, ...extents), 6);
    const y = scaleLinear({ domain: [axis.lo, axis.hi], range: [H - PAD.b, PAD.t] });
    const band = (W - PAD.l - PAD.r) / years.length;
    const bar = Math.min(26, band * 0.62);
    const bars = years.map((yr, i) => {
      const cx = PAD.l + band * (i + 0.5);
      let up = y(0);
      let down = y(0);
      const rects: { key: string; color: string; y: number; h: number }[] = [];
      for (const p of shown) {
        const v = value(yr, p.key);
        const h = Math.abs(y(0) - y(v));
        if (h < 0.5) continue;
        if (v > 0) {
          up -= h;
          rects.push({ key: p.key, color: p.color, y: up, h });
        } else {
          rects.push({ key: p.key, color: p.color, y: down, h });
          down += h;
        }
      }
      return { cx, rects };
    });
    return { axis, y, band, bar, bars };
  }, [years, parts, hidden, W]);

  const active = years[hover ?? years.length - 1];
  const label = (yr: YearSplit) => (yr.partial ? `${yr.year}*` : yr.year);
  const every = model.band < 26 ? 2 : 1;

  return (
    <div ref={boxRef}>
      <div className="flex flex-wrap items-center gap-1.5">
        {parts.map((p) => (
          <LegendChip key={p.key} on={vis.isOn(p.key)} onToggle={() => vis.toggle(p.key)} onOnly={() => vis.only(p.key, keys)} color={p.color} label={p.label} />
        ))}
        <LegendChip on={actualOn} onToggle={() => vis.toggle(ACTUAL)} color={actualColor} shape="triangle" label="Gold's change" />
        {hidden.size ? (
          <button type="button" onClick={() => vis.reset()} className="px-1 text-[11px] text-fg-soft underline decoration-dotted underline-offset-2 hover:text-fg">
            Show all
          </button>
        ) : null}
      </div>

      {/* Scrolls sideways on phones rather than shrinking the labels past reading. */}
      <div className="-mx-4 mt-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          style={{ minWidth: MIN_W }}
          role="img"
          aria-label="Gold's percent change each year, split into the parts the real yield, the dollar, breakeven inflation and the trend account for, and the part they do not"
          onPointerLeave={() => setHover(null)}
        >
          {model.axis.ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={model.y(t)}
                y2={model.y(t)}
                stroke={t === 0 ? "#5a6478" : "#e5e1d6"}
                strokeWidth={t === 0 ? 1 : 0.6}
              />
              <text x={PAD.l - 6} y={model.y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] tabular-nums">
                {`${t > 0 ? "+" : t < 0 ? "−" : ""}${Math.abs(t).toFixed(model.axis.digits)}%`}
              </text>
            </g>
          ))}
          {model.bars.map((b, i) => {
            const yr = years[i];
            const on = hover === i;
            return (
              <g key={yr.year}>
                {on ? <rect x={b.cx - model.band / 2} y={PAD.t} width={model.band} height={H - PAD.t - PAD.b} fill="#0a1628" opacity={0.05} /> : null}
                {b.rects.map((r) => (
                  <rect key={r.key} x={b.cx - model.bar / 2} y={r.y} width={model.bar} height={r.h} fill={r.color} className="stroke-surface" strokeWidth={1.5} />
                ))}
                {actualOn ? (
                  <polygon
                    points={`${b.cx},${model.y(yr.actual) - 6} ${b.cx - 5},${model.y(yr.actual) + 3.5} ${b.cx + 5},${model.y(yr.actual) + 3.5}`}
                    fill={actualColor}
                    className="stroke-surface"
                    strokeWidth={1.5}
                    strokeLinejoin="round"
                  />
                ) : null}
                {i % every === 0 || i === years.length - 1 ? (
                  <text x={b.cx} y={H - 8} textAnchor="middle" className="fill-muted text-[10px] tabular-nums">
                    {label(yr)}
                  </text>
                ) : null}
                {/* Hit target: the whole column, wider than the bar. */}
                <rect
                  x={b.cx - model.band / 2}
                  y={PAD.t}
                  width={model.band}
                  height={H - PAD.t - PAD.b}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onPointerDown={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-2 rounded-sm border border-rule bg-surface px-3 py-2 text-[11px] tabular-nums" aria-live="polite">
        <div className="font-semibold text-fg">
          {active.year}
          {active.partial ? ` (${monthName(active.from)} to ${monthName(active.to)})` : ""}: gold {pct(active.actual)}%
        </div>
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-fg-soft">
          {parts.map((p) => (
            <li key={p.key} className={hidden.has(p.key) ? "opacity-40" : undefined}>
              <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: p.color }} />
              {p.label} {pct(value(active, p.key))} pts
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-1">
        <LegendHint />
      </div>

      <details className="mt-3 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
        <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Year</th>
                <th className="px-2 py-1 text-right font-medium">Gold</th>
                {parts.map((p) => (
                  <th key={p.key} className="px-2 py-1 text-right font-medium">
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...years].reverse().map((yr) => (
                <tr key={yr.year} className="border-b border-rule last:border-0">
                  <td className="px-2 py-1">{label(yr)}</td>
                  <td className="px-2 py-1 text-right text-fg">{pct(yr.actual)}%</td>
                  {parts.map((p) => (
                    <td key={p.key} className="px-2 py-1 text-right">
                      {pct(value(yr, p.key))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthName(ym: string): string {
  return MONTHS[Number(ym.slice(5)) - 1] ?? ym;
}
