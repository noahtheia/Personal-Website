"use client";

// The named-regime ribbon (spec 3.8, 7.2): the eight real-time memberships
// stacked month by month since 1964, with NBER recessions as a strip above
// and a toggle to the hindsight ribbon (latest-vintage data). Live months are
// copied from the live log and never recomputed. A band above the ribbon
// shows the most likely regime each month, and a list under it gives every
// spell of three months or more, so the history reads without hovering.
// Hover, tap, or focus the chart and use the arrow keys, for every membership
// that month; the table lists the most likely name for the last 24 months.

import { useMemo, useRef, useState } from "react";
import { useElementWidth } from "@/components/charts/LegendToggle";
import type { NameId } from "@/lib/regime/types";
import { NAME_COLOR, NAME_IDS, NAME_LABEL, PHASE_IDS, PHASE_LABEL, fmtMonth, fmtMonthSpan, fmtRegimeP } from "@/lib/regime/labels";

const PAD = { l: 38, r: 8, t: 30, b: 24 };
const STRIP = { y: 3, h: 7 };
/** The most-likely-regime band, between the NBER strip and the ribbon. */
const MODAL = { y: 14, h: 11 };
/** Spells shorter than this are left out of the episode list (they stay in the band). */
const MIN_SPELL = 3;
const YEAR_SLOT = 46;

export type RibbonProps = {
  months: string[];
  real: Record<NameId, number[]>;
  hindsight: Record<NameId, number[]>;
  nber: { from: string; to: string }[];
  display: "numeric" | "words";
  /** First live month ("YYYY-MM"); months from here on are copied from the live log. */
  liveFrom: string;
};

function modal(names: Record<NameId, number[]>, i: number): { id: NameId; p: number } {
  let best: { id: NameId; p: number } = { id: NAME_IDS[0], p: -1 };
  for (const id of NAME_IDS) if (names[id][i] > best.p) best = { id, p: names[id][i] };
  return best;
}

