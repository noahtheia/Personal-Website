"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatMonth } from "@/lib/inflation-stats";
import {
  GOLD_SERIES,
  REST_COLOR,
  formatTonnes,
  type GoldFlowMonth,
  type GoldFlowsView,
} from "@/lib/gold-flows";

const HEIGHT = 300;
const PAD = { l: 44, r: 8, t: 20, b: 26 };
const MIN_W = 640;
const FALLBACK_W = 960;
const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";

type Segment = { key: string; color: string; y: number; h: number };

function niceStep(range: number, target: number): number {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}

function signed(n: number): string {
  if (n === 0) return "0";
  return `${n > 0 ? "" : "−"}${Math.abs(n).toLocaleString("en-US")}`;
}

function pos(month: GoldFlowMonth): number {
  let s = month.restBuys;
  for (const g of GOLD_SERIES) s += Math.max(0, month.named[g.code] ?? 0);
  return s;
}

function neg(month: GoldFlowMonth): number {
  let s = month.restSells;
  for (const g of GOLD_SERIES) s += Math.min(0, month.named[g.code] ?? 0);
  return s;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => setWidth(Math.floor(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function GoldFlowsChart({ view }: { view: GoldFlowsView }) {
  const [boxRef, measured] = useWidth();
  const defaultIndex = Math.max(
    0,
    view.lastComplete ? view.months.findIndex((m) => m.date === view.lastComplete) : view.months.length - 1,
  );
  const [selected, setSelected] = useState(defaultIndex);
  const [hover, setHover] = useState<number | null>(null);
  const scrolled = useRef(false);

  const width = Math.max(MIN_W, measured ?? FALLBACK_W);

  const model = useMemo(() => {
    const n = view.months.length;
    const innerW = width - PAD.l - PAD.r;
    const slot = innerW / n;
    const barW = Math.max(2, Math.min(24, slot * 0.72));
    const hi = Math.max(10, ...view.months.map(pos));
    const lo = Math.min(-10, ...view.months.map(neg));
    const step = niceStep(hi - lo, 5);
    const top = Math.ceil(hi / step) * step;
    const bottom = Math.floor(lo / step) * step;
    const plotH = HEIGHT - PAD.t - PAD.b;
    const y = (v: number) => PAD.t + ((top - v) / (top - bottom)) * plotH;
    const ticks: number[] = [];
    for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v));
    const xOf = (i: number) => PAD.l + i * slot + (slot - barW) / 2;

    const bars = view.months.map((m, i) => {
      const segs: Segment[] = [];
      let up = 0;
      let down = 0;
      const push = (key: string, color: string, v: number | null) => {
        if (v == null || Math.abs(v) < 1e-6) return;
        if (v > 0) {
          segs.push({ key, color, y: y(up + v), h: y(up) - y(up + v) });
          up += v;
        } else {
          segs.push({ key, color, y: y(down), h: y(down + v) - y(down) });
          down += v;
        }
      };
      for (const g of GOLD_SERIES) push(g.code, g.color, m.named[g.code]);
      push("rest+", REST_COLOR, m.restBuys);
      push("rest-", REST_COLOR, m.restSells);
      return { x: xOf(i), segs, netY: y(m.net) };
    });

    const years = view.months
      .map((m, i) => ({ m, i }))
      .filter(({ m, i }) => m.date.endsWith("-01") || i === 0)
      .map(({ m, i }) => ({ label: m.date.slice(0, 4), x: PAD.l + i * slot }));

    const partialFrom = view.months.findIndex((m) => m.partial);
    return { slot, barW, y, ticks, bars, years, partialFrom, plotH };
  }, [view, width]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || measured == null || scrolled.current) return;
    scrolled.current = true;
    if (el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth;
  }, [boxRef, measured]);

  const active = hover ?? selected;
  const month = view.months[active];

  const indexAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * width;
    return Math.max(0, Math.min(view.months.length - 1, Math.floor((x - PAD.l) / model.slot)));
  };

  return (
    <div>
      {view.stats.length ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {view.stats.map((stat) => (
            <div key={stat.label} className="rounded-sm border border-rule px-3 py-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{stat.label}</div>
              <div className="mt-1 font-display text-2xl font-semibold tracking-tight">{stat.value}</div>
              <p className="mt-1 text-[11px] tabular-nums text-muted">{stat.detail}</p>
            </div>
          ))}
        </div>
      ) : null}

      <Legend />

      <div
        ref={boxRef}
        tabIndex={0}
        aria-label="Monthly central bank gold flows. Left and right arrow keys move between months."
        className="mt-2 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setHover(null);
          setSelected((i) =>
            Math.max(0, Math.min(view.months.length - 1, i + (event.key === "ArrowRight" ? 1 : -1))),
          );
        }}
      >
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`Stacked monthly change in central bank gold holdings, in tonnes, ${formatMonth(view.months[0].date, "long")} to ${formatMonth(view.end, "long")}.`}
          className="block select-none"
          onPointerMove={(event) => setHover(indexAt(event.clientX, event.currentTarget))}
          onPointerLeave={() => setHover(null)}
          onClick={(event) => setSelected(indexAt(event.clientX, event.currentTarget))}
        >
          <defs>
            <pattern id="gold-partial" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#faf8f2" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e3ddd0" strokeWidth="2" />
            </pattern>
          </defs>

          {model.partialFrom >= 0 ? (
            <g>
              <rect
                x={PAD.l + model.partialFrom * model.slot}
                y={PAD.t}
                width={(view.months.length - model.partialFrom) * model.slot}
                height={model.plotH}
                fill="url(#gold-partial)"
              />
              <text
                x={width - PAD.r}
                y={PAD.t - 7}
                textAnchor="end"
                fill={MUTED}
                fontSize="10"
              >
                Partial reports
              </text>
            </g>
          ) : null}

          <rect
            x={PAD.l + active * model.slot}
            y={PAD.t}
            width={model.slot}
            height={model.plotH}
            fill={INK}
            opacity={0.06}
          />

          {model.ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.l}
                x2={width - PAD.r}
                y1={model.y(t)}
                y2={model.y(t)}
                stroke={t === 0 ? MUTED : GRID}
                strokeWidth={1}
              />
              <text x={PAD.l - 6} y={model.y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                {signed(t)}
              </text>
            </g>
          ))}
          <text x={PAD.l - 6} y={PAD.t - 7} textAnchor="end" fill={MUTED} fontSize="10">
            t
          </text>

          {model.bars.map((bar, i) => (
            <g key={view.months[i].date} opacity={view.months[i].partial ? 0.55 : 1}>
              {bar.segs.map((s) => (
                <rect
                  key={s.key}
                  x={bar.x}
                  y={s.y}
                  width={model.barW}
                  height={Math.max(0, s.h)}
                  fill={s.color}
                  stroke={model.barW >= 4 ? "#ffffff" : "none"}
                  strokeWidth={0.75}
                />
              ))}
              <line
                x1={bar.x - 1}
                x2={bar.x + model.barW + 1}
                y1={bar.netY}
                y2={bar.netY}
                stroke={INK}
                strokeWidth={2}
              />
            </g>
          ))}

          {model.years.map((yr) => (
            <g key={yr.label}>
              <line x1={yr.x} x2={yr.x} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 4} stroke={MUTED} strokeWidth={1} />
              <text x={yr.x + 3} y={HEIGHT - 8} fill={MUTED} fontSize="10" className="tabular-nums">
                {yr.label}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {month ? <Detail month={month} /> : null}

      <details className="mt-3 text-[11px]">
        <summary className="cursor-pointer select-none font-medium text-fg-soft hover:text-fg">
          Show the monthly figures as a table
        </summary>
        <DataTable months={view.months} />
      </details>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />;
}

function Legend() {
  return (
    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-fg-soft">
      {GOLD_SERIES.map((s) => (
        <span key={s.code} className="inline-flex items-center gap-1.5">
          <Swatch color={s.color} />
          {s.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <Swatch color={REST_COLOR} />
        All other reporters
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-3.5 bg-fg" />
        Net change
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="inline-block h-2.5 w-3.5 rounded-sm border border-rule"
          style={{ backgroundImage: "repeating-linear-gradient(-45deg, #faf8f2 0 2px, #e3ddd0 2px 4px)" }}
        />
        Not all countries reported yet
      </span>
    </div>
  );
}

function Detail({ month }: { month: GoldFlowMonth }) {
  const cov = month.coverage;
  return (
    <div className="mt-3 rounded-sm border border-rule px-3 py-2.5 text-[11px] tabular-nums" aria-live="polite">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="font-display text-sm font-semibold text-fg">{formatMonth(month.date, "long")}</span>
        <span className="text-fg">
          Net change <span className="font-semibold">{formatTonnes(month.net)} t</span>
        </span>
        <span className="text-muted">
          {month.partial
            ? `Partial: ${cov.reporters} of ${cov.expected} reporters so far, covering ${Math.round(cov.share * 100)}% of typical flows`
            : `${cov.reporters} of ${cov.expected} reporters`}
        </span>
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        {GOLD_SERIES.map((s) => {
          const v = month.named[s.code];
          return (
            <li key={s.code} className="flex items-center gap-1.5">
              <Swatch color={s.color} />
              <span className="text-fg-soft">{s.label}</span>
              <span className={`ml-auto ${v == null ? "text-muted" : "text-fg"}`}>
                {v == null ? "not reported" : `${formatTonnes(v)} t`}
              </span>
            </li>
          );
        })}
        <li className="flex items-center gap-1.5">
          <Swatch color={REST_COLOR} />
          <span className="text-fg-soft">All other</span>
          <span className="ml-auto text-fg">
            {formatTonnes(month.restBuys)} / {formatTonnes(month.restSells)} t
          </span>
        </li>
      </ul>
    </div>
  );
}

function DataTable({ months }: { months: GoldFlowMonth[] }) {
  const rows = [...months].reverse();
  const cell = (v: number | null) => (v == null ? "—" : formatTonnes(v));
  return (
    <div className="mt-2 max-h-96 overflow-auto rounded-sm border border-rule">
      <table className="w-full border-collapse text-right tabular-nums">
        <caption className="sr-only">Monthly change in official gold holdings, tonnes, newest first</caption>
        <thead className="sticky top-0 bg-surface">
          <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
            <th scope="col" className="px-2 py-1.5 text-left font-medium">Month</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Net</th>
            {GOLD_SERIES.map((s) => (
              <th key={s.code} scope="col" className="px-2 py-1.5 font-medium">{s.label}</th>
            ))}
            <th scope="col" className="px-2 py-1.5 font-medium">Other +</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Other −</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Reported</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.date} className="border-b border-rule last:border-0">
              <th scope="row" className="whitespace-nowrap px-2 py-1 text-left font-medium text-fg">
                {formatMonth(m.date, "long")}
                {m.partial ? <span className="ml-1 text-muted">(partial)</span> : null}
              </th>
              <td className="px-2 py-1 font-semibold text-fg">{formatTonnes(m.net)}</td>
              {GOLD_SERIES.map((s) => (
                <td key={s.code} className="px-2 py-1 text-fg-soft">{cell(m.named[s.code])}</td>
              ))}
              <td className="px-2 py-1 text-fg-soft">{formatTonnes(m.restBuys)}</td>
              <td className="px-2 py-1 text-fg-soft">{formatTonnes(m.restSells)}</td>
              <td className="px-2 py-1 text-muted">{Math.round(m.coverage.share * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
