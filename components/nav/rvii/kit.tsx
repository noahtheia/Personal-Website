"use client";

// Shared pieces of the RVII return model's charts: the site's chart colors, the chart card, a static
// legend whose keys show each line's dash pattern, the hover tooltip, and the pointer helpers.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";

// Text and structure, from app/globals.css.
export const INK = "#0a1628";
export const SOFT = "#1f2a44";
export const MUTED = "#5a6478";
export const GRID = "#e5e1d6";
export const SURFACE = "#ffffff";
/** Context lines (benchmarks, the seed market, the $25 = 100 line): a light slate the site's charts use. */
export const LIGHT = "#9aa5b8";

// The two series hues: the gold and purple of the site's categorical slots (lib/macro-pillars.ts SERIES_SLOTS).
// Validated as a pair with the dataviz palette check (light mode, surface #ffffff): all checks pass, worst
// adjacent CVD ΔE 32.6 (protan), normal vision ΔE 34.2, both above 3:1 against the surface.
// The gold takes the artifact's main series (YC data, the IPO buyer, the 15% line, RVII), the purple its
// companion (seed-average data, the buyer at your price, the 5.54x line) and the fees. The purple is the
// darker of the two (6.1:1 on white against the gold's 3.1:1), so text never tells the lines apart by
// lightness: the discount chart's note names them "the gold line" and "the purple line".
export const S1 = "#b88a12";
export const S2 = "#7048c8";

// The valuations chart's YC marks: reported figures in a dark gold and the blended line in a light one,
// both from the site's regime palette (lib/regime/labels.ts). Checked as a pair: no fails; the light gold
// is under 3:1, so the chart carries a legend and every mark has a tooltip.
export const VAL_DOT = "#93680a";
export const VAL_LINE = "#d6a52a";

/** Price needed for 15%: one slate hue, light to dark, darker = cheaper entry ($40M → $20M), ending at the site's ink. */
export const SCN_RAMP = ["#a3adbf", "#7d889c", "#5a6478", "#36425a", "#0a1628"];

/** Halo behind direct labels, so they read where they cross a line. */
export const HALO = { stroke: SURFACE, strokeWidth: 3, strokeLinejoin: "round" as const, paintOrder: "stroke" as const };
export const AXIS_TEXT = { fill: MUTED, fontSize: 10 };
export const LABEL = { fill: INK, fontSize: 11, fontWeight: 600, ...HALO };

/** Width before the chart is measured (the server render). */
const FALLBACK_W = 920;

export function useChartWidth() {
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  return [ref, Math.max(280, measured ?? FALLBACK_W)] as const;
}

export function ChartCard({ id, title, legend, controls, children }: { id?: string; title: string; legend?: ReactNode; controls?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <h3 className="border-b border-rule pb-2 font-display text-[15px] font-semibold leading-snug text-fg">{title}</h3>
      {controls ? <div className="mt-3">{controls}</div> : null}
      {legend ? <div className="mt-3">{legend}</div> : null}
      <div className="mt-2">{children}</div>
    </section>
  );
}

export type Key =
  | { kind: "line"; color: string; dash?: string; width?: number }
  | { kind: "dot"; color: string; hollow?: boolean }
  | { kind: "box"; color: string };

function KeyMark({ k }: { k: Key }) {
  if (k.kind === "line") {
    return (
      <svg aria-hidden width="22" height="8" className="shrink-0">
        <line x1="0" y1="4" x2="22" y2="4" stroke={k.color} strokeWidth={k.width ?? 2} strokeDasharray={k.dash} />
      </svg>
    );
  }
  if (k.kind === "dot") {
    return (
      <svg aria-hidden width="10" height="10" className="shrink-0">
        <circle cx="5" cy="5" r={k.hollow ? 3.5 : 4} fill={k.hollow ? SURFACE : k.color} stroke={k.hollow ? k.color : "none"} strokeWidth={1.75} />
      </svg>
    );
  }
  return <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: k.color }} />;
}

