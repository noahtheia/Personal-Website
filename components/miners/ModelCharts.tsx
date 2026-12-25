"use client";

import { useMemo, useState } from "react";
import { LegendChip, useElementWidth, useHiddenSet } from "@/components/charts/LegendToggle";
import { stepAxis } from "@/lib/chart-helpers";
import { num, usdM, usdOz, type MineResult } from "@/lib/gold-miners";

const INK = "#0a1628";
const UP = "#257de0";
const DOWN = "#f47230";

const WATERFALL_PAD = { l: 50, r: 8, t: 22, b: 34 };

/** NAV build-up: each step floats from the running total; totals sit on zero. */
export function NavWaterfall({ steps }: { steps: { label: string; value: number; total?: boolean }[] }) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>();
  const W = Math.max(300, width ?? 520);
  const H = 230;
  const model = useMemo(() => {
    let run = 0;
    const bars = steps.map((s) => {
      const from = s.total ? 0 : run;
      const to = s.total ? s.value : run + s.value;
      if (!s.total) run = to;
      return { ...s, from, to };
    });
    const axis = stepAxis(Math.min(0, ...bars.flatMap((b) => [b.from, b.to])), Math.max(1, ...bars.flatMap((b) => [b.from, b.to])), 4);
    const y = (v: number) => WATERFALL_PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * (H - WATERFALL_PAD.t - WATERFALL_PAD.b);
    const slot = (W - WATERFALL_PAD.l - WATERFALL_PAD.r) / bars.length;
    return { bars, axis, y, slot, barW: Math.min(64, slot * 0.62) };
  }, [steps, W]);
  const fmt = (v: number) => (Math.abs(model.axis.hi - model.axis.lo) >= 3000 ? `${num(v / 1000, 0)}B` : `${num(v, 0)}M`);
  return (
    <div ref={boxRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="NAV build-up from mines to equity value">
        {model.axis.ticks.map((t) => (
          <g key={t}>
            <line x1={WATERFALL_PAD.l} x2={W - WATERFALL_PAD.r} y1={model.y(t)} y2={model.y(t)} className="stroke-rule" strokeWidth={t === 0 ? 1 : 0.6} strokeDasharray={t === 0 ? undefined : "2 3"} />
            <text x={WATERFALL_PAD.l - 6} y={model.y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] tabular-nums">
              {fmt(t)}
            </text>
          </g>
        ))}
        <text x={WATERFALL_PAD.l - 6} y={WATERFALL_PAD.t - 10} textAnchor="end" className="fill-muted text-[10px]">
          US$
        </text>
        {model.bars.map((b, i) => {
          const x = WATERFALL_PAD.l + i * model.slot + (model.slot - model.barW) / 2;
          const top = model.y(Math.max(b.from, b.to));
          const h = Math.max(1, Math.abs(model.y(b.from) - model.y(b.to)));
          const color = b.total ? INK : b.value >= 0 ? UP : DOWN;
          return (
            <g key={b.label}>
              {i > 0 ? (
                <line
                  x1={x - (model.slot - model.barW)}
                  x2={x}
                  y1={model.y(b.total ? b.to : b.from)}
                  y2={model.y(b.total ? b.to : b.from)}
                  className="stroke-rule-strong"
                  strokeDasharray="2 2"
                />
              ) : null}
              <rect x={x} y={top} width={model.barW} height={h} fill={color}>
                <title>{`${b.label}: ${usdM(b.value)}`}</title>
              </rect>
              <text x={x + model.barW / 2} y={top - 5} textAnchor="middle" className="fill-fg text-[10px] font-semibold tabular-nums">
                {b.total ? usdM(b.value) : `${b.value >= 0 ? "+" : "−"}${usdM(Math.abs(b.value))}`}
              </text>
              <text x={x + model.barW / 2} y={H - 18} textAnchor="middle" className="fill-muted text-[10px]">
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Blended AISC against the gold price, one dollar axis. */
export function CostChart({ years, aisc, gold, markYear }: { years: number[]; aisc: (number | null)[]; gold: number; markYear: number }) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>();
  const vis = useHiddenSet();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(300, width ?? 720);
  const H = 200;
  const PAD = { l: 52, r: 12, t: 28, b: 24 };
  const showAisc = vis.isOn("aisc");
  const showGold = vis.isOn("gold");
  const vals = [...(showAisc ? aisc.filter((v): v is number => v != null) : []), ...(showGold ? [gold] : [])];
  const axis = stepAxis(Math.min(0, ...vals), Math.max(1000, ...vals) * 1.05, 4);
  const y = (v: number) => PAD.t + ((axis.hi - v) / (axis.hi - axis.lo || 1)) * (H - PAD.t - PAD.b);
  const slot = (W - PAD.l - PAD.r) / years.length;
  const x = (i: number) => PAD.l + slot * (i + 0.5);
  let d = "";
  aisc.forEach((v, i) => {
    if (v == null) return;
    d += `${d && aisc[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const labelEvery = years.length > 12 ? (W < 560 ? 5 : 2) : 1;
  const hv = hover != null ? aisc[hover] : null;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        <LegendChip on={showAisc} onToggle={() => vis.toggle("aisc")} onOnly={() => vis.only("aisc", ["aisc", "gold"])} color={UP} shape="line" label="Blended AISC" />
        <LegendChip on={showGold} onToggle={() => vis.toggle("gold")} onOnly={() => vis.only("gold", ["aisc", "gold"])} color={INK} shape="dashed" label={`Gold US$${num(gold)}`} />
      </div>
      <div ref={boxRef} className="relative mt-2">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="Blended AISC by year against the gold price" onPointerLeave={() => setHover(null)}>
          {axis.ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="stroke-rule" strokeWidth={t === 0 ? 1 : 0.6} strokeDasharray={t === 0 ? undefined : "2 3"} />
              <text x={PAD.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] tabular-nums">
                {num(t)}
              </text>
            </g>
          ))}
          <text x={PAD.l - 8} y={PAD.t - 16} textAnchor="end" className="fill-muted text-[10px]">
            US$/oz
          </text>
          {years.map((yr, i) => (
            <g key={yr}>
              <rect x={PAD.l + i * slot} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} fill={hover === i ? "rgba(10,22,40,0.05)" : "transparent"} onPointerEnter={() => setHover(i)} onPointerMove={() => setHover(i)} />
              {i % labelEvery === 0 ? (
                <text x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted text-[10px] tabular-nums">
                  {labelEvery > 1 ? `’${String(yr).slice(2)}` : yr}
                </text>
              ) : null}
            </g>
          ))}
          {showGold ? <line x1={PAD.l} x2={W - PAD.r} y1={y(gold)} y2={y(gold)} stroke={INK} strokeWidth={1.5} strokeDasharray="5 4" pointerEvents="none" /> : null}
          {showAisc && d ? <path d={d} fill="none" stroke={UP} strokeWidth={2.25} strokeLinejoin="round" pointerEvents="none" /> : null}
          {showAisc
            ? aisc.map((v, i) =>
                v != null && years[i] < markYear ? <circle key={i} cx={x(i)} cy={y(v)} r={2.5} fill={UP} pointerEvents="none" /> : null,
              )
            : null}
        </svg>
        {hover != null ? (
          <div className="pointer-events-none absolute top-0 z-10 rounded-sm border border-rule bg-surface px-2.5 py-1.5 text-[11px] tabular-nums shadow-sm" style={{ left: Math.min(Math.max(0, x(hover) + 10), W - 170) }}>
            <div className="font-semibold text-fg">{years[hover]}</div>
            <div className="text-fg-soft">AISC {usdOz(hv)}</div>
            <div className="text-fg-soft">Margin {hv != null ? `US$${num(gold - hv)}` : "—"}</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** One row per mine: build years outlined, production years filled. */
export function MineTimeline({ mines, years, colors }: { mines: MineResult[]; years: number[]; colors: Record<string, string> }) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>();
  const W = Math.max(300, width ?? 720);
  const LABEL = Math.min(170, W * 0.32);
  const ROW = 22;
  const H = mines.length * ROW + 30;
  const slot = (W - LABEL - 8) / years.length;
  const labelEvery = years.length > 12 ? (W < 560 ? 5 : 2) : 1;
  return (
    <div ref={boxRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="When each mine is being built and producing">
        {mines.map((m, r) => {
          const yTop = r * ROW + 4;
          return (
            <g key={m.key}>
              <text x={LABEL - 8} y={yTop + ROW / 2 - 2} textAnchor="end" dominantBaseline="middle" className="fill-fg-soft text-[11px]">
                {m.mine.name.length > 26 ? m.mine.name.slice(0, 25) + "…" : m.mine.name}
              </text>
              {m.years.map((y, i) => {
                if (y.build <= 0 && y.koz <= 0) return null;
                const x = LABEL + i * slot + 1;
                return y.koz > 0 ? (
                  <rect key={y.year} x={x} y={yTop} width={slot - 2} height={ROW - 8} fill={colors[m.key]} opacity={0.4 + 0.6 * (m.peakKoz ? y.koz / m.peakKoz : 1)}>
                    <title>{`${m.mine.name} ${y.year}: ${num(y.koz)} koz attributable`}</title>
                  </rect>
                ) : (
                  <rect key={y.year} x={x + 0.75} y={yTop + 0.75} width={slot - 3.5} height={ROW - 9.5} fill="none" stroke={colors[m.key]} strokeWidth={1.5} strokeDasharray="3 2">
                    <title>{`${m.mine.name} ${y.year}: building, ${usdM(y.build)} attributable`}</title>
                  </rect>
                );
              })}
            </g>
          );
        })}
        {years.map((yr, i) =>
          i % labelEvery === 0 ? (
            <text key={yr} x={LABEL + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="fill-muted text-[10px] tabular-nums">
              {labelEvery > 1 ? `’${String(yr).slice(2)}` : yr}
            </text>
          ) : null,
        )}
      </svg>
      <p className="mt-1 flex flex-wrap gap-x-4 text-[10px] text-muted">
        <span>
          <span className="mr-1 inline-block h-2 w-3 rounded-sm bg-fg-soft align-middle" /> Producing (darker = closer to peak)
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-3 rounded-sm border border-dashed border-fg-soft align-middle" /> Building
        </span>
      </p>
    </div>
  );
}
