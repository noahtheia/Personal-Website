// The no-call card (spec 5.9): when the system gate passes but no asset
// qualifies, the nearest candidates, the gate or gates each lacks, the move
// (with its date) that would qualify it, and how often the walk-forward
// record had no call at all.

import Link from "next/link";
import type { NoCall, TargetRow } from "@/lib/regime/schema";
import { GRADE_WORD, TARGET_LABEL, assetHref, edgeParts, fmtProb, noQualifyText, plainWords, targetPair, tidy, triggerWhen } from "@/lib/regime/labels";
import { Tag } from "./ui";

export function NoCallCard({ noCall, targets, since = "1972" }: { noCall: NoCall; targets: TargetRow[]; since?: string }) {
  return (
    <article aria-labelledby="no-call-title" className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag kind="context">No call</Tag>
      </div>
      <h3 id="no-call-title" className="mt-2 font-display text-lg font-semibold leading-snug text-fg">
        Nearest candidates, and what would make them calls
      </h3>
      <ol className="mt-3 divide-y divide-rule">
        {noCall.nearest.map((n) => {
          const row = targets.find((t) => t.id === n.target);
          const lean = row && row.tiltPp12 !== 0 ? (row.tiltPp12 > 0 ? "overweight" : "underweight") : null;
          return (
            <li key={n.target} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-[14px] font-semibold text-fg">{targetPair(n.target)}</span>
                <Tag kind="grade">{GRADE_WORD[n.grade]}</Tag>
                {lean && row ? (
                  <span className="text-[12px] text-muted">
                    leans {lean}: expected {edgeParts(row.normalPp12, row.tiltPp12).expected} vs a normal {edgeParts(row.normalPp12, row.tiltPp12).normal} over 12 months
                    (not a call)
                  </span>
                ) : null}
              </div>
              {n.lacks.length ? (
                <p className="mt-1 text-[12px] leading-snug text-fg-soft">
                  <span className="font-medium text-fg">Lacks: </span>
                  {n.lacks.map((l, i) => (
                    <span key={i}>
                      {i ? "; " : ""}
                      {plainWords(l)}
                    </span>
                  ))}
                </p>
              ) : null}
              <p className="mt-1 text-[12px] leading-snug text-fg-soft">
                <span className="font-medium text-fg">Would qualify if: </span>
                {n.trigger ? (
                  <>
                    {tidy(n.trigger.threshold)}
                    {triggerWhen(n.trigger) ? <span className="whitespace-nowrap text-muted"> · {triggerWhen(n.trigger)}</span> : null}
                    <span className="block text-[11px] text-muted">Now: {tidy(n.trigger.now)}</span>
                  </>
                ) : (
                  <span className="text-muted">{noQualifyText(n.grade)}</span>
                )}
              </p>
              <Link href={assetHref(n.target)} className="mt-1 inline-block text-[11px] font-medium !text-fg-soft hover:!text-fg">
                {TARGET_LABEL[n.target]} evidence <span aria-hidden>→</span>
              </Link>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-muted">
        Walk-forward since {since}: no call in {fmtProb(noCall.noCallShare)} of months. An empty month is the system working, not failing.
      </p>
    </article>
  );
}
