"use client";

// Multi-line time series for the macro pages: one y-axis, a legend that
// switches series on and off, names at the line ends, and a crosshair that
// reads every series at the hovered date.

import { useMemo, useRef, useState } from "react";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { scaleLinear, stepAxis } from "@/lib/chart-helpers";
import type { LineChartModel } from "@/lib/macro-views";
import { monthLabel, periodLabel } from "@/lib/macro-series";

const PAD = { l: 44, t: 12, b: 26 };
/** Room per year label on the time axis. */
const YEAR_SLOT = 44;
/** Room per month label ("Oct 2026" on the first and on Januaries) when a chart spans under two years. */
const MONTH_SLOT = 56;
const DAY_MS = 86400000;
/** Line-end names may take at most this share of the width; past it the legend above names the lines. */
const END_LABEL_SHARE = 0.28;
const GRID = "#e5e1d6";
const INK = "#5a6478";

export function toTime(date: string): number {
  if (date.length === 7) {
    const [y, m] = date.split("-").map(Number);
    return Date.UTC(y, m - 1, 1);
  }
  return Date.parse(date);
}

/** "2026-09" → "Q3 2026": a quarter dated by its last month. */
function quarterOfMonth(ym: string): string {
  return `Q${Math.ceil(Number(ym.slice(5, 7)) / 3)} ${ym.slice(0, 4)}`;
}

/** Time-axis labels: years, or months when the chart spans under two years. */
export function timeTicks(t0: number, t1: number, plotWidth: number): { t: number; label: string }[] {
  const ticks: { t: number; label: string }[] = [];
  if (t1 - t0 < 730 * DAY_MS) {
    const start = new Date(t0);
    const y = start.getUTCFullYear();
    let mo = start.getUTCMonth();
    // A month starting more than a few days before the first point would sit on the y-axis labels.
    if (Date.UTC(y, mo, 1) < t0 - 3 * DAY_MS) mo += 1;
    const months: number[] = [];
    for (let t = Date.UTC(y, mo, 1); t <= t1; t = Date.UTC(y, ++mo, 1)) months.push(t);
    const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(plotWidth / MONTH_SLOT))));
    months.forEach((t, i) => {
      if (i % every) return;
      const d = new Date(t);
      const ym = d.toISOString().slice(0, 7);
      ticks.push({ t, label: i === 0 || d.getUTCMonth() === 0 ? monthLabel(ym, true) : monthLabel(ym, true).slice(0, 3) });
    });
    if (ticks.length >= 2) return ticks;
    ticks.length = 0;
  }
  const y0 = new Date(t0).getUTCFullYear();
  const y1 = new Date(t1).getUTCFullYear();
  const slots = Math.max(2, Math.min(9, Math.floor(plotWidth / YEAR_SLOT)));
  const every = Math.max(1, Math.ceil((y1 - y0 + 1) / slots));
  for (let yr = y0; yr <= y1; yr++) {
    const t = Date.UTC(yr, 0, 1);
    if (t < t0 - 20 * DAY_MS || (yr - y0) % every) continue;
    ticks.push({ t, label: String(yr) });
  }
  return ticks;
}

