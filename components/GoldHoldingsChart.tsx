"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { niceStep } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { formatMonth } from "@/lib/inflation-stats";
import {
  DEFAULT_PINNED,
  MAX_PINNED,
  colorFor,
  initialPins,
  type GoldHoldingsView,
} from "@/lib/gold-flows";

const TOTAL = "TOTAL";
const TOTAL_NAME = "All central banks";
const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
const HEIGHT = 320;
const PAD = { l: 58, r: 14, t: 18, b: 26 };

const RANGES = [
  { id: "1Y", months: 12 },
  { id: "3Y", months: 36 },
  { id: "5Y", months: 60 },
  { id: "10Y", months: 120 },
  { id: "All", months: Number.POSITIVE_INFINITY },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

type Series = { key: string; name: string; color: string; values: (number | null)[]; isTotal: boolean };


function tonnes(n: number, digits = 0): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function pathFor(values: (number | null)[], from: number, to: number, x: (i: number) => number, y: (v: number) => number): string {
  let d = "";
  let pen = false;
  for (let i = from; i <= to; i++) {
    const v = values[i];
    if (v == null) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

export function GoldHoldingsChart({ view }: { view: GoldHoldingsView }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(320, measured ?? 960);
  const banksByCode = useMemo(() => new Map(view.banks.map((b) => [b.code, b])), [view]);
  const defaults = useMemo(() => DEFAULT_PINNED.filter((c) => banksByCode.has(c)), [banksByCode]);

  const [range, setRange] = useState<RangeId>("All");
  const [pins, setPins] = useState(() => initialPins(defaults));
  const vis = useHiddenSet(defaults);
  const [hover, setHover] = useState<number | null>(null);

  const series: Series[] = useMemo(
    () => [
      { key: TOTAL, name: TOTAL_NAME, color: INK, values: view.total, isTotal: true },
      ...pins.flatMap((p) => {
        const bank = banksByCode.get(p.code);
        return bank ? [{ key: p.code, name: bank.name, color: p.color, values: bank.values, isTotal: false }] : [];
      }),
    ],
    [pins, banksByCode, view.total],
  );
  const shown = series.filter((s) => vis.isOn(s.key));

  const n = view.months.length;
  const spanMonths = RANGES.find((r) => r.id === range)!.months;
  const i0 = Math.max(0, n - Math.min(n, spanMonths));
  const iEnd = n - 1;
  const partialFrom = view.partialFrom;

  const model = useMemo(() => {
    const innerW = width - PAD.l - PAD.r;
    const x = (i: number) => PAD.l + ((i - i0) / Math.max(1, iEnd - i0)) * innerW;
    const values = shown.flatMap((s) => s.values.slice(i0, iEnd + 1).filter((v): v is number => v != null));
    if (!values.length) return null;
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (hi - lo < Math.max(1e-6, Math.abs(hi) * 0.01)) {
      const pad = Math.max(0.5, Math.abs(hi) * 0.02);
      lo -= pad;
      hi += pad;
    }
    const step = niceStep(hi - lo, 5);
    const bottom = Math.floor(lo / step) * step;
    const top = Math.ceil(hi / step) * step;
    const plotH = HEIGHT - PAD.t - PAD.b;
    const y = (v: number) => PAD.t + ((top - v) / (top - bottom || 1)) * plotH;
    const digits = step < 1 ? Math.min(2, Math.ceil(-Math.log10(step))) : 0;
    const ticks: number[] = [];
    for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(digits)));

    const span = iEnd - i0;
    const xLabels: { i: number; text: string }[] = [];
    for (let i = i0; i <= iEnd; i++) {
      const [yr, mo] = view.months[i].split("-");
      if (span <= 24) {
        if (["01", "04", "07", "10"].includes(mo)) xLabels.push({ i, text: `${formatMonth(view.months[i])} ${yr.slice(2)}` });
      } else if (mo === "01" && (span <= 132 || Number(yr) % 2 === 0)) {
        xLabels.push({ i, text: yr });
      }
    }

    const lines = shown.map((s) => {
      if (s.isTotal && partialFrom != null && partialFrom > i0) {
        return {
          s,
          solid: pathFor(s.values, i0, Math.min(iEnd, partialFrom - 1), x, y),
          dashed: pathFor(s.values, partialFrom - 1, iEnd, x, y),
        };
      }
      if (s.isTotal && partialFrom != null) return { s, solid: "", dashed: pathFor(s.values, i0, iEnd, x, y) };
      return { s, solid: pathFor(s.values, i0, iEnd, x, y), dashed: "" };
    });
    const ends = shown.flatMap((s) => {
      for (let i = iEnd; i >= i0; i--) {
        const v = s.values[i];
        if (v != null) return [{ key: s.key, color: s.color, cx: x(i), cy: y(v) }];
      }
      return [];
    });
    return { x, y, ticks, digits, xLabels, lines, ends, innerW, plotH };
  }, [shown, width, i0, iEnd, partialFrom, view.months]);

  const allKeys = series.map((s) => s.key);
  const lastComplete = partialFrom != null ? partialFrom - 1 : iEnd;

  const pin = (code: string) => {
    const color = colorFor(code, pins.map((p) => p.color));
    if (!color || pins.some((p) => p.code === code)) return;
    setPins((prev) => [...prev, { code, color }]);
    vis.show(code);
  };
  const unpin = (code: string) => {
    setPins((prev) => prev.filter((p) => p.code !== code));
    vis.show(code);
  };

  const indexAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    const t = (px - PAD.l) / Math.max(1, width - PAD.l - PAD.r);
    return Math.max(i0, Math.min(iEnd, Math.round(i0 + t * (iEnd - i0))));
  };

  const hoverX = hover != null && model ? model.x(hover) : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Time range" className="inline-flex overflow-hidden rounded-sm border border-rule text-[11px]">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => setRange(r.id)}
              className={`border-r border-rule px-2.5 py-1 last:border-r-0 ${
                range === r.id ? "bg-fg font-semibold text-bg" : "bg-surface text-fg-soft hover:bg-bg hover:text-fg"
              }`}
            >
              {r.id === "All" ? `Since ${view.months[0].slice(0, 4)}` : r.id}
            </button>
          ))}
        </div>
        <BankPicker view={view} pins={pins.map((p) => p.code)} onPin={pin} onUnpin={unpin} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {series.map((s) => (
          <LegendChip
            key={s.key}
            on={vis.isOn(s.key)}
            onToggle={() => vis.toggle(s.key)}
            onOnly={() => vis.only(s.key, allKeys)}
            color={s.color}
            shape="line"
            label={s.name}
            detail={
              s.isTotal
                ? `${tonnes(view.total[lastComplete])} t`
                : `${tonnes(banksByCode.get(s.key)!.latest, banksByCode.get(s.key)!.latest < 10 ? 1 : 0)} t`
            }
          >
            {s.isTotal ? null : (
              <button
                type="button"
                aria-label={`Remove ${s.name} from the chart`}
                title={`Remove ${s.name}`}
                onClick={() => unpin(s.key)}
                className="border-l border-rule px-1.5 text-muted hover:bg-bg hover:text-fg"
              >
                ×
              </button>
            )}
          </LegendChip>
        ))}
        <LegendHint />
      </div>

      <div ref={boxRef} className="relative mt-2">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`Official gold holdings in tonnes, ${formatMonth(view.months[i0], "long")} to ${formatMonth(view.months[iEnd], "long")}: ${shown.map((s) => s.name).join(", ") || "nothing selected"}.`}
          className="block select-none"
          onPointerMove={(event) => setHover(indexAt(event.clientX, event.currentTarget))}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <pattern id="holdings-partial" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#faf8f2" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e3ddd0" strokeWidth="2" />
            </pattern>
          </defs>
          {model ? (
            <>
              {partialFrom != null && partialFrom <= iEnd ? (
                <g>
                  <rect
                    x={model.x(Math.max(i0, partialFrom - 0.5))}
                    y={PAD.t}
                    width={model.x(iEnd) - model.x(Math.max(i0, partialFrom - 0.5)) + 2}
                    height={model.plotH}
                    fill="url(#holdings-partial)"
                  />
                  <text x={width - PAD.r} y={PAD.t - 6} textAnchor="end" fill={MUTED} fontSize="10">
                    Partial reports
                  </text>
                </g>
              ) : null}
              {model.ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.l} x2={width - PAD.r} y1={model.y(t)} y2={model.y(t)} stroke={GRID} strokeWidth={1} />
                  <text x={PAD.l - 6} y={model.y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                    {tonnes(t, model.digits)}
                  </text>
                </g>
              ))}
              <text x={PAD.l - 6} y={PAD.t - 6} textAnchor="end" fill={MUTED} fontSize="10">
                t
              </text>
              {view.annotations
                .filter(() => shown.some((s) => s.key === TOTAL || s.key === "CHN"))
                .map((a) => {
                  const i = view.months.indexOf(a.month);
                  if (i < i0 || i > iEnd) return null;
                  const ax = model.x(i);
                  const anchor = ax > width * 0.7 ? "end" : "start";
                  return (
                    <g key={a.month}>
                      <line x1={ax} x2={ax} y1={PAD.t + 12} y2={HEIGHT - PAD.b} stroke={MUTED} strokeWidth={1.5} strokeDasharray="6 4" />
                      <text x={ax + (anchor === "start" ? 4 : -4)} y={PAD.t + 9} textAnchor={anchor} fill={MUTED} fontSize="10">
                        {a.label}
                      </text>
                    </g>
                  );
                })}
              {model.lines.map(({ s, solid, dashed }) => (
                <g key={s.key}>
                  {solid ? (
                    <path d={solid} fill="none" stroke={s.color} strokeWidth={s.isTotal ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
                  ) : null}
                  {dashed ? (
                    <path d={dashed} fill="none" stroke={s.color} strokeWidth={s.isTotal ? 2.5 : 2} strokeDasharray="5 4" strokeLinecap="round" />
                  ) : null}
                </g>
              ))}
              {hoverX != null ? (
                <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeOpacity={0.3} strokeWidth={1} />
              ) : null}
              {(hover == null
                ? model.ends
                : shown.flatMap((s) => {
                    const v = s.values[hover];
                    return v == null ? [] : [{ key: s.key, color: s.color, cx: model.x(hover), cy: model.y(v) }];
                  })
              ).map((d) => (
                <circle key={d.key} cx={d.cx} cy={d.cy} r={4} fill={d.color} stroke="#ffffff" strokeWidth={2} />
              ))}
              {model.xLabels.map((l) => (
                <g key={l.i}>
                  <line x1={model.x(l.i)} x2={model.x(l.i)} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 4} stroke={MUTED} />
                  <text x={model.x(l.i)} y={HEIGHT - 8} textAnchor="middle" fill={MUTED} fontSize="10" className="tabular-nums">
                    {l.text}
                  </text>
                </g>
              ))}
            </>
          ) : (
            <text x={width / 2} y={HEIGHT / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above, or add a central bank.
            </text>
          )}
        </svg>
        {hover != null && hoverX != null ? (
          <HoverCard
            view={view}
            index={hover}
            series={shown}
            left={hoverX}
            flip={hoverX > width * 0.6}
            partial={partialFrom != null && hover >= partialFrom}
          />
        ) : null}
      </div>
    </div>
  );
}

