import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Figure } from "@/components/macro/Figure";
import { assetState, AssetStateTag, IcBars, operativeRungsFor, PlaceboHistogram, rungWords, Waterfall } from "@/components/macro/regime/AssetEvidence";
import { noTriggerReason, TriggerList } from "@/components/macro/regime/CallCard";
import { Block, CheckLine, ClickInFoot, KeyFacts, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { ScoreHistory } from "@/components/macro/regime/ScoreHistory";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { Swatch, Tag } from "@/components/macro/regime/ui";
import config from "@/lib/regime/config-v1.json";
import { TARGET_IDS } from "@/lib/regime/ids";
import {
  ASSET_PLACEBO_SHIFT,
  CALIBRATION_BAR,
  CALL_RULES,
  EPISODE_RULES,
  GRADE_DESC,
  GRADE_WORD,
  addMonthsYm,
  inputLabel,
  NAME_COLOR,
  NAME_LABEL,
  REVISION_DEPENDENT_NOTE,
  SIGNALS_ROUTES,
  TARGET_LABEL,
  TARGET_VS,
  assetHref,
  cardStatusText,
  edgeParts,
  episodeSpellsText,
  CALIBRATION_LIMIT_TEXT,
  fmtCalibrationRate,
  fmtMonth,
  fmtMonthSpan,
  fmtPct,
  fmtPp,
  fmtProb,
  fmtUnits,
  noQualifyText,
  num,
  ordinal,
  OVERSIZE_FLAG,
  oversizeTargetNote,
  plainWords,
  rangeText,
  signed,
  gradeBasis,
  targetFromSlug,
  targetSignRows,
  targetSlug,
  targetSlugAliases,
  tidy,
  triggerWhen,
} from "@/lib/regime/labels";
import type { RegimeRecord, RegimeRecordTarget } from "@/lib/regime/schema";
import type { TargetId } from "@/lib/regime/types";
import { asOfItems, getHistory, getLog, getNow, getRecord, liveRowsFor, nberBands, oversizeTarget, recordTarget, regimeFileState, regimeProblems } from "@/lib/regime/view";

type Params = { params: Promise<{ id: string }> };

export const dynamicParams = false;

// Canonical slugs ("dur", "eq-dur") plus the other spellings people type ("DUR", "EQ_DUR"), which redirect.
export function generateStaticParams() {
  return TARGET_IDS.flatMap((id) => [targetSlug(id), ...targetSlugAliases(id)].map((slug) => ({ id: slug })));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const t = targetFromSlug(id);
  if (!t) return { title: "Asset evidence · Signals" };
  return {
    title: `${TARGET_LABEL[t]} · Asset evidence · Signals · Macro · Analytics`,
    description: `The evidence behind the Signals score for ${TARGET_LABEL[t]} versus ${TARGET_VS[t]}: score history, today's drivers, out-of-sample tests, placebo distribution, past spells and the live record.`,
  };
}

// ---------------------------------------------------------------- config read for display

type Segment = { long: unknown; short: unknown; from: string; to?: string; _doc?: string };
type TargetCfg = { id: TargetId; segments: Segment[]; splices: { id: string; between?: [number, number]; overlap: [string, string]; minCorr: number }[]; firstReturnMonth: string; inferenceStart: string };
type Cfg = {
  targets: { list: TargetCfg[] };
  calls: { enter: number; hysteresis: number };
  evaluation: {
    grades: {
      strong: { pWYPenMax: number; h12PctMin: number; liveMonthsMin: number; earliestDecisionMonth: string };
      moderate: { qBHPenMax: number; h12PctMin: number };
      watch: { pctMin: number; absSMin: number };
    };
    episodes: { minSpells: number; minHitRate: number; absS: number; minLength: number; mergeGap: number };
    integrity: { nullCentring: { maxAbsMean: number }; revisionDependence: { ratio: number }; spliceSensitivity: { shiftMonths: number } };
  };
};
const cfg = config as unknown as Cfg;
const G = cfg.evaluation.grades;
const EP = cfg.evaluation.episodes;
const INTEG = cfg.evaluation.integrity;

const SOURCE_WORD: Record<string, string> = {
  french: "Ken French data library",
  goyal: "Goyal data, Ibbotson/CRSP-derived",
  yahooMonthly: "Yahoo Finance, monthly",
  yahooDaily: "Yahoo Finance, daily",
  parBond: "an 8.5-year par bond built from Treasury yields",
  aqr: "AQR Century of Factor Premia",
  boe: "Bank of England",
};

/** Source keys in words (the config's own keys are file column names). Yahoo tickers are named by inputLabel. */
const KEY_WORD: Record<string, string> = {
  mkt: "the US stock market (Mkt-RF plus RF)",
  intlIndAll: "international stocks (Ind_all)",
  devExUsMkt: "the developed-ex-US stock market",
  smb: "small minus big (SMB)",
  corpr: "long-term corporate bonds",
  ltr: "long-term government bonds",
  commodities: "the Commodities Market excess return",
  goldUsdMonthEnd: "the month-end gold price in US dollars",
};

/** Ken French 12-industry codes in words (the cyclical and defensive baskets). */
const INDUSTRY_WORD: Record<string, string> = {
  Durbl: "consumer durables",
  Manuf: "manufacturing",
  BusEq: "business equipment",
  Shops: "retail",
  NoDur: "consumer non-durables",
  Utils: "utilities",
  Telcm: "telecoms",
  Hlth: "health care",
};

type Leg = { source?: string; key?: string; basket?: string[] };

/** A leg's data source, when it has one to name (not cash or the par bond, which names itself). */
function legSource(leg: unknown): string | null {
  if (leg == null || typeof leg !== "object") return null;
  const l = leg as Leg;
  if (l.source === "parBond") return null;
  return SOURCE_WORD[l.source ?? ""] ?? l.source ?? null;
}

/** A leg in words, without its source. */
function legText(leg: unknown): string {
  if (leg === "cash") return "cash";
  if (typeof leg !== "object" || leg === null) return String(leg);
  const l = leg as Leg;
  if (l.basket) {
    const names = l.source === "french" ? l.basket.map((b) => INDUSTRY_WORD[b] ?? b) : l.basket;
    return `${l.source === "french" ? "an equal-weight basket of " : "a basket of "}${names.join(", ")}`;
  }
  if (l.source === "parBond" || !l.key) return SOURCE_WORD[l.source ?? ""] ?? l.source ?? "";
  const isTicker = l.source === "yahooMonthly" || l.source === "yahooDaily";
  return isTicker ? inputLabel(l.key) : (KEY_WORD[l.key] ?? l.key);
}

/** "long minus short. Source: …" (a missing short leg says so; a shared source is named once). */
function legsText(s: Segment): string {
  const sources = [...new Set([legSource(s.long), legSource(s.short)].filter((x): x is string => x !== null))];
  const legs = s.short == null ? `${legText(s.long)}, with no second leg` : `${legText(s.long)} minus ${legText(s.short)}`;
  return `${legs}.${sources.length ? ` ${sources.length === 1 ? "Source" : "Sources"}: ${sources.join("; ")}.` : ""}`;
}

type SpliceRow = RegimeRecord["splices"][number];

/**
 * Each segment's months in words. A segment that runs "until the source ends"
 * ends at the source's last month, which the record's splice row stores as
 * its overlap end when the configured overlap runs to "sourceEnd" (so the
 * next segment starts the month after); with a fixed configured overlap end
 * the source's last month is only known to be at least that month.
 */
function segmentLines(t: TargetCfg, rows: readonly SpliceRow[]): string[] {
  let prevEnd: string | null = null;
  return t.segments.map((s, i) => {
    const from = s.from === "afterPrevious" ? (prevEnd ? `From ${fmtMonth(addMonthsYm(prevEnd, 1))}` : "From the month after the previous source ends") : `From ${fmtMonth(s.from)}`;
    let to: string;
    prevEnd = null;
    if (s.to === "sourceEnd") {
      const spl = t.splices.find((x) => x.between?.[0] === i);
      const row = spl ? rows.find((r) => r.id === spl.id) : undefined;
      if (spl && row && spl.overlap[1] === "sourceEnd") {
        prevEnd = row.overlap[1];
        to = `to ${fmtMonth(row.overlap[1])}, the source's last month`;
      } else if (row) to = `to the source's last month (${fmtMonth(row.overlap[1])} or later)`;
      else to = "to the source's last month";
    } else if (s.to) {
      prevEnd = s.to;
      to = `to ${fmtMonth(s.to)}`;
    } else to = "to today";
    return `${from} ${to}: ${legsText(s)}`;
  });
}

type Spell = RegimeRecordTarget["spells"][number];

export default async function AssetPage({ params }: Params) {
  const { id: slug } = await params;
  const id = targetFromSlug(slug);
  if (!id) notFound();
  if (slug !== targetSlug(id)) redirect(assetHref(id));
  const label = TARGET_LABEL[id];
  const now = getNow();
  const shows = `Everything behind the score for ${label} against ${TARGET_VS[id]}: its history since testing began, what drives today's tilt, what would change it, the out-of-sample tests and placebo distribution its grade rests on, the past spells when the score was strong, how the return series is built, and the live record.`;
  const feeds =
    "The grade here decides whether this asset can be a call on the takeaways (Moderate or Strong), Watch (not a call) or neither. The tilt and its drivers are what a call card shows.";

  if (!now) {
    return (
      <div>
        <SignalsHeader title={label} eyebrow="Analytics · Macro · Signals · Asset evidence" asOf={null} />
        <PageIntro shows={shows} feeds={feeds} />
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }

  const history = getHistory();
  const record = getRecord();
  const log = getLog();
  const row = now.targets.find((t) => t.id === id);
  if (!row) notFound();
  const rec = recordTarget(record, id);
  const state = assetState(now, id);
  const card = state.card;
  const tcfg = cfg.targets.list.find((t) => t.id === id);
  const noEdge = now.verdict.kind === "no-edge";
  const rungs = operativeRungsFor(id, now.verdict.operativeRungs);
  const live = liveRowsFor(log, id);
  const splices = record?.splices.filter((s) => s.target === id) ?? [];
  const D = now.meta.decisionMonth;
  const edge = edgeParts(row.normalPp12, row.tiltPp12);
  const signRows = targetSignRows(id);
  // Call gates, read from stored values: previous month's walk-forward status, the no-call card's lacks, the card itself.
  const prevIdx = history ? history.months.indexOf(D) - 1 : -1;
  const prevMonth = history && prevIdx >= 0 ? history.months[prevIdx] : null;
  const wasCall = history && prevIdx >= 0 ? history.status[id][prevIdx] === "C" : false;
  const strengthOk = Math.abs(row.s) >= CALL_RULES.enter || (wasCall && Math.abs(row.s) >= CALL_RULES.hysteresis);
  const nearest = now.noCall?.nearest.find((n) => n.target === id) ?? null;
  // The engine's lack for opposite 1- and 12-month forecasts ("1-month and 12-month forecasts disagree in sign"; older files "12-month test disagrees in sign").
  const coherent: boolean | null = row.isCall ? true : nearest ? !nearest.lacks.some((l) => /12-month test disagrees|forecasts disagree in sign/i.test(l)) : null;

  // Grade checklist: stored values against the config bars, for display. The episode condition (spells with today's
  // sign, share right, leave-one-out) comes from the record's episodes counts when the file has them; older files do
  // not publish the count, and it is not re-counted here from the spells table.
  const abOk = rec ? rec.icA > 0 && rec.icB > 0 : null;
  const ep = rec?.episodes ?? null;
  const todaySign = row.s > 0 ? "overweight" : row.s < 0 ? "underweight" : null;
  // With no operative rung the per-asset forecast is zero in the observed run and in every draw: no placebo distribution, no decade results.
  const placeboTotal = rec ? rec.placeboHist.reduce((a, b) => a + b, 0) : 0;
  const recordGone =
    regimeFileState("record") === "failed" ? "Hidden: the record file (regime-record.json) failed its checks for this build." : "The record is not available in this build.";
  // Amendment A9: the accepted calibration's verdict on this asset's 1-month test. Oversize (above the limit on pure noise) caps it at
  // Watch; the card carries the flag. The measured rate comes from the oversize list (5 dp, never on the limit) or, within the limit, from nullSize.
  const over = oversizeTarget(record, id);
  const flagged = card?.flags.includes(OVERSIZE_FLAG) ?? false;
  const capped = over !== null || flagged;
  const nullRate = record?.nullSize.find((n) => n.test === `h1:${id}`)?.rejection5 ?? null;
  const calRate = over?.rate ?? nullRate;
  const calAccepted = record?.nullSizeMeta?.accepted ?? null;
  const limitText = CALIBRATION_LIMIT_TEXT;

  const spellColumns: Column<Spell>[] = [
    {
      key: "dates",
      label: "Spell",
      phone: "title",
      className: "text-fg",
      render: (s) => <span className="whitespace-nowrap">{fmtMonthSpan(s.start, s.end)}</span>,
    },
    { key: "sign", label: "Score said", render: (s) => (s.sign > 0 ? "Overweight" : "Underweight") },
    { key: "realised", label: "Returns then", render: (s) => (s.meanYSign > 0 ? "Above normal" : "Below normal") },
    {
      key: "hit",
      label: "Right?",
      render: (s) => (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="font-semibold text-fg">
            {s.sign === s.meanYSign ? "✓" : "✗"}
          </span>
          {s.sign === s.meanYSign ? "Yes" : "No"}
        </span>
      ),
    },
    { key: "vs", label: "Mean vs normal, 12 months", align: "right", render: (s) => fmtPp(s.meanVsNormalPp) },
  ];

  const sections = [
    { id: "today", label: "Today" },
    { id: "score", label: "Score history" },
    { id: "drivers", label: "Drivers" },
    { id: "triggers", label: "What would change it" },
    { id: "grade", label: "Grade" },
    { id: "tests", label: "Tests" },
    { id: "spells", label: "Past spells" },
    { id: "construction", label: "Return series" },
    { id: "live", label: "Live record" },
  ];

  return (
    <div>
      <SignalsHeader title={label} eyebrow="Analytics · Macro · Signals · Asset evidence" lede={<>Against {TARGET_VS[id]}.</>} asOf={asOfItems(now)} />
      <PageIntro shows={shows} feeds={feeds} sections={sections} />

      <Block
        id="today"
        title="Today"
        meta={
          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <AssetStateTag state={state} />
            {capped ? <Tag kind="context">Calibration oversize</Tag> : null}
          </span>
        }
        className="mt-6"
      >
        {card ? <p className="mb-3 font-display text-[18px] font-semibold leading-snug text-fg">{tidy(card.headline)}</p> : null}
        <KeyFacts
          items={[
            {
              label: "Expected excess return, 12 months",
              value: row.status === "stale" ? "—" : edge.expected,
              note: row.tiltPp12 === 0 || row.status === "stale" ? `the normal, ${edge.normal}: no tilt` : `vs a normal ${edge.normal} (tilt ${edge.tilt})`,
            },
            {
              label: "Grade",
              value: GRADE_WORD[row.grade],
              note: capped && row.grade === "watch" ? "not a call: capped by the calibration" : row.grade === "watch" ? "not a call" : undefined,
            },
            {
              label: "Call strength s",
              value: signed(row.s, 1),
              note: noEdge ? "descriptive: no demonstrated edge" : `a call needs |s| ≥ ${CALL_RULES.enter}`,
            },
            { label: "Signals with a tested edge", value: rungs.length ? rungWords(rungs) : "none", note: `for this asset, ${fmtMonth(D)}` },
          ]}
        />
        <p className="mt-3 text-[12px] leading-relaxed text-muted">{GRADE_DESC[row.grade]}</p>
        {card ? (
          <ul className="mt-3 space-y-1 border-t border-rule pt-3 text-[12px] text-fg-soft">
            <li>
              <span className="font-medium text-fg">Basis: </span>
              {plainWords(rec && card.kind === "call" ? gradeBasis(rec) : card.basis)}
            </li>
            <li>
              <span className="font-medium text-fg">Range: </span>
              {rangeText(card.range80, card.rangeSpells)}
            </li>
            <li>
              <span className="font-medium text-fg">Size: </span>
              {fmtUnits(card.size.units)} (about {num(card.size.activeWeightPct, 1)}% active weight) · {cardStatusText(card.status)}
            </li>
            {card.flags.includes("revision-dependent") ? <li className="text-muted">{REVISION_DEPENDENT_NOTE}</li> : null}
          </ul>
        ) : null}
        {capped ? (
          <p className="mt-3 border-t border-rule pt-3 text-[12px] leading-relaxed text-fg-soft">
            <span className="font-medium text-fg">Calibration oversize. </span>
            {oversizeTargetNote(calRate)}{" "}
            <a href={`${SIGNALS_ROUTES.method}#calibration`} className="whitespace-nowrap !text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg">
              How the tests are checked
            </a>
          </p>
        ) : null}
        {row.status === "stale" ? (
          <p className="mt-3 border-t border-rule pt-3 text-[12px] text-fg-soft">
            An input for this asset is late or its splice failed, so it carries no tilt this month and cannot be a call.
          </p>
        ) : null}

        <div className="mt-4 border-t border-rule pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Why it {row.isCall ? "is" : "isn\u2019t"} a call this month
          </h3>
          <ul className="mt-1">
            <CheckLine
              ok={noEdge ? false : row.grade === "moderate" || row.grade === "strong"}
              rule="Grade Moderate or Strong (Watch and None cannot be calls)"
              value={
                noEdge
                  ? "no demonstrated edge this month: the system gate fails"
                  : capped && row.grade === "watch"
                    ? `${GRADE_WORD[row.grade]}: capped by the calibration (its 1-month test passed ${calRate != null ? fmtCalibrationRate(calRate) : "too often"} on pure noise, against a ${limitText} limit)`
                    : GRADE_WORD[row.grade]
              }
            />
            <CheckLine
              ok={strengthOk}
              rule={`Call strength |s| at least ${CALL_RULES.enter} to enter, or ${CALL_RULES.hysteresis} to stay a call`}
              value={`s ${signed(row.s, 1)} · ${wasCall ? `a call in ${fmtMonth(prevMonth ?? D)}, so the ${CALL_RULES.hysteresis} bar applies` : `not a call in ${prevMonth ? fmtMonth(prevMonth) : "the previous month"}, so the ${CALL_RULES.enter} bar applies`}`}
            />
            <CheckLine
              ok={coherent}
              rule="1- and 12-month forecasts point the same way"
              value={coherent == null ? "checked only for calls and the nearest candidates; not published for this asset this month" : coherent ? "they agree" : "they point opposite ways"}
            />
            <CheckLine
              ok={now.regime.novelty.pct < CALL_RULES.noveltyCapPct}
              rule={`Today's state less unusual than the ${ordinal(CALL_RULES.noveltyCapPct)} percentile of distances to past states`}
              value={`${ordinal(now.regime.novelty.pct)} percentile`}
            />
            <CheckLine ok={row.status === "ok"} rule="Every input on time and every splice passing" value={row.status === "ok" ? "on time" : "an input is late or a splice failed"} />
          </ul>
          {nearest ? (
            <div className="mt-2 text-[12px] leading-snug text-fg-soft">
              {nearest.lacks.length ? (
                <p>
                  <span className="font-medium text-fg">Lacks: </span>
                  {nearest.lacks.map((l) => plainWords(l)).join("; ")}
                </p>
              ) : null}
              <p className="mt-1">
                <span className="font-medium text-fg">Would qualify if: </span>
                {nearest.trigger ? (
                  <>
                    {tidy(nearest.trigger.threshold)}
                    {triggerWhen(nearest.trigger) ? <span className="whitespace-nowrap text-muted"> · {triggerWhen(nearest.trigger)}</span> : null}
                  </>
                ) : (
                  <span className="text-muted">{noQualifyText(nearest.grade)}</span>
                )}
              </p>
            </div>
          ) : null}
          <p className="mt-2 text-[12px] font-medium text-fg">
            {row.isCall ? "Result: a call this month." : row.grade === "watch" ? "Result: Watch, not a call." : "Result: not a call this month."}
          </p>
        </div>
      </Block>

      {history ? (
        <Figure
          scrollMargin="scroll-mt-16"
          id="score"
          title="Score history"
          subtitle={`Call strength s, monthly · tested from ${fmtMonth(rec?.start ?? tcfg?.inferenceStart ?? D)}`}
          caption={
            <p>
              The walk-forward score each month, using only data published by then. Shaded months were a call (accent) or Watch (grey) under the
              rules of this version, applied in the past as if live. A call enters at |s| ≥ {cfg.calls.enter} and stays while |s| ≥{" "}
              {cfg.calls.hysteresis}. Before testing starts the line is lighter: those months fit the scales and are never scored.
            </p>
          }
        >
          <ScoreHistory
            months={history.months}
            scores={history.scores[id]}
            status={history.status[id]}
            from={rec?.start ?? tcfg?.inferenceStart ?? history.months[0]}
            enter={cfg.calls.enter}
            nber={nberBands(history)}
            label={`${label}: call strength score by month, with call and Watch months shaded`}
          />
        </Figure>
      ) : null}

      <Block
        id="drivers"
        title="Why the tilt"
        meta={row.tiltPp12 === 0 || row.status === "stale" ? "No tilt" : `${fmtPp(row.tiltPp12)} over 12 months`}
        caption={
          <p>
            Each linear line is one input&apos;s contribution: its signed weight for this asset times its current reading, scaled to percentage points
            of 12-month return. The regime-context part is the tilt from the closest past states, split exactly across the six blocks of the state
            (a Shapley split: each block&apos;s average contribution over every order of adding the blocks).{" "}
            {row.shapleyPp ? "" : "Regime context is not operative this month, so it adds nothing."}
          </p>
        }
      >
        <Waterfall row={row} noEdge={noEdge} />
        {card?.regimeContext && card.regimeContext.length ? (
          <div className="mt-4 border-t border-rule pt-3 text-[12px] leading-relaxed text-fg-soft">
            <p className="font-medium text-fg">The same regime-context part, split by the named regime of the analog months</p>
            <p className="text-[11px] text-muted">The block split above says which part of the state drives it; this says which past regimes it comes from.</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
              {card.regimeContext.map((r) => (
                <li key={r.name} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Swatch color={NAME_COLOR[r.name]} />
                  {NAME_LABEL[r.name]}-like <span className="font-medium tabular-nums text-fg">{fmtPp(r.pp)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Block>

      <Block id="triggers" title="What would change it">
        <TriggerList triggers={row.triggers} reason={noTriggerReason(row, noEdge)} />
      </Block>

      <Block
        id="grade"
        title="How the grade was reached"
        meta={<Tag kind="grade">{GRADE_WORD[row.grade]}</Tag>}
        caption={<p>Values from the stored record, set against the bars in this version&apos;s configuration. The grade itself is the engine&apos;s.</p>}
      >
        {noEdge ? (
          <p className="mb-3 text-[12px] leading-relaxed text-fg-soft">
            No rung of the benchmark ladder passes this month, so the system gate fails: no asset is graded above {GRADE_WORD.none}, whatever its own
            tests show below.
          </p>
        ) : null}
        {rec ? (
          <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
            <div>
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Moderate needs all of</h3>
              <ul className="space-y-1.5">
                <CheckLine ok={rec.h1.q <= G.moderate.qBHPenMax} rule={`False-discovery q ≤ ${num(G.moderate.qBHPenMax, 2)}, after the search penalty`} value={`q ${num(rec.h1.q, 2)}`} />
                <CheckLine ok={rec.h12.pct >= G.moderate.h12PctMin} rule={`12-month test at the ${ordinal(G.moderate.h12PctMin)} placebo percentile or above`} value={ordinal(rec.h12.pct)} />
                <CheckLine ok={abOk} rule="Positive before 2000 and from 2000" value={`${signed(rec.icA, 3)} · ${signed(rec.icB, 3)}`} />
                {ep ? (
                  <>
                    <CheckLine
                      ok={ep.spells >= EPISODE_RULES.minSpells}
                      rule={`At least ${EPISODE_RULES.minSpells} strong-score spells with today's sign`}
                      value={`${ep.spells} ${ep.spells === 1 ? "spell" : "spells"}${todaySign ? ` on the ${todaySign} side, today's sign` : ""} (stored count)`}
                    />
                    <CheckLine
                      ok={ep.hitRate != null && ep.hitRate >= EPISODE_RULES.minHitRate}
                      rule={`${fmtProb(EPISODE_RULES.minHitRate)} or more of those spells right`}
                      value={ep.spells ? `${ep.hits} of ${ep.spells} right (${fmtProb(ep.hitRate ?? ep.hits / ep.spells)})` : "no spell with today's sign to score"}
                    />
                  </>
                ) : (
                  <CheckLine
                    ok={null}
                    status="In grade"
                    rule={`At least ${EP.minSpells} strong-score spells with today's sign, ${fmtProb(EP.minHitRate)} or more of them right`}
                    value="Applied by the engine inside the grade above. This record file does not publish the count, so it is not re-counted here; every spell is listed under Past spells (descriptive)."
                  />
                )}
                <CheckLine
                  ok={ep ? ep.loeoPass : rec.loeo}
                  rule="Leaving out any one episode keeps the correlation positive"
                  value={(ep ? ep.loeoPass : rec.loeo) ? "holds (stored result)" : "fails (stored result)"}
                />
                <CheckLine
                  ok={ep ? ep.lodoPass : rec.lodo}
                  rule="Leaving out any one decade keeps the correlation positive"
                  value={(ep ? ep.lodoPass : rec.lodo) ? "holds (stored result)" : "fails (stored result)"}
                />
                {ep ? (
                  <CheckLine
                    ok={ep.pass}
                    rule="Episode condition: the four lines above together"
                    value={ep.pass ? "passes (stored result)" : "fails (stored result)"}
                  />
                ) : null}
                <CheckLine
                  ok={capped ? false : calRate != null && calAccepted ? true : null}
                  status="No result"
                  rule={`The 1-month test is trusted: on synthetic data with nothing to find it passes at most ${limitText} of the time (about ${fmtPct(CALIBRATION_BAR.nominal * 100, 0)} intended)`}
                  value={
                    capped
                      ? `passed ${calRate != null ? fmtCalibrationRate(calRate) : `more than ${limitText}`} of the time: oversize, so the grade is capped at ${GRADE_WORD.watch}`
                      : calRate != null && calAccepted
                        ? `passed ${fmtCalibrationRate(calRate)} of the time (stored calibration)`
                        : calRate != null
                          ? `passed ${fmtCalibrationRate(calRate)} of the time, but the build did not accept this calibration, so nothing is graded`
                          : "no calibration result in this record, so nothing is graded"
                  }
                />
              </ul>
            </div>
            <div>
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Strong also needs</h3>
              <ul className="space-y-1.5">
                <CheckLine ok={rec.h1.pWY <= G.strong.pWYPenMax} rule={`Family-wise p ≤ ${num(G.strong.pWYPenMax, 2)}, after the search penalty`} value={`p ${num(rec.h1.pWY, 3)}`} />
                <CheckLine ok={rec.h12.pct >= G.strong.h12PctMin} rule={`12-month test at the ${ordinal(G.strong.h12PctMin)} percentile or above`} value={ordinal(rec.h12.pct)} />
                <CheckLine
                  ok={!rec.realtimeVsRevised.flag}
                  rule="Not dependent on data revisions"
                  value={`real time ${signed(rec.realtimeVsRevised.rt, 3)} vs revised ${signed(rec.realtimeVsRevised.rev, 3)}`}
                />
                <CheckLine
                  ok={rec.live.months >= G.strong.liveMonthsMin}
                  rule={`${G.strong.liveMonthsMin} live months with a positive live record (not before ${fmtMonth(G.strong.earliestDecisionMonth)})`}
                  value={`${rec.live.months} live months`}
                />
              </ul>
              <h3 className="mb-1 mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted">Watch (not a call)</h3>
              <ul className="space-y-1.5">
                <CheckLine
                  ok={rec.h1.pct >= G.watch.pctMin}
                  rule={`1-month test at the ${ordinal(G.watch.pctMin)} placebo percentile or above, unpenalised, with |s| ≥ ${G.watch.absSMin}`}
                  value={`${ordinal(rec.h1.pct)} · s ${signed(row.s, 1)}`}
                />
              </ul>
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-muted">{recordGone}</p>
        )}
      </Block>

      {rec ? (
        <Block
          id="tests"
          title="Out-of-sample tests"
          meta={`From ${fmtMonth(rec.start)}`}
          caption={
            <>
              <p>
                Rank correlation: between the score each month and the asset&apos;s return over the next 1 or 12 months beyond its normal, scaled by
                its volatility. 0 means no relationship; for monthly returns, 0.05 to 0.10 is a useful edge. Percentiles and p values are one-sided,
                against placebo draws that {ASSET_PLACEBO_SHIFT}.
              </p>
              <p>
                12-month coherence: the 12-month test is a check used only alongside the 1-month one; a call needs both to point the same way.
                Out-of-sample R² compares the forecast with the asset&apos;s normal; the Clark-West t tests the same thing allowing for estimation
                noise.
              </p>
            </>
          }
        >
          <KeyFacts
            items={[
              { label: "1-month rank correlation", value: num(rec.h1.icU, 3), note: `${ordinal(rec.h1.pct)} placebo pct · p ${num(rec.h1.pPen, 3)} penalised` },
              { label: "12-month rank correlation", value: num(rec.h12.icU, 3), note: `${ordinal(rec.h12.pct)} placebo pct (coherence check)` },
              { label: "Out-of-sample R²", value: `${signed(rec.ctR2 * 100, 1)}%`, note: `Clark-West t ${num(rec.cwT, 1)}` },
              {
                label: "Placebo mean",
                value: signed(rec.nullMean, 3),
                note: Math.abs(rec.nullMean) > INTEG.nullCentring.maxAbsMean ? "off-centre: grade capped at Watch" : `centred (within ±${INTEG.nullCentring.maxAbsMean})`,
              },
            ]}
          />
          <div className="mt-5 grid gap-x-8 gap-y-6 border-t border-rule pt-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[12px] font-semibold text-fg">Placebo distribution, 1-month test</h3>
              {placeboTotal > 0 ? (
                <PlaceboHistogram hist={rec.placeboHist} range={rec.placeboRange} observed={rec.h1.icU} pct={rec.h1.pct} nullMean={rec.nullMean} />
              ) : (
                <p className="text-[12px] leading-relaxed text-fg-soft">
                  No distribution to show: no layer of the forecast is operative this month, so the forecast for this asset is zero in the observed
                  run and in every placebo draw, and the test has nothing to rank.
                </p>
              )}
            </div>
            <div className="space-y-5">
              <div>
                <h3 className="mb-1 text-[12px] font-semibold text-fg">By decade</h3>
                {rec.decades.length ? (
                  <>
                    <IcBars rows={rec.decades.map((d) => ({ key: d.decade, label: d.decade, ic: d.icU }))} />
                    <p className="mt-1 text-[11px] text-muted">
                      {rec.lodo ? "Leaving out any one decade keeps the correlation positive." : "Leaving out one of the decades turns the correlation negative."}{" "}
                      {rec.loeo ? "So does leaving out any one episode." : "Leaving out one episode turns it negative."}
                    </p>
                  </>
                ) : (
                  <p className="text-[12px] text-fg-soft">No decade results: with no operative layer there is no forecast to correlate.</p>
                )}
              </div>
              <div>
                <h3 className="mb-1 text-[12px] font-semibold text-fg">Sub-periods and data vintages</h3>
                <IcBars
                  rows={[
                    { key: "a", label: "Before 2000", ic: rec.icA },
                    { key: "b", label: "From 2000", ic: rec.icB },
                    { key: "rt", label: "Real-time data", ic: rec.realtimeVsRevised.rt },
                    { key: "rev", label: "Revised data", ic: rec.realtimeVsRevised.rev },
                  ]}
                />
                <p className="mt-1 text-[11px] text-muted">
                  {placeboTotal === 0
                    ? "All zero: with no operative layer there is no forecast to correlate."
                    : rec.realtimeVsRevised.flag
                      ? `Revision-dependent: the real-time correlation is under ${fmtProb(INTEG.revisionDependence.ratio)} of the revised one, so Strong is barred.`
                      : "Real-time and revised data tell a similar story, so the result does not rest on revisions."}
                </p>
              </div>
            </div>
          </div>
        </Block>
      ) : null}

      {rec ? (
        <Block
          id="spells"
          title="Past spells of a strong score"
          meta={`${rec.spells.length} ${rec.spells.length === 1 ? "spell" : "spells"}`}
          caption={
            <p>
              A spell is a run of months with |s| ≥ {EP.absS} on one side, at least {EP.minLength} of them, gaps of {EP.mergeGap} months or less
              merged. Right: the asset&apos;s 1-month returns over the spell were, on average, on the side the score said. The episode condition
              counts only spells on today&apos;s side of the score; a call grade needs at least {EPISODE_RULES.minSpells} of them,{" "}
              {fmtProb(EPISODE_RULES.minHitRate)} or more right, and a positive correlation with any one episode or decade left out. Mean vs normal: average 12-month excess return beyond normal across
              the spell&apos;s months, rounded to 0.5 pp. The call-bucket record counts only the months the call rules (|s| ≥ {cfg.calls.enter}, the
              grade and the other gates) would have called. Descriptive: the test is the rank correlation above.
            </p>
          }
        >
          {ep ? (
            <>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Episode condition{todaySign ? ` · today's sign: ${todaySign}` : ""}</h3>
              <KeyFacts
                className="mb-4 border-b border-rule pb-4"
                items={[
                  { label: "Spells with today's sign", value: String(ep.spells), note: `at least ${EPISODE_RULES.minSpells} needed` },
                  {
                    label: "Right",
                    value: ep.spells ? `${ep.hits} of ${ep.spells}` : "—",
                    note: ep.spells ? `${fmtProb(ep.hitRate ?? ep.hits / ep.spells)}; at least ${fmtProb(EPISODE_RULES.minHitRate)} needed` : `${episodeSpellsText(ep)}`,
                  },
                  {
                    label: "One left out",
                    value: `${ep.loeoPass ? "holds" : "fails"} · ${ep.lodoPass ? "holds" : "fails"}`,
                    note: "any one episode · any one decade: the correlation stays positive",
                  },
                  { label: "Condition", value: ep.pass ? "Passes" : "Fails", note: "all four together (stored result)" },
                ]}
              />
            </>
          ) : null}
          <KeyFacts
            items={[
              {
                label: "Call episodes",
                value: String(rec.callRecord.spells),
                note: rec.callRecord.spells
                  ? `runs of months the call rules would have made, since ${rec.start.slice(0, 4)}`
                  : `the call rules would not have called it since ${rec.start.slice(0, 4)}`,
              },
              { label: "Right", value: rec.callRecord.spells ? fmtProb(rec.callRecord.hit) : "—", note: "returns went the call's way" },
              {
                label: "Mean vs normal",
                value: rec.callRecord.spells ? fmtPp(rec.callRecord.meanVsNormalPp) : "—",
                note: "average 12-month outcome against the normal, signed like today's score when past calls were right",
              },
            ]}
          />
          <div className="mt-4">
            {rec.spells.length ? (
              <ResponsiveTable columns={spellColumns} rows={[...rec.spells].reverse()} rowKey={(s) => s.start} caption={`${label}: strong-score spells`} dense />
            ) : (
              <p className="text-[12px] text-muted">No strong-score spells are stored for this asset.</p>
            )}
          </div>
        </Block>
      ) : null}

      <Block
        id="construction"
        title="How the return series is built"
        caption={
          <p>
            Returns are monthly log excess returns. Where a long academic series is joined to a tradable one, the two are checked on their overlap; a
            splice below its minimum correlation fails closed and the asset goes stale. The sensitivity check restarts the tradable tail{" "}
            {INTEG.spliceSensitivity.shiftMonths} months earlier; if the grade changes, the asset is capped at Watch.
          </p>
        }
      >
        {tcfg && tcfg.segments.length ? (
          <ol className="list-decimal space-y-1 pl-5 text-[13px] text-fg-soft">
            {segmentLines(tcfg, splices).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ol>
        ) : (
          <p className="text-[13px] text-fg-soft">
            Derived: US equities minus 7–10 year Treasuries, each built as on its own page. Its score is the difference of the two legs&apos;.
          </p>
        )}
        <p className="mt-2 text-[12px] text-muted">
          Returns from {fmtMonth(tcfg?.firstReturnMonth ?? "")}; tests count from {fmtMonth(rec?.start ?? tcfg?.inferenceStart ?? "")}.
        </p>
        <div className="mt-3">
          <h3 className="mb-1 text-[12px] font-semibold text-fg">What the score listens to</h3>
          <ul className="space-y-0.5 text-[12px] text-fg-soft">
            {signRows.map((l) => (
              <li key={l.key}>
                <span className="text-fg">{l.input}</span>: {l.word}
                {l.note ? <span className="text-muted"> ({l.note})</span> : null}
              </li>
            ))}
          </ul>
          {signRows.some((l) => l.word === "legs offset") ? (
            <p className="mt-1 text-[11px] text-muted">
              Legs offset: the input moves both legs the same way, so it reaches the spread only through the difference in their weights (see the
              drivers above).
            </p>
          ) : null}
        </div>
        {splices.length || rec?.splice ? (
          <div className="mt-4 border-t border-rule pt-3">
            <h3 className="mb-1 text-[12px] font-semibold text-fg">Splices</h3>
            <ul className="space-y-1.5 text-[12px] text-fg-soft">
              {splices.map((s) => (
                <li key={s.id}>
                  <span className="font-medium text-fg">{s.academic}</span> → <span className="font-medium text-fg">{s.tail}</span>: correlation {num(s.corr, 3)} on{" "}
                  {fmtMonthSpan(s.overlap[0], s.overlap[1])} (minimum {num(s.minCorr, 2)}), tracking error {num(s.teAnnPct, 1)}% a year ·{" "}
                  <span className="font-medium text-fg">{s.pass ? "passes" : "fails: asset stale"}</span>
                </li>
              ))}
              {rec?.splice ? (
                <li>
                  Sensitivity: {rec.splice.sensitive ? "the grade changes when the tail starts earlier, so it is capped at Watch." : "the grade holds when the tail starts earlier."}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </Block>

      <Block
        id="live"
        title="Live record"
        meta={rec ? `${rec.live.months} live months` : undefined}
        caption={<p>Each official month is written to an append-only log in early the next month and never changed. Live statistics use only those entries.</p>}
      >
        {rec ? (
          <KeyFacts
            items={[
              { label: "Live months", value: String(rec.live.months) },
              { label: "Live rank correlation", value: rec.live.icU == null ? "—" : num(rec.live.icU, 3), note: rec.live.icU == null ? "needs live months" : undefined },
              { label: "Live calls scored", value: String(rec.live.callOutcomes.length) },
            ]}
          />
        ) : null}
        {live.length ? (
          <ul className="mt-4 divide-y divide-rule border-y border-rule text-[12px]">
            {live.map((r) => (
              <li key={r.decisionMonth} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
                <span className="font-medium text-fg">{fmtMonth(r.decisionMonth)}</span>
                <span className="tabular-nums text-fg-soft">score {signed(r.s, 1)}</span>
                <span className="text-fg-soft">
                  {r.call ? `Call: ${r.call.dir > 0 ? "overweight" : "underweight"}, ${GRADE_WORD[r.call.grade]}, ${fmtPp(r.call.tiltPp12)}` : r.watch ? "Watch, not a call" : "No call"}
                </span>
                <span className="text-[11px] text-muted">logged {r.loggedAt.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        ) : regimeFileState("log") === "failed" ? (
          <p className="mt-3 text-[12px] text-muted">Hidden: the live log file (regime-log.json) failed its checks for this build.</p>
        ) : (
          <p className="mt-3 text-[12px] text-muted">
            No live month logged yet. The first entry is the {fmtMonth("2026-12")} decision, written in early January 2027. The{" "}
            <a href={`${SIGNALS_ROUTES.method}#live-log`} className="!text-fg-soft underline decoration-dotted underline-offset-2">
              full live log
            </a>{" "}
            is on the method page.
          </p>
        )}
      </Block>

      <ClickInFoot current="assets" />
    </div>
  );
}
