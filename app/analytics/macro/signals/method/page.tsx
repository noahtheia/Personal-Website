import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Block, ClickInFoot, KeyFacts, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { HowToRead, Tag, type TagKind } from "@/components/macro/regime/ui";
import config from "@/lib/regime/config-v1.json";
import { NAME_IDS } from "@/lib/regime/ids";
import {
  accuracyAnswer,
  addMonthsYm,
  assetHref,
  CALIBRATION_LIMIT_TEXT,
  GRADE_WORD,
  NAME_LABEL,
  RUNG_LABEL,
  SIGNALS_ANCHORS,
  SIGNALS_ROUTES,
  TARGET_SHORT,
  fmtCalibrationRate,
  fmtCount,
  fmtDayYear,
  fmtMonth,
  fmtPct,
  fmtPp,
  fmtProb,
  fmtRegimeP,
  fmtRunTime,
  fmtYears,
  joinAnd,
  num,
  signed,
  tidy,
} from "@/lib/regime/labels";
import type { RegimeLogEntry, RegimeRecord } from "@/lib/regime/schema";
import type { MacroOutcomeId, NameId } from "@/lib/regime/types";
import { SIGNALS_V2 } from "@/lib/v2/live/data";
import { CALL_MONTHS, firstIssue, V2_NAME, type V2Entry } from "@/lib/v2/live/view";
import { asOfItems, calibrationOversize, getLog, getNow, getRecord, mainDraws, regimeFileState, regimeProblems, regimeSource, variantVersions, verdictFacts } from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Method & record · Signals · Macro · Analytics",
  description:
    "Is the Signals system getting more accurate? What each version has been scored on so far, its live record, what changed in each version, and how a new version has to prove itself.",
};

// ---------------------------------------------------------------- config read for display

type Cfg = {
  liveLogStart: string;
  specSearch: { kSpec: number; versionRules: { loosening: string } };
  statisticsExamined: { oldPage: { total: number; regime: number; singleReading: number } };
  evaluation: { windows: { macro: { start: string } } };
};
const cfg = config as unknown as Cfg;
const KSPEC = cfg.specSearch.kSpec;
const LIVE_START = cfg.liveLogStart;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------- versions

/**
 * One sentence for each version the code knows, written from its variant-log
 * entries, and which versions were replaced before any run on real returns.
 * A version the code does not know is summarised by its first entry's first
 * sentence; whether it ran is read from the record.
 */
const VERSION_NOTES: Record<string, { summary: string; neverRun?: true }> = {
  "1.0.0": {
    summary:
      "The rules, every threshold and the ×5 search penalty were frozen before any run on real returns, and the fixes that followed were made blind too.",
    neverRun: true,
  },
  "1.1.0": {
    summary:
      "The main placebo test now shifts time forward only (shifting both ways had made the trend test far too strict), and the noise check runs at the same density as the real tests.",
    neverRun: true,
  },
  "1.2.0": {
    summary:
      "A test that fires too often on pure noise no longer stops all grading (a signal layer is set aside, an asset capped at Watch), and the noise check runs once per version, all decided before any result on real returns.",
  },
};

/**
 * v1 versions whose recession, inflation and markets-vs-data tests are the
 * same test: those tests use no asset returns, and no entry of these versions
 * in the variant log changes them (1.1.0 keeps their placebo as it was, because
 * their real results were already seen). A version not listed here is not
 * claimed to share them.
 */
const SAME_NON_RETURN_TESTS = new Set(["1.0.0", "1.1.0", "1.2.0"]);

/** 4 → "four"; digits from ten. */
const numberWord = (n: number) => ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n] ?? String(n);

/** "price trend" → "Price trend". */
const cap = (s: string) => (s ? `${s[0].toUpperCase()}${s.slice(1)}` : s);

/** The first sentence of a variant-log entry, without its "Version x.y.z (…):" lead, for a version the code does not know. */
function firstSentence(text: string): string {
  const t = cap(tidy(text).trim().replace(/^Version \d+\.\d+\.\d+(?: \([^)]*\))?:\s*/, ""));
  return /^.+?[.!?](?=\s+[A-Z(]|$)/.exec(t)?.[0] ?? t;
}

/**
 * live: the record's version, run on real returns (the record has a real
 * unblinding date); unrun: the record's version in a build that was never
 * unblinded (the synthetic fixtures); current: the version in force when the
 * record cannot be read; blind: replaced before any run on real returns
 * (marked in VERSION_NOTES, or any older version when nothing was
 * unblinded); retired: an older version otherwise, which ran on real returns
 * until it was replaced.
 */
type VersionStatus = "live" | "unrun" | "current" | "blind" | "retired";

const STATUS_TAG: Record<VersionStatus, { text: string; kind: TagKind }> = {
  live: { text: "Live", kind: "status" },
  unrun: { text: "Not run on real returns", kind: "context" },
  current: { text: "Current", kind: "status" },
  blind: { text: "Never run on real returns", kind: "context" },
  retired: { text: "Retired", kind: "context" },
};

type V1Version = { version: string; date: string | null; entries: RegimeRecord["variantLog"]; status: VersionStatus };

/** The v1 versions in the variant log (plus the record's own, if the log lacks it), newest first, each with its status. */
function v1Versions(record: RegimeRecord | null, nowVersion: string): V1Version[] {
  const groups = variantVersions(record);
  const current = record?.meta.version ?? nowVersion;
  if (!groups.some((g) => g.version === current)) groups.push({ version: current, entries: [] });
  const unblinded = record && DATE_RE.test(record.meta.unblindedAt) ? record.meta.unblindedAt : null;
  return groups
    .map((g) => {
      const dates = g.entries.map((e) => e.date).filter((d) => DATE_RE.test(d)).sort();
      let status: VersionStatus;
      if (g.version === current) status = !record ? "current" : unblinded ? "live" : "unrun";
      else if (VERSION_NOTES[g.version]?.neverRun || !unblinded) status = "blind";
      else status = "retired";
      return { version: g.version, date: dates[0] ?? null, entries: g.entries, status };
    })
    .reverse();
}

