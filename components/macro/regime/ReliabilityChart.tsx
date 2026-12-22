"use client";

// A reliability diagram (spec 3.1, 5.6): each bin's average stated
// probability against how often the event then happened, with the diagonal
// where the two agree. Used for the four regime axes and the two macro
// outcomes. Hover, focus or tap a dot for the bin; the table carries every
// value without hovering. One dot is in the tab order; arrow keys move along.

import { useRef, useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import { fmtCount, fmtProb } from "@/lib/regime/labels";

const PAD = { l: 34, r: 10, t: 8, b: 30 };
const MAX_W = 300;

export type ReliabilityBin = { p: number; freq: number; n: number; label?: string };

export function ReliabilityChart({ bins, label, freqWord = "Happened" }: { bins: ReliabilityBin[]; label: string; freqWord?: string }) {
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const W = Math.min(MAX_W, measured || 240);
  const H = W;
  const x = (v: number) => PAD.l + v * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - v * (H - PAD.b - PAD.t);
  const shown = hover != null ? bins[hover] : null;
  const line = bins.map((b, i) => `${i ? "L" : "M"}${x(b.p).toFixed(1)} ${y(b.freq).toFixed(1)}`).join(" ");
  return (
    <div ref={boxRef}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ maxWidth: MAX_W }}
        role="img"
        aria-label={label}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
      >
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={PAD.t} y2={H - PAD.b} stroke="var(--border)" />
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x={x(v)} y={H - PAD.b + 12} textAnchor={v === 0 ? "start" : v === 1 ? "end" : "middle"} fill="var(--muted)" fontSize="10" className="tabular-nums">
              {v === 0 ? "0" : `${v * 100}%`}
            </text>
            <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fill="var(--muted)" fontSize="10" className="tabular-nums">
              {v === 0 ? "0" : `${v * 100}%`}
            </text>
          </g>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="6 4" />
        <path d={line} fill="none" stroke="var(--fg-soft)" strokeOpacity="0.6" strokeWidth="1.5" strokeLinejoin="round" />
        {bins.map((b, i) => (
          <g key={i}>
            <circle cx={x(b.p)} cy={y(b.freq)} r={hover === i ? 5.5 : 4.5} fill="var(--fg)" stroke="var(--bg-elevated)" strokeWidth="2" />
            <circle
              cx={x(b.p)}
              cy={y(b.freq)}
              r="11"
              fill="transparent"
              ref={(el) => {
                dots.current[i] = el;
              }}
              tabIndex={i === focusIdx ? 0 : -1}
              role="img"
              aria-label={`Stated ${fmtProb(b.p)}, ${freqWord.toLowerCase()} ${fmtProb(b.freq)}, ${b.n} months. Arrow keys move between bins.`}
              onPointerEnter={() => setHover(i)}
              onClick={() => setHover(i)}
              onFocus={() => {
                setHover(i);
                setFocusIdx(i);
              }}
              onBlur={() => setHover(null)}
              onKeyDown={(e) => {
                const j = e.key === "ArrowLeft" || e.key === "ArrowDown" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? bins.length - 1 : null;
                if (j == null) return;
                e.preventDefault();
                const k = Math.max(0, Math.min(bins.length - 1, j));
                setFocusIdx(k);
                dots.current[k]?.focus();
              }}
              className="cursor-pointer outline-none focus-visible:stroke-fg focus-visible:[stroke-width:2]"
            />
          </g>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 3} textAnchor="middle" fill="var(--fg-soft)" fontSize="10">
          Stated probability
        </text>
      </svg>
      <p className="min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft" aria-live="polite">
        {shown ? (
          <>
            {shown.label ? <span className="text-muted">{shown.label} · </span> : null}
            <span className="text-muted">stated </span>
            <span className="font-medium text-fg">{fmtProb(shown.p)}</span>
            <span className="text-muted"> · {freqWord.toLowerCase()} </span>
            <span className="font-medium text-fg">{fmtProb(shown.freq)}</span>
            <span className="text-muted"> · {fmtCount(shown.n)} months</span>
          </>
        ) : (
          <span className="text-muted">Dashed: perfect calibration. Tap a dot for its bin.</span>
        )}
      </p>
      <details className="text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table</summary>
        <table className="mt-1 w-full tabular-nums">
          <thead>
            <tr className="border-b border-rule text-left">
              <th className="py-0.5 pr-2 font-medium">Stated</th>
              <th className="py-0.5 pr-2 text-right font-medium">{freqWord}</th>
              <th className="py-0.5 text-right font-medium">Months</th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b, i) => (
              <tr key={i} className="border-b border-rule last:border-0">
                <td className="py-0.5 pr-2 text-fg-soft">{b.label ?? fmtProb(b.p)}</td>
                <td className="py-0.5 pr-2 text-right text-fg-soft">{fmtProb(b.freq)}</td>
                <td className="py-0.5 text-right text-fg-soft">{fmtCount(b.n)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