export function Legend({ items }: { items: { key: Key; label: ReactNode }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] leading-snug text-fg-soft">
      {items.map((it, i) => (
        <li key={i} className="inline-flex items-center gap-1.5">
          <KeyMark k={it.key} />
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** The gap between a tooltip and its anchor. */
const TIP_GAP = 12;

/**
 * The hover box: the site's chart tooltip. `x` is the anchor in the plot's pixels and `width` the
 * chart's; the box opens away from the nearer side edge, and above `top` when `above` is set. Once
 * measured, it is moved as far as it needs to stay inside the chart, so it never runs off a phone's
 * screen. The first line is the box's title unless `titled` is false.
 */
export function Tip({ x, top, width, lines, above = false, titled = true }: { x: number; top: number; width: number; lines: ReactNode[]; above?: boolean; titled?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState<number | null>(null);
  // Measured before paint whenever the lines or the room for them change.
  useLayoutEffect(() => {
    if (box.current) setBoxW(box.current.offsetWidth);
  }, [lines, width]);
  const opensLeft = x > width * 0.55;
  const w = boxW ?? 0;
  const want = opensLeft ? x - TIP_GAP - w : x + TIP_GAP;
  const left = Math.max(0, Math.min(want, width - w));
  return (
    <div
      ref={box}
      role="tooltip"
      className="pointer-events-none absolute z-20 w-max max-w-[min(20rem,100%)] rounded-sm border border-rule bg-surface px-2.5 py-2 text-[11px] leading-snug text-fg-soft shadow-sm tabular-nums"
      style={{ top, left, transform: above ? "translateY(-100%)" : undefined, visibility: boxW == null ? "hidden" : undefined }}
    >
      {lines.map((l, i) => (
        <div key={i} className={i === 0 && titled ? "font-semibold text-fg" : undefined}>
          {l}
        </div>
      ))}
    </div>
  );
}

/** Pointer x within the SVG, in its own pixels (the SVG is drawn at its rendered width). */
export const pointerX = (e: React.PointerEvent<SVGSVGElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;

/**
 * Clears a reading left on screen (a tap keeps it) when the reader presses anywhere outside `area`,
 * so a tooltip never outlives the chart it reads.
 */
export function useCloseOutside(open: boolean, area: React.RefObject<Element | null>, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (area.current && !area.current.contains(e.target as Node)) closeRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, area]);
}

/** Hover state for a crosshair chart. A tap reads the chart and the reading stays until the next tap, or a tap elsewhere. */
export function useHover<T>() {
  const [hover, setHover] = useState<T | null>(null);
  const area = useRef<SVGSVGElement | null>(null);
  useCloseOutside(hover != null, area, () => setHover(null));
  const handlers = (read: (px: number) => T | null) => ({
    ref: area,
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => setHover(read(pointerX(e))),
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => setHover(read(pointerX(e))),
    onPointerLeave: (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== "touch") setHover(null);
    },
  });
  return { hover, setHover, handlers };
}

/** The crosshair: a thin ink rule across the plot. */
export function Crosshair({ x, y1, y2 }: { x: number; y1: number; y2: number }) {
  return <line x1={x} x2={x} y1={y1} y2={y2} stroke={INK} strokeOpacity={0.3} pointerEvents="none" />;
}

/** A path through points, lifting the pen at nulls. */
export function linePath(points: [number, number | null][]): string {
  let d = "";
  let pen = false;
  for (const [x, y] of points) {
    if (y == null) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** A bar from the baseline y0 to y, its data end rounded and its baseline end square. */
export function barPath(x: number, w: number, y0: number, y: number, r = 2): string {
  const h = Math.abs(y - y0);
  const rr = Math.min(r, w / 2, h);
  if (y <= y0) return `M${x} ${y0}V${y + rr}Q${x} ${y} ${x + rr} ${y}H${x + w - rr}Q${x + w} ${y} ${x + w} ${y + rr}V${y0}Z`;
  return `M${x} ${y0}V${y - rr}Q${x} ${y} ${x + rr} ${y}H${x + w - rr}Q${x + w} ${y} ${x + w} ${y - rr}V${y0}Z`;
}
