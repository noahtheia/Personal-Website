"use client";

import { useMemo, useState } from "react";
import { stepAxis } from "@/lib/chart-helpers";
import { LegendChip, LegendHint, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import {
  MARKETS,
  YIELD_YEARS,
  inMarket,
  num,
  yieldIndex,
  type CompsRow,
  type Market,
  type Tier,
  type YieldIndexLine,
  type YieldYear,
} from "@/lib/gold-miners";

const INK = "#0a1628";
const MUTED = "#5a6478";
const GRID = "#e5e1d6";
const HEIGHT = 300;
const PAD = { l: 52, r: 24, t: 22, b: 28 };

const GROUP: Record<Tier | "All", { label: string; color: string }> = {
  All: { label: "All companies", color: INK },
  Senior: { label: "Seniors", color: "#257de0" },
  "Mid-tier": { label: "Mid-tiers", color: "#f47230" },
  Junior: { label: "Juniors", color: "#00b894" },
  Developer: { label: "Developers", color: "#f2a600" },
  Royalty: { label: "Royalty & streaming", color: "#6a4ce2" },
};

/** Percent with a true minus sign: 8.4%, −3.1%. */
function signed(v: number | null, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const r = Number((v * 100).toFixed(digits));
  return `${r < 0 ? "−" : ""}${Math.abs(r).toFixed(digits)}%`;
}

const yearLabel = (y: YieldYear) => `${y}E`;

export function YieldIndexChart({ rows, gold }: { rows: CompsRow[]; gold: number }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const width = Math.max(320, measured ?? 960);
  const [market, setMarket] = useState<Market>("All");
  const vis = useHiddenSet();
  const [hover, setHover] = useState<number | null>(null);

  const pool = useMemo(() => rows.filter((r) => inMarket(r, market)), [rows, market]);
  const lines = useMemo(() => yieldIndex(pool), [pool]);
  const shown = lines.filter((l) => vis.isOn(l.key));
  const allKeys = lines.map((l) => l.key);

  const model = useMemo(() => {
    const values = shown.flatMap((l) => YIELD_YEARS.map((y) => l.median[y]).filter((v): v is number => v != null));
    if (!values.length) return null;
    // Yield reads against zero, so zero is always on the axis.
    const axis = stepAxis(Math.min(0, ...values), Math.max(0, ...values), 5);
    const innerW = width - PAD.l - PAD.r;
    // Three years: keep the points off the edges so the end markers and labels fit.
    const x = (i: number) => PAD.l + innerW * (0.08 + (0.84 * i) / (YIELD_YEARS.length - 1));
    const plotH = HEIGHT - PAD.t - PAD.b;
    const y = (v: number) => PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * plotH;
    const digits = Math.max(0, axis.digits - 2);
    return { x, y, axis, digits, innerW };
  }, [shown, width]);

  const pathFor = (l: YieldIndexLine) => {
    if (!model) return "";
    let d = "";
    let pen = false;
    YIELD_YEARS.forEach((yr, i) => {
      const v = l.median[yr];
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${model.x(i).toFixed(1)} ${model.y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const indexAt = (clientX: number, svg: SVGSVGElement) => {
    if (!model) return null;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    YIELD_YEARS.forEach((_, i) => {
      if (Math.abs(model.x(i) - px) < Math.abs(model.x(best) - px)) best = i;
    });
    return best;
  };

  const hoverX = hover != null && model ? model.x(hover) : null;
  const total = lines.find((l) => l.key === "All");

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Companies in the index, by listing" className="flex items-center">
          {MARKETS.map((m, i) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={market === m.id}
              onClick={() => {
                setMarket(m.id);
                setHover(null);
              }}
              title={m.title}
              className={`border px-2.5 py-1 text-[11px] ${i ? "-ml-px" : "rounded-l-sm"} ${i === MARKETS.length - 1 ? "rounded-r-sm" : ""} ${
                market === m.id ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
              }`}
            >
              {m.label}
              <span className={`ml-1.5 tabular-nums ${market === m.id ? "opacity-70" : "text-muted"}`}>
                {rows.filter((r) => inMarket(r, m.id)).length}
              </span>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted">
          {total ? `${total.count[YIELD_YEARS[0]]} companies with a market value` : "No companies"} · gold flat at US${num(gold)}/oz
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {lines.map((l) => (
          <LegendChip
            key={l.key}
            on={vis.isOn(l.key)}
            onToggle={() => vis.toggle(l.key)}
            onOnly={() => vis.only(l.key, allKeys)}
            color={GROUP[l.key].color}
            shape="line"
            label={GROUP[l.key].label}
            detail={`${signed(l.median[YIELD_YEARS[0]])} → ${signed(l.median[YIELD_YEARS[YIELD_YEARS.length - 1]])}`}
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
          aria-label={`Median model free cash flow yield, ${yearLabel(YIELD_YEARS[0])} to ${yearLabel(YIELD_YEARS[YIELD_YEARS.length - 1])}: ${
            shown.map((l) => `${GROUP[l.key].label} ${YIELD_YEARS.map((y) => signed(l.median[y])).join(", ")}`).join("; ") || "nothing selected"
          }.`}
          className="block select-none"
          onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))}
          onPointerLeave={() => setHover(null)}
        >
          {model ? (
            <>
              {model.axis.ticks.map((t) => (
                <g key={t}>
                  <line
                    x1={PAD.l}
                    x2={width - PAD.r}
                    y1={model.y(t)}
                    y2={model.y(t)}
                    stroke={Math.abs(t) < 1e-9 ? MUTED : GRID}
                    strokeWidth={1}
                  />
                  <text x={PAD.l - 6} y={model.y(t) + 3} textAnchor="end" fill={MUTED} fontSize="10" className="tabular-nums">
                    {signed(t, model.digits)}
                  </text>
                </g>
              ))}
              <text x={0} y={PAD.t - 10} textAnchor="start" fill={MUTED} fontSize="10">
                FCF / market cap
              </text>
              {hoverX != null ? <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={HEIGHT - PAD.b} stroke={INK} strokeOpacity={0.25} /> : null}
              {shown.map((l) => (
                <path
                  key={l.key}
                  d={pathFor(l)}
                  fill="none"
                  stroke={GROUP[l.key].color}
                  strokeWidth={l.key === "All" ? 2.75 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
              {shown.flatMap((l) =>
                YIELD_YEARS.map((yr, i) => {
                  const v = l.median[yr];
                  if (v == null) return null;
                  const active = hover === i;
                  return (
                    <circle
                      key={`${l.key}-${yr}`}
                      cx={model.x(i)}
                      cy={model.y(v)}
                      r={active ? 4.5 : l.key === "All" ? 4 : 3}
                      fill={GROUP[l.key].color}
                      stroke="#ffffff"
                      strokeWidth={2}
                    />
                  );
                }),
              )}
              {total && vis.isOn("All")
                ? YIELD_YEARS.map((yr, i) => {
                    const v = total.median[yr];
                    if (v == null || hover != null) return null;
                    return (
                      <text
                        key={yr}
                        x={model.x(i)}
                        y={model.y(v) - 9}
                        textAnchor="middle"
                        fill={INK}
                        stroke="#ffffff"
                        strokeWidth={3}
                        paintOrder="stroke"
                        fontSize="11"
                        fontWeight={600}
                        className="tabular-nums"
                      >
                        {signed(v)}
                      </text>
                    );
                  })
                : null}
              {YIELD_YEARS.map((yr, i) => (
                <g key={yr}>
                  <line x1={model.x(i)} x2={model.x(i)} y1={HEIGHT - PAD.b} y2={HEIGHT - PAD.b + 4} stroke={MUTED} />
                  <text x={model.x(i)} y={HEIGHT - 9} textAnchor="middle" fill={MUTED} fontSize="10" className="tabular-nums">
                    {yearLabel(yr)}
                  </text>
                </g>
              ))}
            </>
          ) : (
            <text x={width / 2} y={HEIGHT / 2} textAnchor="middle" fill={MUTED} fontSize="12">
              Nothing selected. Turn on a key above.
            </text>
          )}
        </svg>
        {hover != null && hoverX != null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-3 z-20 w-60 rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug shadow-sm"
            style={hoverX > width * 0.6 ? { left: hoverX - 12, transform: "translateX(-100%)" } : { left: hoverX + 12 }}
          >
            <div className="font-semibold text-fg">{yearLabel(YIELD_YEARS[hover])} median FCF yield</div>
            <ul className="mt-1 space-y-0.5 tabular-nums">
              {[...shown]
                .sort((a, b) => (b.median[YIELD_YEARS[hover]] ?? -Infinity) - (a.median[YIELD_YEARS[hover]] ?? -Infinity))
                .map((l) => (
                  <li key={l.key} className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-3 shrink-0" style={{ background: GROUP[l.key].color }} />
                    <span className="truncate text-fg-soft">{GROUP[l.key].label}</span>
                    <span className="ml-auto whitespace-nowrap text-fg">
                      {signed(l.median[YIELD_YEARS[hover]])}
                      <span className="ml-1 text-muted">n={l.count[YIELD_YEARS[hover]]}</span>
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