const ranOnReturns = (v: V1Version) => v.status === "live" || v.status === "retired";
const isCurrent = (v: V1Version) => v.status === "live" || v.status === "unrun" || v.status === "current";
const sharesNonReturnTests = (list: readonly V1Version[]) => list.length > 0 && list.every((v) => SAME_NON_RETURN_TESTS.has(v.version));

/** "21 Dec 2026", or the stored text when it is not a date. */
const dayText = (d: string) => (DATE_RE.test(d) ? fmtDayYear(d) : d);

/** The dates of a group of versions: "21 Dec 2026", or "1 Dec 2026 to 21 Dec 2026". */
function dateSpan(list: readonly V1Version[]): string {
  const dates = list.flatMap((v) => (v.date ? [v.date] : [])).sort();
  if (!dates.length) return "Undated";
  const [a, b] = [dates[0], dates[dates.length - 1]];
  return a === b ? dayText(a) : `${dayText(a)} to ${dayText(b)}`;
}

// ---------------------------------------------------------------- small pieces

const MACRO_NOUN: Record<MacroOutcomeId, string> = { rec: "Recession odds", inf: "Inflation odds" };
const MACRO_SHORT: Record<MacroOutcomeId, string> = { rec: "recession", inf: "inflation" };

/** A stored dBrier (benchmark minus combined; positive is better) in words: "0.033 worse than its benchmark". */
function brierWords(d: number): string {
  if (d === 0) return "no different from its benchmark";
  return `${num(Math.abs(d), 3)} ${d > 0 ? "better" : "worse"} than its benchmark`;
}

/**
 * The stored Brier results in one clause, for the direct answer: "both score
 * worse than their benchmarks, by 0.033 and 0.011". Reads each dBrier as
 * stored; nothing is combined.
 */
function brierResult(macro: RegimeRecord["macro"]): string {
  const first = macro[0]?.dBrier ?? 0;
  if (first !== 0 && macro.every((m) => Math.sign(m.dBrier) === Math.sign(first))) {
    const who = macro.length === 1 ? "it scores" : macro.length === 2 ? "both score" : "all score";
    return `${who} ${first > 0 ? "better" : "worse"} than ${macro.length === 1 ? "its benchmark" : "their benchmarks"}, by ${joinAnd(macro.map((m) => num(Math.abs(m.dBrier), 3)))}`;
  }
  return joinAnd(
    macro.map((m) => `the ${MACRO_SHORT[m.id]} odds ${m.dBrier === 0 ? "match" : `score ${num(Math.abs(m.dBrier), 3)} ${m.dBrier > 0 ? "better" : "worse"} than`} their benchmark`),
  );
}

/** A cell of short lines. */
function Lines({ items }: { items: ReactNode[] }) {
  return (
    <span className="block space-y-0.5">
      {items.map((it, i) => (
        <span key={i} className="block">
          {it}
        </span>
      ))}
    </span>
  );
}

/** A cell that holds a reason, not a number. */
function Reason({ children }: { children: ReactNode }) {
  return <span className="text-muted">{children}</span>;
}

/** The yardstick under a number, in a few words. */
function Yard({ children }: { children: ReactNode }) {
  return <span className="text-[11px] leading-snug text-muted">{children}</span>;
}

function VersionCell({ name, when, tag }: { name: string; when: string; tag: { text: string; kind: TagKind } }) {
  return (
    <span className="block">
      <span className="font-semibold text-fg">{name}</span>
      <span className="block text-[11px] font-normal text-muted">{when}</span>
      <Tag kind={tag.kind} className="mt-1">
        {tag.text}
      </Tag>
    </span>
  );
}

type ScoreRow = { key: string; version: ReactNode; brier: ReactNode; sharpe: ReactNode; other: ReactNode; live: ReactNode };

// ---------------------------------------------------------------- v2

const V2_CONFIRMED = SIGNALS_V2.entries.filter((e) => e.heldOut.confirmed);
const V2_REST = SIGNALS_V2.entries.filter((e) => !e.heldOut.confirmed);
const V2_TESTED = fmtDayYear(SIGNALS_V2.testedOn);
const V2_TAG = `${V2_CONFIRMED.length} of ${SIGNALS_V2.entries.length} signals confirmed`;
/** v2's live record is the confirmed live entry's: commodity reversal. */
const V2_LIVE = V2_CONFIRMED.find((e) => e.live)?.live ?? null;
const lower = (e: V2Entry) => V2_NAME[e.entry].toLowerCase();
/** A Brier skill, signed: "+0.86%". */
const skillText = (x: number) => `${signed(x * 100, 2)}%`;

/** What each v2 signal is, in a few words. */
const V2_WHAT: Record<V2Entry["entry"], string> = {
  1: "US stock-anomaly portfolios that did well over the past year, 3 months ahead",
  2: "Government bonds with a high 10-year yield over the 3-month rate, 3 months ahead",
  3: "Commodities that lagged over the four years that ended a year ago, 3 months ahead",
  5: "Each stock-anomaly portfolio's own past-year direction, 1 month ahead",
};

function v2LiveCell(e: V2Entry): ReactNode {
  if (!e.live) return <Reason>None: its data end in December 2025</Reason>;
  const r = e.live.record;
  if (!r.liveMonths) return <Reason>None yet; first forecast due {fmtMonth(firstIssue(e.entry as 2 | 3))}</Reason>;
  return (
    <Lines
      items={[
        <span key="n" className="text-fg">
          {r.liveMonths} {r.liveMonths === 1 ? "month" : "months"}, {r.scoredMonths} scored
        </span>,
        ...(r.bss === null ? [] : [`Brier skill ${skillText(r.bss)}${r.netSharpe === null ? "" : `, Sharpe ratio ${num(r.netSharpe, 2)}`}`]),
        ...(e.live.state === "withdrawn" ? ["Withdrawn"] : []),
      ]}
    />
  );
}

/** A held-out number, with the one the signal was chosen on under it. */
function HeldOut({ value, chosen }: { value: string; chosen: string }) {
  return (
    <span className="block tabular-nums">
      <span className="text-fg">{value}</span>
      <span className="block text-[11px] text-muted">{chosen} when chosen</span>
    </span>
  );
}

