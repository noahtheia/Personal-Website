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
  tidy,
} from "@/lib/regime/labels";
import type { RegimeLogEntry, RegimeRecord } from "@/lib/regime/schema";
import type { MacroOutcomeId, NameId } from "@/lib/regime/types";
import { asOfItems, calibrationOversize, getLog, getNow, getRecord, mainDraws, regimeFileState, regimeProblems, regimeSource, variantVersions, verdictFacts } from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Method & record · Signals · Macro · Analytics",
  description:
    "Is the Signals system getting more accurate? Each version's tested accuracy (Brier score, Sharpe ratio and the other tests) and live record, what changed in each version, and how a new version has to prove itself.",
};

// ---------------------------------------------------------------- config read for display

type Cfg = {
  liveLogStart: string;
  specSearch: { kSpec: number; versionRules: { loosening: string } };
  statisticsExamined: { oldPage: { total: number } };
  evaluation: { windows: { macro: { start: string } }; grades: { strong: { earliestDecisionMonth: string; liveMonthsMin: number } } };
};
const cfg = config as unknown as Cfg;
const KSPEC = cfg.specSearch.kSpec;
const LIVE_START = cfg.liveLogStart;
const STRONG = cfg.evaluation.grades.strong;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------- versions

/**
 * One sentence for each version the code knows, written from its variant-log
 * entries, and which versions were fixed blind and never run on real returns.
 * A version the code does not know is summarised by its first entry's first
 * sentence; whether it ran is read from the record.
 */
const VERSION_NOTES: Record<string, { summary: string; neverRun?: true }> = {
  "1.0.0": {
    summary:
      "The method, every threshold and the ×5 search penalty were frozen and hashed before the engine was run on real returns, and the fixes that followed (among them placebo draws that keep the month's chosen signals, power and noise checks that test what actually runs, and no revised data leaking into early months) were all made blind.",
    neverRun: true,
  },
  "1.1.0": {
    summary:
      "The main placebo test now shifts time forward only, because on synthetic data the time-reversed shifts made the trend test far too strict, and the check on pure noise moved to the draw density the real tests run at, with a limit on how often the system gate may open by chance.",
    neverRun: true,
  },
  "1.2.0": {
    summary:
      "A test that fires too often on pure noise is now set aside on its own (an oversize signal layer cannot pass, an oversize asset can be on Watch but never a call, and neither can help another test pass) instead of stopping all grading, and the noise check runs once, its result standing for the version.",
  },
};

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
 * record cannot be read; blind: fixed before any run on real returns (marked
 * in VERSION_NOTES, or any older version when nothing was unblinded);
 * retired: an older version otherwise, which ran on real returns until it was
 * replaced.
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

/** "21 Dec 2026", or the stored text when it is not a date. */
const dayText = (d: string) => (DATE_RE.test(d) ? fmtDayYear(d) : d);

// ---------------------------------------------------------------- small pieces

const MACRO_NOUN: Record<MacroOutcomeId, string> = { rec: "Recession odds", inf: "Inflation odds" };

