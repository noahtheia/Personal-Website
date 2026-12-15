"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { niceStep } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, Swatch, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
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


function signed(n: number): string {
  if (n === 0) return "0";
  return `${n > 0 ? "" : "−"}${Math.abs(n).toLocaleString("en-US")}`;
}

const REST = "rest";
const NET = "net";
const KEYS = [...GOLD_SERIES.map((s) => s.code as string), REST, NET];

/** Positive, negative, and net totals of the series that are switched on. */
function shownTotals(month: GoldFlowMonth, hidden: Set<string>): { up: number; down: number; net: number } {
  let up = 0;
  let down = 0;
  for (const g of GOLD_SERIES) {
    const v = month.named[g.code];
    if (v == null || hidden.has(g.code)) continue;
    if (v > 0) up += v;
    else down += v;
  }
  if (!hidden.has(REST)) {
    up += month.restBuys;
    down += month.restSells;
  }
  return { up, down, net: up + down };
}

export function GoldFlowsChart({ view }: { view: GoldFlowsView }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const defaultIndex = Math.max(
    0,
    view.lastComplete ? view.months.findIndex((m) => m.date === view.lastComplete) : view.months.length - 1,
  );
  const [selected, setSelected] = useState(defaultIndex);
  const [hover, setHover] = useState<number | null>(null);
  const scrolled = useRef(false);
  const vis = useHiddenSet();
  const { hidden } = vis;
  const anySeries = KEYS.some((k) => k !== NET && !hidden.has(k));
  const netOn = !hidden.has(NET);

  const width = Math.max(MIN_W, measured ?? FALLBACK_W);

  const model = useMemo(() => {
    const n = view.months.length;
    const innerW = width - PAD.l - PAD.r;
    const slot = innerW / n;
    const barW = Math.max(2, Math.min(24, slot * 0.72));
    const totals = view.months.map((m) => shownTotals(m, hidden));
    const netOnly = !hidden.has(NET) ? totals.map((t) => t.net) : [];
    const hi = Math.max(10, ...totals.map((t) => (anySeries ? t.up : 0)), ...netOnly);
    const lo = Math.min(-10, ...totals.map((t) => (anySeries ? t.down : 0)), ...netOnly);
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
      for (const g of GOLD_SERIES) if (!hidden.has(g.code)) push(g.code, g.color, m.named[g.code]);
      if (!hidden.has(REST)) {
        push("rest+", REST_COLOR, m.restBuys);
        push("rest-", REST_COLOR, m.restSells);
      }
      return { x: xOf(i), segs, netY: y(totals[i].net) };
    });

    const years = view.months
      .map((m, i) => ({ m, i }))
      .filter(({ m, i }) => m.date.endsWith("-01") || i === 0)
      .map(({ m, i }) => ({ label: m.date.slice(0, 4), x: PAD.l + i * slot }));

    const partialFrom = view.months.findIndex((m) => m.partial);
    return { slot, barW, y, ticks, bars, years, partialFrom, plotH, totals };
  }, [view, width, hidden, anySeries]);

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

      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        {GOLD_SERIES.map((s) => (
          <LegendChip
            key={s.code}
            on={vis.isOn(s.code)}
            onToggle={() => vis.toggle(s.code)}
            onOnly={() => vis.only(s.code, KEYS.filter((k) => k !== NET))}
            color={s.color}
            label={s.label}
          />
        ))}
        <LegendChip
          on={vis.isOn(REST)}
          onToggle={() => vis.toggle(REST)}
          onOnly={() => vis.only(REST, KEYS.filter((k) => k !== NET))}
          color={REST_COLOR}
          label="All other reporters"
        />
        <LegendChip
          on={netOn}
          onToggle={() => vis.toggle(NET)}
          color={INK}
          shape="line"
          label={hidden.size && [...hidden].some((k) => k !== NET) ? "Net of shown" : "Net change"}
        />
        {hidden.size ? (
          <button
            type="button"
            onClick={() => vis.reset()}
            className="px-1 text-[11px] text-fg-soft underline decoration-dotted underline-offset-2 hover:text-fg"
          >
            Show all
          </button>
        ) : null}
        <span className="inline-flex items-center gap-1.5 px-1 text-[11px] text-muted">
          <span
            className="inline-block h-2.5 w-3.5 rounded-sm border border-rule"
            style={{ backgroundImage: "repeating-linear-gradient(-45deg, #faf8f2 0 2px, #e3ddd0 2px 4px)" }}
          />
          Not all countries reported yet
        </span>
      </div>
      <div className="mt-1">
        <LegendHint />
      </div>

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
              {netOn ? (
                <line
                  x1={bar.x - 1}
                  x2={bar.x + model.barW + 1}
                  y1={bar.netY}
                  y2={bar.netY}
                  stroke={INK}
                  strokeWidth={2}
                />
              ) : null}
            </g>
          ))}

          {!anySeries && !netOn ? (
            <text x={width / 2} y={PAD.t + 24} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above.
            </text>
          ) : null}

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

      {month ? <Detail month={month} hidden={hidden} shownNet={model.totals[active].net} /> : null}

      <details className="mt-3 text-[11px]">
        <summary className="cursor-pointer select-none font-medium text-fg-soft hover:text-fg">
          Show the monthly figures as a table
        </summary>
        <DataTable months={view.months} />
      </details>
    </div>
  );
}

function Detail({ month, hidden, shownNet }: { month: GoldFlowMonth; hidden: Set<string>; shownNet: number }) {
  const cov = month.coverage;
  const filtered = [...hidden].some((k) => k !== NET);
  return (
    <div className="mt-3 rounded-sm border border-rule px-3 py-2.5 text-[11px] tabular-nums" aria-live="polite">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="font-display text-sm font-semibold text-fg">{formatMonth(month.date, "long")}</span>
        <span className="text-fg">
          Net change <span className="font-semibold">{formatTonnes(month.net)} t</span>
          {filtered ? <span className="text-muted"> · shown {formatTonnes(shownNet)} t</span> : null}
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
          const off = hidden.has(s.code);
          return (
            <li key={s.code} className={`flex items-center gap-1.5 ${off ? "opacity-50" : ""}`}>
              <Swatch color={s.color} off={off} />
              <span className="text-fg-soft">{s.label}</span>
              <span className={`ml-auto ${v == null ? "text-muted" : "text-fg"}`}>
                {v == null ? "not reported" : `${formatTonnes(v)} t`}
              </span>
            </li>
          );
        })}
        <li className={`flex items-center gap-1.5 ${hidden.has(REST) ? "opacity-50" : ""}`}>
          <Swatch color={REST_COLOR} off={hidden.has(REST)} />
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
