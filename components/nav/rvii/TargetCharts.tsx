"use client";

// The 15% target section's charts: the discount to NAV a buyer needs, by entry valuation (expected
// outcome), and from the 1,000 simulated portfolios the chance of 15% by entry valuation and the share of
// runs at or above each IRR.

import { DDF_TVPI, TGT } from "@/lib/rvii-returns/data";
import { discAt, type Curves, type DiscCurve, type SimCurve } from "@/lib/rvii-returns/model";
import type { SimBundle } from "@/lib/rvii-returns/view";
import { buyerAt, chanceTip, discLabels, discTip, pxLegend, shareLabels, shareTip } from "@/lib/rvii-returns/text";
import { AXIS_TEXT, ChartCard, Crosshair, GRID, INK, LABEL, Legend, MUTED, S1, S2, SURFACE, Tip, linePath, useChartWidth, useHover } from "./kit";

export function DiscChart({ D, C, px, entry }: { D: DiscCurve; C: Curves; px: number; entry: number }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const narrow = W < 520;
  const Hh = 300,
    pl = 44,
    pr = narrow ? 14 : 118,
    pt = 14,
    pb = 26,
    x0 = 10,
    x1 = 60,
    ymin = -30,
    ymax = 100;
  const dc = discAt,
    xs = (e: number) => pl + ((e - x0) / (x1 - x0)) * (W - pl - pr),
    ys = (v: number) => pt + ((ymax - v) / (ymax - ymin)) * (Hh - pt - pb);
  const L = discLabels(D, px, entry, x1);
  const grid: number[] = [];
  for (let v = ymin; v <= ymax; v += 10) grid.push(v);
  const xTicks: number[] = [];
  for (let e = x0; e <= x1; e += W < 420 ? 10 : 5) xTicks.push(e);
  const today = dc(px);
  const path = (arr: number[]) => {
    const pts: [number, number][] = [];
    for (let e = x0; e <= x1; e++) pts.push([xs(e), ys(dc(arr[e - 10]))]);
    return linePath(pts);
  };
  const ci = L.cross;
  const yA = ys(dc(D.pi[x1 - 10])),
    yB = ys(dc(D.pm[x1 - 10])),
    sp = Math.max(0, (14 - Math.abs(yB - yA)) / 2),
    up = yA < yB ? -1 : 1;
  const read = (p: number) => Math.min(x1, Math.max(x0, Math.round(x0 + ((p - pl) / (xs(x1) - pl)) * (x1 - x0))));
  const lft = xs(entry) > pl + (xs(x1) - pl) * 0.55;
  return (
    <ChartCard
      title="Discount to NAV needed for a 15% IRR, by entry valuation"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "15% IRR" },
            { key: { kind: "line", color: S2 }, label: `Demo Day funds' ${DDF_TVPI}x median multiple` },
            { key: { kind: "line", color: MUTED, dash: "6 4", width: 1.5 }, label: `Your price: ${pxLegend(px)}` },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="Discount to NAV a buyer needs for a 15% IRR, by RVII entry valuation" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {grid.map((v) => (
            <g key={v}>
              <line x1={pl} x2={xs(x1)} y1={ys(v)} y2={ys(v)} stroke={v === 0 ? MUTED : GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v + "%"}
              </text>
            </g>
          ))}
          {xTicks.map((e) => (
            <text key={e} x={xs(e)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {e % 10 && W < 640 ? "" : "$" + e + "M"}
            </text>
          ))}
          <line x1={pl} x2={xs(x1)} y1={ys(today)} y2={ys(today)} stroke={MUTED} strokeWidth={1.5} strokeDasharray="6 4" />
          <path d={path(D.pm)} fill="none" stroke={S2} strokeWidth={2} strokeLinejoin="round" />
          <path d={path(D.pi)} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          {ci != null && ci <= x1 ? (
            <>
              <circle cx={xs(ci)} cy={ys(today)} r={4.5} fill={SURFACE} stroke={S1} strokeWidth={2} />
              <line x1={xs(ci)} x2={xs(ci)} y1={ys(today) + 5} y2={ys(26)} stroke={INK} strokeOpacity={0.6} strokeWidth={1} />
              <text x={xs(ci) + (narrow ? -20 : 4)} y={ys(22)} {...LABEL}>
                {narrow ? L.crossShort : L.crossText}
              </text>
            </>
          ) : null}
          {!narrow ? (
            <>
              <text x={xs(x1) + 7} y={yA + 4 + up * sp} {...LABEL}>
                {L.irr}
              </text>
              <text x={xs(x1) + 7} y={yB + 4 - up * sp} {...LABEL}>
                {L.tvpi}
              </text>
              <text x={xs(x1) + 7} y={ys(today) + 4} {...LABEL} fill={MUTED}>
                {L.today}
              </text>
            </>
          ) : null}
          {entry <= x1 ? (
            <>
              <line x1={xs(entry)} x2={xs(entry)} y1={pt} y2={Hh - pb} stroke={INK} strokeDasharray="2 3" />
              <text x={lft ? xs(entry) - 6 : xs(entry) + 6} y={pt + 12} textAnchor={lft ? "end" : "start"} {...LABEL}>
                {narrow ? L.entryShort : L.entry}
              </text>
              {(
                [
                  [D.pi[entry - 10], S1],
                  [D.pm[entry - 10], S2],
                ] as const
              ).map(([p, c]) => (
                <circle key={c} cx={xs(entry)} cy={ys(dc(p))} r={4.5} fill={c} stroke={SURFACE} strokeWidth={2} />
              ))}
            </>
          ) : (
            <text x={xs(x1)} y={pt + 12} textAnchor="end" {...LABEL}>
              {L.entry}
            </text>
          )}
          {hover != null ? <Crosshair x={xs(hover)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={30} width={W} lines={discTip(D, C, px, hover)} /> : null}
      </div>
    </ChartCard>
  );
}

/** Share of simulated portfolios with a 15% IRR, every $4M of entry valuation, for both buyers. */
export function ChanceChart({ curve, sim }: { curve: SimCurve; sim: SimBundle }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const { entry, px } = sim.state,
    o = sim.at;
  const Hh = 280,
    pl = 40,
    pr = 14,
    pt = 12,
    pb = 26,
    x0 = 12,
    x1 = 100;
  const xs = (e: number) => pl + ((e - x0) / (x1 - x0)) * (W - pl - pr),
    ys = (v: number) => pt + (1 - v / 100) * (Hh - pt - pb);
  const xTicks: number[] = [];
  for (let e = 20; e <= 100; e += W < 520 ? 20 : 10) xTicks.push(e);
  const path = (a: number[]) => linePath(curve.xs.map((e, i) => [xs(e), ys(a[i] * 100)]));
  const read = (p: number) => Math.min(x1, Math.max(x0, Math.round(x0 + ((p - pl) / (W - pl - pr)) * (x1 - x0))));
  return (
    <ChartCard
      title="Chance of a 15% IRR, by entry valuation"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "IPO buyer at $25" },
            { key: { kind: "line", color: S2 }, label: buyerAt(px) },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="Share of simulated portfolios that give a 15% IRR, by entry valuation" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={pl} x2={W - pr} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v + "%"}
              </text>
            </g>
          ))}
          {xTicks.map((e) => (
            <text key={e} x={xs(e)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {"$" + e + "M"}
            </text>
          ))}
          <path d={path(curve.mkt)} fill="none" stroke={S2} strokeWidth={2} strokeLinejoin="round" />
          <path d={path(curve.ipo)} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          <line x1={xs(entry)} x2={xs(entry)} y1={pt} y2={Hh - pb} stroke={INK} strokeDasharray="2 3" />
          {(
            [
              [o.pMkt, S2],
              [o.pIpo, S1],
            ] as const
          ).map(([p, col]) => (
            <circle key={col} cx={xs(entry)} cy={ys(p * 100)} r={4.5} fill={col} stroke={SURFACE} strokeWidth={2} />
          ))}
          {hover != null ? <Crosshair x={xs(hover)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={20} width={W} lines={chanceTip(curve, px, hover)} /> : null}
      </div>
    </ChartCard>
  );
}