const V2_COLS: Column<V2Entry>[] = [
  {
    key: "signal",
    label: "Signal",
    phone: "title",
    className: "w-[16rem] text-fg",
    render: (e) => (
      <span className="block">
        <span className="font-semibold text-fg">{V2_NAME[e.entry]}</span>
        <span className="block text-[11px] font-normal text-muted">{V2_WHAT[e.entry]}</span>
      </span>
    ),
  },
  {
    key: "verdict",
    label: "Verdict",
    render: (e) => (e.heldOut.confirmed ? <Tag kind="tested">Confirmed</Tag> : <Tag kind="context">Not confirmed</Tag>),
  },
  { key: "bss", label: "Brier skill", render: (e) => <HeldOut value={skillText(e.heldOut.bss)} chosen={skillText(e.explored.bss)} /> },
  { key: "sharpe", label: "Sharpe ratio", render: (e) => <HeldOut value={num(e.heldOut.netSharpe, 2)} chosen={num(e.explored.netSharpe, 2)} /> },
  {
    key: "p",
    label: "Chance result (p)",
    render: (e) => (
      <span className="block tabular-nums">
        {e.heldOut.p.toFixed(3)}
        <span className="block text-[11px] text-muted">bar {e.heldOut.bar.toFixed(3)}</span>
      </span>
    ),
  },
  { key: "live", label: "Live record", phone: "full", render: v2LiveCell },
];

type LiveTarget = RegimeRecord["targets"][number];

const linkClass = "!text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg";

