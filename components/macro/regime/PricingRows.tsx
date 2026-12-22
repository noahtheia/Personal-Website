// "What markets are pricing" (spec 4.9, 7.1 item 6): one row each for growth,
// inflation and policy. Each row gives the forecast from the data alone, the
// forecast with market prices and the gap between them (native units, with
// the month they are for), a small gap bar against the flag bar, how unusual
// today's gap is, how often the flag has fired, the observation months, and
// either the tested badge
// "Markets have led this data" or the label "context".

import Link from "next/link";
import type { PricingRow } from "@/lib/regime/schema";
import type { PricingId } from "@/lib/regime/types";
import {
  PRICING_BADGE,
  PRICING_LABEL,
  PRICING_NO_BADGE,
  PRICING_OUTCOME,
  PRICING_READING,
  SIGNALS_ANCHORS,
  SIGNALS_ROUTES,
  convergenceText,
  fmtDay,
  fmtMonth,
  fmtPct,
  fmtProb,
  fmtUnit,
  gapPctileText,
  pricingHeadline,
  pricingParts,
  tidy,
} from "@/lib/regime/labels";
import { Tag } from "./ui";

/**
 * The gap on a centred track: a bar from zero to the gap, dashed ticks at the
 * flag threshold either side. The scale runs to twice the threshold (or past
 * the gap if it is larger), so a flagged gap always reaches past a tick.
 */
export function GapBar({ gap, flagAt, unit }: { gap: number; flagAt: number | null; unit: "pp" | "bp" }) {
  const lim = Math.max(flagAt ? flagAt * 2 : 0, Math.abs(gap) * 1.15, unit === "bp" ? 10 : 0.1);
  const at = (v: number) => 50 + (Math.max(-lim, Math.min(lim, v)) / lim) * 50;
  const left = Math.min(at(0), at(gap));
  const width = Math.abs(at(gap) - at(0));
  return (
    <div aria-hidden className="w-full">
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-rule" />
        <div className={`absolute top-1/2 h-2.5 -translate-y-1/2 bg-fg-soft ${gap < 0 ? "rounded-l-[3px]" : "rounded-r-[3px]"}`} style={{ left: `${left}%`, width: `${width}%` }} />
        {flagAt ? (
          <>
            <div className="absolute inset-y-0 w-0 border-l-[1.5px] border-dashed border-muted mix-blend-multiply" style={{ left: `${at(-flagAt)}%` }} />
            <div className="absolute inset-y-0 w-0 border-l-[1.5px] border-dashed border-muted mix-blend-multiply" style={{ left: `${at(flagAt)}%` }} />
          </>
        ) : null}
        <div className="absolute -inset-y-0.5 left-1/2 w-px -translate-x-1/2 bg-fg" />
      </div>
      <div className="relative h-3.5 text-[10px] leading-none text-muted">
        <span className="absolute left-0">markets lower</span>
        <span className="absolute right-0">markets higher</span>
      </div>
    </div>
  );
}

