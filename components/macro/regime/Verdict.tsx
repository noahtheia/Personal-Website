// The verdict banner (spec 7.1 item 2, 5.9): the one-sentence verdict, what
// changed since last month, and the chance meter (tests run, how many pass,
// and how many would pass by chance alone).

import Link from "next/link";
import type { Card, RegimeNow } from "@/lib/regime/schema";
import { CARD_STATUS_WORD, GRADE_WORD, SIGNALS_ANCHORS, edgeParts, fmtMean, fmtMonth, fmtUnits, plainSince, plainWords, tidy } from "@/lib/regime/labels";
import { HowToRead, Tag } from "./ui";

type Band = { mean: number; lo: number; hi: number };

/** Split "First sentence. Rest." into its lead sentence and the rest. */
function splitLead(sentence: string): [string, string] {
  const m = /^(.+?[.!?])\s+(.*)$/.exec(sentence.trim());
  return m ? [m[1], m[2]] : [sentence.trim(), ""];
}

/**
 * Observed count against the placebo band: a track from 0, the 5–95% band of
 * counts chance alone produces (shaded), its mean (tick) and today's count
 * (dot). Fully labelled in the text beside it, so it needs no hover.
 */
export function ChanceMeter({ observed, expected, noun = "pass", className = "" }: { observed: number; expected: Band; noun?: string; className?: string }) {
  const max = Math.max(4, Math.ceil(Math.max(expected.hi, observed, expected.mean)) + 1);
  const at = (v: number) => `${(Math.max(0, Math.min(max, v)) / max) * 100}%`;
  const outside = observed > expected.hi;
  return (
    <div className={`w-full max-w-[22rem] ${className}`} aria-hidden>
      <div className="relative h-5">
        {/* track */}
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-rule-strong" />
        {/* placebo 5–95% band */}
        <div
          className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm bg-rule"
          style={{ left: at(expected.lo), width: `calc(${at(expected.hi)} - ${at(expected.lo)})`, minWidth: 4 }}
        />
        {/* chance mean */}
        <div className="absolute top-1/2 h-3.5 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-muted" style={{ left: at(expected.mean) }} />
        {/* observed */}
        <div
          className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface ${outside ? "bg-fg" : "bg-fg-soft"}`}
          style={{ left: at(observed) }}
        />
      </div>
      <div className="relative mt-0.5 h-3.5 text-[10px] leading-none text-muted tabular-nums">
        <span className="absolute left-0">0</span>
        {/* kept clear of the end labels: a band at 0 (nothing graded, so chance gives 0) would otherwise sit on the "0" */}
        <span
          className="absolute -translate-x-1/2 whitespace-nowrap"
          style={{ left: `clamp(1.75rem, calc((${at(expected.lo)} + ${at(expected.hi)}) / 2), calc(100% - 1.75rem))` }}
        >
          chance
        </span>
        <span className="absolute right-0">{max}</span>
      </div>
      <span className="sr-only">
        {observed} {noun}; chance alone gives about {fmtMean(expected.mean)} ({expected.lo}–{expected.hi})
      </span>
    </div>
  );
}

const KIND_TAG: Record<RegimeNow["verdict"]["kind"], string> = {
  calls: "Calls",
  "no-call": "No call",
  "no-edge": "No demonstrated edge",
};

/** One summary row per call, each linking to its card: status, headline, grade, expected return and size. */
function CallRows({ calls }: { calls: Card[] }) {
  return (
    <ul className="mt-3 divide-y divide-rule border-y border-rule">
      {calls.map((c) => {
        const e = edgeParts(c.normalPp12, c.tiltPp12);
        return (
          <li key={c.target}>
            <a
              href={`#call-${c.target}`}
              className="group grid gap-x-4 gap-y-0.5 py-2 !text-fg-soft hover:!text-fg sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline"
            >
              <span className="min-w-0 text-[14px] leading-snug">
                <span className="mr-2 text-[10px] font-semibold uppercase tracking-wider text-muted">{CARD_STATUS_WORD[c.status.kind]}</span>
                <span className="font-semibold text-fg group-hover:underline group-hover:decoration-dotted group-hover:underline-offset-2">{tidy(c.headline)}</span>
              </span>
              <span className="text-[12px] tabular-nums text-fg-soft">
                <span className="whitespace-nowrap">
                  expected <span className="font-semibold text-fg">{e.expected}</span> vs normal {e.normal}
                  <span className="ml-1.5 text-rule-strong">·</span>
                </span>{" "}
                <span className="whitespace-nowrap">
                  {GRADE_WORD[c.grade]} · {fmtUnits(c.size.units)}
                  <span aria-hidden className="ml-1.5 text-muted">
                    ↓
                  </span>
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function Verdict({
  verdict,
  decisionMonth,
  callCount,
  calls = [],
  display = "numeric",
  pricingNote = null,
}: {
  verdict: RegimeNow["verdict"];
  decisionMonth: string;
  callCount: number;
  /** This month's calls, one summary row each, linked to their cards. */
  calls?: Card[];
  /** How the regime is shown this month, so a since-last-month regime move reads the same way. */
  display?: "numeric" | "words";
  /** A tested "Markets vs data" readout worth a line in the verdict (badge earned and gap flagged). */
  pricingNote?: { text: string; href: string } | null;
}) {
  const [lead, rest] = splitLead(plainWords(verdict.sentence));
  const { chance } = verdict;
  const isCalls = verdict.kind === "calls";
  return (
    <section
      id="verdict"
      aria-labelledby="verdict-title"
      className={`scroll-mt-16 rounded-sm border border-rule bg-surface p-4 sm:p-5 ${isCalls ? "border-l-4 border-l-accent-warm" : "border-l-4 border-l-rule-strong"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Verdict · {fmtMonth(decisionMonth)}</p>
        <Tag kind={isCalls ? "call" : "context"}>{isCalls ? `${callCount} ${callCount === 1 ? "call" : "calls"}` : KIND_TAG[verdict.kind]}</Tag>
      </div>
      <h2 id="verdict-title" className="mt-2 font-display text-xl font-semibold leading-snug text-fg sm:text-2xl">
        {lead}
      </h2>
      {/* On phones the second sentence moves into "How to read this", so the call rows sit higher. */}
      {rest ? <p className="mt-1.5 hidden max-w-[48rem] text-[14px] leading-relaxed text-fg-soft sm:block">{rest}</p> : null}

      {calls.length ? <CallRows calls={calls} /> : null}

      {pricingNote ? (
        <p className="mt-2 text-[12px] leading-relaxed text-fg-soft">
          <Tag kind="tested" className="mr-2 align-[1px]">
            Markets vs data
          </Tag>
          <Link href={pricingNote.href} className="!text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg">
            {pricingNote.text}
          </Link>
        </p>
      ) : null}

      {verdict.sinceLastMonth.length ? (
        <div className="mt-3 text-[12px] leading-relaxed text-fg-soft">
          <span className="font-semibold text-fg">Since last month: </span>
          <ul className="mt-0.5 sm:mt-0 sm:inline">
            {verdict.sinceLastMonth.map((line, i) => (
              <li key={i} className="pl-3 -indent-3 sm:inline sm:pl-0 sm:indent-0">
                <span className="mr-1.5 text-muted sm:hidden">–</span>
                {i ? <span className="mx-1.5 hidden text-rule-strong sm:inline">·</span> : null}
                {plainSince(line, display)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row sm:items-center sm:gap-6">
        <p className="text-[12px] leading-relaxed text-fg-soft sm:max-w-[26rem]">
          <span className="font-semibold text-fg tabular-nums">{chance.tests} tests</span>
          <span className="mx-1.5 text-rule-strong">·</span>
          <span className="font-semibold text-fg tabular-nums">{chance.rawPasses} pass</span>
          <span className="mx-1.5 text-rule-strong">·</span>
          about {fmtMean(chance.rawExpected.mean)} expected by chance <span className="whitespace-nowrap">({chance.rawExpected.lo}–{chance.rawExpected.hi})</span>{" "}
          <Link href={SIGNALS_ANCHORS.methodFamilies} className="whitespace-nowrap !text-muted underline decoration-dotted underline-offset-2 hover:!text-fg-soft">
            how it is tested
          </Link>
          {isCalls ? (
            <span className="block text-muted">
              Expected false calls among those shown: {chance.expectedFalseCalls.toFixed(1)}
            </span>
          ) : null}
        </p>
        <ChanceMeter observed={chance.rawPasses} expected={chance.rawExpected} className="hidden sm:block" />
      </div>

      <HowToRead className="mt-3">
        {rest ? <p className="sm:hidden">{rest}</p> : null}
        <p>
          A call needs a demonstrated out-of-sample edge (placebo-tested, family-wise controlled and penalised for the design search that
          produced this system), at least 8 past episodes mostly right, the 12-month test agreeing, and a strong enough reading today.
          &lsquo;Hold strategic weights&rsquo; means no tactical tilt is supported, not that the outlook is neutral.
        </p>
        <p>
          The chance meter re-runs every test on data shifted in time, so any real link is broken. The shaded band is the range of passes
          those placebo runs produce (5th to 95th percentile), the tick their average, the dot this month&apos;s count.
        </p>
        {isCalls ? null : <p>An empty month is the system working, not failing.</p>}
      </HowToRead>
    </section>
  );
}