function HoverCard({
  view,
  index,
  series,
  left,
  flip,
  partial,
}: {
  view: GoldHoldingsView;
  index: number;
  series: Series[];
  left: number;
  flip: boolean;
  partial: boolean;
}) {
  const rows = [...series].sort((a, b) => (b.values[index] ?? -1) - (a.values[index] ?? -1));
  const carried = view.carried[index];
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute top-3 z-20 w-60 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug shadow-sm"
      style={flip ? { left: left - 12, transform: "translateX(-100%)" } : { left: left + 12 }}
    >
      <div className="font-semibold text-fg">
        {formatMonth(view.months[index], "long")}
        {partial ? <span className="ml-1 font-normal text-muted">(partial)</span> : null}
      </div>
      <ul className="mt-1 space-y-0.5 tabular-nums">
        {rows.map((s) => {
          const v = s.values[index];
          return (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 shrink-0" style={{ background: s.color }} />
              <span className="truncate text-fg-soft">{s.name}</span>
              <span className={`ml-auto ${v == null ? "text-muted" : "text-fg"}`}>
                {v == null ? "not reported" : `${tonnes(v, v < 10 ? 1 : 0)} t`}
              </span>
            </li>
          );
        })}
      </ul>
      {series.some((s) => s.isTotal) && carried > 0 ? (
        <p className="mt-1 text-[10px] text-muted">
          Total counts {tonnes(carried)} t at banks&rsquo; last reported holdings (not yet reported this month).
        </p>
      ) : null}
    </div>
  );
}

