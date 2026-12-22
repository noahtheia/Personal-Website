"use client";

// One asset's call-strength score s through time (spec 7.2, asset page):
// the walk-forward score each month, with months that were a call shaded in
// the accent and Watch months in grey, dashed lines at the call threshold, a
// marker where inference starts and NBER recessions in a strip above.
// Hover, tap or focus the plot for that month; the table lists the last 24
// months.

import { useMemo, useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import { stepAxis } from "@/lib/chart-helpers";
import { fmtMonth, signed } from "@/lib/regime/labels";

const PAD = { l: 34, r: 10, t: 16, b: 24 };
const CALL_FILL = "rgba(201, 162, 39, 0.24)";
const WATCH_FILL = "rgba(90, 100, 120, 0.13)";

export type ScoreHistoryProps = {
  months: string[];
  scores: (number | null)[];
  status: ("C" | "W" | "")[];
  /** First month of inference: earlier months are warm-up and drawn lighter. */
  from: string;
  /** |s| needed to enter a call. */
  enter: number;
  nber: { from: string; to: string }[];
  label: string;
};

const STATUS_WORD = { C: "Call", W: "Watch, not a call", "": "No call" } as const;

export function ScoreHistory({ months, scores, status, from, enter, nber, label }: ScoreHistoryProps) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const W = measured || 720;
  const H = W < 480 ? 190 : 230;
  const n = months.length;
  const first = Math.max(0, scores.findIndex((v) => v != null));

  const geo = useMemo(() => {
    const xi = (i: number) => PAD.l + ((i - first) / Math.max(1, n - 1 - first)) * (W - PAD.l - PAD.r);
    const vals = scores.filter((v): v is number => v != null);
    const lim = Math.max(enter * 1.5, ...vals.map((v) => Math.abs(v)));
    const axis = stepAxis(-lim, lim, 5);
    const yi = (v: number) => PAD.t + ((axis.hi - v) / (axis.hi - axis.lo)) * (H - PAD.t - PAD.b);
    const fromIdx = Math.max(first, months.indexOf(from));
    const pathOf = (from: number, to: number) => {
      let d = "";
      let pen = false;
      for (let i = from; i <= to; i++) {
        const v = scores[i];
        if (v == null) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${xi(i).toFixed(1)} ${yi(v).toFixed(1)}`;
        pen = true;
      }
      return d;
    };
    const warm = fromIdx > first ? pathOf(first, fromIdx) : "";
    const live = pathOf(fromIdx, n - 1);
    // Spans of consecutive call or Watch months.
    const spans: { kind: "C" | "W"; a: number; b: number }[] = [];
    for (let i = first; i < n; i++) {
      const k = status[i];
      if (k !== "C" && k !== "W") continue;
      const last = spans[spans.length - 1];
      if (last && last.kind === k && last.b === i - 1) last.b = i;
      else spans.push({ kind: k, a: i, b: i });
    }
    const step = (W - PAD.l - PAD.r) / Math.max(1, n - 1 - first);
    const years: number[] = [];
    const y0 = Number(months[first].slice(0, 4));
    const y1 = Number(months[n - 1].slice(0, 4));
    const every = [5, 10, 20].find((e) => (y1 - y0) / e <= Math.max(3, Math.floor((W - PAD.l - PAD.r) / 60))) ?? 20;
    for (let y = Math.ceil(y0 / every) * every; y <= y1; y += every) years.push(y);
    return { xi, yi, axis, warm, live, spans, step, years, fromIdx };
  }, [W, H, n, first, scores, status, months, from, enter]);

  const idxOf = (ym: string) => months.indexOf(ym);
  const shown = hover != null ? hover : null;
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * (W - PAD.l - PAD.r);
    const i = Math.round(first + px / geo.step);
    setHover(Math.max(first, Math.min(n - 1, i)));
  };
  const tail = months
    .map((m, i) => ({ m, i }))
    .slice(-24)
    .reverse();

  return (
    <div ref={boxRef}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-pan-y"
        role="img"
        aria-label={label}
        // A tap keeps its reading until the next tap: touch has no hover to leave.
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
      >
        {/* NBER strip */}
        {nber.map((b) => {
          const a = idxOf(b.from);
          const z = idxOf(b.to);
          if (a < first || z < 0) return null;
          return <rect key={b.from} x={geo.xi(a)} y={3} width={Math.max(2, geo.xi(z) - geo.xi(a))} height={6} rx={1.5} fill="var(--muted)" fillOpacity="0.7" />;
        })}
        {/* call and Watch spans */}
        {geo.spans.map((s) => (
          <rect
            key={`${s.kind}-${s.a}`}
            x={geo.xi(s.a) - geo.step / 2}
            y={PAD.t}
            width={Math.max(1.5, geo.xi(s.b) - geo.xi(s.a) + geo.step)}
            height={H - PAD.t - PAD.b}
            fill={s.kind === "C" ? CALL_FILL : WATCH_FILL}
          />
        ))}
        {geo.axis.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={geo.yi(t)} y2={geo.yi(t)} stroke="var(--border)" strokeWidth={t === 0 ? 1.25 : 1} />
            <text x={PAD.l - 5} y={geo.yi(t) + 3} textAnchor="end" fill="var(--muted)" fontSize="10" className="tabular-nums">
              {t === 0 ? "0" : signed(t, geo.axis.digits)}
            </text>
          </g>
        ))}
        {[enter, -enter].map((v) => (
          <line key={v} x1={PAD.l} x2={W - PAD.r} y1={geo.yi(v)} y2={geo.yi(v)} stroke="var(--muted)" strokeWidth="1.25" strokeDasharray="5 4" />
        ))}
        {geo.fromIdx > first ? (
          <g>
            <line x1={geo.xi(geo.fromIdx)} x2={geo.xi(geo.fromIdx)} y1={PAD.t} y2={H - PAD.b} stroke="var(--fg-soft)" strokeWidth="1" strokeDasharray="2 3" />
            <text x={geo.xi(geo.fromIdx) + 4} y={PAD.t + 10} fill="var(--fg-soft)" fontSize="10">
              tested from {months[geo.fromIdx].slice(0, 4)}
            </text>
          </g>
        ) : null}
        {geo.warm ? <path d={geo.warm} fill="none" stroke="var(--muted)" strokeOpacity="0.6" strokeWidth="1.25" strokeLinejoin="round" /> : null}
        <path d={geo.live} fill="none" stroke="var(--fg)" strokeWidth="1.5" strokeLinejoin="round" />
        {geo.years.map((y) => {
          const i = idxOf(`${y}-01`);
          if (i < first) return null;
          return (
            <text key={y} x={geo.xi(i)} y={H - 7} textAnchor="middle" fill="var(--muted)" fontSize="10">
              {y}
            </text>
          );
        })}
        {shown != null ? (
          <g pointerEvents="none">
            <line x1={geo.xi(shown)} x2={geo.xi(shown)} y1={PAD.t} y2={H - PAD.b} stroke="var(--fg)" strokeOpacity="0.35" strokeDasharray="2 2" />
            {scores[shown] != null ? <circle cx={geo.xi(shown)} cy={geo.yi(scores[shown] as number)} r="4" fill="var(--fg)" stroke="var(--bg-elevated)" strokeWidth="2" /> : null}
          </g>
        ) : null}
        <rect
          x={PAD.l}
          y={PAD.t}
          width={W - PAD.l - PAD.r}
          height={H - PAD.t - PAD.b}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          tabIndex={0}
          aria-label="Score history: use left and right arrow keys to move between months"
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            setHover((h) => Math.max(first, Math.min(n - 1, (h ?? n - 1) + (e.key === "ArrowLeft" ? -1 : 1))));
          }}
          onBlur={() => setHover(null)}
          className="cursor-crosshair outline-none"
        />
      </svg>
      <p className="min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft" aria-live="polite">
        {shown != null ? (
          <>
            <span className="font-medium text-fg">{fmtMonth(months[shown])}</span>
            <span className="text-muted"> · score </span>
            <span className="font-medium text-fg">{scores[shown] != null ? signed(scores[shown] as number, 1) : "—"}</span>
            <span className="text-muted"> · {STATUS_WORD[status[shown] ?? ""]}</span>
            {shown < geo.fromIdx ? <span className="text-muted"> · before testing starts</span> : null}
          </>
        ) : (
          <span className="text-muted">Hover or tap the chart to read a month.</span>
        )}
      </p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 bg-fg" />
          Score s (walk-forward)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-[2px]" style={{ background: CALL_FILL, boxShadow: "inset 0 0 0 1px rgba(201,162,39,0.6)" }} />
          Call months
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-[2px]" style={{ background: WATCH_FILL, boxShadow: "inset 0 0 0 1px rgba(90,100,120,0.35)" }} />
          Watch months (not calls)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block w-4 border-t-[1.5px] border-dashed border-muted" />
          Call strength ±{signed(enter, 2).replace("+", "")} (dashed)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-1.5 w-4 rounded-[1.5px]" style={{ background: "var(--muted)", opacity: 0.7 }} />
          NBER recessions (strip above)
        </li>
      </ul>
      <details className="mt-2 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table: the last 24 months</summary>
        <table className="mt-2 w-full max-w-md tabular-nums">
          <thead>
            <tr className="border-b border-rule text-left">
              <th className="py-1 pr-2 font-medium">Month</th>
              <th className="py-1 pr-2 text-right font-medium">Score</th>
              <th className="py-1 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {tail.map(({ m, i }) => (
              <tr key={m} className="border-b border-rule last:border-0">
                <td className="py-1 pr-2 text-fg-soft">{fmtMonth(m)}</td>
                <td className="py-1 pr-2 text-right text-fg">{scores[i] != null ? signed(scores[i] as number, 1) : "—"}</td>
                <td className="py-1 text-fg-soft">{STATUS_WORD[status[i] ?? ""]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
