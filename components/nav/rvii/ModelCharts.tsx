"use client";

// The expected-value charts: cash back by fund age against seed and venture benchmarks, NAV per share
// with fees alone, exit proceeds against fees, and net IRR by entry valuation. Geometry, ticks and labels
// follow the artifact; colors and type are the site's.

import { BENCH, CAA, CAE, CAP, DPIA, DPIE, DPIP, type BenchKey } from "@/lib/rvii-returns/data";
import { feeDrag, ticks, ycLine, type Curves, type ModelResult } from "@/lib/rvii-returns/model";
import { dpiLabels, dpiTip, flowsTip, irrEntryLabel, irrTip, navLabels, navTip, pxLabel } from "@/lib/rvii-returns/text";
import {
  AXIS_TEXT,
  ChartCard,
  Crosshair,
  GRID,
  HALO,
  INK,
  LABEL,
  LIGHT,
  Legend,
  MUTED,
  S1,
  S2,
  SOFT,
  SURFACE,
  Tip,
  barPath,
  linePath,
  useChartWidth,
  useHover,
} from "./kit";

// Benchmark lines: grays from light to dark, each with the artifact's dash pattern.
const BENCH_COLOR: Record<BenchKey, string> = { med: LIGHT, q: MUTED, d: SOFT };

export function DpiChart() {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const Hh = 300,
    pl = 40,
    pt = 12,
    pb = 26,
    HY = 15,
    yc = ycLine(),
    L = dpiLabels();
  const ymax = Math.max(2, ...yc) * 1.08;
  const prD = W < 520 ? 70 : 118,
    xs = (t: number) => pl + (t / HY) * (W - pl - prD),
    ys = (v: number) => pt + (1 - v / ymax) * (Hh - pt - pb);
  const xTicks: number[] = [];
  for (let t = 0; t <= HY; t += W < 520 ? 3 : 1) xTicks.push(t);
  const read = (px: number) => Math.min(15, Math.max(1, Math.round(((px - pl) / (xs(HY) - pl)) * HY)));
  return (
    <ChartCard
      title="Cumulative cash back (DPI) by fund age: YC Demo Day funds vs seed and venture funds"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "YC Demo Day fund, average batch" },
            { key: { kind: "line", color: BENCH_COLOR.med, dash: BENCH.med.dash }, label: "Median" },
            { key: { kind: "line", color: BENCH_COLOR.q, dash: BENCH.q.dash }, label: "Top quartile" },
            { key: { kind: "line", color: BENCH_COLOR.d, dash: BENCH.d.dash }, label: "Top decile" },
            { key: { kind: "dot", color: MUTED }, label: "Seed funds (AngelList), to year 8.5" },
            { key: { kind: "dot", color: MUTED, hollow: true }, label: "All US VC (Cambridge), years 9–15" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="Cumulative cash back per dollar paid" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {ticks(ymax).map((v) => (
            <g key={v}>
              <line x1={pl} x2={xs(HY)} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v.toFixed(v % 1 ? 2 : 0) + "x"}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} x={xs(t)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {t}
            </text>
          ))}
          <line x1={pl} x2={xs(HY)} y1={ys(1)} y2={ys(1)} stroke={MUTED} strokeWidth={1} strokeDasharray="2 3" />
          <text x={pl + 6} y={ys(1) - 6} fill={MUTED} fontSize={10} {...HALO}>
            {L.returned}
          </text>
          {(["med", "q", "d"] as const).map((k) => {
            const c = BENCH_COLOR[k],
              dash = BENCH[k].dash,
              x = [0, ...DPIA],
              a = [0, ...DPIE[k]];
            const last = a[a.length - 1];
            return (
              <g key={k}>
                <path d={linePath(x.map((t, i) => [xs(t), ys(a[i])]))} fill="none" stroke={c} strokeWidth={2} strokeDasharray={dash} />
                {DPIP[k].map((v, i) => (
                  <circle key={i} cx={xs(DPIA[i])} cy={ys(v)} r={3} fill={c} />
                ))}
                {k === "d" ? (
                  <text x={xs(8.5)} y={ys(last) - 8} textAnchor="end" {...LABEL}>
                    {`${L.d[0]} ${L.d[1]}`}
                  </text>
                ) : (
                  <BenchTail k={k} xs={xs} ys={ys} W={W} HY={HY} start={last} color={c} dash={dash} label={L[k]} />
                )}
              </g>
            );
          })}
          <path d={linePath(yc.map((v, t) => [xs(t), ys(v)]))} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          {yc.map((v, t) => (
            <circle key={t} cx={xs(t)} cy={ys(v)} r={3} fill={S1} stroke={SURFACE} strokeWidth={1.5} />
          ))}
          <text x={xs(HY) - 6} y={ys(yc[HY]) - 10} textAnchor="end" {...LABEL}>
            {`${L.yc[0]} ${L.yc[1]}`}
          </text>
          {hover != null ? <Crosshair x={xs(hover)} y1={8} y2={Hh - 24} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={14} width={W} lines={dpiTip(hover)} /> : null}
      </div>
    </ChartCard>
  );
}