/** "Data alone … · With market prices … · Gap …", the one vocabulary for all three readouts (main page and pricing page). */
export function PricingParts({
  row,
  flagAt,
  fine = null,
  className = "",
}: {
  row: PricingRow;
  flagAt: number | null;
  /** This month's forecasts from the history (2 dp), so the two changes and the gap add up (labels.pricingParts). */
  fine?: { dataOnly: number | null; marketImplied: number | null } | null;
  className?: string;
}) {
  const parts = pricingParts(row, fine);
  return (
    <dl className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12px] leading-snug ${className}`}>
      <dt className="text-muted">Data alone</dt>
      <dd className="text-fg-soft">
        <span className="tabular-nums text-fg">{parts.dataAlone}</span> by {parts.by} <span className="text-muted">({parts.base})</span>
      </dd>
      <dt className="text-muted">With market prices</dt>
      <dd className="tabular-nums text-fg">{parts.withMarkets}</dd>
      <dt className="text-muted">Gap</dt>
      <dd className="text-fg-soft">
        <span className="font-semibold tabular-nums text-fg">{parts.gap}</span>
        {flagAt != null ? (
          <span className="text-muted">
            {" "}
            · flag bar ±{fmtUnit(flagAt, row.unit, false)} · {row.flagged ? "flagged" : "not flagged"}
          </span>
        ) : (
          <span className="text-muted"> · {row.flagged ? "flagged" : "not flagged"}</span>
        )}
      </dd>
    </dl>
  );
}

/** A sentence from labels.gapPctileText ("Today's gap is larger than 91.5% of the 658 past months."), or null when the file has no percentile. */
export function gapPctileSentence(row: { gapPctile?: number | null; gapPctileN?: number }): string | null {
  const t = gapPctileText(row);
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : null;
}

/** "Flagged in 18% of months since 1972 (91 of 658, this month included)": the stored flagged months as a share, the base rate for a flag. The count includes this month; the gap percentile beside it ranks today's gap among the past months only (audit PAGES-21e). */
export function flagFrequencyText(freq: { flagged: number; months: number; since: string } | null): string | null {
  if (!freq) return null;
  return `Flagged in ${fmtProb(freq.flagged / freq.months)} of months since ${freq.since.slice(0, 4)} (${freq.flagged} of ${freq.months}, this month included)`;
}

export function PricingRows({
  rows,
  flagAt,
  marketsAsOf,
  pricedPath = null,
  flagFreq,
  fine,
}: {
  rows: PricingRow[];
  /** Flag threshold per readout in its native unit (view.pricingFlagAt), or null. */
  flagAt: Record<PricingId, number | null>;
  /** "YYYY-MM-DD", meta.marketsAsOf. */
  marketsAsOf: string;
  /** The priced-path chip's native reading, shown as a separate fact on the policy row. */
  pricedPath?: { native: string; obsMonth: string } | null;
  /** How often each readout has been flagged (view.pricingFlagFrequency). */
  flagFreq?: Record<PricingId, { flagged: number; months: number; since: string } | null>;
  /** This month's forecasts per readout from the history (view.pricingFine), so the changes and the gap add up. */
  fine?: Record<PricingId, { dataOnly: number | null; marketImplied: number | null } | null>;
}) {
  return (
    <ul className="divide-y divide-rule rounded-sm border border-rule bg-surface">
      {rows.map((row) => {
        const flag = flagAt[row.id];
        const freq = flagFrequencyText(flagFreq?.[row.id] ?? null);
        const conv = convergenceText(row, flagFreq?.[row.id]?.flagged);
        const unusual = gapPctileSentence(row);
        return (
          <li key={row.id} id={`pricing-${row.id}`} className="grid scroll-mt-16 gap-x-6 gap-y-2 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{PRICING_LABEL[row.id]}</span>
                {row.badge ? <Tag kind="tested">{PRICING_BADGE}</Tag> : <Tag kind="context">{PRICING_NO_BADGE}</Tag>}
              </div>
              <p className="mt-1 text-[14px] font-semibold leading-snug text-fg">{pricingHeadline(row)}</p>
              <PricingParts row={row} flagAt={flag} fine={fine?.[row.id] ?? null} className="mt-1.5" />
              <p className="mt-1.5 text-[11px] text-muted">
                <span className="whitespace-nowrap">
                  {PRICING_READING[row.id]} {fmtPct(row.now)} in {fmtMonth(row.obsMonth)}
                </span>{" "}
                · <span className="whitespace-nowrap">markets {fmtDay(marketsAsOf)}</span>
              </p>
              {row.id === "policy" && pricedPath ? (
                <p className="mt-1 text-[11px] leading-snug text-fg-soft">
                  <Tag kind="context" className="mr-1.5 align-[1px]">
                    Fact
                  </Tag>
                  Priced path, not a forecast: {tidy(pricedPath.native)}, {fmtMonth(pricedPath.obsMonth)}.
                </p>
              ) : null}
            </div>
            <div className="min-w-0 lg:pt-6">
              <p className="text-[11px] leading-snug text-muted">
                Gap {pricingParts(row, fine?.[row.id] ?? null).gap} in the {PRICING_OUTCOME[row.id]}; dashed ticks mark the flag bar
              </p>
              <div className="mt-1 max-w-[22rem]">
                <GapBar gap={row.gap} flagAt={flag} unit={row.unit} />
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted">
                {unusual ? `${unusual} ` : ""}
                {freq ? `${freq}. ` : ""}
                {conv.none
                  ? `No record yet of the data moving toward markets after a flagged gap: ${conv.phrase} (descriptive, not tested).`
                  : `After past flagged gaps the data moved toward markets ${conv.phrase}; a coin flip would give about 50% (descriptive, not tested).`}
              </p>
              <p className="mt-1 text-right">
                <Link href={SIGNALS_ANCHORS.pricingRow(row.id)} className="whitespace-nowrap text-[12px] font-medium !text-fg-soft hover:!text-fg">
                  Readout and history <span aria-hidden>→</span>
                </Link>
              </p>
            </div>
          </li>
        );
      })}
      <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-muted sm:px-5">
        <span>Gap = forecast with market prices minus the data-alone forecast, in native units. Gaps never enter the asset calls.</span>
        <Link href={SIGNALS_ROUTES.pricing} className="font-medium !text-fg-soft hover:!text-fg">
          Markets vs data <span aria-hidden>→</span>
        </Link>
      </li>
    </ul>
  );
}
