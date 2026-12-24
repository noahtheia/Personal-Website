import type { Metadata } from "next";
import Link from "next/link";
import { Figure } from "@/components/macro/Figure";
import { MacroLineChart } from "@/components/macro/MacroLineChart";
import { AnalogStrip } from "@/components/macro/regime/AnalogStrip";
import { ChipRow } from "@/components/macro/regime/ChipRow";
import { Block, ClickInFoot, KeyFacts, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { MixCompare } from "@/components/macro/regime/MixCompare";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { RegimeBar } from "@/components/macro/regime/RegimeBar";
import { RegimeRibbon } from "@/components/macro/regime/RegimeRibbon";
import { ReliabilityChart } from "@/components/macro/regime/ReliabilityChart";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { StateMap, type MapPanel } from "@/components/macro/regime/StateMap";
import { StateTable } from "@/components/macro/regime/StateTable";
import { Tag } from "@/components/macro/regime/ui";
import { allPillarViews } from "@/lib/macro-data";
import { PILLARS, SERIES_SLOTS } from "@/lib/macro-pillars";
import { periodLabel } from "@/lib/macro-series";
import config from "@/lib/regime/config-v1.json";
import { COORD_IDS, TARGET_IDS } from "@/lib/regime/ids";
import {
  COORD_LABEL,
  MACRO_BENCHMARK,
  MACRO_LABEL,
  SIGNALS_ROUTES,
  macroContextText,
  NAME_COLOR,
  NAME_LABEL,
  PRICING_CHIP_IDS,
  TARGET_SHORT,
  fmtCount,
  fmtMonth,
  fmtMonthSpan,
  fmtPp,
  fmtProb,
  fmtRegimeP,
  fmtYears,
  inflationDirWord,
  num,
  ordinal,
  nearTieNote,
  releaseText,
  signed,
  tidy,
} from "@/lib/regime/labels";
import type { RegimeView } from "@/lib/regime/schema";
import type { CoordId, MacroOutcomeId, NameId } from "@/lib/regime/types";
import { asOfItems, calibrationOversize, coordTail, getHistory, getNow, getRecord, historyIndex, historyPoints, modalOf, nberBands, regimeProblems } from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Regime · Signals · Macro · Analytics",
  description:
    "The state vector behind the Signals takeaways: 14 coordinates in six blocks, the named-regime history since 1964 in real time, what would flip the name, how well the probabilities are calibrated, the closest past states and the tested recession and inflation odds.",
};

type Cfg = {
  regimes: { measurement: { calibration: { slopeBand: [number, number]; start: string } } };
  evaluation: { windows: { macro: { start: string } } };
  analog: { embargo: number };
  live: { start: string };
};
const cfg = config as unknown as Cfg;
const SLOPE_BAND = cfg.regimes.measurement.calibration.slopeBand;
/** The macro outcomes' test window starts here; earlier benchmark values are walk-forward warm-up fits on too little data (audit PAGES-06, STATS-08). */
const MACRO_FROM = cfg.evaluation.windows.macro.start;
/** The axes the regime names are built from (regimes.displayMode). */
const NAME_AXES = ["g_lvl", "g_mom", "i_lvl"] as const;

/** What each tested outcome means, in plain words. */
const MACRO_PLAIN: Record<MacroOutcomeId, string> = {
  rec: "The event: an NBER-dated US recession begins within the next 12 months.",
  inf: "The event: core CPI inflation, year on year, is higher 12 months from now than in the latest reading.",
};

const AXIS_WORD: Record<string, string> = {
  g_lvl: "Growth level",
  g_mom: "Growth momentum",
  i_lvl: "Inflation level",
  i_mom: "Inflation momentum",
};

