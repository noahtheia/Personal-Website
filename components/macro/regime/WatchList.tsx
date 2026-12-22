// Watch items on the main page (spec 5.8, 7.1 item 5). The list appears only
// when more items are on watch than chance alone would put there (the
// engine's watchOnMain: observed count above the placebo 95th percentile).
// Otherwise it is one line linking to the asset list. Every row says "not a
// call". A row whose asset the calibration capped at Watch (the card flag
// "calibration oversize", amendment A9) says so, with the measured rate and the
// limit.

import Link from "next/link";
import type { Card } from "@/lib/regime/schema";
import { OVERSIZE_FLAG, SIGNALS_ROUTES, TARGET_LABEL, assetHref, edgeParts, fmtMean, oversizeTargetNote, plainWords, watchHeadline } from "@/lib/regime/labels";
import { Tag } from "./ui";

type Band = { mean: number; lo: number; hi: number };

export function WatchList({
  watch,
  onMain,
  expected,
  oversizeRates = {},
}: {
  watch: Card[];
  onMain: boolean;
  expected: Band;
  /** Measured null rate (0–1) of each asset the calibration capped at Watch (view.calibrationOversize), by target id. */
  oversizeRates?: Partial<Record<string, number>>;
}) {
  if (!watch.length) return null;
  const n = watch.length;
  const line = `${n} on watch, about ${fmtMean(expected.mean)} expected by chance (${expected.lo}–${expected.hi})`;
  const basis = (c: Card) => plainWords(c.basis).replace(/,?\s*not a call(:\s*)?/i, (_m, colon?: string) => (colon ? "; " : ""));
  if (!onMain) {
    return (
      <p className="text-[12px] leading-relaxed text-muted">
        <Tag kind="watch" className="mr-2">
          Watch · not a call
        </Tag>
        {line}.{" "}
        <Link href={SIGNALS_ROUTES.assets} className="font-medium !text-fg-soft hover:!text-fg">
          Asset list <span aria-hidden>→</span>
        </Link>
      </p>
    );
  }
  return (
    <div>
      <p className="text-[12px] text-muted">{line}: more than chance alone tends to produce, so they are listed. None is a call.</p>
      <ul className="mt-2 divide-y divide-rule rounded-sm border border-dashed border-rule-strong bg-bg">
        {watch.map((c) => {
          const e = edgeParts(c.normalPp12, c.tiltPp12);
          return (
          <li key={c.target} className="px-3 py-2.5 sm:px-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-[13px] text-fg-soft">
                <Tag kind="watch" className="mr-2 align-[1px]">
                  Not a call
                </Tag>
                {c.flags.includes(OVERSIZE_FLAG) ? (
                  <Tag kind="context" className="mr-2 align-[1px]">
                    Calibration oversize
                  </Tag>
                ) : null}
                {watchHeadline(c)} <span className="text-muted">(not a call)</span>
              </span>
              <span className="text-[12px] tabular-nums text-muted">
                <span className="whitespace-nowrap">expected {e.expected}</span> <span className="whitespace-nowrap">vs normal {e.normal}</span>
              </span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              {basis(c)}.{" "}
              <Link href={assetHref(c.target)} className="!text-muted underline decoration-dotted underline-offset-2 hover:!text-fg-soft">
                {TARGET_LABEL[c.target]} evidence
              </Link>
            </p>
            {c.flags.includes(OVERSIZE_FLAG) ? (
              <p className="mt-0.5 text-[11px] leading-snug text-fg-soft">
                <span className="font-medium text-fg">Calibration oversize. </span>
                {oversizeTargetNote(oversizeRates[c.target])}
              </p>
            ) : null}
          </li>
          );
        })}
      </ul>
    </div>
  );
}
