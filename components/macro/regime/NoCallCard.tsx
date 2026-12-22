// The no-call card (spec 5.9): when the system gate passes but no asset
// qualifies, the nearest candidates, the gate or gates each lacks, the move
// (with its date) that would qualify it, and how often the walk-forward
// record had no call at all.

import Link from "next/link";
import type { NoCall, TargetRow } from "@/lib/regime/schema";
import type { TargetId } from "@/lib/regime/types";
import { GRADE_WORD, SIGNALS_ANCHORS, TARGET_LABEL, assetHref, fmtMonth, fmtPp, fmtProb, noQualifyText, plainWords, targetPair, tidy, triggerWhen } from "@/lib/regime/labels";
import { Tag } from "./ui";

/** The lowest q one asset can reach alone (view.loneAssetFloor). */
type LoneFloor = { q: number; bar: number; firstMonth: string | null };

/** "0.102 is the lowest q one asset can reach on its own until Sep 2027 …", or null when this target's q is not at the lone-asset floor or the floor is within the bar. */
export function loneFloorNote(q: number | undefined, lone: LoneFloor | null | undefined): string | null {
  if (q == null || !lone || lone.q <= lone.bar || !lone.firstMonth || Math.abs(q - lone.q) > 0.0015) return null;
  return `${q.toFixed(3)} is the lowest q one asset can reach on its own until ${fmtMonth(lone.firstMonth)}: it beat every placebo draw, and no single asset can do better until the window is longer.`;
}

export function NoCallCard({
  noCall,
  targets,
  since = "1972",
  q = {},
  lone = null,
  newTargets = [],
}: {
  noCall: NoCall;
  targets: TargetRow[];
  /** Year the walk-forward window starts (the main placebo window's first month). */
  since?: string;
  /** Each asset's stored false-discovery q (record.targets[].h1.q), so a q beside its bar is printed with enough decimals. */
  q?: Partial<Record<TargetId, number>>;
  /** The lowest q one asset can reach alone (view.loneAssetFloor). */
  lone?: LoneFloor | null;
  /** Assets whose Watch card is new this month. */
  newTargets?: TargetId[];
}) {
  // nearest is ranked by grade first: when its head has no call grade, no asset has one this month.
  const callGrade = noCall.nearest.some((n) => n.grade === "moderate" || n.grade === "strong") || targets.some((t) => t.grade === "moderate" || t.grade === "strong");
  return (
    <article aria-labelledby="no-call-title" className="rounded-sm border border-rule bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag kind="context">No call</Tag>
      </div>
      <h3 id="no-call-title" className="mt-2 font-display text-lg font-semibold leading-snug text-fg">
        Strongest readings among assets that are not calls
      </h3>
      <p className="mt-0.5 text-[12px] leading-snug text-muted">Ranked by grade, then by today&apos;s strength, not by how close the record is to the bar.</p>
      <ol className="mt-3 divide-y divide-rule">
        {noCall.nearest.map((n) => {
          const row = targets.find((t) => t.id === n.target);
          const lean = row && row.tiltPp12 !== 0 ? (row.tiltPp12 > 0 ? "overweight" : "underweight") : null;
          const floor = loneFloorNote(q[n.target], lone);
          return (
            <li key={n.target} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-[14px] font-semibold text-fg">{targetPair(n.target)}</span>
                <Tag kind="grade">{GRADE_WORD[n.grade]}</Tag>
                {newTargets.includes(n.target) ? <Tag kind="status">New</Tag> : null}
                {lean && row ? (
                  <span className="text-[12px] text-muted">
                    {n.grade === "none"
                      ? `model tilt ${fmtPp(row.tiltPp12)}: not evidence, its record is below Watch`
                      : `leans ${lean}: model tilt ${fmtPp(row.tiltPp12)} against its normal; the record does not support acting on it`}
                  </span>
                ) : null}
              </div>
              {n.lacks.length ? (
                <p className="mt-1 text-[12px] leading-snug text-fg-soft">
                  <span className="font-medium text-fg">Lacks: </span>
                  {n.lacks.map((l, i) => (
                    <span key={i}>
                      {i ? "; " : ""}
                      {plainWords(l, q[n.target])}
                    </span>
                  ))}
                </p>
              ) : null}
              {floor ? (
                <p className="mt-1 text-[11px] leading-snug text-muted">
                  {floor}{" "}
                  <Link href={SIGNALS_ANCHORS.methodLoneAsset} className="underline decoration-dotted underline-offset-2 !text-muted hover:!text-fg-soft">
                    One asset on its own
                  </Link>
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
        <NoCallShare share={noCall.noCallShare} callGrade={callGrade} since={since} lone={lone} />
      </p>
    </article>
  );
}

/**
 * The walk-forward no-call share in words (audit PAGES-07, HONESTY-06,
 * CONSISTENCY-11). The share applies this month's grades to the whole score
 * path, so with no call grade anywhere it is 100% by construction: that case
 * says so instead of quoting it as a record, and says why call grades are
 * hard to earn while one asset alone cannot reach the bar (linked to the
 * Method note). "No call means no asset clears the bar; it is not a forecast
 * of flat returns." closes both.
 */
export function noCallShareParts(share: number, callGrade: boolean, since: string, lone?: LoneFloor | null): { head: string; hard: string | null; close: string } {
  const close = "No call means no asset clears the bar; it is not a forecast of flat returns.";
  if (!callGrade && share >= 1) {
    const hard =
      lone && lone.q > lone.bar && lone.firstMonth
        ? `Call grades are hard to earn by design: until ${fmtMonth(lone.firstMonth)} one asset cannot reach one on its own; it takes two assets that each beat every placebo draw.`
        : null;
    return { head: `No asset holds a Moderate or Strong grade on its record to date, so applied to the past these rules would not have made a call in any month since ${since}.`, hard, close };
  }
  return { head: `Walk-forward since ${since}, with this month's grades applied to every past month: no call in ${fmtProb(share)} of months.`, hard: null, close };
}

/** noCallShareParts as a sentence group, the lone-asset clause linked to the Method note. */
export function NoCallShare({ share, callGrade, since, lone }: { share: number; callGrade: boolean; since: string; lone?: LoneFloor | null }) {
  const p = noCallShareParts(share, callGrade, since, lone);
  return (
    <>
      {p.head}{" "}
      {p.hard ? (
        <>
          {p.hard}{" "}
          <Link href={SIGNALS_ANCHORS.methodLoneAsset} className="underline decoration-dotted underline-offset-2 !text-muted hover:!text-fg-soft">
            Why
          </Link>
          .{" "}
        </>
      ) : null}
      {p.close}
    </>
  );
}
