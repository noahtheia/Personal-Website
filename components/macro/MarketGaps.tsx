// Where markets and the macro data disagree: one row per gap, with what each
// side reads, the gap on a bar from −3 to +3, and how unusual it is.

import type { Gap } from "@/lib/market-gaps";
import { periodLabel } from "@/lib/macro-series";
import { ordinalSuffix } from "./ValuationTable";

function signed(v: number, unit: string): string {
  const body = Math.abs(v).toFixed(2);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${body}${unit === "pp" ? " pp" : "σ"}`;
}

function GapBar({ gap }: { gap: number }) {
  const w = (Math.min(3, Math.abs(gap)) / 3) * 50;
  return (
    <span className="relative block h-3" aria-hidden>
      <span className="absolute inset-y-0 left-1/2 w-px bg-rule-strong" />
      <span className="absolute inset-y-0.5 rounded-sm bg-fg-soft" style={{ width: `${w}%`, left: gap >= 0 ? "50%" : `${50 - w}%` }} />
    </span>
  );
}

export function GapTable({ gaps, compact = false }: { gaps: Gap[]; compact?: boolean }) {
  return (
    <div>
      <div className="hidden grid-cols-[minmax(0,1fr)_6rem_6rem_minmax(0,9rem)_5.5rem] gap-x-3 border-b border-rule-strong pb-2 text-[10px] font-semibold uppercase tracking-wider text-muted sm:grid">
        <span>Gap</span>
        <span className="text-right">Markets</span>
        <span className="text-right">Data</span>
        <span className="text-center">Markets less data</span>
        <span className="text-right">Percentile</span>
      </div>
      <ul className="divide-y divide-rule">
        {gaps.map((g) => {
          const l = g.latest;
          const since = g.gap.size ? [...g.gap.keys()].sort()[0].slice(0, 4) : "";
          return (
            <li key={g.id} className="py-2.5 text-[12px]">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_minmax(0,9rem)_5.5rem]">
                <span className="min-w-0">
                  <span className="font-semibold text-fg">{g.label}</span>
                  <span className="block text-[11px] text-muted">
                    {g.marketLabel} against the {g.macroLabel}
                  </span>
                </span>
                <span className="text-right tabular-nums text-fg-soft sm:hidden">{l ? signed(l.gap, g.unit) : "—"}</span>
                <span className="hidden text-right tabular-nums text-fg-soft sm:block">{l ? signed(l.market, g.unit) : "—"}</span>
                <span className="hidden text-right tabular-nums text-fg-soft sm:block">{l ? signed(l.macro, g.unit) : "—"}</span>
                <span className="col-span-2 flex items-center gap-2 sm:col-span-1">
                  <span className="flex-1">
                    <GapBar gap={l?.gap ?? 0} />
                  </span>
                  <span className="hidden w-14 text-right font-semibold tabular-nums text-fg sm:block">{l ? signed(l.gap, g.unit) : "—"}</span>
                </span>
                <span className="col-span-2 text-[11px] tabular-nums text-muted sm:col-span-1 sm:text-right sm:text-[12px] sm:text-fg-soft">
                  {l?.percentile != null ? (
                    <>
                      <span className="sm:hidden">Markets {signed(l.market, g.unit)}, data {signed(l.macro, g.unit)} · </span>
                      {Math.round(l.percentile)}
                      {ordinalSuffix(Math.round(l.percentile))}
                      <span className="sm:hidden"> percentile since {since}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-fg">
                {g.reading}
                {l ? <span className="text-muted"> {periodLabel(l.date)}.</span> : null}
              </p>
              {!compact && g.components.length ? (
                <p className="mt-0.5 text-[11px] text-muted">
                  Market side:{" "}
                  {g.components.map((c, i) => (
                    <span key={c.id}>
                      {i ? "; " : ""}
                      {c.label} {c.display} ({signed(c.score, "σ")})
                    </span>
                  ))}
                  .
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[10px] text-muted">
        Bars run from −3 to +3 (σ for growth and inflation, percentage points for the policy path). Right of center, markets price
        more than the data show. The percentile places today&apos;s gap among every month since the gap starts.
      </p>
    </div>
  );
}
