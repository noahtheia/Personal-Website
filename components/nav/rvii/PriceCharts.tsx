"use client";

// The share-price charts, drawn from the site's daily closes (data/nav-prices.json) through the latest
// close: RVI against RVII indexed to the $25 IPO price, and RVII's close against the most a buyer could pay
// for a 15% IRR at the median simulated outcome.

import { useState } from "react";
import type { Close } from "@/lib/rvii-returns/data";
import type { ScenPrice } from "@/lib/rvii-returns/model";
import { pxEndLabel, pxIndex, pxPeakLabel, pxTipRow, scenLabels, scenTip } from "@/lib/rvii-returns/text";
import { AXIS_TEXT, ChartCard, Crosshair, GRID, LABEL, LIGHT, Legend, MUTED, S1, SCN_RAMP, SURFACE, Tip, linePath, useChartWidth, useHover } from "./kit";

const DAY = 864e5;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A close's date at noon UTC, as the artifact placed it. */
const at = (iso: string) => Date.parse(iso + "T12:00:00Z");

/** First-of-month ticks from (year, month) through the month of t1; January carries its year. The first may sit on another day. */
function monthTicks(y: number, m: number, t1: number, firstDay = 1): { t: number; label: string }[] {
  const out: { t: number; label: string }[] = [];
  for (let i = 0; ; i++) {
    const d = new Date(Date.UTC(y, m + i, i ? 1 : firstDay));
    if (d.getTime() > t1) break;
    const mo = d.getUTCMonth();
    out.push({ t: d.getTime(), label: mo === 0 ? `Jan ’${String(d.getUTCFullYear()).slice(2)}` : MON[mo] });
  }
  return out;
}

type Pt = { d: string; v: number; i: number; t: number; x: number };