export function formatValue(v: number, model: { prefix?: string; unit: string; digits: number }, digits = model.digits): string {
  const sign = v < 0 ? "−" : "";
  const body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${sign}${model.prefix ?? ""}${body}${model.unit}`;
}

function paths(points: [string, number][], x: (t: number) => number, y: (v: number) => number, gapMs: number): string[] {
  const out: string[] = [];
  let cmd = "";
  let prev: number | null = null;
  for (const [date, value] of points) {
    const t = toTime(date);
    if (prev != null && t - prev > gapMs) {
      if (cmd) out.push(cmd);
      cmd = "";
    }
    cmd += `${cmd ? " L" : "M"}${x(t).toFixed(1)} ${y(value).toFixed(1)}`;
    prev = t;
  }
  if (cmd) out.push(cmd);
  return out;
}

/** Last point on or before `t`, if it is close enough to count as that date's print. */
function at(points: [string, number][], t: number, tolerance: number): [string, number] | null {
  let best: [string, number] | null = null;
  for (const p of points) {
    if (toTime(p[0]) <= t) best = p;
    else break;
  }
  return best && t - toTime(best[0]) <= tolerance ? best : null;
}

function pointLabel(date: string, model: LineChartModel): string {
  return model.byQuarter && date.length === 7 ? quarterOfMonth(date) : periodLabel(date);
}

/** Spread end labels so none overlap, keeping each as close to its line as it can. */
function spread(items: { key: string; y: number }[], minGap: number, top: number, bottom: number): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.y - b.y).map((d) => ({ ...d }));
  for (let i = 1; i < sorted.length; i++) sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + minGap);
  const overflow = sorted.length ? sorted[sorted.length - 1].y - bottom : 0;
  if (overflow > 0) for (const d of sorted) d.y -= overflow;
  for (let i = sorted.length - 2; i >= 0; i--) sorted[i].y = Math.min(sorted[i].y, sorted[i + 1].y - minGap);
  for (const d of sorted) d.y = Math.max(top, d.y);
  return new Map(sorted.map((d) => [d.key, d.y]));
}

export function MacroLineChart({
  model,
  height: baseHeight = 240,
  width: fallbackWidth = 720,
  endLabels,
  table = true,
  hint = "Hover or tap the chart to read each line on that date.",
  plainLegend = false,
}: {
  model: LineChartModel;
  height?: number;
  /** Width to draw at before the container is measured (server render). */
  width?: number;
  endLabels?: boolean;
  /** Show the data table under the chart (small multiples share one instead). */
  table?: boolean;
  /** Prompt under the chart before anything is hovered. */
  hint?: string;
  /** Legend keys without title tooltips or the double-click hint (Signals pages, phone rules). */
  plainLegend?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  // Draw at the container's real pixel width, so text is 10px on a phone as on a desktop.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const WIDTH = measured || fallbackWidth;
  // Wider than designed, it keeps its proportions; narrower, it keeps its height so the lines have room.
  const height = WIDTH > fallbackWidth ? Math.round((baseHeight * WIDTH) / fallbackWidth) : baseHeight;
  const [hover, setHover] = useState<number | null>(null);
  const vis = useHiddenSet();
  const { hidden } = vis;
  const keys = model.series.map((s) => s.key);
  const many = model.series.length > 1;
  const longest = Math.max(0, ...model.series.map((s) => s.label.length));
  const endRoom = Math.min(170, 22 + longest * 5.6);
  const labelEnds = (endLabels ?? (many && model.series.length <= 4)) && endRoom <= WIDTH * END_LABEL_SHARE;
  const right = labelEnds ? endRoom : 14;
  // Quarterly prints sit three months apart: join them, and let the crosshair read a quarter until the next.
  const gapMs = (model.holdDays ?? (model.daily ? 10 : model.quarterly ? 100 : 45)) * DAY_MS;
  const tolerance = (model.holdDays ?? (model.daily ? 6 : model.quarterly ? 92 : 20)) * DAY_MS;

  const m = useMemo(() => {
    const shown = model.series.filter((s) => !hidden.has(s.key));
    const all = model.series.flatMap((s) => s.points);
    const times = [...new Set(all.map(([d]) => toTime(d)))].sort((a, b) => a - b);
    const t0 = times[0] ?? 0;
    const t1 = times[times.length - 1] ?? 1;
    const values = (shown.length ? shown : model.series).flatMap((s) => s.points.map(([, v]) => v));
    for (const r of model.refs ?? []) values.push(r.value);
    if (model.domain) values.push(...model.domain);
    const axis = stepAxis(Math.min(...values), Math.max(...values), model.domain ? 6 : 5);
    // Room for the longest y label ("−1.00 pp" needs more than the default), so its sign is never clipped.
    const padL = Math.max(PAD.l, 10 + Math.ceil(Math.max(0, ...axis.ticks.map((v) => formatValue(v, model, axis.digits).length)) * 6));
    const x = scaleLinear({ domain: [t0, t1], range: [padL, WIDTH - right] });
    const y = scaleLinear({ domain: [axis.lo, axis.hi], range: [height - PAD.b, PAD.t] });
    const years = timeTicks(t0, t1, WIDTH - right - padL);
    const lines = shown.map((s) => ({ ...s, d: paths(s.points, x, y, gapMs), last: s.points[s.points.length - 1] }));
    // A shaded month runs from its first day to the next month's first day.
    const bands = (model.bands ?? [])
      .map((b) => {
        const [ty, tm] = b.to.split("-").map(Number);
        const a = Math.max(t0, toTime(b.from));
        const z = Math.min(t1, Date.UTC(ty, tm, 1));
        return { key: b.from, x0: x(a), x1: x(z), from: toTime(b.from), to: Date.UTC(ty, tm, 1) };
      })
      .filter((b) => b.x1 > b.x0);
    const ends = spread(
      lines.filter((l) => l.last).map((l) => ({ key: l.key, y: y(l.last![1]) })),
      12,
      PAD.t + 4,
      height - PAD.b - 2,
    );
    return { times, x, y, axis, years, lines, ends, bands, padL };
  }, [model, hidden, height, right, gapMs, WIDTH]);

  const hoverT = hover == null ? null : m.times[hover];

  function locate(event: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm || !m.times.length) return;
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    let lo = 0;
    let hi = m.times.length - 1;
    const target = loc.x;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (m.x(m.times[mid]) < target) lo = mid;
      else hi = mid;
    }
    setHover(Math.abs(m.x(m.times[lo]) - target) <= Math.abs(m.x(m.times[hi]) - target) ? lo : hi);
  }
  const nothing = !m.lines.length;

  return (
    <div ref={boxRef}>
      {many || model.bandLabel ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {model.series.map((s) => {
            const last = s.points[s.points.length - 1];
            return (
              <LegendChip
                key={s.key}
                on={vis.isOn(s.key)}
                onToggle={() => vis.toggle(s.key)}
                onOnly={() => vis.only(s.key, keys)}
                color={s.color}
                shape="line"
                label={s.label}
                detail={last ? formatValue(last[1], model) : undefined}
                plain={plainLegend}
              />
            );
          })}
          {model.bandLabel && m.bands.length ? (
            <span className="inline-flex items-center gap-1.5 px-1 text-[11px] text-fg-soft">
              <span aria-hidden className="inline-block h-3 w-3 rounded-[2px]" style={{ background: "rgba(10,22,40,0.12)" }} />
              {model.bandLabel}
            </span>
          ) : null}
          {hidden.size ? (
            <button
              type="button"
              onClick={() => vis.reset()}
              className="px-1 text-[11px] text-fg-soft underline decoration-dotted underline-offset-2 hover:text-fg"
            >
              Show all
            </button>
          ) : null}
          {many ? <LegendHint plain={plainLegend} /> : null}
        </div>
      ) : null}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${height}`}
        className={`${many || model.bandLabel ? "mt-2" : ""} w-full touch-pan-y`}
        role="img"
        aria-label={model.label}
        onPointerMove={locate}
        // A tap reads the chart and the reading stays until the next tap (touch has no hover to leave).
        onPointerDown={locate}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") setHover(null);
        }}
      >
        {m.bands.map((b) => (
          <rect key={`band-${b.key}`} x={b.x0} y={PAD.t} width={b.x1 - b.x0} height={height - PAD.b - PAD.t} fill="#0a1628" fillOpacity="0.08" />
        ))}
        {m.axis.ticks.map((v) => (
          <g key={v}>
            <line x1={m.padL} x2={WIDTH - right} y1={m.y(v)} y2={m.y(v)} stroke={GRID} strokeWidth="1" />
            <text x={m.padL - 6} y={m.y(v) + 3} textAnchor="end" fill={INK} fontSize="10" className="tabular-nums">
              {formatValue(v, model, m.axis.digits)}
            </text>
          </g>
        ))}
        {(model.refs ?? []).map((r) => (
          <g key={`ref-${r.value}`}>
            <line x1={m.padL} x2={WIDTH - right} y1={m.y(r.value)} y2={m.y(r.value)} stroke="#0a1628" strokeOpacity="0.45" strokeDasharray="3 3" />
            {r.label ? (
              <text
                x={WIDTH - right - 4}
                y={m.y(r.value) - 5}
                textAnchor="end"
                fill={INK}
                fontSize="10"
                stroke="#ffffff"
                strokeWidth="3"
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {r.label}
              </text>
            ) : null}
          </g>
        ))}
        {m.years.map((tick) => (
          <text key={tick.t} x={Math.max(m.padL, m.x(tick.t))} y={height - 8} textAnchor="middle" fill={INK} fontSize="10">
            {tick.label}
          </text>
        ))}
        {m.lines.map((line) =>
          line.d.map((d, i) => (
            <path key={`${line.key}-${i}`} d={d} fill="none" stroke={line.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          )),
        )}
        {labelEnds
          ? m.lines.map((line) =>
              line.last ? (
                <g key={`${line.key}-end`}>
                  <circle cx={m.x(toTime(line.last[0]))} cy={m.y(line.last[1])} r="3" fill={line.color} stroke="#fff" strokeWidth="1.5" />
                  <text x={WIDTH - right + 8} y={(m.ends.get(line.key) ?? m.y(line.last[1])) + 3} fill="#0a1628" fontSize="10">
                    {line.label}
                  </text>
                </g>
              ) : null,
            )
          : null}
        {hoverT != null ? (
          <g pointerEvents="none">
            <line x1={m.x(hoverT)} x2={m.x(hoverT)} y1={PAD.t} y2={height - PAD.b} stroke="#0a1628" strokeOpacity="0.35" strokeDasharray="2 2" />
            {m.lines.map((line) => {
              const p = at(line.points, hoverT, tolerance);
              return p ? <circle key={`${line.key}-hover`} cx={m.x(toTime(p[0]))} cy={m.y(p[1])} r="4" fill={line.color} stroke="#fff" strokeWidth="2" /> : null;
            })}
          </g>
        ) : null}
        {nothing ? (
          <text x={WIDTH / 2} y={height / 2} textAnchor="middle" className="fill-muted text-[12px]">
            Nothing selected. Turn on a key above.
          </text>
        ) : null}
      </svg>
      <p className="mt-1 min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft">
        {hoverT != null ? (
          <>
            <span className="text-muted">{pointLabel(new Date(hoverT).toISOString().slice(0, model.daily ? 10 : 7), model)}</span>
            {m.lines.map((line) => {
              const p = at(line.points, hoverT, tolerance);
              if (!p) return null;
              return (
                <span key={line.key}>
                  <span className="mx-1.5 text-rule-strong">·</span>
                  {many ? <span className="text-muted">{line.label} </span> : null}
                  <span className="font-medium text-fg">{formatValue(p[1], model)}</span>
                </span>
              );
            })}
            {model.bandLabel && m.bands.some((b) => hoverT >= b.from && hoverT < b.to) ? (
              <span>
                <span className="mx-1.5 text-rule-strong">·</span>
                <span className="text-muted">{model.bandLabel.replace(/s$/, "")}</span>
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-muted">{hint}</span>
        )}
      </p>
      {table ? <DataTable model={model} /> : null}
    </div>
  );
}

/** The last two years of every series, for readers who want the numbers rather than the picture. */
function DataTable({ model }: { model: LineChartModel }) {
  const rows = useMemo(() => {
    const dates = [...new Set(model.series.flatMap((s) => s.points.map(([d]) => d)))].sort().reverse();
    const pick = model.daily ? dates.filter((_, i) => i % 4 === 0).slice(0, 26) : dates.slice(0, 24);
    const maps = model.series.map((s) => new Map(s.points));
    return pick.map((d) => ({ d, values: maps.map((mp) => mp.get(d)) }));
  }, [model]);
  return (
    <details className="mt-2 text-[11px] text-muted">
      <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
      <div className="mt-2 max-h-64 overflow-auto rounded-sm border border-rule">
        <table className="w-full tabular-nums">
          <thead className="sticky top-0 bg-surface">
            <tr className="border-b border-rule text-left">
              <th className="px-2 py-1 font-medium">{model.daily ? "Week" : model.byQuarter ? "Quarter" : "Month"}</th>
              {model.series.map((s) => (
                <th key={s.key} className="px-2 py-1 text-right font-medium">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.d} className="border-b border-rule last:border-0">
                <td className="px-2 py-1 text-fg-soft">{pointLabel(r.d, model)}</td>
                {r.values.map((v, i) => (
                  <td key={i} className="px-2 py-1 text-right text-fg-soft">
                    {v == null ? "—" : formatValue(v, model)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