/** A median or top-quartile line's continuation on Cambridge's all-venture data, years 9–15, with its end label. */
function BenchTail({
  k,
  xs,
  ys,
  W,
  HY,
  start,
  color,
  dash,
  label,
}: {
  k: "med" | "q";
  xs: (t: number) => number;
  ys: (v: number) => number;
  W: number;
  HY: number;
  start: number;
  color: string;
  dash: string;
  label: string[];
}) {
  const cx = [8.5, ...CAA],
    ca = [start, ...CAE[k]];
  const end = ca[ca.length - 1];
  return (
    <>
      <path d={linePath(cx.map((t, i) => [xs(t), ys(ca[i])]))} fill="none" stroke={color} strokeWidth={2} strokeDasharray={dash} />
      {CAP[k].map((v, i) => (
        <circle key={i} cx={xs(CAA[i])} cy={ys(v)} r={3} fill={SURFACE} stroke={color} strokeWidth={1.5} />
      ))}
      {W < 520 ? (
        <text y={ys(end) + 4} {...LABEL}>
          <tspan x={xs(HY) + 7} dy={-3}>
            {label[0]}
          </tspan>
          <tspan x={xs(HY) + 7} dy={13}>
            {label[1]}
          </tspan>
        </text>
      ) : (
        <text x={xs(HY) + 7} y={ys(end) + 4} {...LABEL}>
          {`${label[0]} ${label[1]}`}
        </text>
      )}
    </>
  );
}

/** NAV per share with fees alone, against the purchase price. */
/**
 * The baseline of the NAV chart's "Year 15" label, given the last point's y and the price line's. The
 * label sits under the last point, where the falling line never runs: 20px down as in the artifact,
 * else 14px (just clear of the point), else under the price line when that runs through both.
 */
function endLabelY(yEnd: number, yPrice: number): number {
  const clear = (b: number) => yPrice < b - 11 || yPrice > b + 5;
  return [yEnd + 20, yEnd + 14].find(clear) ?? yPrice + 14;
}