export function PriceChart({ rvii, rvi }: { rvii: Close[]; rvi: Close[] }) {
  const [ref, W] = useChartWidth();
  const [mode, setMode] = useState<"date" | "days">("date");
  const { hover, setHover, handlers } = useHover<{ tx: number; rows: string[] }>();
  const days = mode === "days";
  const Hh = 300,
    pl = 40,
    pr = W < 520 ? 52 : 96,
    pt = 12,
    pb = 26;
  const ser = (
    [
      ["RVII", rvii, S1],
      ["RVI", rvi, MUTED],
    ] as const
  )
    .filter(([, a]) => a.length)
    .map(([n, a, c]) => ({ n, c, pts: a.map(({ date, close }, i): Pt => ({ d: date, v: close, i, t: days ? i : at(date), x: pxIndex(close) })) }));
  const lastT = Math.max(...ser.map((z) => at(z.pts[z.pts.length - 1].d)));
  // The artifact's calendar axis ran Mar 2 to Dec 21, 2026; it stretches as new closes arrive.
  const t0 = days ? 0 : at("2026-03-02"),
    t1 = days ? Math.max(...ser.map((z) => z.pts.length - 1)) : Math.max(at("2026-12-21"), lastT);
  const ymax = 300,
    ymin = 0,
    xs = (t: number) => pl + ((t - t0) / (t1 - t0)) * (W - pl - pr),
    ys = (v: number) => pt + ((ymax - v) / (ymax - ymin)) * (Hh - pt - pb);
  const grid: number[] = [];
  for (let v = 0; v <= ymax; v += 50) grid.push(v);
  const dayTicks: number[] = [];
  if (days) for (let d = 0; d <= t1; d += W < 520 ? 50 : 25) dayTicks.push(d);
  const months = days ? [] : monthTicks(2026, 2, t1).filter((_, k) => !(W < 520 && k % 2));
  // RVI's peak, labelled when its closes are on file.
  const rvi1 = ser.find((z) => z.n === "RVI")?.pts ?? [];
  const pk = rvi1.length ? rvi1.reduce((a, p) => (p.x > a.x ? p : a)) : null;
  const near = (pts: Pt[], t: number) => pts.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b));
  const read = (px: number) => {
    const t = t0 + ((px - pl) / (xs(t1) - pl)) * (t1 - t0);
    const rows = ser
      .map((z) => {
        const p = near(z.pts, t);
        const far = days ? Math.abs(p.t - t) > 1 : Math.abs(p.t - t) > 4 * DAY;
        return far ? "" : pxTipRow(z.n, p.d, p.v);
      })
      .filter(Boolean);
    if (!rows.length) return null;
    const tx = days ? Math.round(Math.max(0, Math.min(t1, t))) : t;
    return { tx, rows: days ? [`Trading day ${Math.round(tx)}`, ...rows] : rows };
  };
  const seg = (on: boolean, i: number, n: number) =>
    `min-h-[32px] border px-3 py-1 text-[12px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${i ? "-ml-px" : "rounded-l-sm"} ${i === n - 1 ? "rounded-r-sm" : ""} ${
      on ? "relative z-10 border-fg bg-fg text-bg" : "border-rule bg-surface text-fg-soft hover:text-fg"
    }`;
  const modes = [
    { id: "date" as const, label: "Calendar date" },
    { id: "days" as const, label: "Trading days since IPO" },
  ];
  return (
    <ChartCard
      title="RVI vs RVII share price since IPO (IPO price = 100)"
      controls={
        <div role="group" aria-label="Time axis" className="flex items-center">
          {modes.map((m, i) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => {
                setMode(m.id);
                setHover(null);
              }}
              className={seg(mode === m.id, i, modes.length)}
            >
              {m.label}
            </button>
          ))}
        </div>
      }
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "Robinhood Ventures Fund II (RVII)" },
            { key: { kind: "line", color: MUTED }, label: "Robinhood Ventures Fund I (RVI)" },
            { key: { kind: "line", color: LIGHT, dash: "2 3", width: 1.5 }, label: "$25 IPO price = 100" },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg
          width={W}
          height={Hh}
          viewBox={`0 0 ${W} ${Hh}`}
          role="img"
          aria-label="Robinhood Ventures Fund I and Fund II closing prices, indexed to the $25 IPO price"
          className="block touch-pan-y select-none overflow-visible"
          {...handlers(read)}
        >
          {grid.map((v) => (
            <g key={v}>
              <line x1={pl} x2={xs(t1)} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {v}
              </text>
            </g>
          ))}
          <line x1={pl} x2={xs(t1)} y1={ys(100)} y2={ys(100)} stroke={LIGHT} strokeWidth={1.5} strokeDasharray="2 3" />
          {dayTicks.map((d) => (
            <text key={d} x={xs(d)} y={Hh - 6} textAnchor="middle" {...AXIS_TEXT}>
              {d}
            </text>
          ))}
          {months.map((m) => (
            <g key={m.t}>
              <line x1={xs(m.t)} x2={xs(m.t)} y1={Hh - pb} y2={Hh - pb + 4} stroke={GRID} />
              <text x={xs(m.t) + 2} y={Hh - 6} {...AXIS_TEXT}>
                {m.label}
              </text>
            </g>
          ))}
          {ser.map((z) => {
            const l = z.pts[z.pts.length - 1];
            return (
              <g key={z.n}>
                <path d={linePath(z.pts.map((p) => [xs(p.t), ys(p.x)]))} fill="none" stroke={z.c} strokeWidth={2} strokeLinejoin="round" />
                <circle cx={xs(l.t)} cy={ys(l.x)} r={4} fill={z.c} stroke={SURFACE} strokeWidth={1.5} />
                <text x={xs(l.t) + 7} y={ys(l.x) + 4} {...LABEL}>
                  {pxEndLabel(z.n, l.v)}
                </text>
              </g>
            );
          })}
          {pk ? (
            <text x={xs(pk.t) + 8} y={ys(pk.x) + 4} {...LABEL} fill={MUTED}>
              {pxPeakLabel(pk.d, pk.v)}
            </text>
          ) : null}
          {hover ? <Crosshair x={xs(hover.tx)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover ? <Tip x={xs(hover.tx)} top={36} width={W} lines={hover.rows} titled={days} /> : null}
      </div>
    </ChartCard>
  );
}