/** "2026-11" minus k months. */
function monthsBack(ym: string, k: number): string {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 - k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

type Spell = RegimeView["analogs"]["spells"][number];

export default function RegimePage() {
  const now = getNow();
  const intro = (
    <PageIntro
      shows="The monthly state vector every Signals output is read from: 14 coordinates in six blocks (growth, inflation, policy, market pricing, valuation and stress), the eight named regimes they imply, how those names have moved since 1964, and the past states that look most like today."
      feeds="The regime is description, not a forecast. The names come from the growth and inflation coordinates only; policy, valuation, pricing and stress are shown beside them as chips. The same vector feeds the asset scores, and the closest past states feed a forecast only if the regime-context layer passes its test."
    />
  );
  if (!now) {
    return (
      <div>
        <SignalsHeader title="Regime" asOf={null} />
        {intro}
        <div className="mt-6">
          <NoRegimeData problems={regimeProblems()} />
        </div>
      </div>
    );
  }

  const history = getHistory();
  const record = getRecord();
  const { regime } = now;
  const D = now.meta.decisionMonth;
  const fmt = (p: number) => fmtRegimeP(p, regime.display);
  const operativeContext = now.verdict.operativeRungs.includes(4);
  // Amendment A9: the regime-context rung cannot pass when the accepted calibration found its test oversize.
  const contextBlocked = calibrationOversize(record).rungs.some((r) => r.rung === 4);

  // Sparklines and map trails read straight from the stored history.
  const tails = history ? (Object.fromEntries(COORD_IDS.map((id) => [id, coordTail(history, id, 120)])) as Record<CoordId, (number | null)[]>) : null;
  const end = history ? historyIndex(history, D) : -1;
  const trailIdx = history && end >= 0 ? Array.from({ length: Math.min(24, end + 1) }, (_, k) => end - Math.min(23, end) + k) : [];
  const thenText = (i: number) => {
    if (!history) return "";
    const m = modalOf(history.names, i);
    return `${NAME_LABEL[m.id as NameId]} ${regime.display === "numeric" ? fmt(m.p) : `(${fmt(m.p)})`} at the time (real time)`;
  };
  const cov = regime.measurementCov;
  const PHASE_WASH = {
    expansion: NAME_COLOR.goldilocks,
    slowdown: NAME_COLOR.disinflationary_slowdown,
    contraction: NAME_COLOR.downturn,
    recovery: NAME_COLOR.early_recovery,
  };
  const panels: MapPanel[] = history
    ? [
        {
          key: "growth",
          title: "Growth phase: level × momentum",
          xLabel: "Growth level",
          yLabel: "Growth momentum",
          cov: [cov[0][0], cov[0][1], cov[1][1]],
          quadrants: [
            { x: 1, y: 1, label: "Expansion", wash: PHASE_WASH.expansion },
            { x: 1, y: -1, label: "Slowdown", wash: PHASE_WASH.slowdown },
            { x: -1, y: -1, label: "Contraction", wash: PHASE_WASH.contraction },
            { x: -1, y: 1, label: "Recovery", wash: PHASE_WASH.recovery },
          ],
          trail: trailIdx
            .filter((i) => history.coords.g_lvl[i] != null && history.coords.g_mom[i] != null)
            .map((i) => ({ month: history.months[i], x: history.coords.g_lvl[i]!, y: history.coords.g_mom[i]!, then: thenText(i) })),
        },
        {
          key: "inflation",
          title: "Inflation: level × momentum",
          xLabel: "Inflation level",
          yLabel: "Inflation momentum",
          cov: [cov[2][2], cov[2][3], cov[3][3]],
          quadrants: [
            { x: 1, y: 1, label: "Hot, rising" },
            { x: 1, y: -1, label: "Hot, easing" },
            { x: -1, y: -1, label: "Cool, easing" },
            { x: -1, y: 1, label: "Cool, rising" },
          ],
          trail: trailIdx
            .filter((i) => history.coords.i_lvl[i] != null && history.coords.i_mom[i] != null)
            .map((i) => ({ month: history.months[i], x: history.coords.i_lvl[i]!, y: history.coords.i_mom[i]!, then: thenText(i) })),
        },
      ]
    : [];

  // The maps' span: the trail window, whatever months lack data (audit CONSISTENCY-14, PAGES-21).
  const mapSpan =
    history && trailIdx.length
      ? `${fmtMonth(history.months[trailIdx[0]])} – ${fmtMonth(history.months[trailIdx[trailIdx.length - 1]])} (${trailIdx.length} months; months without data skipped)`
      : "";
  // Months whose name axes are missing but whose names are carried from the month before (audit PAGES-16).
  const carriedNote = (() => {
    if (!history) return null;
    const AX = ["g_lvl", "g_mom", "i_lvl", "i_mom"] as const;
    const gap = (i: number) => AX.some((c) => history.coords[c][i] == null);
    // The most recent run of months since 2000 with a name axis missing.
    let b = -1;
    for (let i = history.months.length - 1; i > 0 && history.months[i] >= "2000-01"; i--) {
      if (gap(i)) {
        b = i;
        break;
      }
    }
    if (b < 0) return null;
    let a = b;
    while (a - 1 > 0 && gap(a - 1)) a--;
    const before = a - 1;
    const ids = Object.keys(history.names) as NameId[];
    const carried = ids.every((id) => {
      const v0 = history.names[id][before];
      return Array.from({ length: b - a + 1 }, (_, k) => history.names[id][a + k]).every((v) => v != null && v0 != null && Math.abs(v - v0) < 1e-9);
    });
    const ma = history.months[a];
    const mb = history.months[b];
    const shutdown = ma >= "2025-10" && mb <= "2025-11" ? ", because the 2025 US government shutdown delayed the payroll and CPI releases" : "";
    return `${a === b ? fmtMonth(ma) : fmtMonthSpan(ma, mb)}: some growth or inflation readings are missing${shutdown}${
      carried ? `, so the memberships are carried from ${fmtMonth(history.months[before])}` : ""
    }.`;
  })();
  // Which axes the display rule reads, and which are outside the band (audit PAGES-12, CONSISTENCY-03, STATS-07).
  const calRows = record?.calibration ?? [];
  const inBand = (slope: number) => slope >= SLOPE_BAND[0] && slope <= SLOPE_BAND[1];
  const outside = calRows.filter((c) => !inBand(c.slope));
  const outsideOther = outside.filter((c) => !(NAME_AXES as readonly string[]).includes(c.axis));
  const band = `${num(SLOPE_BAND[0], 1)}–${num(SLOPE_BAND[1], 1)}`;
  const probabilitiesText =
    regime.display === "numeric"
      ? `the names are shown as numbers: the calibration slopes of the three axes they use (growth level, growth momentum, inflation level) are inside ${band}.${
          outsideOther.length
            ? ` ${outsideOther.map((c) => `${AXIS_WORD[c.axis] ?? c.axis} (${num(c.slope, 2)})`).join(", ")} is outside, so the inflation direction is shown only as a word ("${inflationDirWord(regime.inflationDir.word)}").`
            : ""
        }`
      : `shown as words: at least one of the axes the names use (growth level, growth momentum, inflation level) has a calibration slope outside ${band}${
          outside.length ? ` (${outside.map((c) => `${(AXIS_WORD[c.axis] ?? c.axis).toLowerCase()} ${num(c.slope, 2)}`).join(", ")})` : ""
        }, so numbers would claim more precision than the record supports.`;
  // Nearest spells: one column per target that has an outcome in any listed spell.
  const spells = regime.analogs.spells;
  const listedShare = spells.reduce((sum, sp) => sum + sp.share, 0);
  const outcomeTargets = TARGET_IDS.filter((t) => spells.some((s) => s.outcomes.some((o) => o.target === t)));
  const spellColumns: Column<Spell>[] = [
    {
      key: "spell",
      label: "Spell",
      phone: "title",
      className: "text-fg",
      render: (s) => (
        <span className="inline-flex items-baseline gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 translate-y-[1px] rounded-[2px]" style={{ background: NAME_COLOR[s.regime] }} />
          <span>
            <span className="whitespace-nowrap font-medium">{fmtYears(s.start, s.end)}</span>
            <span className="block text-[11px] font-normal text-muted">{fmtMonthSpan(s.start, s.end)}</span>
          </span>
        </span>
      ),
    },
    { key: "share", label: "Share of weight", align: "right", render: (s) => fmtProb(s.share) },
    { key: "regime", label: "Regime then", render: (s) => NAME_LABEL[s.regime] },
    ...outcomeTargets.map(
      (t): Column<Spell> => ({
        key: t,
        label: TARGET_SHORT[t],
        align: "right",
        render: (s) => {
          const o = s.outcomes.find((x) => x.target === t);
          return o ? <span className="whitespace-nowrap">{fmtPp(o.pp12)}</span> : <span className="text-muted">—</span>;
        },
      }),
    ),
  ];

  // Macro outcomes: analog odds against their benchmarks.
  const macroIds: MacroOutcomeId[] = ["rec", "inf"];
  const macroWindowEnd = monthsBack(D, 36);
  const macroModel = (id: MacroOutcomeId) => {
    if (!history) return null;
    const analog = id === "rec" ? history.rec : history.inf;
    const bench = id === "rec" ? history.recBenchmark : history.infBenchmark;
    return {
      id: `macro-${id}`,
      label: `${MACRO_LABEL[id]}: analog odds against the benchmark, each month, percent`,
      unit: "%",
      digits: 0,
      domain: [0, 100] as [number, number],
      series: [
        { key: "analog", label: "Analog odds", color: SERIES_SLOTS[0], points: historyPoints(history, analog, { from: MACRO_FROM, scale: 100, digits: 1 }) },
        { key: "bench", label: "Benchmark", color: SERIES_SLOTS[1], points: historyPoints(history, bench, { from: MACRO_FROM, scale: 100, digits: 1 }) },
      ],
      ...(id === "rec" ? { bands: nberBands(history, MACRO_FROM), bandLabel: "NBER recessions" } : {}),
    };
  };

  // Today's mix next to the mix 12 months after the closest past states.
  const todayMix = Object.fromEntries(regime.names.map((n) => [n.id, n.p])) as Record<NameId, number>;
  const forwardMix = regime.forward12.length ? (Object.fromEntries(regime.forward12.map((n) => [n.id, n.p])) as Record<NameId, number>) : null;

  const pillars = allPillarViews();

  return (
    <div>
      <SignalsHeader title="Regime" asOf={asOfItems(now)} />
      <PageIntro
        shows="The monthly state vector every Signals output is read from: 14 coordinates in six blocks (growth, inflation, policy, market pricing, valuation and stress), the eight named regimes they imply, how those names have moved since 1964, and the past states that look most like today."
        feeds={
          <>
            The regime is description, not a forecast. The names come from the growth and inflation coordinates only; policy, valuation, pricing and
            stress are shown beside them as chips. The same vector feeds the asset scores, and the closest past states feed a forecast only if the
            regime-context layer passes its test (
            {operativeContext
              ? "this month it has, so they shape the calls"
              : contextBlocked
                ? "it cannot in this version, because on synthetic data with nothing to find its test passed too often; so they are descriptive"
                : "this month it has not, so they are descriptive"}
            ).
          </>
        }
        sections={[
          { id: "now", label: "Now" },
          { id: "state", label: "State vector" },
          { id: "history", label: "History since 1964" },
          { id: "maps", label: "Maps" },
          { id: "flips", label: "What would flip it" },
          { id: "calibration", label: "Calibration" },
          { id: "analogs", label: "Closest past states" },
          { id: "forward", label: "12 months on" },
          { id: "outcomes", label: "Recession and inflation odds" },
          { id: "pillars", label: "Pillar indexes" },
        ]}
      />

      <Block id="now" title="Where we are" meta={`Decision month ${fmtMonth(D)}`} className="mt-6">
        <RegimeBar
          names={regime.names}
          modal={regime.modal}
          since={regime.since}
          mixed={regime.mixed}
          inflationDir={regime.inflationDir}
          display={regime.display}
          alert={regime.alert}
          frameNote={regime.frameNote}
        />
        <ul className="mt-4 space-y-1.5 border-t border-rule pt-3 text-[12px] leading-snug text-fg-soft">
          <li>
            <span className="font-medium text-fg">Frame sensitivity: </span>
            measured against history since 1950 instead of the last 10 years, the most likely name would be {NAME_LABEL[regime.altFrame.modal]}{" "}
            {regime.display === "numeric" ? fmt(regime.altFrame.p) : `(${fmt(regime.altFrame.p)})`}.{" "}
            <span className="text-muted">
              {regime.altFrame.modal === regime.modal ? "The name does not depend on the frame." : "The name depends on the frame: read it as a description of where the levels sit against the last decade."}
            </span>
          </li>
          <li>
            <span className="font-medium text-fg">Novelty: </span>
            today&apos;s state is at the {ordinal(regime.novelty.pct)} percentile of distances to its nearest past months.{" "}
            <span className="text-muted">
              {regime.novelty.unusual
                ? "That is unusual (99th or above), so every grade is capped at Watch this month."
                : "At the 99th percentile or above it would count as unusual and cap every grade at Watch."}
            </span>
          </li>
          <li>
            <span className="font-medium text-fg">Probabilities: </span>
            {probabilitiesText}
          </li>
        </ul>
        <div className="mt-4 border-t border-rule pt-3">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Policy, priced path, valuation and stress, from the same vector</h3>
          <ChipRow chips={regime.chips} exclude={[...PRICING_CHIP_IDS, "novelty"]} showZ />
        </div>
      </Block>

      <Block
        id="state"
        title="The state vector"
        meta={`14 coordinates · ${fmtMonth(D)}`}
        caption={
          <>
            <p>
              Each coordinate is a robust z-score: the distance from its median in units of typical spread, clipped at ±3, using only data
              published by the end of each month. Growth and inflation levels are measured against the last 10 years, because their normal drifts;
              everything else against history since 1950. Percentile of z: the rank of today&apos;s z among this coordinate&apos;s past z values in
              the same frame, each as measured then, so it can fall on the other side of 50 from today&apos;s z when recent years ran hotter or
              colder. Change: in z over 1 and 3 months.
              Observed: the month the data describe (macro releases lag one month; market readings are month-end).
            </p>
            <p>Sparklines run on a fixed −3 to +3 scale; the line is zero.</p>
          </>
        }
      >
        <StateTable state={now.state} tails={tails} />
      </Block>

      {history ? (
        <Figure
          scrollMargin="scroll-mt-16"
          id="history"
          title="Named regimes since 1964"
          subtitle={`Probability of each named regime, monthly, ${fmtYears(history.months[0], history.months[history.months.length - 1])}`}
          caption={
            <>
              <p>
                Real time: each month uses only the data vintages available at its end, so this is what the system would have said then. Hindsight
                uses today&apos;s revised data and is shown only to make revisions visible. Live months (from {fmtMonth(cfg.live.start)}) are copied
                from the live log and never recomputed. Probabilities before 1977 use the 1977 error estimate and are descriptive only.
              </p>
              <p>NBER recession dates are announced months later; they are shading for reference and never an input.</p>
              {carriedNote ? <p>{carriedNote}</p> : null}
            </>
          }
        >
          <RegimeRibbon
            months={history.months}
            real={history.names as Record<NameId, number[]>}
            hindsight={history.namesHindsight as Record<NameId, number[]>}
            nber={nberBands(history)}
            display={regime.display}
            liveFrom={cfg.live.start}
          />
        </Figure>
      ) : null}

      {panels.length ? (
        <Figure
          scrollMargin="scroll-mt-16"
          id="maps"
          title="The two maps behind the name"
          subtitle={`${mapSpan} · z units`}
          caption={
            <p>
              A named regime is the growth phase (left: level against the last 10 years, momentum against history since 1950) crossed with whether
              inflation is above its 10-year norm (right: the vertical zero line). The shaded regions are today&apos;s 50% and 80% probability regions
              from the stored measurement-error covariance: how far a reading this close to a line typically moves in three months once revisions
              arrive. The probabilities in the bar above are this region&apos;s mass on each side of the lines, calibrated against the record.
            </p>
          }
        >
          <StateMap panels={panels} span={mapSpan} />
        </Figure>
      ) : null}

      <Block id="flips" title="What would flip the name" meta="One input at a time, the rest held fixed">
        {regime.flips === "not close" ? (
          <p className="text-[13px] text-fg-soft">Not close: no single growth or inflation move within 2 z would change the most likely name.</p>
        ) : (
          <ul className="divide-y divide-rule">
            {regime.flips.map((f) => (
              <li key={f.coord} className="py-2 text-[13px] leading-snug first:pt-0 last:pb-0">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">{COORD_LABEL[f.coord]}</span>
                <span className="block text-fg">{tidy(f.move)}</span>
                <span className="block text-[12px] text-muted">Next chance: {releaseText(f.nextRelease, f.coord)}</span>
              </li>
            ))}
          </ul>
        )}
        {nearTieNote(regime) ? <p className="mt-2 text-[12px] leading-snug text-muted">{nearTieNote(regime)}</p> : null}
        <p className="mt-3 border-t border-rule pt-3 text-[11px] leading-relaxed text-muted">
          Each axis is moved in steps of 0.05 z between −2 and +2, holding the others, and the smallest move that changes the most likely name is
          converted back to the input most likely to deliver it, with the date of its next scheduled release.
        </p>
      </Block>

      <Block
        id="calibration"
        title="How well the probabilities are calibrated"
        meta={`Walk-forward from ${fmtYears(cfg.regimes.measurement.calibration.start, cfg.regimes.measurement.calibration.start)}`}
        caption={
          <p>
            Each probability answers: will this axis read on this side of zero three months from now, after revisions? Months are grouped by the
            probability stated at the time; the dot shows how often the axis then did. On the dashed line, stated and realised agree. The slope of a
            logit fit of realised on stated decides the display: inside {num(SLOPE_BAND[0], 1)}–{num(SLOPE_BAND[1], 1)} the axis is shown as numbers,
            outside it as words (unlikely, less likely, toss-up, likely, very likely).
          </p>
        }
      >
        {record && record.calibration.length ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 lg:grid-cols-4">
            {record.calibration.map((c) => {
              const ok = c.slope >= SLOPE_BAND[0] && c.slope <= SLOPE_BAND[1];
              return (
                <div key={c.axis} className="min-w-0">
                  <p className="text-[12px] font-semibold text-fg">{AXIS_WORD[c.axis] ?? c.axis}</p>
                  <p className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-soft">
                    <span className="tabular-nums">Slope {num(c.slope, 2)}</span>
                    {ok ? <Tag kind="tested">Numbers</Tag> : <Tag kind="context">Words</Tag>}
                  </p>
                  <ReliabilityChart bins={c.bins} label={`${AXIS_WORD[c.axis] ?? c.axis}: stated probability against how often it happened`} freqWord="Realised" />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[12px] text-muted">The calibration record is not available in this build.</p>
        )}
      </Block>

      <Block
        id="analogs"
        title="Closest past states"
        meta={`Effective sample ${Math.round(regime.analogs.kish)} months · ${regime.analogs.spells80} spells carry 80%`}
        caption={
          <>
            <p>
              Past months whose whole state (growth, inflation, policy, pricing, valuation and stress) most resembles today, weighted by closeness,
              excluding the last {cfg.analog.embargo / 12} years. Months within three months of each other are merged into spells; the spells listed
              are the fewest that together carry at least half the weight ({fmtProb(listedShare)} this month). The effective sample is how many equally weighted months the weights are worth.
            </p>
            <p>
              Outcomes are the mean return over each asset&apos;s benchmark (cash, or the matched leg for a pair) in the 12 months after each
              spell&apos;s months, log, in percentage points, rounded to 0.5 pp. They describe what followed; they are not a forecast. They feed a forecast only through the regime-context layer, and only if it
              passes its test (
              {operativeContext ? "it has this month" : contextBlocked ? "it cannot in this version: on synthetic data with nothing to find, its test passed too often" : "it has not this month"}
              ).
            </p>
          </>
        }
      >
        <AnalogStrip analogs={regime.analogs} from={history?.months[0] ?? "1964-01"} to={D} />
        <div className="mt-5">
          <ResponsiveTable columns={spellColumns} rows={spells} rowKey={(s) => s.start} caption="Closest past spells and what followed" />
        </div>
      </Block>

      <Block
        id="forward"
        title="Twelve months on from the closest past states"
        meta={<Tag kind="context">Not tested</Tag>}
        caption={
          <p>
            The regime mix 12 months after each analog month, weighted the same way. It shows where states like today&apos;s went next. It has no
            walk-forward test and is not a forecast or an input.
          </p>
        }
      >
        {forwardMix ? (
          <MixCompare
            mixes={[
              { key: "today", label: "Today", note: regime.display === "numeric" ? "calibrated probabilities" : "calibrated, shown as words", p: todayMix, format: fmt, inlineMin: regime.display === "numeric" ? 0.1 : 0.3 },
              { key: "forward", label: "12 months after the closest past states", note: "share of analog weight, not tested", p: forwardMix, format: fmtProb },
            ]}
          />
        ) : (
          <p className="text-[12px] text-muted">No forward mix this month.</p>
        )}
      </Block>

      <section id="outcomes" aria-labelledby="outcomes-title" className="mt-10 scroll-mt-16">
        <h2 id="outcomes-title" className="font-display text-xl font-semibold text-fg">
          Recession and inflation odds
        </h2>
        <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
          The closest past states also give odds of a recession starting, or core inflation rising, within 12 months. Each is tested against a
          simple benchmark, walk-forward from {fmtMonth(MACRO_FROM)} to {fmtMonth(macroWindowEnd)}; the charts start there too, since earlier
          benchmark values are fitted on too little data. Only odds that beat their benchmark become a
          takeaway; the others are context.
        </p>
        {macroIds.map((id) => {
          const o = now.macro[id];
          const r = record?.macro.find((m) => m.id === id);
          const model = macroModel(id);
          return (
            <Block
              key={id}
              id={`outcome-${id}`}
              title={MACRO_LABEL[id]}
              meta={o.supported ? <Tag kind="tested">Tested · beats its benchmark</Tag> : <Tag kind="context">Context · does not beat its benchmark</Tag>}
              className="mt-4"
              caption={
                <>
                  <p>{MACRO_PLAIN[id]}</p>
                  <p>
                    Analog odds blend the closest past states&apos; frequency with the base rate, leaning on the analogs more as the effective sample
                    grows. Benchmark: a walk-forward logit on {MACRO_BENCHMARK[id]}, fitted only on months at least three years old.
                    {id === "rec" ? " Both are scored on months NBER later dated as expansion: this is about calling onsets, not recognising a recession already under way." : ""} A takeaway needs the
                    Brier score of benchmark plus analogs to beat the benchmark alone, with a penalised, Holm-adjusted placebo p of 0.05 or less
                    {id === "rec" ? ", and to stay better with each recession left out in turn" : ""}.
                  </p>
                </>
              }
            >
              <KeyFacts
                items={[
                  { label: "Analog odds now", value: fmtProb(o.p) },
                  { label: "Benchmark now", value: fmtProb(o.benchmark), note: MACRO_BENCHMARK[id] },
                  { label: "Base rate", value: fmtProb(o.baseRate), note: "share of past months" },
                  {
                    label: "Walk-forward test",
                    value: r ? `${r.dBrier > 0 ? "Better" : r.dBrier < 0 ? "Worse" : "No different"}${r.dBrier !== 0 ? ` by ${num(Math.abs(r.dBrier), 3)}` : ""}` : "—",
                    note: r ? `Brier score; placebo ${ordinal(r.pct)} percentile · p ${num(r.pPen, 2)} penalised, ${num(r.pHolm, 2)} Holm` : undefined,
                  },
                ]}
              />
              <p className="mt-3 text-[13px] leading-snug text-fg-soft">
                {o.supported ? `${tidy(o.sentence)}.` : `Not a takeaway: ${macroContextText(id, o)}.`}
              </p>
              {model ? (
                <div className="mt-4">
                  <MacroLineChart model={model} height={220} table plainLegend />
                </div>
              ) : null}
              {(() => {
                // The chart's last point and this month's output should be the same number; say so when the files disagree.
                if (!history) return null;
                const k = history.months.indexOf(D);
                const last = k >= 0 ? (id === "rec" ? history.rec : history.inf)[k] : null;
                if (last == null || Math.abs(last - o.p) < 0.006) return null;
                return (
                  <p className="mt-2 text-[11px] leading-snug text-muted">
                    Note: the history file&apos;s point for {fmtMonth(D)} is {fmtProb(last)}, while this month&apos;s output gives {fmtProb(o.p)}. The
                    figures above use this month&apos;s output; the disagreement is listed under{" "}
                    <a href={`${SIGNALS_ROUTES.methodTechnical}#checks`} className="underline decoration-dotted underline-offset-2">
                      cross-file checks
                    </a>
                    .
                  </p>
                );
              })()}
              {r ? (
                <div className="mt-4 grid gap-6 border-t border-rule pt-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
                  <div>
                    <p className="text-[12px] font-semibold text-fg">Reliability of the combined odds</p>
                    <ReliabilityChart
                      bins={r.reliability.map((b) => ({ p: b.p, freq: b.freq, n: b.n, label: b.bin }))}
                      label={`${MACRO_LABEL[id]}: stated odds against how often it happened`}
                      freqWord="Happened"
                    />
                  </div>
                  <div className="min-w-0 space-y-4">
                    <div>
                      <p className="text-[12px] font-semibold text-fg">How to read the reliability chart</p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-fg-soft">
                        Months in the test window are grouped by the combined odds stated at the time (benchmark plus analogs). Each dot&apos;s
                        height is how often {id === "rec" ? "a recession then began within 12 months" : "core inflation was then higher 12 months later"}.
                        Dots on the dashed line mean the stated odds could be taken at face value.
                      </p>
                    </div>
                    {id === "rec" ? (
                      <div>
                        <p className="text-[12px] font-semibold text-fg">Leave one recession out</p>
                        <p className="mt-0.5 text-[12px] leading-relaxed text-fg-soft">
                          Brier improvement over the benchmark with each recession&apos;s onset window dropped in turn. Positive is better.
                          {r.loro.length && r.loro.every((l) => l.dBrier <= 0)
                            ? " It is negative with every recession left out, as it is overall: the analogs never beat the benchmark."
                            : o.loro === true
                              ? " It stays positive every time."
                              : o.loro === false
                                ? " It does not stay positive every time."
                                : ""}
                        </p>
                        <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-[12px] tabular-nums sm:grid-cols-3">
                          {r.loro.map((l) => (
                            <li key={l.left} className="flex justify-between gap-2 border-b border-rule py-1">
                              <span className="text-muted">Without {fmtMonth(l.left)}</span>
                              <span className="text-fg">{signed(l.dBrier, 3)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </Block>
          );
        })}
      </section>

      <section id="pillars" aria-labelledby="pillars-title" className="mt-10 scroll-mt-16">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="pillars-title" className="font-display text-xl font-semibold text-fg">
            The eight pillar indexes
          </h2>
          <Tag kind="context">Context, not inputs</Tag>
        </div>
        <p className="mt-1 max-w-[48rem] text-[13px] leading-relaxed text-fg-soft">
          The site&apos;s eight macro indexes, each against its own trend. They are context, not inputs: their composition changes over time and they
          are built with today&apos;s data, so they never enter the regime engine.
        </p>
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {pillars.map((p) => {
            const meta = PILLARS.find((m) => m.key === p.key);
            const latest = p.index.latest;
            return (
              <li key={p.key}>
                <Link
                  href={meta?.href ?? "/analytics/macro"}
                  className="group flex h-full flex-col rounded-sm border border-rule bg-surface p-3 no-underline transition-colors hover:border-rule-strong hover:no-underline"
                >
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                    <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: p.color }} />
                    {p.title}
                  </span>
                  <span className="mt-1 text-[18px] font-semibold tabular-nums text-fg">{latest ? `${signed(latest.value, 2)}σ` : "—"}</span>
                  <span className="text-[12px] text-fg-soft">{p.index.word}</span>
                  <span className="mt-auto pt-1.5 text-[11px] text-muted">
                    {latest ? periodLabel(latest.date) : ""} <span aria-hidden>→</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[11px] text-muted">
          σ: standard deviations from the index&apos;s own trend. {fmtCount(pillars.length)} indexes; each opens its tracker.
        </p>
      </section>

      <ClickInFoot current="regime" />
    </div>
  );
}
