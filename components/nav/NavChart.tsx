"use client";

import { useMemo, useState } from "react";
import { stepAxis } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { dayLabel, estimateOn, pct, premium, usd, type Basis, type Gap, type NavHistory } from "@/lib/nav-tracker";

const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
// Validated pair (dataviz palette check, light surface): price blue, estimate orange.
// The reported NAV is context, drawn as a muted dashed step.
export const PRICE_COLOR = "#257de0";
export const ESTIMATE_COLOR = "#d95f1e";
export const REPORTED_COLOR = MUTED;

const MAIN_H = 260;
const PREM_H = 110;
const GAP = 30;
const PAD = { l: 52, r: 16, t: 22, b: 26 };
const HEIGHT = PAD.t + MAIN_H + GAP + PREM_H + PAD.b;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const RANGES = [
  { id: "1M", days: 31 },
  { id: "3M", days: 92 },
  { id: "6M", days: 183 },
  { id: "All", days: 0 },
] as const;
type Range = (typeof RANGES)[number]["id"];

type Key = "price" | "estimate" | "gross" | "reported";

export function NavChart({
  history,
  quarterNavs,
  basis,
  gap,
  basisLabel,
  ticker,
}: {
  history: NavHistory;
  quarterNavs: { asOf: string; nav: number }[];
  basis: Basis;
  gap: Gap;
  /** How the estimate is built, for the legend: "Forge + Clarity · Nasdaq-100 drift". */
  basisLabel: string;
  ticker: string;
}) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(320, measured ?? 960);
  const [range, setRange] = useState<Range>("All");
  const [hover, setHover] = useState<number | null>(null);
  const vis = useHiddenSet();
  const { dates, price, reported } = history;
  const last = dates.length - 1;

  const estimate = useMemo(() => dates.map((_, i) => estimateOn(history, basis, i, gap)), [history, basis, gap, dates]);
  // The same estimate before the fees accrued since each filing: the gap between the two is the fee drag.
  const gross = useMemo(() => dates.map((_, i) => estimateOn(history, basis, i, gap, "beforeFees")), [history, basis, gap, dates]);
  const premEst = useMemo(() => price.map((p, i) => premium(p, estimate[i])), [price, estimate]);
  const premRep = useMemo(() => price.map((p, i) => premium(p, reported[i])), [price, reported]);

  const start = useMemo(() => {
    const r = RANGES.find((x) => x.id === range)!;
    if (!r.days) return 0;
    const from = new Date(Date.parse(dates[last]) - r.days * 86400000).toISOString().slice(0, 10);
    const i = dates.findIndex((d) => d >= from);
    return Math.max(0, i);
  }, [range, dates, last]);

  const model = useMemo(() => {
    const span = Math.max(1, last - start);
    const innerW = width - PAD.l - PAD.r;
    const x = (i: number) => PAD.l + ((i - start) / span) * innerW;
    const pick = (on: boolean, arr: (number | null)[]) => (on ? arr.slice(start).filter((v): v is number => v != null) : []);
    const values = [
      ...pick(vis.isOn("price"), price),
      ...pick(vis.isOn("estimate"), estimate),
      ...pick(vis.isOn("gross"), gross),
      ...pick(vis.isOn("reported"), reported),
    ];
    const axis = values.length ? stepAxis(Math.min(...values), Math.max(...values), 5) : null;
    const y = (v: number) => (axis ? PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * MAIN_H : 0);
    const prems = [...pick(vis.isOn("estimate"), premEst), ...pick(vis.isOn("reported"), premRep)];
    const pAxis = prems.length ? stepAxis(Math.min(0, ...prems), Math.max(0, ...prems), 3) : null;
    const pTop = PAD.t + MAIN_H + GAP;
    const py = (v: number) => (pAxis ? pTop + ((pAxis.hi - v) / (pAxis.hi - pAxis.lo || 1)) * PREM_H : 0);
    const ticks: { i: number; label: string }[] = [];
    if (span <= 31) {
      for (let i = last; i >= start; i -= 5) ticks.unshift({ i, label: `${Number(dates[i].slice(8, 10))} ${MON[Number(dates[i].slice(5, 7)) - 1]}` });
    } else {
      for (let i = start + 1; i <= last; i++) {
        if (dates[i].slice(5, 7) !== dates[i - 1].slice(5, 7)) {
          const m = Number(dates[i].slice(5, 7));
          ticks.push({ i, label: m === 1 ? dates[i].slice(0, 4) : MON[m - 1] });
        }
      }
    }
    return { x, y, axis, py, pAxis, pTop, ticks, innerW, span };
  }, [start, last, width, vis, price, estimate, gross, reported, premEst, premRep, dates]);

  /** Path through the non-null values of dates[from..to], lifting the pen at gaps. */
  const path = (values: (number | null)[], f: (v: number) => number, from = start, to = last) => {
    let d = "";
    let pen = false;
    for (let i = Math.max(from, start); i <= Math.min(to, last); i++) {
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

  /** The reported NAV as a step: flat until the next filing, then a vertical jump. */
  const stepPath = (values: (number | null)[], f: (v: number) => number) => {
    let d = "";
    let prev: number | null = null;
    for (let i = start; i <= last; i++) {
      const v = values[i];
      if (v == null) {
        prev = null;
        continue;
      }
      if (prev == null) d += `M${model.x(i).toFixed(1)} ${f(v).toFixed(1)}`;
      else if (v !== prev) d += `L${model.x(i).toFixed(1)} ${f(prev).toFixed(1)}L${model.x(i).toFixed(1)} ${f(v).toFixed(1)}`;
      else d += `L${model.x(i).toFixed(1)} ${f(v).toFixed(1)}`;
      prev = v;
    }
    return d;
  };

  // Estimated NAV, one path per quarter's window so a new filing starts a new line.
  const windowPaths = (series: "nav" | "beforeFees") =>
    history.windows.map((w) => {
      const values = dates.map((_, i) => (i >= w.start && i <= w.end ? w[series][gap][basis][i - w.start] : null));
      return { key: w.quarter, d: path(values, model.y, w.start, w.end) };
    });
  const estimatePaths = windowPaths("nav");
  const grossPaths = windowPaths("beforeFees");
  const anchors = quarterNavs
    .map((q) => ({ ...q, i: dates.findIndex((d) => d >= q.asOf) }))
    .filter((q) => q.i >= start && q.i <= last);

  const indexAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const i = Math.round(start + ((px - PAD.l) / model.innerW) * model.span);
    return Math.min(last, Math.max(start, i));
  };

  const legend: { key: Key; label: string; color: string; shape: "line" | "dashed" | "dotted"; detail: string }[] = [
    { key: "price", label: `${ticker} share price`, color: PRICE_COLOR, shape: "line", detail: usd(price[last]) },
    { key: "estimate", label: `Estimated NAV · ${basisLabel}`, color: ESTIMATE_COLOR, shape: "line", detail: usd(estimate[last]) },
    { key: "gross", label: "Before fees", color: ESTIMATE_COLOR, shape: "dotted", detail: usd(gross[last]) },
    { key: "reported", label: "Last reported NAV", color: REPORTED_COLOR, shape: "dashed", detail: usd(reported[last]) },
  ];
  const keys = legend.map((l) => l.key);

  const hoverX = hover != null ? model.x(hover) : null;
  const seg = (active: boolean, i: number, n: number) =>
    `border px-2.5 py-1 text-[11px] ${i ? "-ml-px" : "rounded-l-sm"} ${i === n - 1 ? "rounded-r-sm" : ""} ${
      active ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
    }`;

  const monthEnds = dates
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => i === last || d.slice(0, 7) !== dates[i + 1]?.slice(0, 7));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {legend.map((l) => (
            <LegendChip
              key={l.key}
              on={vis.isOn(l.key)}
              onToggle={() => vis.toggle(l.key)}
              onOnly={() => vis.only(l.key, keys)}
              color={l.color}
              shape={l.shape}
              label={l.label}
              detail={l.detail}
            />
          ))}
        </div>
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
      <div className="mt-1">
        <LegendHint />
      </div>

      <div ref={boxRef} className="relative mt-2">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`${ticker} share price against estimated NAV, ${dayLabel(dates[start])} to ${dayLabel(dates[last])}. Latest: price ${usd(price[last])}, estimated NAV ${usd(estimate[last])}, ${pct(premEst[last], 1, true)} to it; last reported NAV ${usd(reported[last])}.`}
          className="block select-none"
          onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))}
          onPointerLeave={() => setHover(null)}
        >
          <text x={0} y={PAD.t - 10} fill={MUTED} fontSize="10">
            US$ per share
          </text>
          {model.axis ? (
            model.axis.ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={width - PAD.r} y1={model.y(t)} y2={model.y(t)} stroke={GRID} />
                <text x={PAD.l - 6} y={model.y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                  {usd(t, model.axis!.digits)}
                </text>
              </g>
            ))
          ) : (
            <text x={width / 2} y={PAD.t + MAIN_H / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above.
            </text>
          )}
          {model.axis && vis.isOn("reported") ? (
            <path d={stepPath(reported, model.y)} fill="none" stroke={REPORTED_COLOR} strokeWidth={1.5} strokeDasharray="5 3" />
          ) : null}
          {model.axis && vis.isOn("gross")
            ? grossPaths.map((p) => (
                <path key={p.key} d={p.d} fill="none" stroke={ESTIMATE_COLOR} strokeWidth={1.5} strokeDasharray="1.5 3" strokeLinecap="round" strokeOpacity={0.85} />
              ))
            : null}
          {model.axis && vis.isOn("estimate")
            ? estimatePaths.map((p) => <path key={p.key} d={p.d} fill="none" stroke={ESTIMATE_COLOR} strokeWidth={2} strokeLinejoin="round" />)
            : null}
          {model.axis && vis.isOn("estimate")
            ? anchors.map((a) => (
                <circle key={a.asOf} cx={model.x(a.i)} cy={model.y(a.nav)} r={3.5} fill="#ffffff" stroke={INK} strokeWidth={1.5}>
                  <title>{`NAV at ${dayLabel(a.asOf)}: ${usd(a.nav)}`}</title>
                </circle>
              ))
            : null}
          {model.axis && vis.isOn("price") ? (
            <path d={path(price, model.y)} fill="none" stroke={PRICE_COLOR} strokeWidth={2} strokeLinejoin="round" />
          ) : null}

          {/* Premium or discount on the same dates. */}
          <text x={0} y={model.pTop - 10} fill={MUTED} fontSize="10">
            Premium (+) or discount (−) to NAV
          </text>
          {model.pAxis
            ? model.pAxis.ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={width - PAD.r} y1={model.py(t)} y2={model.py(t)} stroke={Math.abs(t) < 1e-9 ? MUTED : GRID} />
                  <text x={PAD.l - 6} y={model.py(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                    {pct(t, Math.max(0, model.pAxis!.digits - 2))}
                  </text>
                </g>
              ))
            : null}
          {model.pAxis && vis.isOn("reported") ? (
            <path d={path(premRep, model.py)} fill="none" stroke={REPORTED_COLOR} strokeWidth={1.5} strokeDasharray="5 3" strokeLinejoin="round" />
          ) : null}
          {model.pAxis && vis.isOn("estimate") ? (
            <path d={path(premEst, model.py)} fill="none" stroke={ESTIMATE_COLOR} strokeWidth={2} strokeLinejoin="round" />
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
          {hoverX != null ? (
            <g>
              <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeOpacity={0.25} />
              {(
                [
                  ["price", price[hover!], PRICE_COLOR, model.y],
                  ["estimate", estimate[hover!], ESTIMATE_COLOR, model.y],
                  ["gross", gross[hover!], ESTIMATE_COLOR, model.y],
                  ["reported", reported[hover!], REPORTED_COLOR, model.y],
                  ["estimate", premEst[hover!], ESTIMATE_COLOR, model.py],
                  ["reported", premRep[hover!], REPORTED_COLOR, model.py],
                ] as [Key, number | null, string, (v: number) => number][]
              ).map(([k, v, color, f], j) =>
                v != null && vis.isOn(k) && (f === model.y ? model.axis : model.pAxis) ? (
                  <circle key={j} cx={hoverX} cy={f(v)} r={3} fill={color} stroke="#ffffff" strokeWidth={1.5} />
                ) : null,
              )}
            </g>
          ) : null}
        </svg>
        {hover != null && hoverX != null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-3 z-20 w-64 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug shadow-sm"
            style={hoverX > width * 0.6 ? { left: hoverX - 12, transform: "translateX(-100%)" } : { left: hoverX + 12 }}
          >
            <div className="font-semibold text-fg">{dayLabel(dates[hover])}</div>
            <ul className="mt-1 space-y-0.5 tabular-nums">
              {(
                [
                  [PRICE_COLOR, "line", `${ticker} close`, usd(price[hover])],
                  [ESTIMATE_COLOR, "line", "Estimated NAV", usd(estimate[hover])],
                  [ESTIMATE_COLOR, "dotted", "Before fees", usd(gross[hover])],
                  [REPORTED_COLOR, "dashed", `Reported NAV${history.reportedAsOf[hover] ? `, ${dayLabel(history.reportedAsOf[hover]!)}` : ""}`, usd(reported[hover])],
                ] as const
              ).map(([color, shape, label, value]) => (
                <li key={label} className="flex items-center gap-1.5">
                  <span className="inline-block w-3 shrink-0" style={{ borderTop: `2px ${shape === "line" ? "solid" : shape} ${color}` }} />
                  <span className="truncate text-fg-soft">{label}</span>
                  <span className="ml-auto whitespace-nowrap text-fg">{value}</span>
                </li>
              ))}
            </ul>
            <div className="mt-1.5 border-t border-rule pt-1 tabular-nums">
              <div className="flex justify-between text-fg-soft">
                <span>To estimated NAV</span>
                <span className="text-fg">{pct(premEst[hover], 1, true)}</span>
              </div>
              <div className="flex justify-between text-fg-soft">
                <span>To reported NAV</span>
                <span className="text-fg">{pct(premRep[hover], 1, true)}</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <details className="mt-3 text-[12px]">
        <summary className="cursor-pointer text-[11px] text-muted hover:text-fg">Month-end values as a table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[36rem] tabular-nums">
            <thead>
              <tr className="border-b border-rule text-[10px] uppercase tracking-wider text-muted">
                <th scope="col" className="py-1 pr-2 text-left font-semibold">
                  Date
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  {ticker} close
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  Estimated NAV
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  Before fees
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  To estimate
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  Reported NAV
                </th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">
                  To reported
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {monthEnds.map(({ d, i }) => (
                <tr key={d}>
                  <th scope="row" className="py-1 pr-2 text-left font-normal text-fg-soft">
                    {dayLabel(d)}
                  </th>
                  <td className="px-2 py-1 text-right text-fg">{usd(price[i])}</td>
                  <td className="px-2 py-1 text-right text-fg">{usd(estimate[i])}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{usd(gross[i])}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{pct(premEst[i], 1, true)}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{usd(reported[i])}</td>
                  <td className="px-2 py-1 text-right text-fg-soft">{pct(premRep[i], 1, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
