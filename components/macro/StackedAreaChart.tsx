"use client";

// Stacked monthly areas (central bank balance sheets, broad money) with a
// legend that switches layers on and off and a crosshair that lists each
// layer and the total at the hovered month.

import { useMemo, useRef, useState } from "react";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { areaPath, scaleLinear, stepAxis } from "@/lib/chart-helpers";
import { periodLabel } from "@/lib/macro-series";
import type { StackModel } from "@/lib/macro-views";
import { formatValue, toTime } from "./MacroLineChart";

/** Width to draw at before the container is measured (server render). */
const FALLBACK_WIDTH = 720;
/** Room per year label on the time axis. */
const YEAR_SLOT = 44;
const PAD = { l: 44, r: 14, t: 12, b: 26 };
const GRID = "#e5e1d6";
const INK = "#5a6478";

export function StackedAreaChart({ model, height: baseHeight = 260 }: { model: StackModel; height?: number }) {
  const svgRef = useRef<SVGSVGElement>(null);
  // Draw at the container's real pixel width, so text is 10px on a phone as on a desktop.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const WIDTH = measured || FALLBACK_WIDTH;
  // Wider than designed, it keeps its proportions; narrower, it keeps its height so the layers have room.
  const height = WIDTH > FALLBACK_WIDTH ? Math.round((baseHeight * WIDTH) / FALLBACK_WIDTH) : baseHeight;
  const [hover, setHover] = useState<number | null>(null);
  const vis = useHiddenSet();
  const { hidden } = vis;
  const keys = model.layers.map((l) => l.key);

  const m = useMemo(() => {
    const months = [...new Set(model.layers.flatMap((l) => l.points.map(([d]) => d)))].sort();
    const shown = model.layers.filter((l) => !hidden.has(l.key));
    const maps = shown.map((l) => new Map(l.points));
    const stacks = months.map((d) => {
      let base = 0;
      return maps.map((mp) => {
        const v = mp.get(d) ?? 0;
        const band = { base, top: base + v, v };
        base += v;
        return band;
      });
    });
    const tops = stacks.map((s) => (s.length ? s[s.length - 1].top : 0));
    const axis = stepAxis(0, Math.max(1e-6, ...tops), 5);
    const x = scaleLinear({ domain: [toTime(months[0] ?? "2000-01"), toTime(months[months.length - 1] ?? "2001-01")], range: [PAD.l, WIDTH - PAD.r] });
    const y = scaleLinear({ domain: [axis.lo, axis.hi], range: [height - PAD.b, PAD.t] });
    const areas = shown.map((l, i) => {
      const top = months.map((d, k) => ({ x: x(toTime(d)), y: y(stacks[k][i].top) }));
      const bottom = months.map((d, k) => ({ x: x(toTime(d)), y: y(stacks[k][i].base) }));
      return { ...l, d: areaPath(top, bottom) };
    });
    const y0 = Number(months[0]?.slice(0, 4) ?? 2000);
    const y1 = Number(months[months.length - 1]?.slice(0, 4) ?? 2001);
    const slots = Math.max(2, Math.min(9, Math.floor((WIDTH - PAD.r - PAD.l) / YEAR_SLOT)));
    const every = Math.max(1, Math.ceil((y1 - y0 + 1) / slots));
    const years: number[] = [];
    for (let yr = y0; yr <= y1; yr++) if (Date.UTC(yr, 0, 1) >= toTime(months[0] ?? "") && !((yr - y0) % every)) years.push(yr);
    return { months, shown, stacks, tops, axis, x, y, areas, years };
  }, [model, hidden, height, WIDTH]);

  const hoverMonth = hover == null ? null : m.months[hover];
  const latest = model.layers.map((l) => l.points[l.points.length - 1]?.[1]);

  return (
    <div ref={boxRef}>
      <div className="flex flex-wrap items-center gap-1.5">
        {model.layers.map((l, i) => (
          <LegendChip
            key={l.key}
            on={vis.isOn(l.key)}
            onToggle={() => vis.toggle(l.key)}
            onOnly={() => vis.only(l.key, keys)}
            color={l.color}
            label={l.label}
            detail={latest[i] != null ? formatValue(latest[i]!, model) : undefined}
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
        <LegendHint />
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="mt-2 w-full touch-pan-y"
        role="img"
        aria-label={model.label}
        onPointerMove={(event) => {
          const svg = svgRef.current;
          const ctm = svg?.getScreenCTM();
          if (!svg || !ctm || !m.months.length) return;
          const pt = svg.createSVGPoint();
          pt.x = event.clientX;
          pt.y = event.clientY;
          const loc = pt.matrixTransform(ctm.inverse());
          const t0 = toTime(m.months[0]);
          const t1 = toTime(m.months[m.months.length - 1]);
          const frac = Math.max(0, Math.min(1, (loc.x - PAD.l) / (WIDTH - PAD.r - PAD.l)));
          const t = t0 + frac * (t1 - t0);
          let best = 0;
          let dist = Infinity;
          m.months.forEach((d, i) => {
            const dd = Math.abs(toTime(d) - t);
            if (dd < dist) {
              dist = dd;
              best = i;
            }
          });
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {m.axis.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={WIDTH - PAD.r} y1={m.y(v)} y2={m.y(v)} stroke={GRID} strokeWidth="1" />
            <text x={PAD.l - 6} y={m.y(v) + 3} textAnchor="end" fill={INK} fontSize="10" className="tabular-nums">
              {formatValue(v, model, m.axis.digits)}
            </text>
          </g>
        ))}
        {m.areas.map((a) => (
          <path key={a.key} d={a.d} fill={a.color} fillOpacity="0.88" stroke="#ffffff" strokeWidth="1.25" strokeLinejoin="round" />
        ))}
        {m.years.map((yr) => (
          <text key={yr} x={m.x(Date.UTC(yr, 0, 1))} y={height - 8} textAnchor="middle" fill={INK} fontSize="10">
            {yr}
          </text>
        ))}
        {hoverMonth ? (
          <line
            x1={m.x(toTime(hoverMonth))}
            x2={m.x(toTime(hoverMonth))}
            y1={PAD.t}
            y2={height - PAD.b}
            stroke="#0a1628"
            strokeOpacity="0.5"
            strokeDasharray="2 2"
            pointerEvents="none"
          />
        ) : null}
        {!m.shown.length ? (
          <text x={WIDTH / 2} y={height / 2} textAnchor="middle" className="fill-muted text-[12px]">
            Nothing selected. Turn on a key above.
          </text>
        ) : null}
      </svg>
      <p className="mt-1 min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft">
        {hoverMonth && hover != null ? (
          <>
            <span className="text-muted">{periodLabel(hoverMonth)}</span>
            <span className="mx-1.5 text-rule-strong">·</span>
            <span className="text-muted">Total </span>
            <span className="font-medium text-fg">{formatValue(m.tops[hover], model)}</span>
            {[...m.shown]
              .map((l, i) => ({ l, v: m.stacks[hover][i].v }))
              .reverse()
              .map(({ l, v }) => (
                <span key={l.key}>
                  <span className="mx-1.5 text-rule-strong">·</span>
                  <span className="text-muted">{l.label} </span>
                  {formatValue(v, model)}
                </span>
              ))}
          </>
        ) : (
          <span className="text-muted">Hover or tap the chart for each layer that month.</span>
        )}
      </p>
    </div>
  );
}