export function RegimeRibbon({ months, real, hindsight, nber, display, liveFrom }: RibbonProps) {
  const [mode, setMode] = useState<"real" | "hindsight">("real");
  const [hover, setHover] = useState<number | null>(null);
  const [boxRef, measured] = useElementWidth<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null);
  const W = measured || 720;
  const H = W < 480 ? 204 : 244;
  const names = mode === "real" ? real : hindsight;
  const n = months.length;
  const plotW = W - PAD.l - PAD.r;
  const x = (i: number) => PAD.l + (n > 1 ? (i / (n - 1)) * plotW : 0);
  const y = (v: number) => H - PAD.b - v * (H - PAD.b - PAD.t);
  const fmt = (p: number) => fmtRegimeP(p, display);

  const areas = useMemo(() => {
    const pw = W - PAD.l - PAD.r;
    const xi = (i: number) => (PAD.l + (n > 1 ? (i / (n - 1)) * pw : 0)).toFixed(1);
    const yi = (v: number) => (H - PAD.b - Math.min(1, v) * (H - PAD.b - PAD.t)).toFixed(1);
    const base = new Array<number>(n).fill(0);
    return NAME_IDS.map((id) => {
      const top = names[id].map((p, i) => base[i] + p);
      let d = "";
      for (let i = 0; i < n; i++) d += `${i ? "L" : "M"}${xi(i)} ${yi(top[i])}`;
      for (let i = n - 1; i >= 0; i--) d += `L${xi(i)} ${yi(base[i])}`;
      for (let i = 0; i < n; i++) base[i] = top[i];
      return { id, d: `${d}Z` };
    });
  }, [names, n, W, H]);

  const years = useMemo(() => {
    const y0 = Number(months[0]?.slice(0, 4) ?? 1964);
    const y1 = Number(months[n - 1]?.slice(0, 4) ?? 2026);
    const slots = Math.max(2, Math.floor(plotW / YEAR_SLOT));
    const step = [5, 10, 20, 25].find((s) => (y1 - y0) / s <= slots) ?? 25;
    const out: { i: number; label: string }[] = [];
    months.forEach((m, i) => {
      const yr = Number(m.slice(0, 4));
      if (m.endsWith("-01") && yr % step === 0) out.push({ i, label: String(yr) });
    });
    return out;
  }, [months, n, plotW]);

  const idxOf = (m: string) => {
    const i = months.indexOf(m);
    if (i >= 0) return i;
    return m < months[0] ? 0 : n - 1;
  };
  const liveIdx = months.findIndex((m) => m >= liveFrom);

  // Runs of the same most likely regime: drawn as the band, and listed when 3 months or longer.
  const runs = useMemo(() => {
    const out: { id: NameId; a: number; b: number }[] = [];
    for (let i = 0; i < n; i++) {
      const id = modal(names, i).id;
      const last = out[out.length - 1];
      if (last && last.id === id) last.b = i;
      else out.push({ id, a: i, b: i });
    }
    return out;
  }, [names, n]);
  const episodes = runs.filter((r) => r.b - r.a + 1 >= MIN_SPELL).reverse();
  const inRecession = (i: number) => nber.some((b) => months[i] >= b.from && months[i] <= b.to);

  const rows = useMemo(() => {
    const out: { month: string; rt: { id: NameId; p: number }; hs: { id: NameId; p: number } }[] = [];
    for (let i = n - 1; i >= Math.max(0, n - 24); i--) out.push({ month: months[i], rt: modal(real, i), hs: modal(hindsight, i) });
    return out;
  }, [months, n, real, hindsight]);

  const shown =
    hover != null
      ? NAME_IDS.map((id) => ({ id, p: names[id][hover] }))
          .filter((r) => r.p >= 0.005)
          .sort((a, b) => b.p - a.p)
      : null;

  function locate(e: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    const i = Math.round(((loc.x - PAD.l) / plotW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  }

  return (
    <div ref={boxRef}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Which ribbon" className="inline-flex overflow-hidden rounded-sm border border-rule text-[12px]">
          {(["real", "hindsight"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`px-2.5 py-1 ${mode === m ? "bg-fg font-semibold text-surface" : "bg-surface text-fg-soft hover:text-fg"}`}
            >
              {m === "real" ? "Real time" : "Hindsight"}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted">
          {mode === "real"
            ? "What was known at each month's end: real-time data vintages."
            : "Hindsight: today's revised data, not what was known then. For comparison only."}
        </p>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 w-full touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-fg"
        role="img"
        aria-label={`Named-regime probabilities each month from ${fmtMonth(months[0])} to ${fmtMonth(months[n - 1])}, ${mode === "real" ? "real time" : "hindsight"}. Latest: ${NAME_LABEL[modal(names, n - 1).id]} ${fmt(modal(names, n - 1).p)}. Use the left and right arrow keys to read each month.`}
        tabIndex={0}
        onPointerMove={locate}
        // A tap keeps its reading until the next tap: touch has no hover to leave.
        onPointerDown={locate}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "PageUp" ? -12 : e.key === "PageDown" ? 12 : 0;
          if (e.key === "Home" || e.key === "End") {
            e.preventDefault();
            setHover(e.key === "Home" ? 0 : n - 1);
            return;
          }
          if (!step) return;
          e.preventDefault();
          setHover((h) => Math.max(0, Math.min(n - 1, (h ?? n - 1) + step)));
        }}
        onFocus={() => setHover((h) => h ?? n - 1)}
        onBlur={() => setHover(null)}
      >
        {/* NBER recessions: a strip above the ribbon */}
        <rect x={PAD.l} y={STRIP.y} width={plotW} height={STRIP.h} fill="var(--bg)" />
        {nber.map((b) => {
          const a = x(idxOf(b.from));
          const z = x(idxOf(b.to)) + plotW / Math.max(1, n - 1);
          return <rect key={b.from} x={a} y={STRIP.y} width={Math.max(2, z - a)} height={STRIP.h} rx={1.5} fill="var(--fg-soft)" fillOpacity="0.55" />;
        })}
        {/* most likely regime each month */}
        {runs.map((r) => (
          <rect
            key={`modal-${r.a}`}
            x={x(r.a)}
            y={MODAL.y}
            width={Math.max(1, x(r.b) - x(r.a) + plotW / Math.max(1, n - 1))}
            height={MODAL.h}
            fill={NAME_COLOR[r.id]}
          />
        ))}
        {areas.map((a) => (
          <path key={a.id} d={a.d} fill={NAME_COLOR[a.id]} stroke="var(--bg-elevated)" strokeWidth="0.75" strokeLinejoin="round" />
        ))}
        {liveIdx > 0 ? (
          <line x1={x(liveIdx)} x2={x(n - 1)} y1={H - PAD.b + 3} y2={H - PAD.b + 3} stroke="var(--fg)" strokeWidth="2" />
        ) : null}
        {[0, 0.5, 1].map((v) => (
          <text key={v} x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fill="var(--muted)" fontSize="10" className="tabular-nums">
            {v === 0 ? "0" : `${v * 100}%`}
          </text>
        ))}
        {years.map((t) => (
          <text key={t.i} x={x(t.i)} y={H - 7} textAnchor="middle" fill="var(--muted)" fontSize="10" className="tabular-nums">
            {t.label}
          </text>
        ))}
        {hover != null ? (
          <line x1={x(hover)} x2={x(hover)} y1={STRIP.y} y2={H - PAD.b} stroke="var(--fg)" strokeWidth="1" strokeOpacity="0.8" pointerEvents="none" />
        ) : null}
      </svg>

      <p className="mt-1 min-h-[2.5rem] text-[11px] leading-relaxed text-fg-soft sm:min-h-[1.25rem]" aria-live="polite">
        {hover != null && shown ? (
          <>
            <span className="font-medium text-fg">{fmtMonth(months[hover])}</span>
            <span className="text-muted"> · {mode === "real" ? "real time" : "hindsight"}</span>
            {inRecession(hover) ? <span className="text-muted"> · NBER recession</span> : null}
            {months[hover] >= liveFrom ? <span className="text-muted"> · live month</span> : null}
            {shown.map((r) => (
              <span key={r.id}>
                {" "}
                <span className="whitespace-nowrap">
                <span className="mx-1 text-rule-strong">·</span>
                <span aria-hidden className="mr-1 inline-block h-0.5 w-2.5 align-middle" style={{ background: NAME_COLOR[r.id] }} />
                <span className="font-semibold tabular-nums text-fg">{fmt(r.p)}</span> <span className="text-muted">{NAME_LABEL[r.id]}</span>
                </span>
              </span>
            ))}
          </>
        ) : (
          <span className="text-muted">Hover or tap the ribbon (or focus it and use the arrow keys) to read every regime&apos;s probability that month.</span>
        )}
      </p>

      {/* Legend: phases across, hot above cool, as on the main page's regime bar. */}
      <div className="mt-2">
        <div className="hidden grid-cols-4 gap-x-4 sm:grid">
          {PHASE_IDS.map((ph) => (
            <span key={ph} className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              {PHASE_LABEL[ph]}
            </span>
          ))}
        </div>
        <ul className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-fg-soft sm:grid-flow-col sm:grid-cols-4 sm:grid-rows-2">
          {NAME_IDS.map((id) => (
            <li key={id} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: NAME_COLOR[id] }} />
              {NAME_LABEL[id]}
            </li>
          ))}
        </ul>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-block h-[7px] w-4 rounded-[1.5px] bg-fg-soft opacity-55" />
            NBER recessions (top strip; dated later, shown for reference)
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-flex h-[9px] w-4 overflow-hidden rounded-[1.5px]">
              <span className="h-full w-1/2" style={{ background: NAME_COLOR.overheating }} />
              <span className="h-full w-1/2" style={{ background: NAME_COLOR.late_cycle }} />
            </span>
            Band under it: the most likely regime each month
          </li>
          {liveIdx > 0 ? (
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden className="inline-block h-0.5 w-4 bg-fg" />
              Live months, copied from the live log and never recomputed
            </li>
          ) : null}
          <li>Colour: growth phase. Darker: inflation above its 10-year norm; lighter: below.</li>
        </ul>
      </div>

      <details className="mt-3 text-[12px] text-fg-soft">
        <summary className="cursor-pointer select-none text-[11px] text-muted hover:text-fg-soft">
          Regime spells: {episodes.length} spells of {MIN_SPELL} months or more ({mode === "real" ? "real time" : "hindsight"}), latest first
        </summary>
        <ol className="mt-2 max-h-80 divide-y divide-rule overflow-auto rounded-sm border border-rule">
          {episodes.map((r) => (
            <li key={r.a} className="flex items-baseline justify-between gap-3 px-2 py-1">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 translate-y-[1px] rounded-[2px]" style={{ background: NAME_COLOR[r.id] }} />
                <span className="text-fg">{NAME_LABEL[r.id]}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted">
                {fmtMonthSpan(months[r.a], months[r.b])} · {r.b - r.a + 1} months
              </span>
            </li>
          ))}
        </ol>
      </details>

      <details className="mt-2 text-[11px] text-muted">
        <summary className="cursor-pointer select-none hover:text-fg-soft">Data table: most likely regime, last 24 months</summary>
        <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-rule">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-rule text-left">
                <th className="px-2 py-1 font-medium">Month</th>
                <th className="px-2 py-1 font-medium">Real time</th>
                <th className="px-2 py-1 font-medium">Hindsight</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month} className="border-b border-rule last:border-0">
                  <td className="px-2 py-1 text-fg-soft">{fmtMonth(r.month)}</td>
                  <td className="px-2 py-1 text-fg-soft">
                    {NAME_LABEL[r.rt.id]} {fmt(r.rt.p)}
                  </td>
                  <td className="px-2 py-1 text-fg-soft">
                    {NAME_LABEL[r.hs.id]} {fmt(r.hs.p)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