export function FeeDragChart({ px }: { px: number }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const Hh = 280,
    pl = 44,
    pr = 14,
    pt = 12,
    pb = 26;
  const { H, pct, mk } = feeDrag(px),
    L = navLabels(px);
  const y0 = Math.min(30, Math.floor((mk - 6) / 10) * 10),
    y1 = Math.max(100, Math.ceil((mk + 6) / 10) * 10);
  const xs = (t: number) => pl + (t / H) * (W - pl - pr),
    ys = (v: number) => pt + ((y1 - v) / (y1 - y0)) * (Hh - pt - pb);
  const grid: number[] = [];
  for (let v = y0; v <= y1; v += 10) grid.push(v);
  const xTicks: number[] = [];
  for (let t = 0; t <= H; t += W < 520 ? 3 : 1) xTicks.push(t);
  const read = (p: number) => Math.min(H, Math.max(0, Math.round(((p - pl) / (W - pl - pr)) * H)));
  const ts = [...Array(H + 1).keys()];
  return (
    <ChartCard
      title="NAV per share as a % of the $25 IPO price, with no exits or markups"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "NAV per share, fees only, charged on declining NAV" },
            { key: { kind: "line", color: MUTED, dash: "4 4", width: 1.5 }, label: `Your purchase price, ${pxLabel(px)}` },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="NAV per share as a percent of the IPO price, fees only" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {grid.map((v) => (
            <g key={v}>
              <line x1={pl} x2={W - pr} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v + "%"}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} x={xs(t)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {t}
            </text>
          ))}
          <line x1={pl} x2={W - pr} y1={ys(mk)} y2={ys(mk)} stroke={MUTED} strokeWidth={1.5} strokeDasharray="4 4" />
          <text x={mk > 60 ? W - pr - 4 : pl + 6} y={ys(mk) - 6} textAnchor={mk > 60 ? "end" : "start"} fill={MUTED} fontSize={11} {...HALO}>
            {L.price}
          </text>
          <path d={`M${xs(0)} ${ys(100)}` + linePath(ts.map((t) => [xs(t), ys(pct[t])])).replace(/^M/, "L")} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          <circle cx={xs(0)} cy={ys(100)} r={4} fill={SURFACE} stroke={S1} strokeWidth={2} />
          {ts.map((t) => (
            <circle key={t} cx={xs(t)} cy={ys(pct[t])} r={3} fill={S1} stroke={SURFACE} strokeWidth={1.5} />
          ))}
          <text x={xs(0) + 12} y={ys(100) + 4} {...LABEL}>
            {L.start}
          </text>
          <text x={xs(H) - 4} y={endLabelY(ys(pct[H]), ys(mk))} textAnchor="end" {...LABEL}>
            {L.end}
          </text>
          {hover != null ? <Crosshair x={xs(hover)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={30} width={W} lines={navTip(px, hover)} /> : null}
      </div>
    </ChartCard>
  );
}

