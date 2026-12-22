// Pieces for the asset list and the asset evidence pages (spec 7.2): an
// asset's status today, the inputs that drive it, the driver waterfall, the
// placebo histogram and the IC bars. Server components: hover details use
// CSS on focusable elements, never title attributes, and every value is also
// printed as text.

import { Fragment } from "react";
import type { Card, RegimeNow, TargetRow, WhyLine } from "@/lib/regime/schema";
import type { BlockId, TargetId } from "@/lib/regime/types";
import { BLOCK_IDS } from "@/lib/regime/ids";
import { ASSET_PLACEBO_SHIFT, BLOCK_LABEL, COORD_LABEL, RUNG_LABEL, TARGET_DERIVED, TARGET_LABEL, fmtMonth, fmtPp, num, signed, targetInputTypes, tidy } from "@/lib/regime/labels";
import { Tag } from "./ui";

// ---------------------------------------------------------------- status and inputs

export type AssetState = { kind: "call" | "watch" | "stale" | "none"; card?: Card };

export function assetState(now: RegimeNow, id: TargetId): AssetState {
  const row = now.targets.find((t) => t.id === id);
  const call = now.calls.find((c) => c.target === id);
  if (call) return { kind: "call", card: call };
  const watch = now.watch.find((c) => c.target === id);
  if (watch) return { kind: "watch", card: watch };
  if (row?.status === "stale") return { kind: "stale" };
  return { kind: "none" };
}

/** The status as an evidence tag: a call is solid ink, Watch says "not a call", the rest are muted. */
export function AssetStateTag({ state }: { state: AssetState }) {
  if (state.kind === "call" && state.card) return <Tag kind="call">Call · {state.card.direction}</Tag>;
  if (state.kind === "watch") return <Tag kind="watch">Watch · not a call</Tag>;
  if (state.kind === "stale") return <Tag kind="status">Stale input</Tag>;
  return <Tag kind="context">No call</Tag>;
}

/**
 * The system's operative rungs that reach this asset: rung 1 needs a trend
 * sign, rung 2 a growth, inflation or policy sign, rung 3 a valuation sign;
 * rung 4 (regime context) applies to every asset. A derived spread reads both
 * legs' inputs (labels.targetInputTypes). Display only.
 */
export function operativeRungsFor(id: TargetId, rungs: readonly number[]): (1 | 2 | 3 | 4)[] {
  const s = new Set(targetInputTypes(id));
  return rungs.filter((r): r is 1 | 2 | 3 | 4 => {
    if (r === 1) return s.has("TR");
    if (r === 2) return s.has("G") || s.has("I") || s.has("P");
    if (r === 3) return s.has("V");
    return r === 4;
  });
}

export function rungWords(rungs: readonly (1 | 2 | 3 | 4)[]): string {
  return rungs.length ? rungs.map((r) => RUNG_LABEL[r]).join(", ") : "none";
}

// ---------------------------------------------------------------- driver waterfall

const POS = "#2370cd";
const NEG = "#c2502a";

type Step = { key: string; label: string; detail?: string; pp: number; group: "linear" | "context"; leg?: TargetId | null };

type Legs = { long: TargetId; short: TargetId };

/** The leg a derived target's driver line belongs to, read from its chip prefix ("7-10y Treasuries: Trend · falling" → DUR). */
function legOf(w: WhyLine, legs: Legs | undefined): TargetId | null {
  if (!legs || !w.chip.includes(":")) return null;
  const prefix = tidy(w.chip.split(":")[0].trim());
  return prefix === TARGET_LABEL[legs.long] ? legs.long : prefix === TARGET_LABEL[legs.short] ? legs.short : null;
}