/** RVII's daily close against the most a buyer could pay for 15% at the median simulated outcome, by entry valuation. */
export function ScenChart({ rvii, SP }: { rvii: Close[]; SP: readonly ScenPrice[] }) {
  const [ref, W] = useChartWidth();
  const { hover, handlers } = useHover<Pt>();
  const Hh = 320,
    pl = 40,
    pr = W < 520 ? 92 : 150,
    pt = 12,
    pb = 26;
  const pts: Pt[] = rvii.map(({ date, close }, i) => ({ d: date, v: close, i, t: at(date), x: close }));
  const last = pts[pts.length - 1];
  // The artifact's axis ran Aug 10 to Dec 31, 2026; it stretches as new closes arrive.
  const t0 = at("2026-08-10"),
    t1 = Math.max(at("2026-12-31"), last.t),
    ymax = Math.max(30, Math.ceil((Math.max(...SP.map((x) => x.px)) + 2) / 5) * 5);
  const xs = (t: number) => pl + ((t - t0) / (t1 - t0)) * (W - pl - pr),
    ys = (v: number) => pt + ((ymax - v) / ymax) * (Hh - pt - pb);
  const grid: number[] = [];
  for (let v = 0; v <= ymax; v += 5) grid.push(v);
  // Aug sits at the IPO, Aug 13; later months at the 1st.
  const months = monthTicks(2026, 7, t1, 13);
  const names = scenLabels(SP);
  const lab = SP.map((x, k) => ({ k, y: ys(x.px) + 4, txt: W < 520 ? names[k].short : names[k].text })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < lab.length; i++) if (lab[i].y - lab[i - 1].y < 14) lab[i].y = lab[i - 1].y + 14;
  const read = (px: number) => {
    const t = t0 + ((px - pl) / (xs(t1) - pl)) * (t1 - t0);
    const b = pts.reduce((a, p) => (Math.abs(p.t - t) < Math.abs(a.t - t) ? p : a));
    return Math.abs(b.t - t) > 5 * DAY ? null : b;
  };
  return (
    <ChartCard
      title="RVII share price vs the price needed for a 15% IRR"
      legend={
        <Legend
          items={[
            { key: { kind: "line", color: S1 }, label: "RVII daily close" },
            {
              key: { kind: "line", color: SCN_RAMP[2], dash: "6 4" },
              label: "Most you can pay for 15% at the median YC outcome, by entry valuation (darker = cheaper entry)",
            },
          ]}
        />
      }
    >
      <div ref={ref} className="relative">
        <svg
          width={W}
          height={Hh}
          viewBox={`0 0 ${W} ${Hh}`}
          role="img"
          aria-label="RVII daily closing price with the purchase price that gives a 15% IRR at the median YC outcome, for entry valuations from $20M to $40M"
          className="block touch-pan-y select-none overflow-visible"
          {...handlers(read)}
        >
          {grid.map((v) => (
            <g key={v}>
              <line x1={pl} x2={xs(t1)} y1={ys(v)} y2={ys(v)} stroke={GRID} />
              <text x={pl - 6} y={ys(v) + 3} textAnchor="end" {...AXIS_TEXT} className="tabular-nums">
                {"$" + v}
              </text>
            </g>
          ))}
          {months.map((m) => (
            <text key={m.t} x={xs(m.t) + 2} y={Hh - 6} {...AXIS_TEXT}>
              {m.label}
            </text>
          ))}
          {SP.map((x, k) => (
            <line key={x.e} x1={pl} x2={xs(t1)} y1={ys(x.px)} y2={ys(x.px)} stroke={SCN_RAMP[k]} strokeWidth={2} strokeDasharray="6 4" />
          ))}
          <path d={linePath(pts.map((p) => [xs(p.t), ys(p.v)]))} fill="none" stroke={S1} strokeWidth={2} strokeLinejoin="round" />
          <circle cx={xs(last.t)} cy={ys(last.v)} r={4} fill={S1} stroke={SURFACE} strokeWidth={1.5} />
          <text x={xs(last.t) - 6} y={ys(last.v) + (SP.some((x) => x.px < last.v && last.v - x.px < 1.6) ? -8 : 16)} textAnchor="end" {...LABEL}>
            {"$" + last.v.toFixed(2)}
          </text>
          {lab.map((L) => (
            <text key={L.k} x={xs(t1) + 6} y={L.y} {...LABEL}>
              {L.txt}
            </text>
          ))}
          {hover ? <Crosshair x={xs(hover.t)} y1={pt} y2={Hh - pb} /> : null}
        </svg>
        {hover ? <Tip x={xs(hover.t)} top={20} width={W} lines={scenTip(SP, hover.d, hover.v)} /> : null}
      </div>
    </ChartCard>
  );
}