function BankPicker({
  view,
  pins,
  onPin,
  onUnpin,
}: {
  view: GoldHoldingsView;
  pins: string[];
  onPin: (code: string) => void;
  onUnpin: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const full = pins.length >= MAX_PINNED;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const list = q ? view.banks.filter((b) => b.name.toLowerCase().includes(q) || b.code.toLowerCase() === q) : view.banks;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-sm border border-rule bg-surface px-2.5 py-1 text-[11px] text-fg-soft hover:border-rule-strong hover:text-fg"
      >
        Add or remove central banks
        <span className="tabular-nums text-muted">
          {pins.length}/{MAX_PINNED}
        </span>
        <span aria-hidden className="text-muted">
          ▾
        </span>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Choose central banks"
          className="absolute right-0 z-30 mt-1 w-72 rounded-sm border border-rule bg-surface p-2 shadow-md"
        >
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${view.banks.length} central banks`}
            className="w-full rounded-sm border border-rule bg-bg px-2 py-1 text-[12px] text-fg placeholder:text-muted focus:border-rule-strong focus:outline-none"
          />
          <p className="mt-1.5 px-1 text-[10px] text-muted">
            Up to {MAX_PINNED} at once{full ? " — remove one to add another" : ""}. Sorted by latest holdings.
          </p>
          <ul className="mt-1 max-h-72 overflow-y-auto">
            {list.map((b) => {
              const pinned = pins.includes(b.code);
              const disabled = !pinned && full;
              return (
                <li key={b.code}>
                  <label
                    className={`flex items-center gap-2 rounded-sm px-1 py-1 text-[12px] ${
                      disabled ? "cursor-not-allowed text-muted" : "cursor-pointer text-fg-soft hover:bg-bg"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={pinned}
                      disabled={disabled}
                      onChange={() => (pinned ? onUnpin(b.code) : onPin(b.code))}
                    />
                    <span className="min-w-0 flex-1 truncate">{b.name}</span>
                    <span className="tabular-nums text-muted">
                      {tonnes(b.latest, b.latest < 10 ? 1 : 0)} t
                    </span>
                  </label>
                </li>
              );
            })}
            {!list.length ? <li className="px-1 py-2 text-[12px] text-muted">No match.</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
