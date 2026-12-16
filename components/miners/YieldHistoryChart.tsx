"use client";

import { useMemo, useState } from "react";
import { stepAxis } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { FIXED_GOLD, HORIZONS, countAt, type Horizon, type LineKey, type YieldHistory } from "@/lib/gold-miner-market";

const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
const GOLD_LINE = "#c99700";
const MAIN_H = 300;
const GOLD_H = 96;
const GAP = 26;
const PAD = { l: 52, r: 16, t: 22, b: 26 };
const HEIGHT = PAD.t + MAIN_H + GAP + GOLD_H + PAD.b;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Style = { label: string; color: string; dashed?: boolean; bold?: boolean };

const GROUP_STYLE: Record<string, Style> = {
  All: { label: "All companies", color: INK, bold: true },
  Senior: { label: "Seniors", color: "#257de0" },
  "Mid-tier": { label: "Mid-tiers", color: "#f47230" },
  Junior: { label: "Juniors", color: "#00b894" },
  Developer: { label: "Developers", color: "#f2a600" },
  Royalty: { label: "Royalty & streaming", color: "#6a4ce2" },
  US: { label: "US-listed", color: "#5a6478", dashed: true },
  TSX: { label: "TSX-listed", color: "#b5432f", dashed: true },
  TSXV: { label: "TSXV-listed", color: "#2f8fb5", dashed: true },
};

const LINE_STYLE: Record<LineKey, Style> = {
  NTM: { label: "Next 12 months", color: INK, bold: true },
  "2027": { label: "2027E", color: "#257de0" },
  "2028": { label: "2028E", color: "#00b894" },
  "2029": { label: "2029E", color: "#f47230" },
  "2030": { label: "2030E", color: "#6a4ce2" },
  [FIXED_GOLD]: { label: "NTM at today's gold", color: INK, dashed: true },
};

const RANGES = [
  { id: "1M", months: 1 },
  { id: "3M", months: 3 },
  { id: "6M", months: 6 },
  { id: "1Y", months: 12 },
  { id: "All", months: 0 },
] as const;
type Range = (typeof RANGES)[number]["id"];

const LOOKBACKS = [
  { label: "1M ago", months: 1 },
  { label: "3M ago", months: 3 },
  { label: "6M ago", months: 6 },
  { label: "1Y ago", months: 12 },
];

