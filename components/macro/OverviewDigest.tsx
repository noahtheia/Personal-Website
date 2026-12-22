// The overview's digests: which indexes moved most in their latest month and
// which components drove each move; the Signals digest (this month's verdict,
// up to three calls, the regime and what markets price, read from the regime
// engine's JSON); and one context card per single-topic signal page.

import Link from "next/link";
import { OpenLink, Swatch, Tag } from "@/components/macro/regime/ui";
import { StatusIcon } from "@/components/macro/SignalBoard";
import { ordinalSuffix } from "@/components/macro/ValuationTable";
import { moveDrivers, type MoveDriver } from "@/lib/macro-index";
import { PILLARS, type PillarView } from "@/lib/macro-pillars";
import { periodLabel } from "@/lib/macro-series";
import type { LensView, PolicyView, RecessionView, ValuationView } from "@/lib/macro-signals";
import {
  GRADE_WORD,
  NAME_COLOR,
  NAME_LABEL,
  PRICING_LABEL,
  TARGET_VS,
  SIGNALS_ROUTES,
  assetHref,
  cardStatusText,
  fmtMean,
  fmtMonth,
  fmtPp,
  fmtProb,
  fmtRegimeP,
  inflationDirWord,
  SIGNALS_ANCHORS,
  edgeParts,
  plainWords,
  policyChipNote,
  pricingHeadline,
  pricingParts,
  rangeText,
  regimeText,
  targetPair,
  tidy,
  triggerWhen,
  verdictWords,
  type VerdictFacts,
} from "@/lib/regime/labels";
import type { MacroOutcome, PricingRow, RegimeNow } from "@/lib/regime/schema";
import type { PricingId, TargetId } from "@/lib/regime/types";
import { NoCallShare } from "@/components/macro/regime/NoCallCard";
import type { AsOfItem } from "@/lib/regime/view";

function signed(v: number | null, digits = 2): string {
  if (v == null) return "—";
  const body = Math.abs(v).toFixed(digits);
  // A value that rounds to zero prints unsigned ("0.00σ", never "−0.00σ").
  if (Number(body) === 0) return body;
  return v > 0 ? `+${body}` : `−${body}`;
}

// --- what moved ----------------------------------------------------------------------

const BAR_W = 88;
const BAR_H = 12;

/** Decorative: the move is printed beside it, so the bar carries no tooltip. */
function MoveBar({ value, lim, color }: { value: number; lim: number; color: string }) {
  const mid = BAR_W / 2;
  const len = (Math.min(Math.abs(value), lim) / lim) * (mid - 1);
  const x = value >= 0 ? mid : mid - len;
  return (
    <svg width={BAR_W} height={BAR_H} viewBox={`0 0 ${BAR_W} ${BAR_H}`} aria-hidden className="shrink-0">
      <line x1={mid} x2={mid} y1="0" y2={BAR_H} stroke="#0a1628" strokeOpacity="0.35" />
      {len > 0 ? <rect x={x} y="2" width={Math.max(len, 1.5)} height={BAR_H - 4} rx="2" fill={color} /> : null}
    </svg>
  );
}

function DriverText({ d }: { d: MoveDriver }) {
  return (
    <span>
      <span className="text-fg">{d.label}</span>{" "}
      <span className="whitespace-nowrap">
        <span className="text-muted">{d.display}</span> <span className="tabular-nums">({signed(d.contribution)}σ)</span>
      </span>
    </span>
  );
}

function Drivers({ pillar }: { pillar: PillarView }) {
  const move = pillar.index.change.m1;
  if (move == null) return <>Not enough history for a one-month change.</>;
  const { direction, with: along, against } = moveDrivers(pillar.index);
  if (direction === 0 || !along.length) return <>Little changed from the month before.</>;
  return (
    <>
      <span className="text-muted">{direction > 0 ? "Up most on" : "Down most on"}</span>{" "}
      {along.map((d, i) => (
        <span key={d.id}>
          {i > 0 ? <span className="text-muted">{i === along.length - 1 ? " and " : ", "}</span> : null}
          <DriverText d={d} />
        </span>
      ))}
      {against ? (
        <>
          <span className="text-muted">; against it, </span>
          <DriverText d={against} />
        </>
      ) : null}
      .
    </>
  );
}