/** Share of the 1,000 simulated portfolios at or above each IRR, at the entry valuation set at the top. */
export function ShareChart({ sim }: { sim: SimBundle }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const { px } = sim.state,
    o = sim.at;
  const Hh = 300,
    pl = 40,
    pr = 14,
    pt = 12,
    pb = 26,
    x0 = -0.15,
    x1 = 0.35;
  const xs = (v: number) => pl + ((Math.min(x1, Math.max(x0, v)) - x0) / (x1 - x0)) * (W - pl - pr),
    ys = (v: number) => pt + (1 - v / 100) * (Hh - pt - pb);
  const xTicks: number[] = [];
  for (let v = -0.1; v <= 0.351; v += W < 520 ? 0.1 : 0.05) xTicks.push(v);
  const cdf = (a: number[]) => {
    const b = [...a].sort((x, y) => x - y),
      n = b.length,
      pts: [number, number][] = [];
    for (let k = 0; k <= 100; k++) {
      const v = x0 + ((x1 - x0) * k) / 100;
      let c = 0;
      while (c < n && b[c] < v) c++;
      pts.push([xs(v), ys(((n - c) / n) * 100)]);
    }
    return linePath(pts);
  };
  const L = shareLabels(o, px);
  const color = { ipo: S1, mkt: S2 };
  const close = Math.abs(o.pIpo - o.pMkt) < 0.12,
    top = ys(Math.max(o.pIpo, o.pMkt) * 100);
  const read = (p: number) => {
    const v = Math.round((x0 + ((p - pl) / (W - pl - pr)) * (x1 - x0)) * 100) / 100;
    return v < x0 || v > x1 ? null : v;
  };
  return (
    <ChartCard
      title="Share of simulations at or above each IRR, at your entry valuation"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "IPO buyer at $25" },
            { key: { kind: "line", color: S2 }, label: buyerAt(px) },
            { key: { kind: "line", color: MUTED, dash: "6 4", width: 1.5 }, label: "Median IRR" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="Share of simulated portfolios reaching each IRR at the selected entry valuation" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={pl} x2={W - pr} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v + "%"}
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <text key={v} x={xs(v)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {Math.round(v * 100) + "%"}
            </text>
          ))}
          <path d={cdf(o.mkt)} fill="none" stroke={S2} strokeWidth={2} strokeLinejoin="round" />
          <path d={cdf(o.ipo)} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          <line x1={xs(TGT)} x2={xs(TGT)} y1={pt} y2={Hh - pb} stroke={INK} strokeDasharray="2 3" />
          <text x={xs(TGT) + 5} y={pt + 12} {...LABEL}>
            {L.target}
          </text>
          {L.medians.map(({ key, m, text }, k) => {
            // Each curve crosses 50% at its median; the lower median's label goes below-left of that point and
            // the higher one's above-right, where neither curve runs.
            const x = xs(m),
              right = k === 1 && x + 100 < xs(x1);
            return (
              <g key={key}>
                <line x1={x} x2={x} y1={pt} y2={Hh - pb} stroke={color[key]} strokeWidth={1.5} strokeDasharray="6 4" />
                <text x={right ? x + 6 : x - 6} y={ys(right ? 60 : 36)} textAnchor={right ? "start" : "end"} {...LABEL}>
                  {text}
                </text>
              </g>
            );
          })}
          {L.dots.map(({ key, p, text }, k) => (
            <g key={key}>
              <circle cx={xs(TGT)} cy={ys(p * 100)} r={4.5} fill={color[key]} stroke={SURFACE} strokeWidth={2} />
              <text x={xs(TGT) + 8} y={close ? top - (k ? 8 : 24) : ys(p * 100) - 6} {...LABEL}>
                {text}
              </text>
            </g>
          ))}
          {hover != null ? <Crosshair x={xs(hover)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={20} width={W} lines={shareTip(o, px, hover)} /> : null}
      </div>
    </ChartCard>
  );
}