function whyLabel(w: WhyLine, leg: TargetId | null): { label: string; detail: string } {
  const name = w.coord === "TR" ? "Own trend" : w.coord === "V" ? "Own valuation" : COORD_LABEL[w.coord];
  const detail = `${tidy(w.native)} · ${fmtMonth(w.obsMonth)}`;
  // Lines grouped under their leg's heading need no prefix.
  if (leg) return { label: name, detail };
  // Otherwise a pair's lines keep the leg named in the chip ("US equities: Trend · rising") so two "Own trend" rows can be told apart.
  const prefix = w.chip.includes(":") ? tidy(w.chip.split(":")[0].trim()) : null;
  return { label: prefix ? `${prefix}: ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name, detail };
}

/**
 * Today's tilt built up step by step: the linear driver lines, then the
 * regime-context part split by block (exact Shapley values from the engine),
 * ending at the tilt. Bars float from the running total; positive steps blue,
 * negative orange, with the signed value printed on every row.
 */
export function Waterfall({ row, noEdge = false }: { row: TargetRow; noEdge?: boolean }) {
  // A derived spread (EQ_DUR = EQ − DUR): its lines are grouped under each leg, the subtracted leg's signs already reversed by the engine.
  const legs = TARGET_DERIVED[row.id];
  const steps: Step[] = row.why.map((w, i) => {
    const leg = legOf(w, legs);
    return { key: `w${i}`, ...whyLabel(w, leg), pp: w.pp, group: "linear" as const, leg };
  });
  const shap = row.shapleyPp;
  if (shap) {
    for (const b of BLOCK_IDS as readonly BlockId[]) {
      if (Math.abs(shap[b]) < 0.005) continue;
      steps.push({ key: `s-${b}`, label: BLOCK_LABEL[b], pp: shap[b], group: "context" });
    }
  }
  if (!steps.length) {
    const why =
      row.status === "stale"
        ? "an input for this asset is late or its splice failed"
        : noEdge
          ? "no layer of the forecast has a demonstrated walk-forward edge this month"
          : "the drivers net to nothing this month";
    return <p className="text-[13px] text-fg-soft">No tilt today: {why}. The forecast is the asset&apos;s normal return.</p>;
  }
  let run = 0;
  const bars = steps.map((s) => {
    const a = run;
    run += s.pp;
    return { ...s, a, b: run };
  });
  const total = row.tiltPp12;
  const ext = [0, total, ...bars.flatMap((b) => [b.a, b.b])];
  const lo = Math.min(...ext);
  const hi = Math.max(...ext);
  const pad = Math.max(0.2, (hi - lo) * 0.08);
  const L = lo - pad;
  const H = hi + pad;
  const at = (v: number) => ((v - L) / (H - L)) * 100;
  const linearSum = row.why.reduce((s, w) => s + w.pp, 0);
  const ctxSum = shap ? BLOCK_IDS.reduce((s, b) => s + shap[b as BlockId], 0) : 0;

  const Bar = ({ a, b, ink }: { a: number; b: number; ink?: boolean }) => WBar({ zero: at(0), from: at(Math.min(a, b)), width: Math.abs(at(b) - at(a)), color: ink ? "var(--fg)" : b >= a ? POS : NEG });

  const groupHead = (label: string, sum: number) => (
    <li className="flex items-baseline justify-between gap-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-muted first:pt-0">
      <span>{label}</span>
      <span className="tabular-nums">{fmtPp(sum)}</span>
    </li>
  );

  const linearBars = bars.filter((b) => b.group === "linear");
  const legHead = (leg: TargetId) => {
    const sum = linearBars.filter((b) => b.leg === leg).reduce((s, b) => s + b.pp, 0);
    const short = legs?.short === leg;
    return (
      <li key={`leg-${leg}`} className="flex items-baseline justify-between gap-3 pb-0.5 pt-2.5 text-[11px] font-medium text-fg-soft">
        <span>
          {TARGET_LABEL[leg]} leg{" "}
          <span className="font-normal text-muted">{short ? "· subtracted, so each line's sign is reversed" : "· added as it is"}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">{fmtPp(sum)}</span>
      </li>
    );
  };

  return (
    <div>
      <ul className="text-[12px]">
        {groupHead("Linear drivers", linearSum)}
        {linearBars.map((b, i) => (
          <Fragment key={b.key}>
            {b.leg && b.leg !== linearBars[i - 1]?.leg ? legHead(b.leg) : null}
            <li className="grid grid-cols-1 gap-x-4 gap-y-0.5 border-b border-rule py-1.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_4.5rem] sm:items-center">
              <span className="min-w-0">
                <span className="text-fg">{b.label}</span>
                {b.detail ? <span className="block text-[11px] text-muted">{b.detail}</span> : null}
              </span>
              {Bar({ a: b.a, b: b.b })}
              <span className="text-right font-medium tabular-nums text-fg sm:order-none">{fmtPp(b.pp)}</span>
            </li>
          </Fragment>
        ))}
        {shap ? (
          <>
            {groupHead("Regime context, split by block", ctxSum)}
            {bars
              .filter((b) => b.group === "context")
              .map((b) => (
                <li key={b.key} className="grid grid-cols-1 gap-x-4 gap-y-0.5 border-b border-rule py-1.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_4.5rem] sm:items-center">
                  <span className="text-fg">{b.label}</span>
                  {Bar({ a: b.a, b: b.b })}
                  <span className="text-right font-medium tabular-nums text-fg">{fmtPp(b.pp, 2)}</span>
                </li>
              ))}
          </>
        ) : null}
        <li className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 border-t-2 border-fg pt-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_4.5rem] sm:items-center">
          <span className="font-semibold text-fg">Today&apos;s 12-month tilt</span>
          {Bar({ a: 0, b: total, ink: true })}
          <span className="text-right font-semibold tabular-nums text-fg">{fmtPp(total)}</span>
        </li>
      </ul>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-soft">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-[2px]" style={{ background: POS }} />
          Raises expected return (toward overweight)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-[2px]" style={{ background: NEG }} />
          Lowers expected return (toward underweight)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-px bg-rule-strong" />
          Zero
        </li>
      </ul>
      {total !== 0 ? (
        <p className="mt-2 text-[11px] text-muted">
          Today&apos;s tilt is {total < 0 ? "underweight" : "overweight"}, so the {total < 0 ? "orange" : "blue"} rows support it and the{" "}
          {total < 0 ? "blue" : "orange"} rows work against it.
        </p>
      ) : null}
      {legs && linearBars.some((b) => b.leg) ? (
        <p className="mt-1 text-[11px] text-muted">
          This spread is {TARGET_LABEL[legs.long]} minus {TARGET_LABEL[legs.short]}: a line that lowers {TARGET_LABEL[legs.short]}&apos; expected return
          raises the spread, so it shows here with its sign reversed.
        </p>
      ) : null}
      {Math.abs(linearSum + ctxSum - total) > 0.11 ? (
        <p className="mt-2 text-[11px] text-muted">The lines are rounded; they add to {fmtPp(linearSum + ctxSum)} against a stored tilt of {fmtPp(total)}.</p>
      ) : null}
    </div>
  );
}

function WBar({ zero, from, width, color }: { zero: number; from: number; width: number; color: string }) {
  return (
    <div className="relative h-4">
      <div className="absolute inset-y-[-3px] w-px bg-rule-strong" style={{ left: `${zero}%` }} />
      <div className="absolute top-0.5 h-3 rounded-[2px]" style={{ left: `${from}%`, width: `${Math.max(0.6, width)}%`, background: color }} />
    </div>
  );
}

// ---------------------------------------------------------------- placebo histogram

/**
 * The placebo distribution of the 1-month IC (uncentred correlation; 20 equal bins
 * over the stored range) with the observed value marked. An observed value
 * beyond the range is pinned to the edge and says so.
 */
export function PlaceboHistogram({ hist, range, observed, pct, nullMean }: { hist: number[]; range: [number, number]; observed: number; pct: number; nullMean: number }) {
  const [lo, hi] = range;
  const w = (hi - lo) / hist.length;
  const max = Math.max(1, ...hist);
  const total = hist.reduce((s, v) => s + v, 0);
  // No draw stored (no operative forecast to rank): nothing to draw.
  if (total === 0) return <p className="text-[12px] text-muted">No placebo draws are stored for this test.</p>;
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const clamped = observed > hi ? "right" : observed < lo ? "left" : null;
  const obsAt = Math.max(0, Math.min(100, at(observed)));
  return (
    <figure>
      <div className="relative pt-7">
        <div className="flex h-28 items-end gap-[2px] border-b border-rule-strong">
          {hist.map((c, i) => {
            const a = lo + i * w;
            return (
              <div key={i} className="group relative flex h-full flex-1 items-end outline-none" tabIndex={0} aria-label={`${num(a, 3)} to ${num(a + w, 3)}: ${c} draws`}>
                <div className="w-full rounded-t-[2px] bg-rule-strong group-hover:bg-muted group-focus:bg-muted" style={{ height: `${(c / max) * 100}%`, minHeight: c ? 1 : 0 }} />
                <div
                  className={`pointer-events-none absolute top-full z-10 mt-1 hidden whitespace-nowrap rounded-sm border border-rule bg-surface px-2 py-1 text-[11px] tabular-nums text-fg shadow-sm group-hover:block group-focus:block ${
                    i < 5 ? "left-0" : i > 14 ? "right-0" : "left-1/2 -translate-x-1/2"
                  }`}
                >
                  {num(a, 3)} to {num(a + w, 3)} · {c} draws
                </div>
              </div>
            );
          })}
        </div>
        <div className="pointer-events-none absolute bottom-0 top-0 w-0" style={{ left: `${obsAt}%` }}>
          <div className="absolute bottom-0 top-5 w-[2px] -translate-x-1/2 bg-fg" />
          <span
            className={`absolute top-0 whitespace-nowrap text-[11px] font-semibold tabular-nums text-fg ${obsAt > 70 ? "right-1" : "left-1"}`}
          >
            {clamped === "right" ? "→ " : clamped === "left" ? "← " : ""}Observed {num(observed, 3)}
          </span>
        </div>
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-muted">
        <span>{num(lo, 2)}</span>
        <span>0</span>
        <span>{num(hi, 2)}</span>
      </div>
      <figcaption className="mt-2 text-[11px] leading-relaxed text-muted">
        {total.toLocaleString("en-US")} placebo draws of the 1-month IC, the uncentred correlation of forecast and outcome (grey); the draws{" "}
        {ASSET_PLACEBO_SHIFT}. Observed {num(observed, 3)} beats {num(pct, 1)}% of them (the percentile counts draws strictly below it); the
        placebo mean is {signed(nullMean, 3)}. In many draws the shuffled returns give the trend layer no positive slope (the slope is shrunk
        and never allowed below zero), so the forecast is flat and its IC is about 0: that is the tall middle bar.
        {clamped ? " The observed value lies beyond the drawn range and is pinned to the edge." : ""}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- IC bars

/** ICs (uncentred correlations) as diverging ink bars on a shared scale, the value printed on every row; a muted row (a short span) is greyed. */
export function IcBars({ rows, scale }: { rows: { key: string; label: string; ic: number; note?: string; muted?: boolean }[]; scale?: number }) {
  const lim = scale ?? Math.max(0.05, ...rows.map((r) => Math.abs(r.ic))) * 1.1;
  return (
    <ul className="text-[12px]">
      {rows.map((r) => {
        const v = Math.max(-lim, Math.min(lim, r.ic));
        const w = (Math.abs(v) / lim) * 50;
        return (
          <li key={r.key} className="grid grid-cols-[6.5rem_minmax(0,1fr)_3.25rem] items-center gap-x-3 border-b border-rule py-1 last:border-0">
            <span className="min-w-0 text-fg-soft">
              {r.label}
              {r.note ? <span className="block text-[10px] text-muted">{r.note}</span> : null}
            </span>
            <span className="relative block h-3">
              <span className="absolute inset-y-[-3px] left-1/2 w-px bg-rule-strong" />
              <span className={`absolute inset-y-0 rounded-[2px] ${r.muted ? "bg-rule-strong" : "bg-fg-soft"}`} style={{ width: `${w}%`, left: v >= 0 ? "50%" : `${50 - w}%` }} />
            </span>
            <span className={`text-right tabular-nums ${r.muted ? "text-muted" : "text-fg"}`}>
              {signed(r.ic, 3)}
              {Math.abs(r.ic) > lim ? <span className="text-[10px] text-muted"> ›</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
