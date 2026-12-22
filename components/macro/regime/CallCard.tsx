// A call card (spec 4.8): status and change since last month, the verb-first
// headline, the expected 12-month excess return against the asset's normal
// with its 80% range, the grade and its basis, size, a one-line why and the
// nearest thing that would change it. The full why, what agrees or conflicts,
// every trigger and the record fold into a tap-to-open disclosure on every
// width, so the takeaway reads in seconds and the evidence is one tap away.

import Link from "next/link";
import type { Card, Trigger, WhyLine } from "@/lib/regime/schema";
import type { TargetId } from "@/lib/regime/types";
import {
  GRADE_WORD,
  NAME_COLOR,
  NAME_LABEL,
  REVISION_DEPENDENT_NOTE,
  SIGNALS_ANCHORS,
  SIGNALS_ROUTES,
  TARGET_LABEL,
  TARGET_VS,
  TARGET_SINCE,
  TRIGGER_EFFECT,
  triggerEffectText,
  whyChipText,
  assetHref,
  cardStatusText,
  edgeParts,
  episodeLine,
  expectedPp12,
  fmtMonth,
  fmtPp,
  fmtProb,
  fmtRet,
  fmtUnits,
  num,
  plainWords,
  pricingRowNamed,
  rangeText,
  tidy,
  triggerWhen,
  type EpisodeStats,
} from "@/lib/regime/labels";
import { Swatch, Tag } from "./ui";

// ---------------------------------------------------------------- edge strip

/**
 * The edge on one line: the 80% range of past 12-month excess returns after
 * similar readings (band, its ends labelled below), the asset's normal (tick,
 * labelled) and the expected return (arrow from the normal, its tip
 * labelled). The arrow is the tilt.
 */