export default function MethodPage() {
  const now = getNow();
  const shows = (
    <>
      Whether the system is getting more accurate from one version to the next, what each version has been scored on and what changed. The full
      method is on the{" "}
      <Link href={SIGNALS_ROUTES.methodTechnical} className={linkClass}>
        technical method
      </Link>{" "}
      page.
    </>
  );
  const feeds = "Every grade, badge and call on the other pages comes from the current version's frozen rules.";

  if (!now) {
    return (
      <div>
        <SignalsHeader title="Method & record" asOf={null} />
        <PageIntro shows={shows} feeds={feeds} />
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }

  const record = getRecord();
  const log = getLog();
  const src = regimeSource();
  const logFailed = regimeFileState("log") === "failed";
  const recordFailed = regimeFileState("record") === "failed";
  const recordMissing = recordFailed ? "Hidden: the record file failed its checks for this build" : "The record is not available in this build";

  // Versions and their status: what ran on real returns and what was replaced before any run.
  const v1 = v1Versions(record, now.meta.version);
  const ran = v1.filter(ranOnReturns);
  const blind = v1.filter((v) => v.status === "blind");
  const unblinded = record && DATE_RE.test(record.meta.unblindedAt) ? record.meta.unblindedAt : null;
  const firstRun = ran.length ? ran[ran.length - 1] : null;
  const vNames = (list: readonly V1Version[]) => joinAnd(list.map((v) => `v${v.version}`));

  // The live record: entries logged (all versions), those under the record's own configuration, and the months already scored.
  const entries = log?.entries ?? [];
  const logged = entries.length;
  const ownEntries = record ? entries.filter((e) => e.configSha256 === record.meta.configSha256) : entries;
  const scored = record && record.targets.length ? Math.max(...record.targets.map((t) => t.live.months)) : null;
  const liveCalls = entries.reduce((n, e) => n + e.calls.length, 0);
  const anyLiveTarget = record ? record.targets.some((t) => t.live.months > 0) : false;
  const firstLogged = entries[0]?.decisionMonth ?? null;
  const firstWritten = fmtMonth(addMonthsYm(LIVE_START, 1));

  // The current version's tested numbers, read from the record and this month's output.
  const main = mainDraws(record);
  const backtestYears = main ? fmtYears(main.window[0], main.window[1]) : null;
  const macroWindow = record?.meta.draws.find((d) => d.family === "macro")?.window ?? null;
  const macroYears = macroWindow ? fmtYears(macroWindow[0], macroWindow[1]) : null;
  const pooled = verdictFacts(record)?.pooledAssets ?? null;
  const oversize = calibrationOversize(record);
  const blockedRungs = record ? record.ladder.filter((l) => !l.pass && (l.oversize || oversize.rungs.some((r) => r.rung === l.rung))) : [];
  const passingRungs = record ? record.ladder.filter((l) => l.pass) : [];
  const failingRungs = record ? record.ladder.filter((l) => !l.pass && !blockedRungs.includes(l)) : [];
  const badges = now.pricing.filter((p) => p.badge).length;
  const old = record?.oldRuleCalibration ?? null;
  const se = record?.statisticsExamined ?? null;
  const statsTotal = se?.total ?? now.meta.statisticsExamined;
  const statsOld = se?.oldPage ?? cfg.statisticsExamined.oldPage.total;
  const calDatasets = record?.nullSizeMeta?.datasets ?? null;
  const gatedTests = record?.nullSize.length ?? 0;
  // What the noise check has done so far, by scope: a signal layer set aside, an asset capped at Watch.
  const withRate = (name: string, rate: number | null) => (rate != null ? `${name} (${fmtCalibrationRate(rate)})` : name);
  const noiseSoFar = [
    ...(oversize.rungs.length
      ? [`${joinAnd(oversize.rungs.map((r) => withRate(RUNG_LABEL[r.rung], r.rate)))} ${oversize.rungs.length === 1 ? "is" : "are"} set aside`]
      : []),
    ...(oversize.targets.length
      ? [`${joinAnd(oversize.targets.map((t) => withRate(TARGET_SHORT[t.target], t.rate)))} ${oversize.targets.length === 1 ? "is" : "are"} capped at Watch`]
      : []),
  ];

  // ------------------------------------------------------------ the direct answer
  const answerHead = `${accuracyAnswer(logFailed ? null : logged)}.`;
  const sharpeSentence = `v1 runs no portfolio, so it has no Sharpe ratio. v2's first ones come from its held-out test: ${joinAnd(V2_CONFIRMED.map((e) => `${num(e.heldOut.netSharpe, 2)} for ${lower(e)}`))}, after trading costs. v2 forecasts other assets than v1, so the two cannot be compared yet.`;
  const brierSentence =
    record && record.macro.length
      ? `v${record.meta.version}'s only Brier scores are for the ${joinAnd(record.macro.map((m) => MACRO_SHORT[m.id]))} odds${sharesNonReturnTests(v1) ? ", a test that is the same in every v1 version" : ""}: in the ${macroYears ? `${macroYears} ` : ""}backtest ${brierResult(record.macro)}.`
      : null;
  let answer: (string | null)[];
  if (!record) {
    answer = [
      recordFailed
        ? "The record file failed its checks for this build, so which versions have run on real returns, and what they scored, is hidden."
        : "The record is not available in this build, so which versions have run on real returns, and what they scored, cannot be shown.",
      sharpeSentence,
    ];
  } else if (!ran.length) {
    answer = ["No v1 version has been run on real returns in this build, so there is no accuracy to compare yet.", sharpeSentence, brierSentence];
  } else if (ran.length > 1) {
    answer = [
      `${vNames(ran)} have run on real returns, but the record keeps only the current version's backtest and the live statistics pool every logged month, whichever version made it, so there is no like-for-like comparison yet.`,
      sharpeSentence,
      brierSentence,
    ];
  } else if (logFailed) {
    answer = [`Only one v1 version, v${ran[0].version}, has been run on real returns, and its live log could not be read for this build.`, sharpeSentence, brierSentence];
  } else if (!logged) {
    answer = [
      `Only one v1 version, v${ran[0].version}, has been run on real returns, and its live record has no month yet: the first, the ${fmtMonth(LIVE_START)} decision, is logged in early ${firstWritten}.`,
      sharpeSentence,
      brierSentence,
      "With one scored version, there is no trend to read.",
    ];
  } else {
    answer = [
      `Only one v1 version, v${ran[0].version}, has been run on real returns. Its live record has ${logged} ${logged === 1 ? "month" : "months"} since ${fmtMonth(firstLogged ?? LIVE_START)}${scored != null ? `, ${scored} of them scored against the next month's returns` : ""}, and fills in below each month.`,
      sharpeSentence,
      brierSentence,
      "A trend across versions needs a second version scored on the same yardstick.",
    ];
  }
  const answerBody = answer.filter(Boolean).join(" ");

  // ------------------------------------------------------------ accuracy by version
  const noPortfolio = <Reason>Not measured: v1 runs no portfolio</Reason>;
  const otherLines: ReactNode[] = record
    ? [
        ...passingRungs.map((l) => (
          <span key={`pass-${l.rung}`}>
            <span className="text-fg">
              {cap(RUNG_LABEL[l.rung])}: {l.rung === 1 ? "IC" : "added IC"} {num(l.icU, 3)}
            </span>
            , passes its bar
          </span>
        )),
        ...(failingRungs.length ? [`${cap(joinAnd(failingRungs.map((l) => RUNG_LABEL[l.rung])))}: ${failingRungs.length === 1 ? "does" : "do"} not pass`] : []),
        ...(blockedRungs.length ? [`${cap(joinAnd(blockedRungs.map((l) => RUNG_LABEL[l.rung])))}: set aside, ${blockedRungs.length === 1 ? "fires" : "fire"} too often on noise`] : []),
        ...(oversize.targets.length
          ? [`${joinAnd(oversize.targets.map((t) => TARGET_SHORT[t.target]))}: capped at Watch, ${oversize.targets.length === 1 ? "fires" : "fire"} too often on noise`]
          : []),
        `${now.calls.length ? `${now.calls.length} asset ${now.calls.length === 1 ? "call" : "calls"} cleared ${now.calls.length === 1 ? "its bar" : "their bars"}` : "No asset call cleared its bar"}${now.watch.length ? `; ${now.watch.length} on Watch, not calls` : ""}`,
        `Markets vs data: ${badges} of ${now.pricing.length} readouts ${badges === 1 ? "passes its" : "pass their"} test`,
        ...(passingRungs.length
          ? [
              <Yard key="yard">
                IC: correlation with next month&apos;s returns{pooled != null ? `, pooled over ${pooled} assets` : ""}
                {backtestYears ? `; ${backtestYears} backtest` : "; backtest"}
              </Yard>,
            ]
          : []),
      ]
    : [<Reason key="missing">{recordMissing}</Reason>];

  const currentLive = (v: V1Version): ReactNode => {
    if (logFailed) return <Reason>Hidden: the live log failed its checks</Reason>;
    if (v.status === "unrun") return <Reason>None: not run on real returns</Reason>;
    const n = ownEntries.length;
    if (!n) return <span className="text-fg">None yet</span>;
    return (
      <Lines
        items={[
          <span key="n" className="text-fg">
            {n} {n === 1 ? "month" : "months"} since {fmtMonth(ownEntries[0].decisionMonth)}
          </span>,
          <Yard key="y">
            {scored == null ? "" : n < logged ? `live statistics count all ${logged} logged months, ${scored} scored; ` : `${scored} scored; `}
            <a href="#live-log" className={linkClass}>
              see below
            </a>
          </Yard>,
        ]}
      />
    );
  };

  const v1Row = (v: V1Version): ScoreRow => {
    const when = `${v.date ? dayText(v.date) : "Undated"}${isCurrent(v) ? " · current" : ""}`;
    const version = <VersionCell name={`v${v.version}`} when={when} tag={STATUS_TAG[v.status]} />;
    if (v.status === "retired")
      return {
        key: v.version,
        version,
        brier: <Reason>Replaced: the record keeps only the current version&apos;s backtest</Reason>,
        sharpe: noPortfolio,
        other: <Reason>Replaced: the record keeps only the current version&apos;s backtest</Reason>,
        live: <Reason>Its months are in the live log below</Reason>,
      };
    return {
      key: v.version,
      version,
      brier: record ? (
        <Lines
          items={[
            ...record.macro.map((m) => (
              <span key={m.id}>
                <span className="text-fg">{MACRO_NOUN[m.id]}:</span> {brierWords(m.dBrier)}
              </span>
            )),
            <Yard key="yard">Brier score{macroYears ? `, ${macroYears} backtest` : `, backtest from ${cfg.evaluation.windows.macro.start.slice(0, 4)}`}</Yard>,
          ]}
        />
      ) : (
        <Reason>{recordMissing}</Reason>
      ),
      sharpe: noPortfolio,
      other: <Lines items={otherLines} />,
      live: currentLive(v),
    };
  };

  // The versions replaced before any run on real returns share one row (the timeline below lists them one by one).
  const current = v1.find(isCurrent) ?? null;
  const blindShares = record != null && current != null && sharesNonReturnTests([...blind, current]);
  const blindRow: ScoreRow | null = blind.length
    ? {
        key: "blind",
        version: <VersionCell name={vNames(blind)} when={dateSpan(blind)} tag={STATUS_TAG.blind} />,
        brier: blindShares ? (
          <Reason>
            Same recession and inflation test as v{current?.version} (it uses no returns and was not changed); only v{current?.version}&apos;s
            result is recorded
          </Reason>
        ) : (
          <Reason>Not recorded: the record keeps only the current version&apos;s results</Reason>
        ),
        sharpe: noPortfolio,
        other: <Reason>Asset tests: never run on real returns{blindShares ? `. Markets vs data: same test as v${current?.version}` : ""}</Reason>,
        live: <Reason>None: never live</Reason>,
      }
    : null;

  const scoreRows: ScoreRow[] = [
    {
      key: "v2",
      version: <VersionCell name="v2" when={`Tested ${V2_TESTED}`} tag={{ text: V2_TAG, kind: "status" }} />,
      brier: (
        <Lines
          items={[
            ...V2_CONFIRMED.map((e) => (
              <span key={e.entry}>
                <span className="text-fg">{V2_NAME[e.entry]}</span>: {num(e.heldOut.bss * 100, 2)}% {e.heldOut.bss > 0 ? "better" : "worse"} than the base rate
              </span>
            )),
            <Yard key="yard">On held-out assets</Yard>,
          ]}
        />
      ),
      sharpe: (
        <Lines
          items={[
            ...V2_CONFIRMED.map((e) => (
              <span key={e.entry}>
                <span className="text-fg">{V2_NAME[e.entry]}</span>: {num(e.heldOut.netSharpe, 2)}
              </span>
            )),
            <Yard key="yard">After trading costs, on held-out assets</Yard>,
          ]}
        />
      ),
      other: (
        <Lines
          items={[
            `${cap(joinAnd(V2_REST.map(lower)))}: not confirmed`,
            <a key="more" href="#v2" className={linkClass}>
              All {SIGNALS_V2.entries.length} signals
            </a>,
          ]}
        />
      ),
      live: V2_LIVE?.record.liveMonths ? (
        <Lines
          items={[
            <span key="n" className="text-fg">
              {V2_LIVE.record.liveMonths} {V2_LIVE.record.liveMonths === 1 ? "month" : "months"}
            </span>,
            <Yard key="y">commodity reversal; {V2_LIVE.record.scoredMonths} scored</Yard>,
          ]}
        />
      ) : (
        <Reason>None yet: commodity reversal&apos;s first forecast is due {fmtMonth(firstIssue(3))}</Reason>
      ),
    },
    ...v1.filter((v) => v.status !== "blind").map(v1Row),
    ...(blindRow ? [blindRow] : []),
    {
      key: "board",
      version: <VersionCell name="Before v1: signal board" when="Until 21 Dec 2026" tag={{ text: "Retired", kind: "context" }} />,
      brier: <Reason>Not measured: it made no probability forecasts</Reason>,
      sharpe: <Reason>Not measured: it ran no portfolio</Reason>,
      other: (
        <Lines
          items={[
            `Rank correlations with 14 assets' next 3- and 12-month returns since 1990, flagged at |t| ≥ 2.5${old ? ` (taken as a ${fmtPct(old.nominal * 100, 2)} false-alarm rate)` : ""}`,
            old ? (
              <Yard key="old">
                The same bar on the regime flags drafted just before v1 (a Newey-West t) passes {fmtPct(old.placebo * 100)} of the time under v1&apos;s
                placebo
              </Yard>
            ) : (
              <Yard key="old">No correction for searching</Yard>
            ),
          ]}
        />
      ),
      live: <Reason>None: its flags were never logged and scored</Reason>,
    },
  ];

  const scoreCols: Column<ScoreRow>[] = [
    { key: "version", label: "Version", phone: "title", className: "w-[11rem] text-fg", render: (r) => r.version },
    { key: "brier", label: "Brier score", phone: "full", render: (r) => r.brier },
    { key: "sharpe", label: "Sharpe ratio", phone: "full", render: (r) => r.sharpe },
    { key: "other", label: "Other tested accuracy", phone: "full", render: (r) => r.other },
    { key: "live", label: "Live record", phone: "full", render: (r) => r.live },
  ];

  // ------------------------------------------------------------ the live record
  const logCols: Column<RegimeLogEntry>[] = [
    { key: "m", label: "Decision month", phone: "title", className: "text-fg", render: (e) => fmtMonth(e.decisionMonth) },
    {
      key: "version",
      label: "Version",
      render: (e) => (record && e.configSha256 === record.meta.configSha256 ? `v${record.meta.version}` : <span className="font-mono text-[11px]">{e.configSha256.slice(0, 7)}</span>),
    },
    {
      key: "regime",
      label: "Most likely regime",
      render: (e) => {
        const top = [...NAME_IDS].sort((a, b) => e.names[b] - e.names[a])[0] as NameId;
        // Worded like the regime everywhere else this month (schema regime.display).
        return `${NAME_LABEL[top]} ${fmtRegimeP(e.names[top], now.regime.display)}`;
      },
    },
    {
      key: "calls",
      label: "Calls",
      phone: "full",
      render: (e) =>
        e.calls.length ? e.calls.map((c) => `${TARGET_SHORT[c.target]} ${c.dir > 0 ? "over" : "under"} (${GRADE_WORD[c.grade]}, ${fmtPp(c.tiltPp12)})`).join("; ") : "none",
    },
    { key: "watch", label: "Watch", render: (e) => (e.watch.length ? e.watch.map((t) => TARGET_SHORT[t]).join(", ") : "none") },
    { key: "macro", label: "Recession · inflation odds", align: "right", render: (e) => `${fmtProb(e.rec)} · ${fmtProb(e.inf)}` },
    { key: "rungs", label: "Rungs", render: (e) => (e.operativeRungs.length ? e.operativeRungs.join(", ") : "none") },
    { key: "logged", label: "Logged", render: (e) => <span className="whitespace-nowrap">{fmtRunTime(e.loggedAt)}</span> },
  ];

  const liveCols: Column<LiveTarget>[] = [
    {
      key: "asset",
      label: "Asset",
      phone: "title",
      className: "text-fg",
      render: (t) => (
        <Link href={assetHref(t.id)} className="font-medium !text-fg hover:!text-fg-soft">
          {TARGET_SHORT[t.id]}
        </Link>
      ),
    },
    { key: "months", label: "Live months", align: "right", render: (t) => String(t.live.months) },
    { key: "ic", label: "Live IC", align: "right", render: (t) => (t.live.icU == null ? "—" : num(t.live.icU, 3)) },
    { key: "calls", label: "Calls scored", align: "right", render: (t) => String(t.live.callOutcomes.length) },
    {
      key: "right",
      label: "Calls right",
      align: "right",
      render: (t) => (t.live.callOutcomes.length ? `${t.live.callOutcomes.filter((o) => o.hit).length} of ${t.live.callOutcomes.length}` : "—"),
    },
  ];

  return (
    <div>
      <SignalsHeader
        title="Method & record"
        lede={
          <>
            Is it getting more accurate? <span className="font-semibold text-fg">{answerHead}</span>
          </>
        }
        asOf={asOfItems(now)}
      />
      <PageIntro
        shows={shows}
        feeds={feeds}
        sections={[
          { id: "progress", label: "Is it more accurate?" },
          { id: "scorecard", label: "Accuracy by version" },
          { id: "versions", label: "What changed" },
          { id: "v2", label: "The v2 test" },
          { id: "live-log", label: "v1's live record" },
          { id: "rules", label: "How a version proves itself" },
        ]}
      />

      <Block id="progress" title="Is it getting more accurate?" className="mt-6">
        <p className="max-w-[48rem] text-[14px] leading-relaxed text-fg-soft">{answerBody}</p>
        {src?.kind === "fixture" ? (
          <p className="mt-2 text-[12px] text-muted">This build reads the synthetic fixture &ldquo;{src.scenario}&rdquo;: its numbers are made up for development.</p>
        ) : null}
        <KeyFacts
          className="mt-4 border-t border-rule pt-4"
          items={[
            {
              label: "v1 versions run on real returns",
              value: record ? `${ran.length} of ${v1.length}` : "—",
              note: !record
                ? recordMissing.toLowerCase()
                : ran.length
                  ? `${vNames(ran)}${blind.length ? `; ${vNames(blind)} ${blind.length === 1 ? "was" : "were"} replaced before ${ran.length === 1 ? "it" : "the first"} ran` : ""}`
                  : "none unblinded in this build",
            },
            {
              label: "Live months scored",
              value: logFailed ? "—" : !logged ? "0" : scored == null ? "—" : String(scored),
              note: logFailed
                ? "hidden: the live log failed its checks"
                : !logged
                  ? "none logged yet"
                  : scored == null
                    ? `${logged} logged since ${fmtMonth(firstLogged ?? LIVE_START)}; ${recordMissing.toLowerCase()}`
                    : `${logged} logged since ${fmtMonth(firstLogged ?? LIVE_START)}; a month is scored once the next month's returns are in`,
            },
            {
              label: "Asset calls made",
              value: String(logged ? liveCalls : now.calls.length),
              note: logged
                ? `in ${logged} live ${logged === 1 ? "month" : "months"}; Watch items are not calls`
                : `in decision month ${fmtMonth(now.meta.decisionMonth)}${now.watch.length ? `; ${now.watch.length} on Watch, which are not calls` : ""}`,
            },
            {
              label: "Statistics examined",
              value: fmtCount(statsTotal),
              note: `${fmtCount(statsOld)} of them from the pages before v1`,
            },
          ]}
        />
        <div className="mt-4 space-y-3 border-t border-rule pt-4 text-[13px] leading-relaxed text-fg-soft [&>p]:max-w-[48rem]">
          <p>
            <span className="font-medium text-fg">{ran.length > 1 ? "Why versions are hard to compare. " : "Why there is no trend yet. "}</span>
            {unblinded
              ? `Every v1 change up to the first run on real returns was fixed before any result on them, so none could be kept for scoring well${blind.length ? `; ${vNames(blind)} ${blind.length === 1 ? "was" : "were"} replaced before that run` : ""}. `
              : ""}
            {ran.length
              ? `v${ran[0].version}'s backtests reuse history the design had already seen${scored ? `, and the live record has ${scored} scored ${scored === 1 ? "month" : "months"} so far (below)` : ""}. `
              : ""}
            The board before v1 measured neither a Brier score nor a Sharpe ratio, and v2&apos;s held-out test is on other assets than v1&apos;s.
          </p>
          <p>
            <span className="font-medium text-fg">What has improved: how honestly signals are tested. </span>
            {old ? (
              <>
                Before v1, |t| ≥ 2.5 was taken to mean a {fmtPct(old.nominal * 100, 2)} false-alarm rate; under v1&apos;s placebo, the regime-flag form of
                that rule (a Newey-West t, drafted just before v1) passes {fmtPct(old.placebo * 100)} of the time.{" "}
              </>
            ) : (
              <>Before v1, a relationship was flagged at |t| ≥ 2.5 with no correction for searching. </>
            )}
            v1{" "}
            <Link href={SIGNALS_ANCHORS.methodCalibration} className={linkClass}>
              {gatedTests && calDatasets != null
                ? `checks each of its ${gatedTests} gated tests on ${fmtCount(calDatasets)} synthetic datasets with nothing to find`
                : "checks every gated test on synthetic data with nothing to find"}
            </Link>
            : a signal layer whose test passes more than {CALIBRATION_LIMIT_TEXT} of the time on that noise is set aside, and an asset whose test
            does is capped at Watch.{" "}
            {noiseSoFar.length ? `So far ${joinAnd(noiseSoFar)}. ` : record?.nullSizeMeta?.accepted ? "So far every test is within that limit. " : ""}
            Every backtest p value used in a gate is also multiplied by {KSPEC} for the design search.
          </p>
          <p>
            <span className="font-medium text-fg">What comes next. </span>
            {logFailed ? "The live log could not be read for this build. " : ""}
            This page fills in as live months arrive, for v1 and for v2&apos;s commodity reversal, whose first forecast is due {fmtMonth(firstIssue(3))}.
          </p>
        </div>
      </Block>

      <Block
        id="scorecard"
        title="Accuracy by version"
        meta="Newest first"
        caption={
          <>
            <p>
              Brier score: the average squared error of a probability forecast, lower is better. v1 scores only its recession and inflation odds this
              way, as the difference from a benchmark (the yield curve plus the Sahm rule; inflation&apos;s level and momentum). Sharpe ratio: a
              portfolio&apos;s return per unit of risk. IC: the correlation between a forecast and the return that followed.
            </p>
            <p>
              v1&apos;s backtests reuse history the design had already seen, so only its live months are a clean test. v2&apos;s scores are from assets it had not
              seen. Versions can be compared only on the same yardstick.
            </p>
          </>
        }
      >
        <ResponsiveTable columns={scoreCols} rows={scoreRows} rowKey={(r) => r.key} caption="Accuracy by version, newest first" breakpoint="lg" />
      </Block>

      <Block
        id="versions"
        title="What changed in each version"
        meta="Newest first"
        caption={
          <p>
            {unblinded && firstRun
              ? `First run on real returns (unblinded): ${fmtDayYear(unblinded)}, New York time, with v${firstRun.version}.`
              : record
                ? `Not unblinded yet: ${record.meta.unblindedAt}.`
                : `${recordMissing}.`}
          </p>
        }
      >
        <ol className="space-y-5 border-l border-rule pl-4 sm:pl-5">
          <li className="relative">
            <span aria-hidden className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full border border-rule-strong bg-surface sm:-left-[1.55rem]" />
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-[14px] font-semibold text-fg">v2</h3>
              <span className="text-[12px] tabular-nums text-muted">Tested {V2_TESTED}</span>
              <Tag kind="status">{V2_TAG}</Tag>
            </div>
            <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
              Each signal becomes a probability, scored by Brier score against the base rate and by the Sharpe ratio of a portfolio after trading
              costs, across a wider set of assets (equities, bonds, currencies, commodities and long-short factor portfolios), with every trial
              recorded, kept or not. {SIGNALS_V2.trials} trials led to {numberWord(SIGNALS_V2.entries.length)} signals, frozen and tested once on assets and years kept
              aside: {joinAnd(V2_CONFIRMED.map(lower))} held up.
            </p>
          </li>
          {v1.map((v, i) => {
            const tag = STATUS_TAG[v.status];
            const kSpecs = [...new Set(v.entries.map((e) => e.kSpec))];
            // The search penalty is named only where it changed from the version before.
            const older = v1[i + 1]?.entries ?? [];
            const kChanged = kSpecs.length === 1 && older.length > 0 && older[older.length - 1].kSpec !== kSpecs[0];
            const summary = VERSION_NOTES[v.version]?.summary ?? (v.entries[0] ? firstSentence(v.entries[0].change) : "No variant-log entry in this build.");
            const n = v.entries.length;
            return (
              <li key={v.version} className="relative">
                <span
                  aria-hidden
                  className={`absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full border sm:-left-[1.55rem] ${v.status === "live" ? "border-fg bg-fg" : "border-rule-strong bg-surface"}`}
                />
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="text-[14px] font-semibold text-fg">v{v.version}</h3>
                  {v.date ? <span className="text-[12px] tabular-nums text-muted">{dayText(v.date)}</span> : null}
                  <Tag kind={tag.kind}>{tag.text}</Tag>
                </div>
                <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">{summary}</p>
                {n ? (
                  <HowToRead
                    label={`Show ${n === 1 ? "the change" : `the ${n} changes`} in v${v.version}${kChanged ? ` · search penalty ×${kSpecs[0]}` : ""}`}
                    className="mt-1"
                    summaryClassName="py-1 text-[12px] text-fg-soft hover:text-fg"
                  >
                    <ol className="list-decimal space-y-1.5 pl-5 text-[12px] [overflow-wrap:anywhere]">
                      {v.entries.map((e, j) => (
                        // Entries can share a version and a date, so the index keeps keys unique.
                        <li key={`${j}-${e.date}`}>
                          {tidy(e.change)}
                          {kSpecs.length > 1 ? <span className="text-muted"> (search penalty ×{e.kSpec})</span> : null}
                        </li>
                      ))}
                    </ol>
                  </HowToRead>
                ) : null}
              </li>
            );
          })}
          <li className="relative">
            <span aria-hidden className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full border border-rule-strong bg-surface sm:-left-[1.55rem]" />
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-[14px] font-semibold text-fg">Before v1: signal board</h3>
              <span className="text-[12px] text-muted">Until 21 Dec 2026</span>
              <Tag kind="context">Retired</Tag>
            </div>
            <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
              Macro indexes, their recent changes and market-versus-macro gaps, with a track record of how each lined up with 14 assets&apos; next 3-
              and 12-month returns since 1990, flagged at |t| ≥ 2.5 with both halves of the sample agreeing and no correction for searching. A draft
              Signals page made during the rebuild added regime flags ({fmtCount(cfg.statisticsExamined.oldPage.regime)} tests, a Newey-West |t| ≥
              2.5); v1 replaced it in the same rebuild.
            </p>
          </li>
        </ol>
      </Block>

      <Block
        id="v2"
        title="The v2 test"
        meta={`Run once, ${V2_TESTED}`}
        caption={
          <>
            <p>
              Each number is from the held-out test, on assets or years kept aside while the signals were chosen. Brier skill: how much smaller the squared
              error of a signal&apos;s probabilities is than that of always giving the base rate. Sharpe ratio: after trading costs. p: how often a signal with nothing to find would score as well, doubled for the
              three signals let in after their first results were seen; it has to be below the bar beside it (Holm&apos;s correction for testing{" "}
              {numberWord(SIGNALS_V2.entries.length)} at once).
            </p>
            <p>
              Data: OECD interest rates via FRED, World Bank commodity prices, Open Source Asset Pricing and the Kenneth R. French Data Library. This
              product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.
            </p>
          </>
        }
      >
        <ResponsiveTable columns={V2_COLS} rows={SIGNALS_V2.entries} rowKey={(e) => String(e.entry)} caption="v2 signals and their held-out test" breakpoint="lg" />
        <ul className="mt-4 list-disc space-y-1.5 border-t border-rule pl-5 pt-4 text-[13px] leading-relaxed text-fg-soft">
          {SIGNALS_V2.entries.flatMap((e) =>
            e.sincePublication
              ? [
                  <li key={e.entry}>
                    <span className="font-medium text-fg">{V2_NAME[e.entry]} has shown no skill since its portfolios were published.</span> Counted only
                    from the year each paper came out, its Brier skill is {skillText(e.sincePublication.bss)} and its Sharpe ratio{" "}
                    {num(e.sincePublication.netSharpe, 2)}. Its data also end in December 2025, so it makes no live forecast.
                  </li>,
                ]
              : [],
          )}
          <li>
            <span className="font-medium text-fg">Commodity reversal is the one signal shown as a tilt.</span> It becomes a call only after {CALL_MONTHS}{" "}
            live months with its Brier skill and Sharpe ratio both above zero, and is withdrawn if both are at or below zero by then.
          </li>
          <li>
            <span className="font-medium text-fg">Bond carry scored highest and still missed its bar.</span> It is logged live from{" "}
            {fmtMonth(firstIssue(2))} but can never become a call in v2.
          </li>
          <li>
            <span className="font-medium text-fg">Some rules came after exploration.</span> The rule for calls and withdrawal, the forecasts of live
            results, the four-signal portfolio and which held-out assets three of the signals were tested on were fixed once the exploration results
            were known, but before this test. The protocol labels them &ldquo;post hoc (A33)&rdquo;.
          </li>
          <li>
            <span className="font-medium text-fg">Expect less live.</span> All four together had a Sharpe ratio of{" "}
            {num(SIGNALS_V2.combined.heldOutNetSharpe, 2)} in the test. The forecast written down before it, for live months, is{" "}
            {num(SIGNALS_V2.combined.predictedLiveNetSharpe[0], 1)} to {num(SIGNALS_V2.combined.predictedLiveNetSharpe[1], 1)}.
          </li>
        </ul>
      </Block>

      <Block
        id="live-log"
        title="v1's live record"
        meta={log ? `${log.entries.length} ${log.entries.length === 1 ? "month" : "months"}` : logFailed ? "Not readable" : "0 months"}
        caption={
          <p>
            Written once per official decision month from {fmtMonth(LIVE_START)}, early in the following month, and never changed. The log holds
            every score, call, Watch item and regime probability; live statistics on the other pages are computed only from these entries. An
            asset&apos;s live IC counts the months whose next month&apos;s returns are in; a call is scored 12 months after it is made.
          </p>
        }
      >
        {log && log.entries.length ? (
          <ResponsiveTable columns={logCols} rows={[...log.entries].reverse()} rowKey={(e) => e.decisionMonth} caption="Live log" breakpoint="lg" dense />
        ) : logFailed ? (
          <p className="text-[13px] text-fg-soft">Hidden: the live log file (regime-log.json) failed its checks for this build.</p>
        ) : (
          <p className="text-[13px] text-fg-soft">
            No live month logged yet. The first entry is the {fmtMonth(LIVE_START)} decision, written in early {firstWritten}.
          </p>
        )}
        {record && anyLiveTarget ? (
          <>
            <h3 className="mb-2 mt-5 text-[12px] font-semibold text-fg">Each asset&apos;s live statistics</h3>
            <ResponsiveTable columns={liveCols} rows={record.targets} rowKey={(t) => t.id} caption="Live statistics per asset" />
          </>
        ) : null}
      </Block>

      <Block id="rules" title="How a new version has to prove itself">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-soft">
          <li>
            <span className="font-medium text-fg">Every change is logged</span> in the variant log under a version number. A bug fix or a new data
            source keeps the backtest grades but raises the search penalty by one, from ×{KSPEC} to ×{KSPEC + 1}; any other change is a new version.
          </li>
          <li>
            <span className="font-medium text-fg">A loosening cannot earn a call from the backtest.</span> Any loosening of a gate, threshold or test
            family is {cfg.specSearch.versionRules.loosening}.
          </li>
          <li>
            <span className="font-medium text-fg">Every statistic counts.</span> The count of statistics examined only grows ({fmtCount(statsTotal)} so
            far, {fmtCount(statsOld)} of them from the pages before v1: {fmtCount(cfg.statisticsExamined.oldPage.regime)} regime-flag and{" "}
            {fmtCount(cfg.statisticsExamined.oldPage.singleReading)} single-reading tests), and every backtest p value used in a gate is multiplied by{" "}
            {KSPEC} for the design search before any correction for testing several things at once.
          </li>
          <li>
            <span className="font-medium text-fg">A v2 signal has to pass a held-out test first.</span> Part of its data is set aside for one test, run
            once and published whatever it shows. A signal that passes is a tilt, and only live months can make it a call.
          </li>
        </ul>
        <p className="mt-4 border-t border-rule pt-3 text-[13px]">
          <Link href={SIGNALS_ROUTES.methodTechnical} className="font-medium !text-fg-soft hover:!text-fg">
            The technical method: configuration, test families and bars, placebo, null-size check, power, data depth, splices, licensing, cross-file
            checks and known limits <span aria-hidden>→</span>
          </Link>
        </p>
      </Block>

      <ClickInFoot current="method" />
    </div>
  );
}