/** Exit proceeds above the line, fees below, $M a year. */
export function FlowsChart({ M }: { M: ModelResult }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const H2 = 200,
    pl = 40,
    pr = 14,
    pt = 12,
    pb = 26;
  const cost = M.fees.map((v, t) => v + M.inc[t]);
  const mx = Math.max(1, ...M.proc.slice(1)),
    mn = -Math.max(1, ...cost.slice(1));
  const ys2 = (v: number) => pt + ((mx - v) / (mx - mn)) * (H2 - pt - pb),
    bw = (W - pl - pr) / M.H,
    xb = (t: number) => pl + (t - 0.5) * bw,
    gap = Math.min(3, bw * 0.15);
  // Bars stay thin (at most 24px) and centred in their year.
  const w = Math.min(24, Math.max(2, bw - 2 * gap));
  const years = [...Array(M.H).keys()].map((t) => t + 1);
  const read = (p: number) => Math.min(M.H, Math.max(1, Math.round((p - pl) / bw + 0.5)));
  const y0 = ys2(0);
  return (
    <ChartCard
      title="Exit proceeds against fees, $M a year"
      legend={
        <Legend
          items={[
            { key: { kind: "box", color: S1 }, label: "Exit proceeds" },
            { key: { kind: "box", color: S2 }, label: "Base fee, expenses and incentive fee" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={H2} viewBox={`0 0 ${W} ${H2}`} role="img" aria-label="Exit proceeds and fees by year" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {ticks(mx, mn).map((v) => (
            <g key={v}>
              <line x1={pl} x2={W - pr} y1={ys2(v)} y2={ys2(v)} stroke={GRID} />
              <text x={pl - 6} y={ys2(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v}
              </text>
            </g>
          ))}
          {years.map((t) => (
            <g key={t}>
              {M.proc[t] > 0 ? <path d={barPath(xb(t) - w / 2, w, y0 - 1, Math.min(y0 - 2, ys2(M.proc[t])))} fill={S1} /> : null}
              {cost[t] > 0 ? <path d={barPath(xb(t) - w / 2, w, y0 + 1, Math.max(y0 + 2, ys2(-cost[t])))} fill={S2} /> : null}
              {M.H <= 20 || t % 2 ? (
                <text x={xb(t)} y={H2 - 6} textAnchor="middle" {...AXIS_TEXT}>
                  {t}
                </text>
              ) : null}
            </g>
          ))}
          <line x1={pl} x2={W - pr} y1={y0} y2={y0} stroke={MUTED} />
          {hover != null ? <Crosshair x={xb(hover)} y1={8} y2={H2 - 24} /> : null}
        </svg>
        {hover != null ? <Tip x={xb(hover)} top={8} width={W} lines={flowsTip(M, hover)} /> : null}
      </div>
    </ChartCard>
  );
}

/** Net IRR at each entry valuation from $10M to $60M, both datasets, with the entry set at the top. */
export function IrrChart({ C, entry }: { C: Curves; entry: number }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<number>();
  const Hh = 300,
    pl = 44,
    pr = 14,
    pt = 12,
    pb = 26,
    x0 = 10,
    x1 = 60,
    n = x1 - x0 + 1;
  const win = (a: (number | null)[]) => a.slice(0, n);
  const all = [...win(C.yi), ...win(C.si)].filter((v): v is number => v != null).map((v) => v * 100);
  const ymin = Math.min(0, Math.floor(Math.min(...all) / 5) * 5),
    ymax = Math.ceil(Math.max(...all) / 5) * 5;
  const xs = (e: number) => pl + ((e - x0) / (x1 - x0)) * (W - pl - pr),
    ys = (v: number) => pt + ((ymax - v) / (ymax - ymin)) * (Hh - pt - pb);
  const grid: number[] = [];
  for (let v = ymin; v <= ymax; v += 5) grid.push(v);
  const xTicks: number[] = [];
  for (let e = x0; e <= x1; e += W < 420 ? 10 : 5) xTicks.push(e);
  const path = (arr: (number | null)[]) => linePath(win(arr).map((v, k) => [xs(C.xs[k]), v == null ? null : ys(v * 100)]));
  const k = entry - x0;
  const read = (p: number) => Math.min(x1, Math.max(x0, Math.round(x0 + ((p - pl) / (W - pl - pr)) * (x1 - x0))));
  return (
    <ChartCard
      title="Net IRR at each entry valuation, after all fees"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "YC Demo Day data" },
            { key: { kind: "line", color: S2 }, label: "Average US seed round" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label="Net IRR by RVII entry valuation for both outcome datasets" className="block touch-pan-y select-none overflow-visible" {...handlers(read)}>
          {grid.map((v) => (
            <g key={v}>
              <line x1={pl} x2={W - pr} y1={ys(v)} y2={ys(v)} stroke={v === 0 ? MUTED : GRID} />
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
          <path d={path(C.si)} fill="none" stroke={S2} strokeWidth={2} strokeLinejoin="round" />
          <path d={path(C.yi)} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          {entry <= x1 ? (
            <>
              <line x1={xs(entry)} x2={xs(entry)} y1={pt} y2={Hh - pb} stroke={INK} strokeDasharray="2 3" />
              <text x={Math.min(xs(entry) + 6, W - pr - 40)} y={pt + 12} {...LABEL}>
                {irrEntryLabel(entry)}
              </text>
              {(
                [
                  [C.yi, S1],
                  [C.si, S2],
                ] as const
              ).map(([arr, col]) =>
                arr[k] != null ? <circle key={col} cx={xs(entry)} cy={ys((arr[k] as number) * 100)} r={4.5} fill={col} stroke={SURFACE} strokeWidth={2} /> : null,
              )}
            </>
          ) : (
            <text x={W - pr} y={pt + 12} textAnchor="end" {...LABEL}>
              {irrEntryLabel(entry)}
            </text>
          )}
          {hover != null ? <Crosshair x={xs(hover)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover != null ? <Tip x={xs(hover)} top={30} width={W} lines={irrTip(C, hover)} /> : null}
      </div>
    </ChartCard>
  );
}