export function EdgeStrip({ tiltPp12, normalPp12, range80 }: { tiltPp12: number; normalPp12: number; range80: [number, number] | null }) {
  const end = expectedPp12(normalPp12, tiltPp12);
  const vals = [0, normalPp12, end, ...(range80 ?? [])];
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || 1;
  lo -= pad;
  hi += pad;
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const left = Math.min(at(normalPp12), at(end));
  const width = Math.abs(at(end) - at(normalPp12));
  const down = tiltPp12 < 0;
  // A label centred on x, kept inside the strip (labels are at most 6rem wide).
  const centred = (x: number) => ({ left: `clamp(0rem, calc(${x}% - 3rem), calc(100% - 6rem))` });
  const bandWide = range80 ? at(range80[1]) - at(range80[0]) >= 30 : false;
  return (
    <div aria-hidden className="w-full max-w-[26rem]">
      <div className="relative h-3.5 text-[10px] leading-none">
        <span className="absolute w-24 text-center font-semibold tabular-nums text-fg" style={centred(at(end))}>
          expected {fmtRet(end)}
        </span>
      </div>
      <div className="relative mt-0.5 h-3.5 text-[10px] leading-none">
        <span className="absolute w-24 text-center tabular-nums text-muted" style={centred(at(normalPp12))}>
          normal {fmtRet(normalPp12)}
        </span>
      </div>
      <div className="relative h-5">
        {range80 ? <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-sm bg-rule" style={{ left: `${at(range80[0])}%`, width: `${at(range80[1]) - at(range80[0])}%` }} /> : null}
        <div className="absolute inset-y-0 w-px bg-rule-strong" style={{ left: `${at(0)}%` }} />
        <div className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-muted" style={{ left: `${at(normalPp12)}%` }} />
        <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-fg" style={{ left: `${left}%`, width: `${width}%` }} />
        <div
          className={`absolute top-1/2 h-0 w-0 -translate-y-1/2 border-y-[5px] border-y-transparent ${down ? "-translate-x-full border-r-[7px] border-r-fg" : "border-l-[7px] border-l-fg"}`}
          style={{ left: `${at(end)}%` }}
        />
      </div>
      {range80 ? (
        <div className="relative h-3.5 text-[10px] leading-none tabular-nums text-muted">
          {bandWide ? (
            <>
              <span className="absolute" style={{ left: `${at(range80[0])}%` }}>
                {fmtRet(range80[0])}
              </span>
              <span className="absolute" style={{ right: `${100 - at(range80[1])}%` }}>
                {fmtRet(range80[1])}
              </span>
            </>
          ) : (
            <span className="absolute w-24 text-center" style={centred((at(range80[0]) + at(range80[1])) / 2)}>
              {fmtRet(range80[0])} to {fmtRet(range80[1])}
            </span>
          )}
        </div>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-muted">
        {range80 ? (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-3 rounded-sm bg-rule" />
            80% range of past outcomes
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-0.5 bg-muted" />
          normal
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-0.5 w-3 bg-fg" />
          tilt to expected
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-px bg-rule-strong" />
          0%
        </span>
      </div>
    </div>
  );
}

/**
 * "Expected return over cash −0.4% over 12 months vs a normal +1.4% (tilt −1.8 pp)", the same words wherever an edge is shown. The
 * benchmark is named (cash, or the matched leg of a pair: audit PAGES-17); without a target it reads "excess return".
 */
export function EdgeLine({ normalPp12, tiltPp12, target, className = "" }: { normalPp12: number; tiltPp12: number; target?: TargetId; className?: string }) {
  const e = edgeParts(normalPp12, tiltPp12);
  return (
    <p className={`leading-snug text-fg-soft ${className}`}>
      {target ? `Expected return over ${TARGET_VS[target]}` : "Expected excess return"} <span className="font-semibold tabular-nums text-fg">{e.expected}</span> over 12 months vs a normal{" "}
      <span className="tabular-nums text-fg">{e.normal}</span> <span className="whitespace-nowrap text-muted">(tilt {e.tilt})</span>
    </p>
  );
}

// ---------------------------------------------------------------- why

/** Driver lines with a small diverging bar each (shared scale within the list). */
export function WhyList({ why, regimeContext }: { why: WhyLine[]; regimeContext: Card["regimeContext"] }) {
  const max = Math.max(0.1, ...why.map((w) => Math.abs(w.pp)), ...(regimeContext ?? []).map((r) => Math.abs(r.pp)));
  return (
    <div>
      <ul className="space-y-1.5">
        {why.map((w, i) => (
          <li key={`${w.coord}-${i}`} className="grid grid-cols-[minmax(0,1fr)_4.5rem_3.5rem] items-center gap-x-2 text-[12px]">
            <span className="min-w-0 leading-snug">
              <span className="font-medium text-fg">{whyChipText(w)}</span>
              <span className="block text-[11px] text-muted">
                {tidy(w.native)}, {fmtMonth(w.obsMonth)}
              </span>
            </span>
            <MiniBar value={w.pp} max={max} />
            <span className="text-right font-medium tabular-nums text-fg">{fmtPp(w.pp)}</span>
          </li>
        ))}
      </ul>
      {regimeContext && regimeContext.length ? (
        <div className="mt-2 border-t border-rule pt-2 text-[12px] leading-relaxed text-fg-soft">
          <p className="font-medium text-fg">Regime context, split by the regime of the analog months</p>
          <ul className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5">
            {regimeContext.map((r) => (
              <li key={r.name} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Swatch color={NAME_COLOR[r.name]} />
                {NAME_LABEL[r.name]}-like <span className="font-medium tabular-nums text-fg">{fmtPp(r.pp)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function MiniBar({ value, max }: { value: number; max: number }) {
  const w = (Math.min(max, Math.abs(value)) / max) * 50;
  return (
    <span aria-hidden className="relative block h-2.5">
      <span className="absolute inset-y-0 left-1/2 w-px bg-rule-strong" />
      <span className="absolute inset-y-0.5 rounded-sm bg-fg-soft" style={{ width: `${w}%`, left: value >= 0 ? "50%" : `${50 - w}%` }} />
    </span>
  );
}

// ---------------------------------------------------------------- triggers and conflicts

/**
 * Why a target has no triggers to show. Triggers are what would flip or drop
 * a tilt (schema TargetRow.triggers), so they exist only for a non-zero tilt:
 * "evaluated" = there is a tilt and nothing within reach changes it; "stale" =
 * an input is late, so no tilt is computed; "no-edge" = no calls are made this
 * month; "no-tilt" = the drivers net to nothing.
 */
export type NoTriggerReason = "evaluated" | "stale" | "no-edge" | "no-tilt";

const NO_TRIGGER_TEXT: Record<NoTriggerReason, string> = {
  evaluated: "Not close: no single input within reach would flip the tilt or drop it below call strength.",
  stale: "Nothing to change yet: an input for this asset is late (or its splice failed), so no tilt is computed this month.",
  "no-edge": "Nothing to change: no calls are being made this month, because no signal layer has a demonstrated edge; the forecast stays at the asset's normal.",
  "no-tilt": "Nothing to change: there is no tilt today, so there is nothing to flip or drop.",
};

/** The reason a target row has no triggers (see NoTriggerReason), from its stored status and tilt. */
export function noTriggerReason(row: { status: "ok" | "stale"; tiltPp12: number }, noEdge: boolean): NoTriggerReason {
  if (row.status === "stale") return "stale";
  if (noEdge) return "no-edge";
  return row.tiltPp12 === 0 ? "no-tilt" : "evaluated";
}

/** "What would change it": each trigger's move, effect and the next print that could deliver it. */
export function TriggerList({
  triggers,
  reason = "evaluated",
  state = "call",
  s = 0,
  nearZero = false,
}: {
  triggers: Trigger[];
  reason?: NoTriggerReason;
  /** The target's state: a call keeps the call wording; on Watch or neither, the move is said in terms of its score (labels.triggerEffectText). */
  state?: "call" | "watch" | "none";
  /** Today's score s (its sign is the lean a flip reverses). */
  s?: number;
  /** True when the tilt rounds to 0.0 pp. */
  nearZero?: boolean;
}) {
  if (!triggers.length) return <p className="text-[12px] text-muted">{NO_TRIGGER_TEXT[reason]}</p>;
  return (
    <ul className="space-y-1.5 text-[12px] leading-snug">
      {triggers.map((t, i) => {
        const when = triggerWhen(t);
        return (
          <li key={i}>
            <span className="text-fg">{tidy(t.threshold)}</span>
            <span className="text-muted">
              {" "}
              {state === "call" ? TRIGGER_EFFECT[t.effect] : triggerEffectText(t.effect, state, s, nearZero)}
              {when ? (
                <>
                  {" "}
                  · <span className="whitespace-nowrap">{when}</span>
                </>
              ) : null}
            </span>
            <span className="block text-[11px] text-muted">Now: {tidy(t.now)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** "Agrees: …", "Conflicts: …", "Neutral: …" lines, the lead word set in ink. */
export function ConflictList({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <ul className="space-y-1 text-[12px] leading-snug text-fg-soft">
      {lines.map((line, i) => {
        const m = /^(Agrees|Conflicts|Neutral):\s*(.*)$/.exec(line);
        return (
          <li key={i}>
            {m ? <span className="font-medium text-fg">{m[1]}: </span> : null}
            {tidy(m ? m[2] : line)}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- card

function SubHead({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">{children}</h4>;
}

type CallRecord = { spells: number; hit: number; meanVsNormalPp: number };

function Details({ card, liveSince, record, episodes }: { card: Card; liveSince: string; record: CallRecord; episodes: EpisodeStats | null }) {
  const since = TARGET_SINCE[card.target].slice(0, 4);
  return (
    <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
      <div>
        <SubHead>Why · contribution to the tilt, pp over 12 months</SubHead>
        <WhyList why={card.why} regimeContext={card.regimeContext} />
      </div>
      <div className="space-y-4">
        <div>
          <SubHead>What would change it</SubHead>
          <TriggerList triggers={card.triggers} state={card.kind === "watch" ? "watch" : "call"} s={card.direction === "underweight" ? -1 : 1} />
        </div>
        {card.conflicts.length ? (
          <div>
            <SubHead>Agrees or conflicts · context, not tested</SubHead>
            <ConflictList lines={card.conflicts} />
          </div>
        ) : null}
        <div>
          <SubHead>Record</SubHead>
          <p className="text-[12px] leading-snug text-fg-soft">
            {record.spells ? (
              <>
                Walk-forward since {since}: {record.spells} call {record.spells === 1 ? "episode" : "episodes"}, {fmtProb(record.hit)} right, on average{" "}
                {fmtPp(record.meanVsNormalPp)} vs normal over 12 months.
              </>
            ) : (
              <>Walk-forward since {since}: no month the call rules would have called, so no call episodes to score.</>
            )}
            {episodes ? <span className="mt-0.5 block">Strong-score spells: {episodeLine(episodes)}.</span> : null}
            <span className="block text-muted">
              Live since {fmtMonth(liveSince)}: {card.record.liveMonths} {card.record.liveMonths === 1 ? "month" : "months"}
              {card.record.liveIcU != null ? `, live IC ${num(card.record.liveIcU, 2)}` : ""}.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

/** "Trend · falling −0.7 pp · Policy · tightening −0.5 pp": the drivers on one line. */
function WhyInline({ why }: { why: WhyLine[] }) {
  const top = [...why].sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp)).slice(0, 3);
  return (
    <>
      {top.map((w, i) => (
        <span key={`${w.coord}-${i}`}>
          <span className="whitespace-nowrap">
            {whyChipText(w)} <span className="tabular-nums text-fg">{fmtPp(w.pp)}</span>
            {i < top.length - 1 || why.length > 3 ? <span className="ml-1.5 text-rule-strong">·</span> : null}
          </span>{" "}
        </span>
      ))}
      {why.length > 3 ? <span className="whitespace-nowrap text-muted">{why.length - 3} more</span> : null}
    </>
  );
}

export function CallCard({
  card,
  liveSince,
  macroMonth,
  marketMonth,
  basis,
  record,
  episodes = null,
}: {
  card: Card;
  /** First live month, "YYYY-MM" (config live.start). */
  liveSince: string;
  /** Observation months behind the card (view.cardObsMonths). */
  macroMonth: string | null;
  marketMonth: string | null;
  /** The grade basis composed from the record file (labels.gradeBasis), so card and evidence page agree; falls back to the card's own. */
  basis?: string;
  /** The record file's callRecord, the single source for the episode figures, so card and evidence page agree; falls back to the card's own. */
  record?: CallRecord;
  /** The record file's episode condition for this target (record.targets[].episodes), or null for files without it. */
  episodes?: EpisodeStats | null;
}) {
  const watch = card.kind === "watch";
  const rec = record ?? card.record;
  const named = pricingRowNamed(card.conflicts);
  const first = card.triggers[0];
  return (
    <article
      id={`call-${card.target}`}
      aria-labelledby={`card-${card.target}`}
      className={`scroll-mt-16 rounded-sm border border-rule bg-surface p-4 sm:p-5 ${watch ? "" : "border-l-4 border-l-accent-warm"}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {watch ? <Tag kind="watch">Watch · not a call</Tag> : <Tag kind="call">Call</Tag>}
        <Tag kind="status">{cardStatusText(card.status)}</Tag>
        <Tag kind="grade">{GRADE_WORD[card.grade]}</Tag>
        {card.flags.includes("revision-dependent") ? <Tag kind="context">Revision-dependent</Tag> : null}
      </div>
      <h3 id={`card-${card.target}`} className="mt-2 font-display text-lg font-semibold leading-snug text-fg sm:text-xl">
        {tidy(card.headline)}
      </h3>

      <div className="mt-2 grid gap-x-8 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <EdgeLine normalPp12={card.normalPp12} tiltPp12={card.tiltPp12} target={card.target} className="text-[14px]" />
          <p className="mt-0.5 text-[12px] text-muted">{rangeText(card.range80, card.rangeSpells)}</p>
          <div className="mt-2">
            <EdgeStrip tiltPp12={card.tiltPp12} normalPp12={card.normalPp12} range80={card.range80} />
          </div>
        </div>
        <div className="space-y-1.5 text-[12px] leading-snug text-fg-soft">
          <p>
            <span className="font-semibold text-fg">Size {fmtUnits(card.size.units)}</span>
            {card.size.units ? <> ≈ {card.size.activeWeightPct.toFixed(1)}% active weight</> : null}
          </p>
          <p>
            <span className="font-medium text-fg">{GRADE_WORD[card.grade]}: </span>
            {plainWords(basis ?? card.basis)}
          </p>
          {card.flags.includes("revision-dependent") ? <p className="text-muted">{REVISION_DEPENDENT_NOTE}</p> : null}
        </div>
      </div>

      <div className="mt-3 space-y-1 border-t border-rule pt-2.5 text-[12px] leading-snug text-fg-soft">
        <p>
          <span className="font-medium text-fg">Why: </span>
          <WhyInline why={card.why} />
        </p>
        <p>
          <span className="font-medium text-fg">Would change if: </span>
          {first ? (
            <>
              {tidy(first.threshold)}{" "}
              <span className="text-muted">
                ({card.kind === "watch" ? triggerEffectText(first.effect, "watch", card.direction === "underweight" ? -1 : 1) : TRIGGER_EFFECT[first.effect]}
                {triggerWhen(first) ? (
                  <>
                    ; <span className="whitespace-nowrap">{triggerWhen(first)}</span>
                  </>
                ) : null}
                )
              </span>
            </>
          ) : (
            <span className="text-muted">not close; no single input within reach would change it.</span>
          )}
        </p>
      </div>

      <details className="group mt-2 border-t border-rule pt-1.5">
        <summary className="flex cursor-pointer select-none list-none items-center justify-between py-1 text-[12px] font-medium text-fg-soft hover:text-fg [&::-webkit-details-marker]:hidden">
          Why in full, what agrees or conflicts, every trigger, record
          <span aria-hidden className="text-muted transition-transform group-open:rotate-90">
            ›
          </span>
        </summary>
        <div className="mt-2">
          <Details card={card} liveSince={liveSince} record={rec} episodes={episodes} />
        </div>
      </details>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-rule pt-2 text-[11px] text-muted">
        <span>
          {macroMonth ? <span className="whitespace-nowrap">Macro data through {fmtMonth(macroMonth)}</span> : null}
          {macroMonth && marketMonth ? " · " : null}
          {marketMonth ? <span className="whitespace-nowrap">markets through {fmtMonth(marketMonth)}</span> : null}
        </span>
        <span className="flex flex-wrap gap-x-3">
          <Link href={SIGNALS_ANCHORS.regimeNow} className="!text-fg-soft hover:!text-fg">
            Regime
          </Link>
          <Link href={named ? SIGNALS_ANCHORS.pricingRow(named) : SIGNALS_ROUTES.pricing} className="!text-fg-soft hover:!text-fg">
            Markets vs data{named ? `: ${named === "policy" ? "rate path" : named}` : ""}
          </Link>
          <Link href={assetHref(card.target)} className="font-medium !text-fg-soft hover:!text-fg">
            {TARGET_LABEL[card.target]} evidence <span aria-hidden>→</span>
          </Link>
        </span>
      </div>
    </article>
  );
}
