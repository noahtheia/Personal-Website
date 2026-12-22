"use client";

// Reported YC Demo Day valuations by batch, the blended estimate through them, the US seed market and the
// model's 2015–18 reference price. Every mark has its own tooltip.

import { useRef, useState } from "react";
import { MODEL_REF, SEEDM, SEEDR, VAL, VALG, valMid } from "@/lib/rvii-returns/data";
import { seedMedianTip, seedRangeTip, valGroupTip, valLabels, valTip, type MarkTip } from "@/lib/rvii-returns/text";
import { AXIS_TEXT, ChartCard, GRID, INK, LABEL, LIGHT, Legend, MUTED, SURFACE, Tip, VAL_DOT, VAL_LINE, useChartWidth, useCloseOutside } from "./kit";

export function ValChart() {
  const [ref, W] = useChartWidth();
  const [tip, setTip] = useState<{ cx: number; cy: number; t: MarkTip } | null>(null);
  const area = useRef<SVGSVGElement>(null);
  useCloseOutside(tip != null, area, () => setTip(null));
  const narrow = W < 520;
  const Hh = 320,
    pl = 40,
    pr = narrow ? 44 : 96,
    pt = 14,
    pb = 26,
    x0 = 2010.8,
    x1 = 2026.8,
    ymax = 45;
  const xs = (x: number) => pl + ((x - x0) / (x1 - x0)) * (W - pl - pr),
    ys = (v: number) => pt + (1 - v / ymax) * (Hh - pt - pb);
  const L = valLabels(narrow);
  // Every year when four-digit labels fit (about 30px a year); every other year when they don't. Narrow
  // charts keep the artifact's 'YY labels every three years.
  const perYear = (W - pl - pr) / (x1 - x0);
  const years: number[] = [];
  for (let y = 2011; y <= 2026; y += narrow ? 3 : perYear < 30 ? 2 : 1) years.push(y);
  const g15 = VALG.find((g) => g.y === "2015")!,
    gl = VALG[VALG.length - 1],
    lm = SEEDM[SEEDM.length - 1];
  // Hit targets, in the artifact's order: blended estimates, reported figures, seed medians, seed ranges.
  const hits: { cx: number; cy: number; t: MarkTip }[] = [
    ...VALG.map((g) => ({ cx: xs(g.x), cy: ys(g.v), t: valGroupTip(g) })),
    ...VAL.map((r) => ({ cx: xs(r[0]), cy: ys(valMid(r)), t: valTip(r) })),
    ...SEEDM.map((s) => ({ cx: xs(s[0]), cy: ys(s[1]), t: seedMedianTip(s) })),
    ...SEEDR.map((s) => ({ cx: xs(s[0]), cy: ys(Math.sqrt(s[1] * s[2])), t: seedRangeTip(s) })),
  ];
  return (
    <ChartCard
      title="YC Demo Day valuations by batch ($M post-money)"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: VAL_LINE, width: 3 }, label: "YC: blended estimate" },
            { key: { kind: "dot", color: VAL_DOT }, label: "YC: reported figure" },
            { key: { kind: "dot", color: VAL_DOT, hollow: true }, label: "YC: figure with no stated source" },
            { key: { kind: "line", color: LIGHT, dash: "6 4" }, label: "US seed market (Carta median; ranges are typical note caps)" },
            { key: { kind: "line", color: MUTED }, label: "Model's 2015–18 reference price" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg
          ref={area}
          width={W}
          height={Hh}
          viewBox={`0 0 ${W} ${Hh}`}
          role="img"
          aria-label="Reported YC Demo Day valuations by batch, 2014 to 2026, with the US seed market for comparison"
          className="block select-none overflow-visible"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setTip(null);
          }}
        >
          {[0, 10, 20, 30, 40].map((v) => (
            <g key={v}>
              <line x1={pl} x2={xs(x1)} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {"$" + v + "M"}
              </text>
            </g>
          ))}
          {years.map((y) => (
            <text key={y} x={xs(y + 0.5)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {narrow ? "'" + String(y).slice(2) : y}
            </text>
          ))}
          <text x={xs(2018.3)} y={ys(35)} textAnchor="middle" fill={MUTED} fontSize={11} fontStyle="italic">
            {L.gap}
          </text>
          <line x1={xs(MODEL_REF.from)} x2={xs(MODEL_REF.to)} y1={ys(MODEL_REF.value)} y2={ys(MODEL_REF.value)} stroke={MUTED} strokeWidth={2} />
          <text x={xs(MODEL_REF.to) + 6} y={ys(MODEL_REF.value) + 4} {...LABEL} fill={MUTED}>
            {L.model}
          </text>
          {SEEDR.map(([x, lo, hi]) => (
            <g key={x}>
              <line x1={xs(x)} x2={xs(x)} y1={ys(lo)} y2={ys(hi)} stroke={LIGHT} strokeWidth={2} strokeLinecap="round" />
              <circle cx={xs(x)} cy={ys(Math.sqrt(lo * hi))} r={3} fill={LIGHT} />
            </g>
          ))}
          {SEEDM.map(([x, v], i) =>
            i ? (
              <line key={x} x1={xs(SEEDM[i - 1][0])} x2={xs(x)} y1={ys(SEEDM[i - 1][1])} y2={ys(v)} stroke={LIGHT} strokeWidth={2} strokeDasharray={i === 1 ? "2 4" : "6 4"} />
            ) : null,
          )}
          {SEEDM.map(([x, v]) => (
            <circle key={x} cx={xs(x)} cy={ys(v)} r={4} fill={LIGHT} stroke={SURFACE} strokeWidth={1.5} />
          ))}
          <text x={xs(x1) + 6} y={ys(lm[1]) + 4} {...LABEL} fill={MUTED}>
            {L.seed}
          </text>
          {VALG.map((g, i) => {
            if (!i) return null;
            const p = VALG[i - 1],
              gap = g.x - p.x > 3;
            return (
              <line
                key={g.y}
                x1={xs(p.x)}
                x2={xs(g.x)}
                y1={ys(p.v)}
                y2={ys(g.v)}
                stroke={VAL_LINE}
                strokeWidth={gap ? 2 : 3}
                strokeDasharray={gap ? "2 5" : undefined}
                strokeLinecap="round"
              />
            );
          })}
          {VAL.map((r) => {
            const x = xs(r[0]);
            if (r[8] === "rng")
              return (
                <g key={r[0]}>
                  <line x1={x} x2={x} y1={ys(r[2] as number)} y2={ys(r[3] as number)} stroke={VAL_DOT} strokeWidth={2} strokeLinecap="round" />
                  <circle cx={x} cy={ys(valMid(r))} r={4.5} fill={VAL_DOT} stroke={SURFACE} strokeWidth={1.5} />
                </g>
              );
            return r[8] === "un" ? (
              <circle key={r[0]} cx={x} cy={ys(r[1] as number)} r={4.5} fill={SURFACE} stroke={VAL_DOT} strokeWidth={1.75} />
            ) : (
              <circle key={r[0]} cx={x} cy={ys(r[1] as number)} r={4.5} fill={VAL_DOT} stroke={SURFACE} strokeWidth={1.5} />
            );
          })}
          <text x={xs(g15.x)} y={ys(6.5) + 22} textAnchor="middle" {...LABEL}>
            {L.y2015}
          </text>
          <text x={xs(x1) + 6} y={ys(gl.v) + 4} {...LABEL}>
            {L.last}
          </text>
          {hits.map((h, i) => (
            <circle
              key={i}
              cx={h.cx}
              cy={h.cy}
              r={11}
              fill="transparent"
              onPointerEnter={() => setTip(h)}
              onPointerDown={() => setTip(h)}
              onPointerLeave={(e) => {
                if (e.pointerType !== "touch") setTip(null);
              }}
            />
          ))}
          {tip ? <circle cx={tip.cx} cy={tip.cy} r={7.5} fill="none" stroke={INK} strokeOpacity={0.45} pointerEvents="none" /> : null}
        </svg>
        {tip ? (
          <Tip
            x={tip.cx}
            top={tip.cy > 110 ? tip.cy - 12 : tip.cy + 12}
            above={tip.cy > 110}
            width={W}
            titled={false}
            lines={[
              <>
                <span className="font-semibold text-fg">{tip.t.title}</span>: {tip.t.value}
              </>,
              ...tip.t.notes,
            ]}
          />
        ) : null}
      </div>
    </ChartCard>
  );
}