/** "2026-03-15" moved by whole months, as an ISO date (clamped to the month's length). */
function shiftDate(iso: string, months: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + months;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const d = Math.min(Number(iso.slice(8, 10)), last);
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Index of the last date on or before `iso`; -1 if none. */
function indexOnOrBefore(dates: string[], iso: string): number {
  let lo = 0;
  let hi = dates.length - 1;
  let out = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= iso) {
      out = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return out;
}

const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Basis points as a percent with a true minus sign. */
function bpText(bp: number | null | undefined, digits = 1): string {
  if (bp == null) return "—";
  const v = Number((bp / 100).toFixed(digits));
  return `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}

function ppText(a: number | null | undefined, b: number | null | undefined): string {
  if (a == null || b == null) return "";
  const d = (a - b) / 100;
  return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pp`;
}

type Mode = "horizon" | "group";
type Line = { key: string; style: Style; values: (number | null)[]; n: [number, number][] };

export function YieldHistoryChart({ data, groups }: { data: YieldHistory; groups: readonly string[] }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(320, measured ?? 960);
  const [mode, setMode] = useState<Mode>("horizon");
  const [group, setGroup] = useState<string>("All");
  const [horizon, setHorizon] = useState<Horizon>("NTM");
  const [range, setRange] = useState<Range>("All");
  const [hover, setHover] = useState<number | null>(null);
  const visH = useHiddenSet();
  const visG = useHiddenSet(["US", "TSX", "TSXV"]);
  const vis = mode === "horizon" ? visH : visG;

  const { dates, gold } = data;
  const last = dates.length - 1;
  const available = groups.filter((g) => data.groups[g]);

  const lines: Line[] = useMemo(() => {
    if (mode === "horizon") {
      const g = data.groups[group];
      if (!g) return [];
      return (Object.keys(LINE_STYLE) as LineKey[]).map((k) => ({ key: k, style: LINE_STYLE[k], values: g.lines[k], n: g.n }));
    }
    return available.map((k) => ({ key: k, style: GROUP_STYLE[k], values: data.groups[k].lines[horizon], n: data.groups[k].n }));
  }, [mode, group, horizon, data, available]);
  const shown = lines.filter((l) => vis.isOn(l.key));
  const keys = lines.map((l) => l.key);

  const start = useMemo(() => {
    const r = RANGES.find((x) => x.id === range)!;
    if (!r.months) return 0;
    return Math.max(0, indexOnOrBefore(dates, shiftDate(dates[last], -r.months)));
  }, [range, dates, last]);

  const model = useMemo(() => {
    const span = Math.max(1, last - start);
    const innerW = width - PAD.l - PAD.r;
    const x = (i: number) => PAD.l + ((i - start) / span) * innerW;
    const values = shown.flatMap((l) => l.values.slice(start).filter((v): v is number => v != null));
    const axis = values.length ? stepAxis(Math.min(0, ...values) / 10000, Math.max(0, ...values) / 10000, 5) : null;
    const y = (bp: number) => (axis ? PAD.t + ((axis.hi - bp / 10000) / (axis.hi - axis.lo || 1)) * MAIN_H : 0);
    const goldSlice = gold.slice(start);
    const gAxis = stepAxis(Math.min(...goldSlice), Math.max(...goldSlice), 3);
    const gTop = PAD.t + MAIN_H + GAP;
    const gy = (v: number) => gTop + ((gAxis.hi - v) / (gAxis.hi - gAxis.lo || 1)) * GOLD_H;
    // Date ticks: a few months apart for long ranges, a week apart for a month.
    const ticks: { i: number; label: string }[] = [];
    if (span <= 30) {
      for (let i = last; i >= start; i -= 5) ticks.unshift({ i, label: `${Number(dates[i].slice(8, 10))} ${MON[Number(dates[i].slice(5, 7)) - 1]}` });
    } else {
      const months = Math.round(span / 21);
      const every = [1, 2, 3, 6].find((s) => months / s <= Math.max(3, innerW / 90)) ?? 6;
      for (let i = start + 1; i <= last; i++) {
        const m = Number(dates[i].slice(5, 7));
        if (dates[i].slice(5, 7) !== dates[i - 1].slice(5, 7) && (m - 1) % every === 0) {
          ticks.push({ i, label: m === 1 ? dates[i].slice(0, 4) : MON[m - 1] });
        }
      }
    }
    return { x, y, axis, gy, gAxis, gTop, ticks, innerW, span, digits: axis ? Math.max(0, axis.digits - 2) : 0 };
  }, [shown, start, last, width, gold, dates]);

  const path = (values: (number | null)[], f: (v: number) => number) => {
    let d = "";
    let pen = false;
    for (let i = start; i <= last; i++) {
      const v = values[i];
      if (v == null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${model.x(i).toFixed(1)} ${f(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const indexAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const i = Math.round(start + ((px - PAD.l) / model.innerW) * model.span);
    return Math.min(last, Math.max(start, i));
  };

  // Then-and-now table: every line of the current view, visible or not.
  const lookbacks = LOOKBACKS.map((lb) => ({ ...lb, i: indexOnOrBefore(dates, shiftDate(dates[last], -lb.months)) }));
  const rangeOf = (values: (number | null)[]) => {
    let lo: number | null = null;
    let hi: number | null = null;
    let loI = -1;
    let hiI = -1;
    values.forEach((v, i) => {
      if (v == null) return;
      if (lo == null || v < lo) [lo, loI] = [v, i];
      if (hi == null || v > hi) [hi, hiI] = [v, i];
    });
    return { lo, hi, loI, hiI };
  };

  const hoverX = hover != null ? model.x(hover) : null;
  const title = mode === "horizon" ? `${GROUP_STYLE[group]?.label ?? group}: median implied FCF yield` : `Median implied FCF yield, ${LINE_STYLE[horizon].label}`;

  const seg = (active: boolean, i: number, n: number) =>
    `border px-2.5 py-1 text-[11px] ${i ? "-ml-px" : "rounded-l-sm"} ${i === n - 1 ? "rounded-r-sm" : ""} ${
      active ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
    }`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Compare" className="flex items-center">
          {(
            [
              ["horizon", "By horizon"],
              ["group", "By group"],
            ] as const
          ).map(([id, label], i) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={seg(mode === id, i, 2)}>
              {label}
            </button>
          ))}
        </div>
        {mode === "horizon" ? (
          <label className="flex items-center gap-1.5 text-[11px] text-muted">
            Group
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              className="rounded-sm border border-rule bg-surface px-1.5 py-1 text-[12px] text-fg"
            >
              {available.map((g) => (
                <option key={g} value={g}>
                  {GROUP_STYLE[g]?.label ?? g}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div role="group" aria-label="Horizon" className="flex items-center">
            {HORIZONS.map((h, i) => (
              <button key={h} type="button" aria-pressed={horizon === h} onClick={() => setHorizon(h)} className={seg(horizon === h, i, HORIZONS.length)}>
                {h === "NTM" ? "NTM" : `${h}E`}
              </button>
            ))}
          </div>
        )}
        <div role="group" aria-label="Date range" className="flex items-center sm:ml-auto">
          {RANGES.map((r, i) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => {
                setRange(r.id);
                setHover(null);
              }}
              className={seg(range === r.id, i, RANGES.length)}
            >
              {r.id}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {lines.map((l) => (
          <LegendChip
            key={l.key}
            on={vis.isOn(l.key)}
            onToggle={() => vis.toggle(l.key)}
            onOnly={() => vis.only(l.key, keys)}
            color={l.style.color}
            shape={l.style.dashed ? "dashed" : "line"}
            label={l.style.label}
            detail={bpText(l.values[last])}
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
          aria-label={`${title}, ${dayLabel(dates[start])} to ${dayLabel(dates[last])}. Latest: ${
            shown.map((l) => `${l.style.label} ${bpText(l.values[last])}`).join(", ") || "nothing selected"
          }. Gold ${Math.round(gold[last])} US dollars.`}
          className="block select-none"
          onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))}
          onPointerLeave={() => setHover(null)}
        >
          <text x={0} y={PAD.t - 10} fill={MUTED} fontSize="10">
            FCF / market cap
          </text>
          {model.axis ? (
            model.axis.ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={width - PAD.r} y1={model.y(t * 10000)} y2={model.y(t * 10000)} stroke={Math.abs(t) < 1e-9 ? MUTED : GRID} />
                <text x={PAD.l - 6} y={model.y(t * 10000) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                  {bpText(t * 10000, model.digits)}
                </text>
              </g>
            ))
          ) : (
            <text x={width / 2} y={PAD.t + MAIN_H / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above.
            </text>
          )}
          {[...shown].reverse().map((l) => (
            <path
              key={l.key}
              d={path(l.values, model.y)}
              fill="none"
              stroke={l.style.color}
              strokeWidth={l.style.bold ? 2.25 : 1.5}
              strokeDasharray={l.style.dashed ? "5 3" : undefined}
              strokeLinejoin="round"
            />
          ))}
          {hover == null
            ? shown.map((l) => {
                const v = l.values[last];
                return v == null ? null : (
                  <circle key={l.key} cx={model.x(last)} cy={model.y(v)} r={l.style.bold ? 3.5 : 2.75} fill={l.style.color} stroke="#ffffff" strokeWidth={1.5} />
                );
              })
            : shown.map((l) => {
                const v = l.values[hover];
                return v == null ? null : <circle key={l.key} cx={model.x(hover)} cy={model.y(v)} r={3} fill={l.style.color} stroke="#ffffff" strokeWidth={1.5} />;
              })}

          {/* Gold price panel on the same dates. */}
          <text x={0} y={model.gTop - 8} fill={MUTED} fontSize="10">
            Gold, US$/oz
          </text>
          {model.gAxis.ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={width - PAD.r} y1={model.gy(t)} y2={model.gy(t)} stroke={GRID} />
              <text x={PAD.l - 6} y={model.gy(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                {t.toLocaleString("en-US")}
              </text>
            </g>
          ))}
          <path d={path(gold, model.gy)} fill="none" stroke={GOLD_LINE} strokeWidth={1.5} strokeLinejoin="round" />
          {mode === "horizon" && vis.isOn(FIXED_GOLD) ? (
            <g>
              <line
                x1={PAD.l}
                x2={width - PAD.r}
                y1={model.gy(data.todayGold)}
                y2={model.gy(data.todayGold)}
                stroke={INK}
                strokeDasharray="5 3"
                strokeOpacity={0.5}
              />
            </g>
          ) : null}

          {model.ticks.map((t) => (
            <g key={t.i}>
              <line x1={model.x(t.i)} x2={model.x(t.i)} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 4} stroke={MUTED} />
              <text
                x={model.x(t.i)}
                y={HEIGHT - 8}
                textAnchor={model.x(t.i) > width - PAD.r - 18 ? "end" : model.x(t.i) < PAD.l + 18 ? "start" : "middle"}
                fill={MUTED}
                fontSize="10"
                className="tabular-nums"
              >
                {t.label}
              </text>
            </g>
          ))}
          {hoverX != null ? <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeOpacity={0.25} /> : null}
        </svg>
        {hover != null && hoverX != null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-3 z-20 w-64 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug shadow-sm"
            style={hoverX > width * 0.6 ? { left: hoverX - 12, transform: "translateX(-100%)" } : { left: hoverX + 12 }}
          >
            <div className="flex justify-between font-semibold text-fg">
              <span>{dayLabel(dates[hover])}</span>
              <span className="tabular-nums">Gold US${Math.round(gold[hover]).toLocaleString("en-US")}</span>
            </div>
            <ul className="mt-1 space-y-0.5 tabular-nums">
              {[...shown]
                .sort((a, b) => (b.values[hover] ?? -Infinity) - (a.values[hover] ?? -Infinity))
                .map((l) => (
                  <li key={l.key} className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-3 shrink-0" style={{ background: l.style.color }} />
                    <span className="truncate text-fg-soft">{l.style.label}</span>
                    <span className="ml-auto whitespace-nowrap text-fg">
                      {bpText(l.values[hover])}
                      {mode === "group" ? <span className="ml-1 text-muted">n={countAt(l.n, hover)}</span> : null}
                    </span>
                  </li>
                ))}
            </ul>
            {mode === "horizon" && lines[0] ? (
              <p className="mt-1 text-[10px] text-muted">Median of {countAt(lines[0].n, hover)} companies</p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-[12px] tabular-nums">
          <caption className="pb-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted">
            Then and now · {mode === "horizon" ? GROUP_STYLE[group]?.label : LINE_STYLE[horizon].label}
          </caption>
          <thead>
            <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
              <th scope="col" className="py-1 pr-2 text-left font-semibold">
                Median yield
              </th>
              <th scope="col" className="px-2 py-1 text-right font-semibold">
                Today
              </th>
              {lookbacks.map((lb) => (
                <th key={lb.label} scope="col" className="px-2 py-1 text-right font-semibold">
                  {lb.label}
                </th>
              ))}
              <th scope="col" className="px-2 py-1 text-right font-semibold">
                Low
              </th>
              <th scope="col" className="px-2 py-1 text-right font-semibold">
                High
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {lines.map((l) => {
              const r = rangeOf(l.values);
              const now = l.values[last];
              return (
                <tr key={l.key}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal text-fg-soft">
                    <span
                      aria-hidden
                      className="mr-1.5 inline-block w-3 align-middle"
                      style={{ borderTop: `2px ${l.style.dashed ? "dashed" : "solid"} ${l.style.color}` }}
                    />
                    {l.style.label}
                  </th>
                  <td className="px-2 py-1.5 text-right font-semibold text-fg">{bpText(now)}</td>
                  {lookbacks.map((lb) => {
                    const then = lb.i >= 0 ? l.values[lb.i] : null;
                    return (
                      <td key={lb.label} className="px-2 py-1.5 text-right text-fg-soft" title={ppText(now, then) ? `Today ${ppText(now, then)}` : undefined}>
                        {bpText(then)}
                      </td>
                    );
                  })}
                  <td className="px-2 py-1.5 text-right text-fg-soft" title={r.loI >= 0 ? dayLabel(dates[r.loI]) : undefined}>
                    {bpText(r.lo)}
                  </td>
                  <td className="px-2 py-1.5 text-right text-fg-soft" title={r.hiI >= 0 ? dayLabel(dates[r.hiI]) : undefined}>
                    {bpText(r.hi)}
                  </td>
                </tr>
              );
            })}
            <tr className="text-[11px]">
              <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted">
                <span aria-hidden className="mr-1.5 inline-block w-3 align-middle" style={{ borderTop: `2px solid ${GOLD_LINE}` }} />
                Gold, US$/oz
              </th>
              <td className="px-2 py-1.5 text-right text-fg">{Math.round(gold[last]).toLocaleString("en-US")}</td>
              {lookbacks.map((lb) => (
                <td key={lb.label} className="px-2 py-1.5 text-right text-muted">
                  {lb.i >= 0 ? Math.round(gold[lb.i]).toLocaleString("en-US") : "—"}
                </td>
              ))}
              <td className="px-2 py-1.5 text-right text-muted">{Math.round(Math.min(...gold)).toLocaleString("en-US")}</td>
              <td className="px-2 py-1.5 text-right text-muted">{Math.round(Math.max(...gold)).toLocaleString("en-US")}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-1 text-[10px] text-muted">
          Low and high since {dayLabel(dates[0])}; hover a cell for its date or the change to today.
        </p>
      </div>
    </div>
  );
}