export function WhatMoved({ pillars }: { pillars: PillarView[] }) {
  const rows = [...pillars].sort((a, b) => Math.abs(b.index.change.m1 ?? 0) - Math.abs(a.index.change.m1 ?? 0));
  const lim = Math.max(0.25, ...rows.map((p) => Math.abs(p.index.change.m1 ?? 0)));
  return (
    <ol className="divide-y divide-rule">
      {rows.map((p) => {
        const meta = PILLARS.find((m) => m.key === p.key)!;
        const latest = p.index.latest;
        const move = p.index.change.m1;
        return (
          <li
            key={p.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0 md:grid-cols-[11rem_9.5rem_minmax(0,1fr)]"
          >
            <div className="min-w-0">
              <Link href={meta.href} className="flex items-center gap-2 text-[13px] font-semibold text-fg no-underline hover:underline">
                <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
                {p.title}
              </Link>
              <span className="block pl-4 text-[11px] text-muted">
                {latest ? `${periodLabel(latest.date)} · now ${signed(latest.value)}σ` : "No reading"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {move != null ? (
                <MoveBar value={move} lim={lim} color={p.color} />
              ) : null}
              <span className="w-14 text-right text-[13px] font-semibold tabular-nums text-fg">{move == null ? "—" : `${signed(move)}σ`}</span>
            </div>
            <p className="col-span-2 text-[12px] leading-snug text-fg-soft md:col-span-1">
              <Drivers pillar={p} />
            </p>
          </li>
        );
      })}
    </ol>
  );
}

// --- signal cards ----------------------------------------------------------------------

function SignalCard({
  href,
  title,
  value,
  suffix,
  word,
  icon,
  children,
}: {
  href: string;
  title: string;
  value: string;
  suffix?: string;
  word: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-sm border border-rule bg-surface p-4 no-underline transition-colors hover:border-rule-strong hover:no-underline"
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</span>
      <span className="mt-2 font-display text-3xl font-semibold tabular-nums tracking-tight text-fg">
        {value}
        {suffix ? <span className="ml-1 text-lg text-muted">{suffix}</span> : null}
      </span>
      <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-fg">
        {icon}
        {word}
      </span>
      <span className="mt-3 border-t border-rule pt-2 text-[11px] leading-snug text-fg-soft">{children}</span>
      <span className="mt-auto pt-3 text-[12px] font-medium text-fg-soft group-hover:text-fg">
        {title} <span aria-hidden>→</span>
      </span>
    </Link>
  );
}

export function SignalCards({
  recession,
  policy,
  commodities,
  valuation,
  regimeRec = null,
}: {
  recession: RecessionView;
  policy: PolicyView;
  commodities: LensView;
  valuation: ValuationView;
  /** The Signals engine's recession-onset odds, so the card can say how its own numbers relate to them. */
  regimeRec?: MacroOutcome | null;
}) {
  const total = recession.signals.length;
  const worst = recession.warnings > 0 ? "warning" : recession.watches > 0 ? "watch" : "clear";
  const lit = recession.signals.filter((s) => s.status !== "clear");
  const lens = commodities.index;
  const top = lens.components[0];
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <SignalCard
        href="/analytics/macro/recession"
        title="Recession risk"
        value={String(recession.warnings)}
        suffix={recession.warnings === 1 ? "warning" : "warnings"}
        word={worst === "clear" ? `All ${total} clear` : `${recession.watches} on watch`}
        icon={<StatusIcon status={worst} />}
      >
        {lit.length
          ? lit.map((s) => (
              <span key={s.id} className="block">
                <span className="text-muted">{s.status === "warning" ? "Warning:" : "Watch:"}</span> {s.label} {s.display}
              </span>
            ))
          : `None of the ${total} lights is at its watch level.`}
        {regimeRec ? (
          <span className="mt-1 block text-muted">
            Signals&apos; onset odds within 12 months: benchmark (yield curve plus Sahm rule) {fmtProb(regimeRec.benchmark)}, analogs{" "}
            {fmtProb(regimeRec.p)}, base rate {fmtProb(regimeRec.baseRate)}. The yield-curve probability on this card is a different model: the curve alone.
          </span>
        ) : null}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/policy"
        title="Policy stance"
        value={policy.stance ? signed(policy.stance.value) : "—"}
        suffix="pp"
        word={policy.stance ? `${policy.stance.word} vs r*` : "No reading"}
      >
        {policy.realRate && policy.neutral ? (
          <span className="block">
            <span className="text-muted">Real rate − neutral:</span> real rate {signed(policy.realRate.value)}%{" "}
            <span className="text-muted">against r*</span> {policy.neutral.value.toFixed(2)}%
            {policy.stance ? <span className="text-muted">, {periodLabel(policy.stance.date)}</span> : null}
          </span>
        ) : null}
        <span className="mt-1 block text-muted">
          Against estimated r* (core PCE). The Signals regime instead reads the real rate (core CPI) against its own history, so the two words
          can differ.
        </span>
        {policy.rule ? (
          <span className="block">
            <span className="text-muted">Fed funds − Taylor rule</span> {signed(policy.rule.value)} pp
            <span className="text-muted"> (above zero: tighter than the rule)</span>
          </span>
        ) : null}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/commodities"
        title="Commodities"
        value={lens.latest ? signed(lens.latest.value) : "—"}
        suffix="σ"
        word={lens.word}
      >
        {lens.latest ? <span className="block text-muted">{periodLabel(lens.latest.date)} · 12 mo {signed(lens.change.m12)}</span> : null}
        {top ? (
          <span className="block">
            <span className="text-muted">Pushing up:</span> {top.label} {top.display}
          </span>
        ) : null}
      </SignalCard>

      <SignalCard
        href="/analytics/macro/valuation"
        title="Valuation"
        value={`${valuation.rich}${ordinalSuffix(valuation.rich)}`}
        suffix="percentile"
        word={valuation.word}
      >
        {valuation.groups.map((g, i) => (
          <span key={g.label}>
            {i > 0 ? <span className="text-muted"> · </span> : null}
            <span className="whitespace-nowrap">
              <span className="text-muted">{g.label}</span> {g.rich}
              {ordinalSuffix(g.rich)}
            </span>
          </span>
        ))}
      </SignalCard>

    </div>
  );
}

// --- signals digest --------------------------------------------------------------------

/** Items joined by a middle dot that stays at the end of a line when the row wraps; each item keeps to one line. */
function Seq({ items }: { items: React.ReactNode[] }) {
  return (
    <>
      {items.map((item, i) => (
        <span key={i}>
          <span className="whitespace-nowrap">
            {item}
            {i < items.length - 1 ? <span className="ml-1.5 text-rule-strong">·</span> : null}
          </span>{" "}
        </span>
      ))}
    </>
  );
}

/** The months behind the digest, each item kept on one line; late inputs and a held month get an icon and a word. */
function AsOf({ items }: { items: AsOfItem[] }) {
  const normal = items.filter((i) => i.tone === "normal");
  const stale = items.filter((i) => i.tone === "stale");
  return (
    <div className="mt-3 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
      <p>
        <Seq items={normal.map((item) => item.text)} />
      </p>
      {stale.length ? (
        <ul className="mt-1.5 space-y-1">
          {stale.map((item) => (
            <li key={item.key} className="flex items-start gap-1.5 text-fg-soft">
              <span className="mt-px">
                <StatusIcon status="watch" size={12} />
              </span>
              <span>
                <span className="font-semibold text-fg">{item.label}:</span> {item.text}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The lead sentence of an engine sentence and the rest ("First. Rest." → ["First.", "Rest."]). */
function splitLead(sentence: string): [string, string] {
  const m = /^(.+?[.!?])\s+(.*)$/.exec(sentence.trim());
  return m ? [m[1], m[2]] : [sentence.trim(), ""];
}

function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function joinAnd(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "weaker growth" from "Markets price weaker growth than the data alone imply" (labels.ts keeps the wording). */
function pricedWhat(row: PricingRow): string {
  const m = /^Markets price (.+) than the data alone imply$/.exec(pricingHeadline(row));
  return m ? m[1] : PRICING_LABEL[row.id].toLowerCase();
}

const VERDICT_TAG: Record<RegimeNow["verdict"]["kind"], string> = {
  calls: "Calls",
  "no-call": "No call",
  "no-edge": "No demonstrated edge",
};

/** Before the engine's first official month, or when its files could not be read. */
function NoVerdict({ problems, firstMonth }: { problems: string[]; firstMonth: string }) {
  const unreadable = problems.length > 0;
  return (
    <div className="mt-4 rounded-sm border border-l-4 border-rule border-l-rule-strong bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Verdict</p>
        <Tag kind="context">{unreadable ? "Not available" : "Not yet"}</Tag>
      </div>
      <p className="mt-2 font-display text-lg font-semibold leading-snug text-fg sm:text-xl">
        {unreadable ? "The regime files could not be read for this build." : `No verdict yet: the regime engine's first official month is ${fmtMonth(firstMonth)}.`}
      </p>
      <p className="mt-1.5 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
        {unreadable
          ? "No call or regime reading is shown until they pass validation again. The context readings below are unaffected."
          : "It is written once that month's data are published in early January. Until then there are no calls and no regime reading; the context readings below update as usual."}
      </p>
      <div className="mt-3 border-t border-rule pt-3">
        <OpenLink href={SIGNALS_ROUTES.takeaways}>How the Signals system works</OpenLink>
      </div>
    </div>
  );
}

/**
 * One line under the overview's title (PM: takeaways at the top): the verdict
 * and each call's headline, linking down to the digest and across to the
 * Takeaways page. Renders nothing before the first official month.
 */
export function VerdictStrip({ now }: { now: RegimeNow | null }) {
  if (!now) return null;
  const [lead] = splitLead(plainWords(now.verdict.sentence));
  const isCalls = now.verdict.kind === "calls";
  return (
    <div className={`mt-4 rounded-sm border border-l-4 border-rule bg-surface px-4 py-3 ${isCalls ? "border-l-accent-warm" : "border-l-rule-strong"}`}>
      <p className="text-[13px] leading-snug text-fg-soft">
        <span className="mr-2 text-[11px] font-semibold uppercase tracking-wider text-muted">This month · {fmtMonth(now.meta.decisionMonth)}</span>
        <span className="font-semibold text-fg">{lead}</span>
        {now.calls.length ? (
          <>
            {" "}
            {now.calls.map((c, i) => (
              <span key={c.target}>
                {i ? <span className="mx-1 text-rule-strong">·</span> : null}
                <Link href={`${SIGNALS_ROUTES.takeaways}#call-${c.target}`} className="!text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg">
                  {tidy(c.headline).replace(/, next 12 months$/, "")}
                </Link>
              </span>
            ))}
          </>
        ) : null}
      </p>
      <p className="mt-1 text-[12px]">
        <a href="#section-signals" className="whitespace-nowrap !text-fg-soft hover:!text-fg">
          Signals digest <span aria-hidden>↓</span>
        </a>
        <span className="mx-2 text-rule-strong">·</span>
        <Link href={SIGNALS_ROUTES.takeaways} className="whitespace-nowrap font-medium !text-fg-soft hover:!text-fg">
          Takeaways and evidence <span aria-hidden>→</span>
        </Link>
      </p>
    </div>
  );
}

/**
 * The overview's Signals digest (spec 7.3): the verdict line, up to three call
 * rows (status, headline, grade, edge) or the muted no-call row, the regime
 * line ("Overheating 41% · inflation rising · policy restrictive"), one
 * "Markets price" line from the flagged gaps, the as-of months and a link to
 * the Takeaways page. Calls are tested and set apart; the regime and pricing
 * lines are descriptive and styled as context.
 */
export function SignalsDigest({
  now,
  asOf,
  problems = [],
  firstMonth,
  facts = null,
  q = {},
  lone = null,
  since = "1972",
  fine,
}: {
  now: RegimeNow | null;
  /** view.asOfItems(now); the decision month and method items are dropped here. */
  asOf: AsOfItem[];
  /** view.regimeProblems(). */
  problems?: string[];
  /** First official decision month, "YYYY-MM" (view.liveRecord().since). */
  firstMonth: string;
  /** Record facts for the verdict sentence (view.verdictFacts). */
  facts?: VerdictFacts | null;
  /** Each asset's stored false-discovery q (record.targets[].h1.q). */
  q?: Partial<Record<TargetId, number>>;
  /** The lowest q one asset can reach alone (view.loneAssetFloor). */
  lone?: { q: number; bar: number; firstMonth: string | null } | null;
  /** Year the walk-forward window starts. */
  since?: string;
  /** This month's forecasts per readout from the history (view.pricingFine). */
  fine?: Record<PricingId, { dataOnly: number | null; marketImplied: number | null } | null>;
}) {
  if (!now) return <NoVerdict problems={problems} firstMonth={firstMonth} />;

  const { verdict, regime } = now;
  const [lead, rest] = splitLead(verdictWords(verdict.sentence, facts));
  const isCalls = verdict.kind === "calls";
  const rows = now.calls.slice(0, 3);
  const more = now.calls.length - rows.length;
  const modalP = regime.names.find((n) => n.id === regime.modal)?.p ?? 0;
  const runnerUp = [...regime.names].filter((n) => n.id !== regime.modal).sort((a, b) => b.p - a.p)[0];
  const policy = regime.chips.find((c) => c.id === "policy");
  const policyNote = policy ? policyChipNote(policy) : null;
  const flagged = now.pricing.filter((p) => p.flagged);
  const nearest = now.noCall?.nearest[0] ?? null;
  const strip = asOf.filter((i) => i.key !== "decision" && i.key !== "method");

  return (
    <div className={`mt-4 rounded-sm border border-l-4 border-rule bg-surface ${isCalls ? "border-l-accent-warm" : "border-l-rule-strong"}`}>
      <div className="grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        {/* Tested: the verdict and the calls. */}
        <div className="min-w-0 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Verdict · {fmtMonth(now.meta.decisionMonth)}</p>
            <Tag kind={isCalls ? "call" : "context"}>{isCalls ? `${now.calls.length} ${now.calls.length === 1 ? "call" : "calls"}` : VERDICT_TAG[verdict.kind]}</Tag>
          </div>
          <p className="mt-2 font-display text-lg font-semibold leading-snug text-fg sm:text-xl">{lead}</p>
          {rest ? <p className="mt-1 text-[12px] leading-relaxed text-muted">{rest}</p> : null}

          {rows.length ? (
            <ol className="mt-3 divide-y divide-rule border-t border-rule" aria-label="Calls this month">
              {rows.map((card) => (
                <li key={card.target} className="py-2.5 last:pb-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag kind="status">{cardStatusText(card.status)}</Tag>
                    <Tag kind="grade">{GRADE_WORD[card.grade]}</Tag>
                  </div>
                  <Link
                    href={`${SIGNALS_ROUTES.takeaways}#call-${card.target}`}
                    className="mt-1 block text-[14px] font-semibold leading-snug !text-fg no-underline hover:underline"
                  >
                    {tidy(card.headline)}
                  </Link>
                  <p className="mt-0.5 text-[12px] leading-snug text-fg-soft">
                    Expected return over {TARGET_VS[card.target]}{" "}
                    <span className="font-semibold tabular-nums text-fg">{edgeParts(card.normalPp12, card.tiltPp12).expected}</span>{" "}
                    over 12 months vs a normal <span className="tabular-nums">{edgeParts(card.normalPp12, card.tiltPp12).normal}</span>{" "}
                    <span className="whitespace-nowrap text-muted">(tilt {fmtPp(card.tiltPp12)})</span>
                  </p>
                  <p className="text-[11px] leading-snug text-muted">
                    {rangeText(card.range80)} ·{" "}
                    <Link href={assetHref(card.target)} className="whitespace-nowrap underline decoration-dotted underline-offset-2 !text-muted hover:!text-fg-soft">
                      evidence
                    </Link>
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
          {more > 0 ? (
            <p className="mt-2 text-[12px] text-muted">
              {more} more {more === 1 ? "call" : "calls"} on the{" "}
              <Link href={`${SIGNALS_ROUTES.takeaways}#calls`} className="underline decoration-dotted underline-offset-2 !text-fg-soft hover:!text-fg">
                Takeaways page
              </Link>
              .
            </p>
          ) : null}

          {verdict.kind === "no-call" && now.noCall ? (
            <div className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-muted">
              {nearest ? (
                <p>
                  <span className="font-medium text-fg-soft">Strongest non-call reading: </span>
                  {targetPair(nearest.target)} ({GRADE_WORD[nearest.grade]}, not a call; ranked by grade, then today&apos;s strength)
                  {nearest.lacks.length ? <>; {lowerFirst(plainWords(nearest.lacks[0], q[nearest.target]))}</> : null}.
                  {nearest.trigger ? (
                    <>
                      {" "}
                      <span className="font-medium text-fg-soft">Would qualify if: </span>
                      {tidy(nearest.trigger.threshold)}
                      {triggerWhen(nearest.trigger) ? ` (${triggerWhen(nearest.trigger)})` : ""}.
                    </>
                  ) : null}
                </p>
              ) : null}
              <p className="mt-1">
                <NoCallShare
                  share={now.noCall.noCallShare}
                  callGrade={now.targets.some((t) => t.grade === "moderate" || t.grade === "strong")}
                  since={since}
                  lone={lone}
                />
              </p>
            </div>
          ) : null}
          {verdict.kind === "no-edge" ? (
            <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-muted">
              &lsquo;No tactical tilt is supported&rsquo; means no asset&apos;s record supports moving away from strategic weights, not that the
              outlook is neutral. No asset carries a tilt until a signal layer beats chance in the walk-forward tests. No call means no asset clears
              the bar; it is not a forecast of flat returns.
            </p>
          ) : null}
        </div>

        {/* Descriptive: where we are and what markets price. */}
        <div className="min-w-0 border-t border-rule p-4 sm:p-5 lg:border-l lg:border-t-0">
          <dl className="space-y-3">
            <div>
              <dt className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Regime <Tag kind="context">Descriptive</Tag>
              </dt>
              <dd className="mt-1 text-[14px] leading-snug text-fg">
                <Seq
                  items={[
                    <span key="name" className="font-semibold">
                      <Swatch color={NAME_COLOR[regime.modal]} className="mr-1.5 inline-block" />
                      {NAME_LABEL[regime.modal]} {fmtRegimeP(modalP, regime.display)}
                    </span>,
                    inflationDirWord(regime.inflationDir.word),
                    ...(policyNote ? [`policy ${policyNote.word.charAt(0).toLowerCase()}${policyNote.word.slice(1)}`] : []),
                  ]}
                />
              </dd>
              <dd className="mt-0.5 text-[12px] leading-snug text-muted">
                Since {fmtMonth(regime.since)}
                {regime.mixed && runnerUp ? `; mixed, runner-up ${runnerUp.label} ${fmtRegimeP(runnerUp.p, regime.display)}` : ""}
                {" · "}
                {lowerFirst(regime.frameNote)}
              </dd>
              {policy ? (
                <dd className="mt-0.5 text-[12px] leading-snug text-muted">
                  Policy: {policyNote?.band ?? lowerFirst(tidy(policy.native))}, {fmtMonth(policy.obsMonth)}
                </dd>
              ) : null}
              {regime.alert ? (
                <dd className="mt-1 flex items-start gap-1.5 text-[12px] leading-snug text-fg-soft">
                  <span className="mt-px">
                    <StatusIcon status="watch" size={13} />
                  </span>
                  <span>{regimeText(regime.alert, regime.display)}</span>
                </dd>
              ) : null}
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Markets price</dt>
              <dd className="mt-1 text-[14px] leading-snug text-fg">
                {flagged.length
                  ? `${joinAnd(flagged.map(pricedWhat)).replace(/^./, (c) => c.toUpperCase())} than the data alone imply`
                  : "No gap is flagged on growth, inflation or the rate path"}
              </dd>
              {flagged.length ? (
                <dd>
                  <ul className="mt-1 space-y-1 text-[12px] leading-snug text-fg-soft">
                    {flagged.map((row) => (
                      <li key={row.id}>
                        <Link href={SIGNALS_ANCHORS.pricingRow(row.id)} className="font-medium !text-fg underline decoration-dotted underline-offset-2">
                          {PRICING_LABEL[row.id]}:
                        </Link>{" "}
                        data alone {pricingParts(row, fine?.[row.id]).dataAlone} by {pricingParts(row, fine?.[row.id]).by}; with market prices{" "}
                        <span className="tabular-nums">{pricingParts(row, fine?.[row.id]).withMarkets}</span>; gap{" "}
                        <span className="tabular-nums">{pricingParts(row, fine?.[row.id]).gap}</span>
                        <span className="text-muted"> ({pricingParts(row, fine?.[row.id]).base} data)</span>{" "}
                        {row.badge ? (
                          <Tag kind="tested" className="align-[1px]">
                            Markets have led this data
                          </Tag>
                        ) : (
                          <Tag kind="context" className="align-[1px]">
                            Context
                          </Tag>
                        )}
                      </li>
                    ))}
                  </ul>
                </dd>
              ) : (
                <dd className="mt-0.5 text-[12px] leading-snug text-muted">Each gap is under its flag bar: half the data-alone forecast&apos;s typical miss.</dd>
              )}
            </div>
          </dl>
          <AsOf items={strip} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-rule px-4 py-3 sm:px-5">
        <p className="text-[12px] text-muted">
          <span className="tabular-nums">{verdict.chance.tests}</span> tests · <span className="tabular-nums">{verdict.chance.rawPasses}</span> pass · about{" "}
          <span className="tabular-nums">{fmtMean(verdict.chance.rawExpected.mean)}</span> expected by chance
        </p>
        <OpenLink href={SIGNALS_ROUTES.takeaways}>Takeaways, regime and evidence</OpenLink>
      </div>
    </div>
  );
}