/** A stored dBrier (benchmark minus combined; positive is better) in words: "0.033 worse than its benchmark". */
function brierWords(d: number): string {
  if (d === 0) return "no different from its benchmark";
  return `${num(Math.abs(d), 3)} ${d > 0 ? "better" : "worse"} than its benchmark`;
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

type LiveTarget = RegimeRecord["targets"][number];

const linkClass = "!text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg";

export default function MethodPage() {
  const now = getNow();
  const shows = (
    <>
      Whether the system is getting more accurate from one version to the next: what each version was scored on (Brier score, Sharpe ratio and
      the other tests), its live record, and what changed in each version. How the engine is built and tested in full (configuration, test
      families, placebo, null-size check, power, data depth) is on the{" "}
      <Link href={SIGNALS_ROUTES.methodTechnical} className={linkClass}>
        technical method
      </Link>{" "}
      page.
    </>
  );
  const feeds =
    "Every grade, badge and call on the other pages comes from the current version's frozen rules. Backtests reuse history the design had already seen, so the live record, written once a month and never changed, is the only clean test of whether a version is accurate.";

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
  const recordMissing =
    regimeFileState("record") === "failed" ? "Hidden: the record file failed its checks for this build" : "The record is not available in this build";

  // Versions and their status: what ran on real returns and what was fixed blind.
  const v1 = v1Versions(record, now.meta.version);
  const ran = v1.filter(ranOnReturns);
  const blind = v1.filter((v) => v.status === "blind");
  const unblinded = record && DATE_RE.test(record.meta.unblindedAt) ? record.meta.unblindedAt : null;
  const vNames = (list: V1Version[]) => joinAnd(list.map((v) => `v${v.version}`));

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
  const pooled = verdictFacts(record)?.pooledAssets ?? null;
  const oversize = calibrationOversize(record);
  const blockedRungs = record ? record.ladder.filter((l) => !l.pass && (l.oversize || oversize.rungs.some((r) => r.rung === l.rung))) : [];
  const passingRungs = record ? record.ladder.filter((l) => l.pass) : [];
  const failingRungs = record ? record.ladder.filter((l) => !l.pass && !blockedRungs.includes(l)) : [];
  const badges = now.pricing.filter((p) => p.badge).length;
  const old = record?.oldRuleCalibration ?? null;
  const oldTimes = old ? old.placebo / old.nominal : null;
  const se = record?.statisticsExamined ?? null;
  const statsTotal = se?.total ?? now.meta.statisticsExamined;
  const statsOld = se?.oldPage ?? cfg.statisticsExamined.oldPage.total;
  const calDatasets = record?.nullSizeMeta?.datasets ?? null;
  const gatedTests = record?.nullSize.length ?? 0;
  const oversizeWords = [
    ...oversize.rungs.map((r) => `${RUNG_LABEL[r.rung]}${r.rate != null ? `, at ${fmtCalibrationRate(r.rate)}` : ""}`),
    ...oversize.targets.map((t) => `${TARGET_SHORT[t.target]}, at ${fmtCalibrationRate(t.rate)}`),
  ];

  // ------------------------------------------------------------ the direct answer
  let answerHead = "Too early to tell.";
  let answerBody: ReactNode;
  if (ran.length > 1) {
    answerHead = `${ran.length} versions have been run on real returns.`;
    answerBody =
      "Their records are below. Compare them only where both were scored on the same yardstick, and on live months: the backtests reuse history the design had already seen.";
  } else if (!ran.length) {
    answerBody = "No version has been run on real returns in this build, so there is no accuracy to compare yet.";
  } else if (logFailed) {
    answerBody = `Only one version, v${ran[0].version}, has been run on real returns, and its live log could not be read for this build.`;
  } else if (!logged) {
    answerBody = `Only one version, v${ran[0].version}, has been run on real returns, and its live record has no month yet: the first, the ${fmtMonth(LIVE_START)} decision, is logged in early ${firstWritten}. No two versions share a Brier score or Sharpe ratio measured the same way, so there is no trend to read.`;
  } else {
    answerHead = `Too early to tell: ${logged} live ${logged === 1 ? "month" : "months"} so far.`;
    answerBody = `Only one version, v${ran[0].version}, has been run on real returns. Its live record has ${logged} ${logged === 1 ? "month" : "months"} since ${fmtMonth(firstLogged ?? LIVE_START)}${scored != null ? `, ${scored} of them scored against the next month's returns` : ""}, and fills in below each month. A trend across versions needs a second version scored on the same yardstick.`;
  }

  // ------------------------------------------------------------ accuracy by version
  const never = <Reason>Never run on real returns</Reason>;
  const afterTest = <Reason>After its held-out test</Reason>;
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
        ...(blockedRungs.length ? [`${cap(joinAnd(blockedRungs.map((l) => RUNG_LABEL[l.rung])))}: blocked, ${blockedRungs.length === 1 ? "fires" : "fire"} too often on noise`] : []),
        ...(oversize.targets.length
          ? [`${joinAnd(oversize.targets.map((t) => TARGET_SHORT[t.target]))}: capped at Watch, ${oversize.targets.length === 1 ? "fires" : "fire"} too often on noise`]
          : []),
        `${now.calls.length ? `${now.calls.length} asset ${now.calls.length === 1 ? "call" : "calls"} cleared ${now.calls.length === 1 ? "its bar" : "their bars"}` : "No asset call cleared its bar"}${now.watch.length ? `; ${now.watch.length} on Watch, not calls` : ""}`,
        `Markets vs data: ${badges} of ${now.pricing.length} readouts ${badges === 1 ? "passes its" : "pass their"} test`,
        <Yard key="yard">
          IC: correlation with next month&apos;s returns{pooled != null ? `, pooled over ${pooled} assets` : ""}
          {backtestYears ? `; ${backtestYears} backtest` : "; backtest"}
        </Yard>,
      ]
    : [<Reason key="missing">{recordMissing}</Reason>];

  const currentLive = (v: V1Version): ReactNode => {
    if (logFailed) return <Reason>Hidden: the live log failed its checks</Reason>;
    if (v.status === "unrun") return <Reason>None: not run on real returns</Reason>;
    const n = ownEntries.length;
    if (!n)
      return (
        <Lines
          items={[
            <span key="n" className="text-fg">
              None yet
            </span>,
            <Yard key="y">
              first: the {fmtMonth(LIVE_START)} decision, logged early {firstWritten}
            </Yard>,
          ]}
        />
      );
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
    const isCurrent = v.status === "live" || v.status === "unrun" || v.status === "current";
    const when = `${v.date ? dayText(v.date) : "Undated"}${isCurrent ? " · current" : ""}`;
    const version = <VersionCell name={`v${v.version}`} when={when} tag={STATUS_TAG[v.status]} />;
    if (v.status === "blind") return { key: v.version, version, brier: never, sharpe: never, other: never, live: <Reason>None: never live</Reason> };
    if (v.status === "retired")
      return {
        key: v.version,
        version,
        brier: <Reason>Replaced: the record keeps only the current version&apos;s backtest</Reason>,
        sharpe: <Reason>Not measured: v1 runs no portfolio</Reason>,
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
            <Yard key="yard">Brier score{macroWindow ? `, ${fmtYears(macroWindow[0], macroWindow[1])} backtest` : `, backtest from ${cfg.evaluation.windows.macro.start.slice(0, 4)}`}</Yard>,
          ]}
        />
      ) : (
        <Reason>{recordMissing}</Reason>
      ),
      sharpe: <Reason>Not measured: v1 runs no portfolio</Reason>,
      other: <Lines items={otherLines} />,
      live: currentLive(v),
    };
  };

  const scoreRows: ScoreRow[] = [
    {
      key: "v2",
      version: <VersionCell name="v2" when="Research branch, not merged" tag={{ text: "In research", kind: "context" }} />,
      brier: afterTest,
      sharpe: afterTest,
      other: afterTest,
      live: <Reason>None: not live before its held-out test</Reason>,
    },
    ...v1.map(v1Row),
    {
      key: "board",
      version: <VersionCell name="Before v1: signal board" when="Until 21 Dec 2026" tag={{ text: "Retired", kind: "context" }} />,
      brier: <Reason>Not measured: it made no probability forecasts</Reason>,
      sharpe: <Reason>Not measured: it ran no portfolio</Reason>,
      other: (
        <Lines
          items={[
            "Rank correlations with 14 assets' next 3- and 12-month returns since 1990, flagged at |t| ≥ 2.5",
            old ? (
              <Yard key="old">
                Under v1&apos;s placebo that rule passes {fmtPct(old.placebo * 100)} of the time, not the {fmtPct(old.nominal * 100, 2)} it assumed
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
    { key: "sharpe", label: "Sharpe ratio", render: (r) => r.sharpe },
    { key: "other", label: "Other tested accuracy", phone: "full", render: (r) => r.other },
    { key: "live", label: "Live record", render: (r) => r.live },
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
      <SignalsHeader title="Method & record" asOf={asOfItems(now)} />
      <PageIntro
        shows={shows}
        feeds={feeds}
        sections={[
          { id: "progress", label: "Is it more accurate?" },
          { id: "scorecard", label: "Accuracy by version" },
          { id: "versions", label: "What changed" },
          { id: "live-log", label: "Live record" },
          { id: "rules", label: "How a version proves itself" },
        ]}
      />

      <Block id="progress" title="Is it getting more accurate?" className="mt-6">
        <p className="font-display text-xl font-semibold text-fg">{answerHead}</p>
        <p className="mt-1 max-w-[48rem] text-[14px] leading-relaxed text-fg-soft">{answerBody}</p>
        {src?.kind === "fixture" ? (
          <p className="mt-2 text-[12px] text-muted">This build reads the synthetic fixture &ldquo;{src.scenario}&rdquo;: its numbers are made up for development.</p>
        ) : null}
        <KeyFacts
          className="mt-4 border-t border-rule pt-4"
          items={[
            {
              label: "Versions run on real returns",
              value: `${ran.length} of ${v1.length}`,
              note: ran.length
                ? `${vNames(ran)}${blind.length ? `; ${vNames(blind)} ${blind.length === 1 ? "was" : "were"} fixed blind` : ""}`
                : record
                  ? "none unblinded in this build"
                  : recordMissing.toLowerCase(),
            },
            {
              label: "Live months scored",
              value: logFailed || scored == null ? "—" : String(scored),
              note: logFailed
                ? "hidden: the live log failed its checks"
                : logged
                  ? `${logged} logged since ${fmtMonth(firstLogged ?? LIVE_START)}; a month is scored once the next month's returns are in`
                  : `none logged yet; first: the ${fmtMonth(LIVE_START)} decision, logged early ${firstWritten}`,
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
              note: `the old board's ${fmtCount(statsOld)} included; each backtest p value ×${KSPEC} for the search`,
            },
          ]}
        />
        <div className="mt-4 max-w-[48rem] space-y-3 border-t border-rule pt-4 text-[13px] leading-relaxed text-fg-soft">
          <p>
            <span className="font-medium text-fg">{ran.length > 1 ? "Why versions are hard to compare. " : "Why there is no trend yet. "}</span>
            {blind.length
              ? `${vNames(blind)} ${blind.length === 1 ? "was" : "were"} fixed blind, before any result on real returns, so no change could be kept for scoring well. `
              : ""}
            {ran.length === 1
              ? `Only ${vNames(ran)} has run on real returns, and its numbers are backtests on history the design had already seen. `
              : ran.length
                ? `${vNames(ran)} have run on real returns; their numbers are backtests on history the design had already seen. `
                : ""}
            The board before v1 measured neither a Brier score nor a Sharpe ratio, and v2 has not had its held-out test.
          </p>
          <p>
            <span className="font-medium text-fg">What has improved: how honestly signals are tested. </span>
            {old && oldTimes != null ? (
              <>
                The old board took |t| ≥ 2.5 to mean a {fmtPct(old.nominal * 100, 2)} false-alarm rate; under v1&apos;s placebo that rule passes{" "}
                {fmtPct(old.placebo * 100)} of the time, about {num(oldTimes, oldTimes >= 3 ? 0 : 1)} times as often.{" "}
              </>
            ) : (
              <>The old board flagged a relationship at |t| ≥ 2.5 and made no correction for searching. </>
            )}
            v1{" "}
            <Link href={SIGNALS_ANCHORS.methodCalibration} className={linkClass}>
              {gatedTests && calDatasets != null
                ? `checks each of its ${gatedTests} gated tests on ${fmtCount(calDatasets)} synthetic datasets with nothing to find`
                : "checks every gated test on synthetic data with nothing to find"}
            </Link>
            {oversizeWords.length
              ? `, limits any test that fires too often (${joinAnd(oversizeWords)}, against a ${CALIBRATION_LIMIT_TEXT} limit)`
              : `, limits any test that fires more than ${CALIBRATION_LIMIT_TEXT} of the time`}
            {" "}and charges every backtest p value ×{KSPEC} for the design search.
          </p>
          <p>
            <span className="font-medium text-fg">What comes next. </span>
            {logged
              ? `The live record has ${logged} ${logged === 1 ? "month" : "months"} so far, `
              : `The live record starts with the ${fmtMonth(LIVE_START)} decision, logged in early ${firstWritten}, `}
            and this page fills in as months arrive; a Strong grade needs {STRONG.liveMonthsMin} live months, so none before{" "}
            {fmtMonth(STRONG.earliestDecisionMonth)}. v2, in research on another branch, turns each signal into a probability scored by Brier score
            against the base rate and by the Sharpe ratio of a portfolio after trading costs, across equities, bonds, currencies, commodities and
            long-short factor portfolios, and records every trial, kept or not. Part of its data is held out for one confirmatory test, published
            here whatever it shows; only then can v2 go live.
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
              Each number is as the files store it; nothing here is recomputed. Backtests reuse history the design had already seen, so only live
              months are a clean test, and a version can be compared with another only on the same yardstick.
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
            {unblinded
              ? `First run on real returns (unblinded): ${fmtDayYear(unblinded)}, New York time. The engine version, the calibration it was checked against and the one hand correction (a variant-log date) are recorded in lib/regime/ENGINE.md under "The unblinded run".`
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
              <span className="text-[12px] text-muted">Research branch, not merged</span>
              <Tag kind="context">In research</Tag>
            </div>
            <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
              Not live: each signal becomes a probability, scored by Brier score against the base rate and by the Sharpe ratio of a portfolio after
              trading costs, across a wider set of assets.
            </p>
          </li>
          {v1.map((v) => {
            const tag = STATUS_TAG[v.status];
            const kSpecs = [...new Set(v.entries.map((e) => e.kSpec))];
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
                  <HowToRead label={`${n} ${n === 1 ? "change" : "changes"}${kSpecs.length === 1 ? ` · search penalty ×${kSpecs[0]}` : ""}`} className="mt-1.5">
                    <ol className="list-decimal space-y-1.5 pl-5 text-[12px] [overflow-wrap:anywhere]">
                      {v.entries.map((e, i) => (
                        // Entries can share a version and a date, so the index keeps keys unique.
                        <li key={`${i}-${e.date}`}>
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
              and 12-month returns since 1990, flagged at |t| ≥ 2.5 with both halves of the sample agreeing and no correction for searching.
            </p>
          </li>
        </ol>
      </Block>

      <Block
        id="live-log"
        title="The live record"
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
            No live month logged yet. The first entry is the {fmtMonth(LIVE_START)} decision, written in early January 2027.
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
            <span className="font-medium text-fg">Every change is a new version</span> with its own entry in the variant log. A bug fix or a new
            data source keeps the backtest grades but raises the search penalty by one, from ×{KSPEC} to ×{KSPEC + 1}.
          </li>
          <li>
            <span className="font-medium text-fg">A loosening earns nothing from the backtest.</span> Any loosening of a gate, threshold or test
            family is {cfg.specSearch.versionRules.loosening}.
          </li>
          <li>
            <span className="font-medium text-fg">Every statistic counts.</span> The count of statistics examined only grows ({fmtCount(statsTotal)}{" "}
            so far, the old board&apos;s {fmtCount(statsOld)} included), and every backtest p value is multiplied by {KSPEC} for the design search
            before any correction for testing several things at once.
          </li>
          <li>
            <span className="font-medium text-fg">v2 has to pass a held-out test first.</span> Part of its data is set aside for one confirmatory
            test; the result is published here whatever it shows, and only then can v2 go live.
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
