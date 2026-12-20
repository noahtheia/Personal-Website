"use client";

import { useMemo, useRef, useState } from "react";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { makeYTicks, niceBounds, scaleLinear } from "@/lib/chart-helpers";
import { formatDay, formatPp, type AnalyticsView } from "@/lib/inflation-stats";

type Panel = NonNullable<AnalyticsView["breakevens"]>;

/** Width to draw at before the container is measured (server render). */
const FALLBACK_WIDTH = 720;
/** Room per quarter label on the time axis. */
const LABEL_SLOT = 48;
const BASE_HEIGHT = 220;
const PAD = { l: 36, r: 12, t: 12, b: 28 };

export function BreakevenChart({ panel }: { panel: Panel }) {
  const svgRef = useRef<SVGSVGElement>(null);
  // Draw at the container's real pixel width, so text is 10px on a phone as on a desktop.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const WIDTH = measured || FALLBACK_WIDTH;
  // Wider than designed, it keeps its proportions; narrower, it keeps its height so the lines have room.
  const HEIGHT = WIDTH > FALLBACK_WIDTH ? Math.round((BASE_HEIGHT * WIDTH) / FALLBACK_WIDTH) : BASE_HEIGHT;
  const [hover, setHover] = useState<number | null>(null);
  const vis = useHiddenSet();
  const { hidden } = vis;
  const allIds = panel.stats.map((s) => s.id);

  const model = useMemo(() => {
    const shown = panel.stats.filter((s) => !hidden.has(s.id));
    const dates = [...new Set(panel.stats.flatMap((s) => s.chart.map((p) => p.date)))].sort();
    // The axis fits the lines that are switched on; with none on it keeps all three's range.
    const values = (shown.length ? shown : panel.stats).flatMap((s) => s.chart.map((p) => p.value));
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const bounds = niceBounds(lo, hi, { padFrac: 0.12 });
    const x = scaleLinear({
      domain: [Date.parse(dates[0] ?? "2024-01-01"), Date.parse(dates[dates.length - 1] ?? "2026-01-01")],
      range: [PAD.l, WIDTH - PAD.r],
    });
    const y = scaleLinear({
      domain: [bounds.lo, bounds.hi],
      range: [HEIGHT - PAD.b, PAD.t],
    });
    const ticks = makeYTicks(bounds.lo, bounds.hi, 4, y);
    const quarters = quarterLabels(dates, x);
    const every = Math.max(1, Math.ceil((quarters.length * LABEL_SLOT) / (WIDTH - PAD.l - PAD.r)));
    const xLabels = quarters.filter((_, i) => i % every === 0);
    const series = shown.map((stat) => ({
      ...stat,
      paths: linePaths(stat.chart, x, y),
    }));
    return { dates, x, y, ticks, xLabels, series };
  }, [panel, hidden, WIDTH, HEIGHT]);

  const hovered = hover == null ? null : model.dates[hover];

  return (
    <div ref={boxRef}>
      <div className="grid gap-3 sm:grid-cols-3">
        {panel.stats.map((stat) => (
          <div key={stat.id} className="rounded-sm border border-rule px-3 py-2.5">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: stat.color }} />
              {stat.name}
            </div>
            <div className="mt-1 font-display text-2xl font-semibold tabular-nums tracking-tight">
              {stat.latest.toFixed(2)}%
            </div>
            <p className="mt-1 text-[11px] tabular-nums text-muted">
              {stat.asOf}
              <span className="mx-1.5 text-rule-strong">·</span>
              1w {formatPp(stat.week)}
              <span className="mx-1.5 text-rule-strong">·</span>
              1m {formatPp(stat.month)}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        {panel.stats.map((stat) => (
          <LegendChip
            key={stat.id}
            on={vis.isOn(stat.id)}
            onToggle={() => vis.toggle(stat.id)}
            onOnly={() => vis.only(stat.id, allIds)}
            color={stat.color}
            shape="line"
            label={stat.name}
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
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="mt-2 w-full"
        role="img"
        aria-label="Daily US breakeven inflation over the last two years"
        onPointerMove={(event) => {
          const svg = svgRef.current;
          if (!svg || !model.dates.length) return;
          const point = svg.createSVGPoint();
          point.x = event.clientX;
          point.y = event.clientY;
          const ctm = svg.getScreenCTM();
          if (!ctm) return;
          const loc = point.matrixTransform(ctm.inverse());
          let best = 0;
          let bestDist = Infinity;
          model.dates.forEach((date, i) => {
            const dist = Math.abs(model.x(Date.parse(date)) - loc.x);
            if (dist < bestDist) {
              best = i;
              bestDist = dist;
            }
          });
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {model.ticks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={PAD.l}
              x2={WIDTH - PAD.r}
              y1={tick.y}
              y2={tick.y}
              stroke="#e5e1d6"
              strokeWidth="1"
            />
            <text x={PAD.l - 6} y={tick.y + 3} textAnchor="end" fill="#5a6478" fontSize="10">
              {tick.value.toFixed(1)}
            </text>
          </g>
        ))}
        {model.series.map((series) =>
          series.paths.map((d, i) => (
            <path
              key={`${series.id}-${i}`}
              d={d}
              fill="none"
              stroke={series.color}
              strokeWidth="1.75"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )),
        )}
        {hovered ? (
          <line
            x1={model.x(Date.parse(hovered))}
            x2={model.x(Date.parse(hovered))}
            y1={PAD.t}
            y2={HEIGHT - PAD.b}
            stroke="#0a1628"
            strokeOpacity="0.35"
            strokeDasharray="2 2"
          />
        ) : null}
        {model.series.map((series) => {
          const point = hovered
            ? nearestOnOrBefore(series.chart, hovered)
            : series.chart[series.chart.length - 1];
          if (!point) return null;
          return (
            <circle
              key={`${series.id}-dot`}
              cx={model.x(Date.parse(point.date))}
              cy={model.y(point.value)}
              r="3"
              fill={series.color}
            />
          );
        })}
        {model.xLabels.map((label) => (
          <text
            key={label.date}
            x={label.x}
            y={HEIGHT - 8}
            textAnchor="middle"
            fill="#5a6478"
            fontSize="10"
          >
            {label.text}
          </text>
        ))}
        {!model.series.length ? (
          <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" className="fill-muted text-[12px]">
            Nothing selected. Turn on a key above.
          </text>
        ) : null}
      </svg>
      {hovered ? (
        <p className="mt-1 text-[11px] tabular-nums text-fg-soft">
          <span className="text-muted">{formatDay(hovered)}</span>
          {model.series.map((series) => {
            const point = nearestOnOrBefore(series.chart, hovered);
            if (!point || point.date !== hovered) return null;
            return (
              <span key={series.id}>
                <span className="mx-1.5 text-rule-strong">·</span>
                <span style={{ color: series.color }}>{series.name}</span> {point.value.toFixed(2)}%
              </span>
            );
          })}
        </p>
      ) : (
        <p className="mt-1 text-[11px] text-muted">Hover the chart for that day&apos;s rates.</p>
      )}
    </div>
  );
}

function linePaths(
  points: { date: string; value: number }[],
  x: (t: number) => number,
  y: (v: number) => number,
): string[] {
  const paths: string[] = [];
  let cmd = "";
  let prev: string | null = null;
  for (const point of points) {
    if (prev && Date.parse(point.date) - Date.parse(prev) > 6 * 86400000) {
      if (cmd) paths.push(cmd);
      cmd = "";
    }
    const px = x(Date.parse(point.date)).toFixed(1);
    const py = y(point.value).toFixed(1);
    cmd += cmd ? ` L${px} ${py}` : `M${px} ${py}`;
    prev = point.date;
  }
  if (cmd) paths.push(cmd);
  return paths;
}

function quarterLabels(
  dates: string[],
  x: (t: number) => number,
): { date: string; x: number; text: string }[] {
  const seen = new Set<string>();
  const out: { date: string; x: number; text: string }[] = [];
  for (const date of dates) {
    const [year, month] = date.split("-");
    if (!["01", "04", "07", "10"].includes(month)) continue;
    const key = `${year}-${month}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = ["Jan", "Apr", "Jul", "Oct"][(Number(month) - 1) / 3] ?? month;
    out.push({ date, x: x(Date.parse(date)), text: `${name} ${year.slice(2)}` });
  }
  return out;
}

function nearestOnOrBefore(
  points: { date: string; value: number }[],
  date: string,
): { date: string; value: number } | null {
  let best: { date: string; value: number } | null = null;
  for (const point of points) {
    if (point.date <= date) best = point;
    else break;
  }
  return best;
}
