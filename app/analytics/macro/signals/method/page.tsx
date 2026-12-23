import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Block, CheckGlyph, ClickInFoot, KeyFacts, PageIntro, ResponsiveTable, type Column } from "@/components/macro/regime/evidence";
import { NoRegimeData } from "@/components/macro/regime/NoRegimeData";
import { PowerGrid } from "@/components/macro/regime/PowerGrid";
import { SignalsHeader } from "@/components/macro/regime/SignalsHeader";
import { Tag } from "@/components/macro/regime/ui";
import { ChanceMeter } from "@/components/macro/regime/Verdict";
import config from "@/lib/regime/config-v1.json";
import { NAME_IDS, PRICING_IDS, TARGET_IDS } from "@/lib/regime/ids";
import {
  addMonthsYm,
  GRADE_WORD,
  NAME_LABEL,
  PRICING_LABEL,
  RUNG_LABEL,
  TARGET_LABEL,
  TARGET_SHORT,
  fmtCount,
  fmtMean,
  CALIBRATION_BAR,
  CALIBRATION_LIMIT_TEXT,
  fmtCalibrationRate,
  fmtDayYear,
  fmtMonth,
  fmtMonthSpan,
  fmtRunTime,
  fmtPct,
  fmtPp,
  fmtProb,
  fmtRegimeP,
  num,
  ordinal,
  oversizeRungNote,
  signed,
  tidy,
} from "@/lib/regime/labels";
import type { RegimeLogEntry, RegimeRecord } from "@/lib/regime/schema";
import type { NameId, PricingId } from "@/lib/regime/types";
import { asOfItems, CALIBRATION_RUN_RULE, calibrationOversize, getLog, getNow, getRecord, regimeConsistencyLogged, regimeFileState, regimeProblems, regimeSource } from "@/lib/regime/view";

export const metadata: Metadata = {
  title: "Method & record · Signals · Macro · Analytics",
  description:
    "How the Signals engine is built and tested: the frozen configuration in plain English, the specification-search penalty, every statistic examined, the test families and bars, the placebo method, null-size calibration, power, data depth, splices, licensing and the live log.",
};

// ---------------------------------------------------------------- config read for display

type Dir = "forward" | "reversed";

type Cfg = {
  version: string;
  liveLogStart: string;
  specSearch: { kSpec: number; itemisation: { item: string; count: number }[]; versionRules: { bugfixOrDataSource: string; loosening: string; anyOtherChange: string } };
  statisticsExamined: {
    oldPage: { total: number; regime: number; singleReading: number };
    pilots: { total: number; similarity: number; clock: number; latent: number; skeptic: number };
    v1: number;
    total: number;
  };
  evaluation: {
    windows: { ladder: { start: string }; rung4: { start: string }; macro: { start: string; endLag: number }; pricing: { start: string }; subPeriodSplit: string };
    placebo: { minOffset: number; drawsOffset: number; directions: Dir[]; directionsByFamily?: Partial<Record<string, Dir[]>> };
    power: { rhos: number[]; maxDraws: number; mdePower: number; offsetStride: number; directions: Dir[] };
    calibration: { minDatasets: number; ar1Phi: number; nominal: number; maxRejection: number; drawStride: number; directions: Dir[]; file: string; targetMinutes: number };
    families: { id: string; tests: number; control: string; penalised: boolean; alpha: number | null; bh?: { q: number } }[];
    grades: { strong: { earliestDecisionMonth: string; liveMonthsMin: number }; moderate: { qBHPenMax: number } };
  };
  series: Record<string, { label?: string; group?: string; vintage?: string }>;
  timing: { groups: { id: string; lag: number | null }[] };
  analog: { embargo: number; kish: { fraction: number } };
  calls: { enter: number; hysteresis: number; maxCards: number; sizes: Record<string, number> };
  pricing: { flagRmse: number };
  ungraded: { list: { label: string }[] };
};
const cfg = config as unknown as Cfg;
const EV = cfg.evaluation;

// Placebo directions (amendment A8): the main family (ladder, each asset at 1
// and 12 months) may use its own directions; macro and pricing use the default.
const MAIN_DIRS: readonly Dir[] = EV.placebo.directionsByFamily?.main ?? EV.placebo.directions;
const OTHER_DIRS: readonly Dir[] = EV.placebo.directions;
const sameDirs = (a: readonly Dir[], b: readonly Dir[]) => a.length === b.length && a.every((d) => b.includes(d));
const forwardOnly = (d: readonly Dir[]) => d.length === 1 && d[0] === "forward";

/** "forward only", "forward and time-reversed". */
function dirWords(d: readonly Dir[]): string {
  if (forwardOnly(d)) return "forward only";
  if (d.length === 1) return "time-reversed only";
  return "forward and time-reversed";
}

/** Draws per window of L months: per direction L − drawsOffset (offsets minOffset … L − minOffset). */
const drawsFormula = (d: readonly Dir[]) => (d.length === 1 ? `L − ${EV.placebo.drawsOffset}` : `${d.length} × (L − ${EV.placebo.drawsOffset})`);

/** Months in ["YYYY-MM", "YYYY-MM"], both ends included. */
function monthsIn([a, b]: readonly [string, string]): number {
  const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return idx(b) - idx(a) + 1;
}

type DrawRow = { key: string; family: string | null; window: [string, string]; n: number; dirs: string | null };

type DrawEntry = RegimeRecord["meta"]["draws"][number];

/** A placebo family's name from its stored id ("main", "macro", "pricing:growth"). */
function familyName(id: NonNullable<DrawEntry["family"]>): string {
  if (id === "main") return "Benchmark ladder and each asset";
  if (id === "macro") return "Recession and inflation odds";
  return `Markets vs data: ${PRICING_LABEL[id.slice("pricing:".length) as PricingId].toLowerCase()}`;
}

/** The main family's draws: the entry the engine labels "main"; in files without family ids, the first entry (the engine writes main first). */
function mainDrawsOf(draws: readonly DrawEntry[]): DrawEntry | null {
  return draws.some((d) => d.family) ? (draws.find((d) => d.family === "main") ?? null) : (draws[0] ?? null);
}

/**
 * record.meta.draws as labelled rows. Each entry is named from its stored
 * family id; files written before the id are named the old way: the first
 * entry is the main family (the engine writes main, macro, then the pricing
 * readouts) and the others from their windows where the configuration
 * identifies them. Directions are read from the stored count: n = k × (L −
 * drawsOffset) with k directions.
 */
function drawRows(draws: RegimeRecord["meta"]["draws"]): DrawRow[] {
  const mainEnd = draws[0]?.window[1];
  const pricing = draws.filter((d, i) => i > 0 && d.window[0] === EV.windows.pricing.start);
  return draws.map((d, i) => {
    const per = monthsIn(d.window) - EV.placebo.drawsOffset;
    const k = per > 0 && d.n % per === 0 ? d.n / per : null;
    let family: string | null = null;
    if (d.family) family = familyName(d.family);
    else if (i === 0) family = "Benchmark ladder and each asset";
    else if (d.window[0] === EV.windows.macro.start && d.window[1] !== mainEnd) family = "Recession and inflation odds";
    else if (d.window[0] === EV.windows.pricing.start) {
      const j = pricing.indexOf(d);
      family = pricing.length === PRICING_IDS.length ? `Markets vs data: ${PRICING_LABEL[PRICING_IDS[j]].toLowerCase()}` : "Markets vs data";
    }
    return { key: `${i}-${d.family ?? d.window.join("-")}`, family, window: d.window, n: d.n, dirs: k === 1 ? "forward only" : k === 2 ? "forward and time-reversed" : null };
  });
}

const FAMILY_TEXT: Record<string, { name: string; what: string; bar: (f: Cfg["evaluation"]["families"][number]) => string }> = {
  ladder: {
    name: "Benchmark ladder",
    what: "Does each layer (trend, macro momentum, valuation, regime context) add to the ones below it, pooled over the ten assets?",
    bar: (f) => `Holm on penalised p ≤ ${num(f.alpha ?? 0, 2)}; also positive before and from 2000, with the post-2000 percentile ≥ 80`,
  },
  targetH1: {
    name: "Each asset, 1 month",
    what: "Does the asset's operative forecast rank its next month's return?",
    bar: (f) => `Strong: Westfall–Young on penalised p ≤ ${num(f.alpha ?? 0, 2)}; Moderate: BH q ≤ ${num(f.bh?.q ?? 0.1, 2)} after the penalty`,
  },
  targetH12: {
    name: "Each asset, 12 months",
    what: "Does the same forecast rank the next 12 months? A coherence check used only with the 1-month test.",
    bar: () => "Placebo percentile ≥ 80 (Moderate) or ≥ 90 (Strong), unpenalised",
  },
  macro: {
    name: "Recession and inflation odds",
    what: "Do the closest past states improve on the yield-curve and inflation benchmarks?",
    bar: (f) => `Holm on penalised p ≤ ${num(f.alpha ?? 0, 2)}; for recessions, better with each recession left out`,
  },
  pricing: {
    name: "Markets vs data",
    what: "Has the gap between market-implied and data-only forecasts told you where the data went next?",
    bar: (f) => `Holm on penalised p ≤ ${num(f.alpha ?? 0, 2)}; a badge only, never an input`,
  },
};

const VINTAGE_WORD: Record<string, string> = {
  alfred: "Real-time vintages (ALFRED)",
  "nsa-unrevised": "Not seasonally adjusted; barely revised",
  market: "Market data; not revised",
  pseudo: "Latest data, lagged (pseudo real time)",
};

type DepthRow = RegimeRecord["dataDepth"][number];

/** The config entry of a data-depth row's input (engine rows carry the series id). */
const seriesOf = (d: DepthRow) => (Object.hasOwn(cfg.series, d.input) && !d.input.startsWith("_") ? cfg.series[d.input] : undefined);

/** An input's name in words: the config label ("Nonfarm payrolls"), else the stored text. */
function depthInput(d: DepthRow): string {
  const label = seriesOf(d)?.label;
  return label ? label.replace(/(\d)-(\d)/g, "$1–$2") : d.input;
}

/**
 * The vintage column in words. The engine stores "market" for every input
 * that is not vintaged, so the timing group says what kind it is: a macro
 * series stored as first published (the real-time Sahm rule), Shiller's
 * earnings (used late, not vintaged), or the NBER dates (reference only).
 */
function depthVintage(d: DepthRow): string {
  const s = seriesOf(d);
  if (s?.group === "reference") return "NBER dates, set months later; outcomes and chart shading only, never a decision input";
  if (d.vintage === "market" && s?.group === "macro") return "As first published; not revised";
  if (d.vintage === "market" && s?.group === "shillerEarnings") return "Shiller's current file, not vintaged; used with a lag for reporting delay";
  return VINTAGE_WORD[d.vintage] ?? d.vintage;
}

/** The lag column in words: "the same month (D)", "D minus 1", or not used for a reference series. */
function depthLag(d: DepthRow): string {
  if (d.lag === "reference") return "not used (reference only)";
  return d.lag === "D" ? "the same month (D)" : d.lag.replace(/^D[−-]/, "D minus ");
}

function rungLabel(r: 1 | 2 | 3 | 4): string {
  return `${r}. ${RUNG_LABEL[r][0].toUpperCase()}${RUNG_LABEL[r].slice(1)}`;
}

/**
 * Test names in words, for the engine's ids ("ladder:r2", "h1:EQ", "h12:EQ",
 * "macro:rec", "pricing:growth") and the fixtures' ("ladder rung 2", "target
 * EQ", "single target (WY)", "macro REC", "pricing"): "Ladder rung 2 (macro
 * momentum)", "US equities", "US equities, 12 months", "Recession odds",
 * "Markets vs data: growth". Targets use the short names, so the spread
 * targets read as pairs ("Equities vs bonds", not the long leg's label).
 */
function testName(t: string): string {
  const rung = /^ladder(?: rung |:r)([1-4])$/.exec(t);
  if (rung) return `Ladder rung ${rung[1]} (${RUNG_LABEL[Number(rung[1]) as 1 | 2 | 3 | 4]})`;
  const tgt = /^(?:target |h1:)([A-Z_]+)$/.exec(t);
  if (tgt && tgt[1] in TARGET_SHORT) return TARGET_SHORT[tgt[1] as keyof typeof TARGET_SHORT];
  const tgt12 = /^h12:([A-Z_]+)$/.exec(t);
  if (tgt12 && tgt12[1] in TARGET_SHORT) return `${TARGET_SHORT[tgt12[1] as keyof typeof TARGET_SHORT]}, 12 months`;
  if (t === "single target (WY)") return "A single asset (family-wise bar)";
  if (t === "system-gate") return "System gate: a rung clearing the full bar (×5 penalty, Holm, stability checks)";
  if (t === "ladder:holm") return "Any ladder rung, before the ×5 search penalty (Holm)";
  if (t === "h1:westfall-young") return "Any asset (Westfall-Young)";
  if (t === "h1:strong-bar") return "Strong bar met by any asset";
  if (t === "h1:moderate-bar") return "Moderate bar met by any asset";
  if (t === "ladder:p-floor") return "Ladder rungs";
  if (t === "h1:p-floor") return "Assets, 1 month";
  if (t === "macro REC" || t === "macro:rec") return "Recession odds";
  if (t === "macro:inf") return "Inflation odds";
  if (t === "pricing") return "A pricing readout";
  const pr = /^pricing:([a-z]+)$/.exec(t);
  if (pr && pr[1] in PRICING_LABEL) return `Markets vs data: ${PRICING_LABEL[pr[1] as keyof typeof PRICING_LABEL].toLowerCase()}`;
  return t;
}

/** Splices that are not a target's: cash and two state inputs. */
const STATE_SPLICE: Record<string, string> = {
  cash: "Cash",
  s_vol_daily: "Equity volatility (stress input)",
  v_eq_price: "Equity price (valuation input)",
};

const band = (t: [number, number, number]) => ({ mean: t[0], lo: t[1], hi: t[2] });

/** A rate 0–1 as a percent: two decimals under 1% ("0.19%"), else one ("4.4%"); rounded half up before formatting. */
function ratePct(x: number): string {
  const v = x * 100;
  const digits = Math.abs(v) < 1 && v !== 0 ? 2 : 1;
  const k = 10 ** digits;
  return fmtPct(Math.round(v * k + 1e-9) / k, digits);
}

/** "Capped at Watch: …" from the engine's consequence ("capped at Watch: …"), with a full stop. */
function sentenceCase(text: string): string {
  const t = tidy(text).trim();
  if (!t) return t;
  return `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`;
}

/** The family-wise rows that are reported beside a design level but never gated (A8-STAT-2, amendment A9); the system gate is gated at maxRejection. */
const P_FLOOR_ROWS = new Set(["ladder:p-floor", "h1:p-floor"]);

/** A forced signal set as the calibration labels it ("2", "1+2+3+4") in words: "macro momentum alone", "all four rungs". */
function setWords(set: string): string {
  const rungs = set.split("+").map(Number) as (1 | 2 | 3 | 4)[];
  if (rungs.length === 4) return "all four rungs";
  return rungs.length === 1 && rungs[0] in RUNG_LABEL ? `${RUNG_LABEL[rungs[0]]} alone` : `rungs ${rungs.join(", ")}`;
}

const FLOOR_NOUN: Record<string, string> = { "ladder:p-floor": "ladder-rung tests", "h1:p-floor": "1-month asset tests" };

type FloorRow = { family: string; rejection5: number; designLevel: number };

/**
 * The p-floor rows in one sentence, from the data (A9 review, INT-A9-1): "On synthetic data with nothing to find, ladder-rung
 * tests landed on their smallest possible p 0.90% of the time and 1-month asset tests 1.2%, against 0.19% (1 in 540) if every
 * draw were an independent test."
 */
function floorSentence(rows: readonly FloorRow[], oneIn: (level: number) => string): string {
  const same = rows.every((f) => f.designLevel === rows[0].designLevel);
  const parts = rows.map((f, i) => {
    const noun = FLOOR_NOUN[f.family] ?? f.family;
    const own = same ? "" : ` (expected ${ratePct(f.designLevel)}${oneIn(f.designLevel)})`;
    return i === 0 ? `${noun} landed on their smallest possible p ${ratePct(f.rejection5)} of the time${own}` : `${noun} ${ratePct(f.rejection5)}${own}`;
  });
  const against = same ? `, against ${ratePct(rows[0].designLevel)}${oneIn(rows[0].designLevel)} if every draw were an independent test` : "";
  return `On synthetic data with nothing to find, ${parts.join(" and ")}${against}.`;
}

/** Whether the p-floor rows exceed their design levels, said only as far as the data show it. */
function floorVerdict(rows: readonly FloorRow[], over: readonly FloorRow[]): string {
  const noun = (f: FloorRow) => FLOOR_NOUN[f.family] ?? f.family;
  if (rows.length === 1) return over.length ? "That is more often than designed." : "That is no more often than designed.";
  if (over.length === rows.length) return "Both are more often than designed.";
  if (!over.length) return "Neither is more often than designed.";
  const under = rows.filter((f) => !over.includes(f));
  const head = noun(over[0]);
  return `${head[0].toUpperCase()}${head.slice(1)} land there more often than designed; ${under.map(noun).join(" and ")} do not.`;
}

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 mt-5 text-[12px] font-semibold text-fg first:mt-0">{children}</h3>;
}

export default function MethodPage() {
  const now = getNow();
  const record = getRecord();
  const log = getLog();
  const shows =
    "How the engine is built and how hard it is to pass: the frozen configuration in plain English, the penalty for the design search that produced it, every statistic examined so far, the test families and their bars, how the placebo works, whether the tests reject too often when nothing is there, how large an effect they can see, how deep each input goes, how return series are joined, and every live month logged.";
  const feeds =
    "Every grade, badge and call on the other pages is decided by the rules here, frozen and hashed before this version was run on real returns. Earlier design pilots had seen the same 1970–2026 history; the ×5 search penalty is the only (crude) charge for that. The live log is the only clean test: each official month is written once and never changed.";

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

  const src = regimeSource();
  const se = record?.statisticsExamined;
  // Amendment A9: the tests the accepted calibration found oversize (a rung cannot pass; an asset is capped at Watch).
  const oversize = calibrationOversize(record);
  const oversizeRung = (rung: 1 | 2 | 3 | 4) => oversize.rungs.find((r) => r.rung === rung) ?? null;
  const ladderCols: Column<RegimeRecord["ladder"][number]>[] = [
    { key: "rung", label: "Rung", phone: "title", className: "text-fg", render: (l) => rungLabel(l.rung) },
    { key: "window", label: "Window", render: (l) => <span className="whitespace-nowrap">{fmtMonthSpan(l.window[0], l.window[1])}</span> },
    { key: "ic", label: "Added IC", align: "right", render: (l) => signed(l.icU, 3) },
    { key: "pct", label: "Placebo pct", align: "right", render: (l) => ordinal(l.pct) },
    { key: "p", label: "p penalised · Holm", align: "right", render: (l) => `${num(l.pPen, 3)} · ${num(l.pHolm, 3)}` },
    { key: "ab", label: "Before · from 2000", align: "right", render: (l) => `${signed(l.icA, 3)} · ${signed(l.icB, 3)}` },
    { key: "pctB", label: "From-2000 pct", align: "right", render: (l) => ordinal(l.pctB) },
    {
      key: "pass",
      label: "Passes",
      render: (l) => {
        const blocked = oversizeRung(l.rung);
        return (
          <span>
            <span className="inline-flex items-center gap-1 font-medium text-fg">
              <CheckGlyph ok={l.pass} />
              {l.pass ? "Yes" : blocked ? "No: blocked" : "No"}
            </span>
            {blocked ? (
              <span className="block text-[11px] font-normal leading-snug text-muted">
                its test passed {blocked.rate != null ? fmtCalibrationRate(blocked.rate) : `more than ${CALIBRATION_LIMIT_TEXT}`} on pure noise (limit{" "}
                {CALIBRATION_LIMIT_TEXT})
              </span>
            ) : null}
          </span>
        );
      },
    },
  ];

  const famCols: Column<Cfg["evaluation"]["families"][number]>[] = [
    {
      key: "name",
      label: "Family",
      phone: "title",
      className: "text-fg",
      render: (f) => (
        <span>
          <span className="font-medium">{FAMILY_TEXT[f.id]?.name ?? f.id}</span>
          <span className="block text-[11px] font-normal text-muted">{FAMILY_TEXT[f.id]?.what}</span>
        </span>
      ),
    },
    { key: "tests", label: "Tests", align: "right", render: (f) => String(f.tests) },
    { key: "bar", label: "Bar", phone: "full", render: (f) => FAMILY_TEXT[f.id]?.bar(f) ?? "—" },
  ];

  const depthCols: Column<RegimeRecord["dataDepth"][number]>[] = [
    { key: "input", label: "Input", phone: "title", className: "text-fg", render: (d) => depthInput(d) },
    { key: "first", label: "First month", render: (d) => fmtMonth(d.first) },
    { key: "lag", label: "Used in decision month", render: (d) => depthLag(d) },
    { key: "vintage", label: "Vintage", phone: "full", render: (d) => depthVintage(d) },
  ];

  const spliceCols: Column<RegimeRecord["splices"][number]>[] = [
    {
      key: "id",
      label: "Splice",
      phone: "title",
      className: "text-fg",
      render: (s) => (
        <span>
          <span className="font-medium">{s.target ? TARGET_LABEL[s.target] : (STATE_SPLICE[s.id] ?? s.id)}</span>
          <span className="block text-[11px] font-normal text-muted">
            {s.academic} → {s.tail}
          </span>
        </span>
      ),
    },
    { key: "overlap", label: "Overlap", render: (s) => <span className="whitespace-nowrap">{fmtMonthSpan(s.overlap[0], s.overlap[1])}</span> },
    { key: "corr", label: "Correlation (min)", align: "right", render: (s) => `${num(s.corr, 3)} (${num(s.minCorr, 2)})` },
    { key: "te", label: "Tracking error, a year", align: "right", render: (s) => fmtPct(s.teAnnPct) },
    {
      key: "pass",
      label: "Result",
      render: (s) => (
        <span className="inline-flex items-center gap-1 font-medium text-fg">
          <CheckGlyph ok={s.pass} />
          {s.pass ? "Passes" : "Fails: stale"}
        </span>
      ),
    },
  ];

  const logCols: Column<RegimeLogEntry>[] = [
    { key: "m", label: "Decision month", phone: "title", className: "text-fg", render: (e) => fmtMonth(e.decisionMonth) },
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

  const nullMax = record && record.nullSize.length ? Math.max(...record.nullSize.map((n) => n.rejection5)) : null;

  // Placebo and null-size facts, read from the record and the configuration (amendment A8).
  const draws = record ? drawRows(record.meta.draws) : [];
  const mainDraws = record ? (mainDrawsOf(record.meta.draws)?.n ?? null) : null;
  const ladderFamily = EV.families.find((f) => f.id === "ladder");
  // Smallest Holm-adjusted penalised p a ladder rung can reach: (1 in D + 1) × K_spec × the number of rungs.
  const gateFloor = mainDraws != null && ladderFamily ? Math.min(1, ladderFamily.tests * Math.min(1, cfg.specSearch.kSpec / (mainDraws + 1))) : null;
  const trendNull = record?.nullSize.find((n) => /^ladder(?: rung |:r)1$/.test(n.test)) ?? null;
  // A8 review (A8-STAT-1): the smallest BH q one asset can have on its own (it beats every main draw, the other assets show
  // nothing): K_spec × (number of assets) / (D + 1), capped at 1. Moderate needs q ≤ qBHPenMax, so a lone asset first
  // qualifies at the draw count where that floor reaches the bar; the main window gains one month (one draw) per decision month.
  const kSpec = cfg.specSearch.kSpec;
  const qBar = EV.grades.moderate.qBHPenMax;
  const nAssets = TARGET_IDS.length;
  const loneQ = (d: number) => Math.min(1, kSpec * Math.min(1, nAssets / (d + 1)));
  const loneFloor = mainDraws != null ? loneQ(mainDraws) : null;
  let loneFirst = mainDraws ?? 0;
  while (mainDraws != null && loneFirst < mainDraws + 5000 && loneQ(loneFirst) > qBar) loneFirst++;
  const loneFirstMonth = mainDraws != null && loneFirst > mainDraws ? addMonthsYm(now.meta.decisionMonth, loneFirst - mainDraws) : null;
  // What the calibration behind nullSize actually ran (record.nullSizeMeta); files without it fall back to the configured design.
  const calMeta = record?.nullSizeMeta ?? null;
  const calStride = calMeta?.drawStride ?? EV.calibration.drawStride;
  const calDirs: readonly Dir[] = (calMeta?.directions as Dir[] | undefined) ?? EV.calibration.directions;
  const calAtTestDensity = calStride === 1 && sameDirs(calDirs, MAIN_DIRS);
  // A8 review (A8-STAT-2): each family-wise row beside the level its bar is built to hold; the system gate's is the ladder alpha over K_spec.
  const calFamilyWise = calMeta?.familyWise ?? [];
  const gateDesign = calFamilyWise.find((f) => f.family === "system-gate")?.designLevel ?? (ladderFamily?.alpha != null ? ladderFamily.alpha / kSpec : null);
  // Amendment A9: the bars as built (gated system gate, reported grade bars) and the two p-floor rows (reported), shown apart.
  const barRows = calFamilyWise.filter((f) => !P_FLOOR_ROWS.has(f.family));
  const floorRows = calFamilyWise.filter((f) => P_FLOOR_ROWS.has(f.family));
  const oversizeList = calMeta?.accepted ? (calMeta.oversize ?? []) : [];
  const oversizeCount = oversizeList.length;
  const isOversize = (test: string) => oversizeList.some((o) => o.test === test);
  const runRule = calMeta?.runRule ?? CALIBRATION_RUN_RULE;
  // A9 review (INT-A9-5): the p floor's draw count is the CALIBRATION's own (its design level is 1/(1 + draws), published to 6
  // significant digits), not this month's: under the run rule the calibration is not re-run while the main window grows.
  const floorDrawsOf = (level: number | null | undefined) =>
    level != null && level > 0 && level < 0.5 && Math.abs(1 / level - Math.round(1 / level)) < 0.01 ? Math.round(1 / level) - 1 : null;
  /** " (1 in 540)" when a p-floor design level is 1/(1 + draws) of a whole number of draws, else "". */
  const oneIn = (level: number) => {
    const d = floorDrawsOf(level);
    return d != null ? ` (1 in ${fmtCount(d + 1)})` : "";
  };
  // A9 review (INT-A9-1): the p-floor paragraph claims an excess only where the measured rate is above its design level.
  const floorWithDesign = floorRows.flatMap((f) => (f.designLevel != null ? [{ ...f, designLevel: f.designLevel }] : []));
  const floorOver = floorWithDesign.filter((f) => f.rejection5 > f.designLevel);
  const calFloorDraws = floorDrawsOf(floorWithDesign[0]?.designLevel);
  const sysRate = calMeta?.systemGate?.calibrated ? calMeta.systemGate.rejection5 : null;
  const gateOver = sysRate != null && gateDesign != null && sysRate > gateDesign;
  // A9 review (A9-STAT-3): each asset's 1-month rate under one forced signal set (reported; the limit applies to the pooled row).
  const byTargetSet = calMeta?.byTargetSet ?? [];
  const setAbove = byTargetSet.filter((b) => b.rejection5 > EV.calibration.maxRejection).sort((a, b) => b.rejection5 - a.rejection5);
  const thisMonthSet = now.verdict.operativeRungs.length ? [...now.verdict.operativeRungs].sort((a, b) => a - b).join("+") : null;
  const gateOpenRate = record?.chance.gateOpenRate ?? null;
  const recordVersionDiffers = record != null && record.meta.version !== cfg.version;

  const crossFile = regimeConsistencyLogged();
  // A failed record file says so; only a file never produced reads as "not available".
  const recordMissing =
    regimeFileState("record") === "failed"
      ? "Hidden: the record file (regime-record.json) failed its checks for this build."
      : "The record is not available in this build.";

  return (
    <div>
      <SignalsHeader title="Method & record" asOf={asOfItems(now)} />
      <PageIntro
        shows={shows}
        feeds={feeds}
        sections={[
          { id: "config", label: "Configuration" },
          { id: "search", label: "Search penalty" },
          { id: "families", label: "Families and bars" },
          { id: "placebo", label: "Placebo" },
          { id: "calibration", label: "Null size" },
          { id: "power", label: "Power" },
          { id: "data", label: "Data depth" },
          { id: "splices", label: "Splices" },
          { id: "licensing", label: "Licensing" },
          { id: "versions", label: "Versions" },
          { id: "live-log", label: "Live log" },
          { id: "checks", label: "Cross-file checks" },
          { id: "omitted", label: "Omitted in v1" },
          { id: "risks", label: "Known limits" },
        ]}
      />

      <Block id="config" title="The configuration, in plain English" meta={`Version ${now.meta.version}`} className="mt-6">
        <KeyFacts
          items={[
            { label: "Version", value: now.meta.version, note: `code ${now.meta.codeRev}` },
            { label: "Config hash", value: <span className="break-all font-mono text-[12px]">{now.meta.configSha256.slice(0, 16)}…</span>, note: "SHA-256, in every output and log entry" },
            {
              label: "Inputs hash",
              value: record ? <span className="break-all font-mono text-[12px]">{record.meta.inputsSha256.slice(0, 16)}…</span> : "—",
              note: "SHA-256 of the input manifests",
            },
            { label: "Generated", value: <span className="whitespace-nowrap">{fmtRunTime(now.meta.generatedAt)}</span>, note: src?.kind === "fixture" ? `synthetic fixture: ${src.scenario}` : `decision month ${fmtMonth(now.meta.decisionMonth)}` },
          ]}
        />
        <ol className="mt-4 list-decimal space-y-2 border-t border-rule pt-4 pl-5 text-[13px] leading-relaxed text-fg-soft">
          <li>
            <span className="font-medium text-fg">Timing.</span> Each decision month uses only what was published by its last day. Macro data
            (payrolls, unemployment, industrial production, CPI) describe the month before; market data are month-end. Payrolls, unemployment and
            industrial production use the vintage in force at the time (ALFRED); CPI uses the unadjusted series, which is barely revised.
          </li>
          <li>
            <span className="font-medium text-fg">State.</span> 14 coordinates in six blocks: growth, inflation, policy, market pricing, valuation
            and stress. Each is a robust z-score clipped at ±3. Growth and inflation levels are measured against the last 10 years; everything else
            against history since 1950.
          </li>
          <li>
            <span className="font-medium text-fg">Regimes.</span> Eight names from growth phase (level × momentum) crossed with inflation above or
            below its 10-year norm, as calibrated probabilities of where each axis will read in three months after revisions. Shown as numbers only
            when the calibration slope sits in 0.7–1.3; otherwise as words.
          </li>
          <li>
            <span className="font-medium text-fg">Closest past states.</span> One set of weights over past months by distance across all six
            blocks, excluding the last {cfg.analog.embargo / 12} years, tuned so the effective sample is {fmtProb(cfg.analog.kish.fraction)} of
            the pool. Used for the regime-context layer, the recession and inflation odds and the forward mix.
          </li>
          <li>
            <span className="font-medium text-fg">Forecasts.</span> Each asset&apos;s score adds layers in a fixed order: its own trend, then
            growth, inflation and policy momentum, then valuation, then regime context. A layer is used only if it adds out of sample. One shrunk
            slope per horizon turns scores into expected returns versus each asset&apos;s normal.
          </li>
          <li>
            <span className="font-medium text-fg">Calls.</span> At most {cfg.calls.maxCards} cards. A call needs a Moderate or Strong grade, |s| ≥{" "}
            {cfg.calls.enter} to enter ({cfg.calls.hysteresis} to stay), the 1- and 12-month forecasts agreeing, nothing unusual about today&apos;s
            state and every input on time. Size: 1 risk unit for Strong, ½ for Moderate, none for Watch; one unit is about 1% tracking error.
          </li>
          <li>
            <span className="font-medium text-fg">Markets vs data.</span> Three readouts (growth, inflation, policy), each a walk-forward regression
            with and without market prices. A gap is flagged at {num(cfg.pricing.flagRmse, 1)} × the data-only forecast&apos;s typical error. Gaps
            never enter return forecasts.
          </li>
          <li>
            <span className="font-medium text-fg">Live record.</span> From {fmtMonth(cfg.liveLogStart)}, each official month is appended to a log
            that is never edited. Strong needs 36 live months, so it is impossible before decision month {fmtMonth(cfg.evaluation.grades.strong.earliestDecisionMonth)}.
          </li>
        </ol>
      </Block>

      <Block
        id="search"
        title="The penalty for searching"
        meta={`K_spec = ${cfg.specSearch.kSpec}`}
        caption={
          <p>
            Every backtest p value used in a gate is multiplied by K_spec (capped at 1) before any family-wise control. The counter of statistics
            examined only grows: it includes the old Signals page and every design pilot whose results were compared with a null, not just the
            tests this version runs.
          </p>
        }
      >
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          <div>
            <Sub>Where K_spec = {cfg.specSearch.kSpec} comes from</Sub>
            <ul className="space-y-1.5 text-[13px] text-fg-soft">
              {cfg.specSearch.itemisation.map((it) => (
                <li key={it.item} className="flex justify-between gap-3 border-b border-rule pb-1.5">
                  <span>{it.item}</span>
                  <span className="font-medium tabular-nums text-fg">{it.count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Sub>Statistics examined</Sub>
            <ul className="space-y-1.5 text-[13px] text-fg-soft">
              <li className="flex justify-between gap-3 border-b border-rule pb-1.5">
                <span>
                  Old Signals page
                  <span className="block text-[11px] text-muted">
                    {fmtCount(cfg.statisticsExamined.oldPage.regime)} regime and {fmtCount(cfg.statisticsExamined.oldPage.singleReading)} single-reading tests
                  </span>
                </span>
                <span className="font-medium tabular-nums text-fg">{fmtCount(se?.oldPage ?? cfg.statisticsExamined.oldPage.total)}</span>
              </li>
              <li className="flex justify-between gap-3 border-b border-rule pb-1.5">
                <span>
                  Design pilots
                  <span className="block text-[11px] text-muted">
                    similarity {cfg.statisticsExamined.pilots.similarity}, clock {cfg.statisticsExamined.pilots.clock}, latent{" "}
                    {cfg.statisticsExamined.pilots.latent}, skeptic {cfg.statisticsExamined.pilots.skeptic}
                  </span>
                </span>
                <span className="font-medium tabular-nums text-fg">{fmtCount(se?.pilots ?? cfg.statisticsExamined.pilots.total)}</span>
              </li>
              <li className="flex justify-between gap-3 border-b border-rule pb-1.5">
                <span>This version&apos;s test families</span>
                <span className="font-medium tabular-nums text-fg">{fmtCount(se?.v1 ?? cfg.statisticsExamined.v1)}</span>
              </li>
              <li className="flex justify-between gap-3 pt-0.5">
                <span className="font-semibold text-fg">Total</span>
                <span className="font-semibold tabular-nums text-fg">{fmtCount(se?.total ?? cfg.statisticsExamined.total)}</span>
              </li>
            </ul>
          </div>
        </div>
      </Block>

      <Block
        id="families"
        title="Test families and their bars"
        meta={`${EV.families.reduce((s, f) => s + f.tests, 0)} tests`}
        caption={
          <p>
            One statistic throughout: the uncentred correlation IC = Σxy / √(Σx²·Σy²) between forecast and outcome (an information
            coefficient; no ranks, no demeaning), one-sided. Windows: the ladder and assets from{" "}
            {fmtMonth(EV.windows.ladder.start)} (regime context from {fmtMonth(EV.windows.rung4.start)}), macro outcomes from{" "}
            {fmtMonth(EV.windows.macro.start)} to {EV.windows.macro.endLag} months before today, pricing from {fmtMonth(EV.windows.pricing.start)}.
            The split at {fmtMonth(EV.windows.subPeriodSplit)} is a stability check, not a holdout: the design pilots saw both halves. A system gate
            sits above everything: if no ladder rung passes, the verdict is no demonstrated edge, with no tilts and no Watch list.
          </p>
        }
      >
        <ResponsiveTable columns={famCols} rows={EV.families} rowKey={(f) => f.id} caption="Test families" />
        {record ? (
          <>
            <Sub>The ladder this month</Sub>
            <ResponsiveTable columns={ladderCols} rows={record.ladder} rowKey={(l) => String(l.rung)} caption="Benchmark ladder results" breakpoint="lg" />
            {oversize.rungs.map((r) => (
              <p key={r.rung} className="mt-2 text-[12px] leading-relaxed text-fg-soft">
                <span className="font-medium text-fg">Rung {r.rung} ({RUNG_LABEL[r.rung]}) is blocked. </span>
                {oversizeRungNote(r.rate)} Holm&apos;s adjustment still counts all four rungs, but treats this one as if it had found nothing, so it
                cannot make the other rungs&apos; bar easier. Its own p values in the table are what it would have scored.
              </p>
            ))}
            <Sub>Passes against chance</Sub>
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  ["Raw passes", record.chance.rawPasses, record.chance.rawExpected, "pass"],
                  ["On Watch", record.chance.watch, record.chance.watchExpected, "on Watch"],
                  ["Calls", record.chance.calls, record.chance.callsExpected, "call"],
                ] as const
              ).map(([label, obs, exp, noun]) => (
                <div key={label}>
                  <p className="text-[12px] text-fg-soft">
                    <span className="font-medium text-fg">{label}: </span>
                    {obs}; chance alone gives about {fmtMean(exp[0])} ({exp[1]}–{exp[2]})
                  </p>
                  <ChanceMeter observed={obs} expected={band([...exp])} noun={noun} className="mt-1" />
                </div>
              ))}
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-fg-soft">
              {gateOpenRate != null ? (
                <>
                  <span className="font-medium text-fg">How often chance opens the gate. </span>
                  When each draw also re-chooses its own layers, chance alone opens the system gate in {fmtPct(gateOpenRate * 100)} of the main
                  draws. These draws are shifted copies of the real data, which overlap heavily
                  {sysRate != null && calMeta ? (
                    <>
                      ; the false-alarm rate to rely on is the {fmtPct(sysRate * 100)} measured on {fmtCount(calMeta.datasets)} independent synthetic
                      datasets (null-size check below)
                    </>
                  ) : null}
                  .{" "}
                </>
              ) : null}
              The bands keep this month&apos;s choice of layers in every draw, as each asset&apos;s own test does, and the Watch and call bands are
              zero whenever grading is off (no demonstrated edge, a failed null-size check or a demotion).
            </p>
          </>
        ) : null}
      </Block>

      <Block
        id="placebo"
        title="How the placebo works"
        caption={
          <p>
            Deterministic: no random numbers, so anyone re-running the code gets the same draws. Every step that could learn from returns is
            re-run inside each draw, from the slopes to the grades and the call counts, except the choice of layers: each asset is compared with
            draws of the model chosen this month, and the draws&apos; own choices only count how often chance alone opens the system gate.
          </p>
        }
      >
        <div className="space-y-3 text-[13px] leading-relaxed text-fg-soft">
          <p>
            Each draw keeps every predictor where it is and shifts the outcomes in time by at least {EV.placebo.minOffset} months, wrapping round
            the window. That keeps each series&apos; own persistence, which ordinary shuffling destroys, while breaking the link between today&apos;s
            state and what followed.
          </p>
          {sameDirs(MAIN_DIRS, OTHER_DIRS) ? (
            <p>
              Every test uses every admissible shift, {dirWords(MAIN_DIRS)}: a window of L months gives <span className="whitespace-nowrap">{drawsFormula(MAIN_DIRS)}</span> draws.
            </p>
          ) : (
            <>
              <p>
                <span className="font-medium text-fg">The main tests</span> (the benchmark ladder and each asset, at 1 and 12 months) use every
                admissible shift, {dirWords(MAIN_DIRS)}: a window of L months gives <span className="whitespace-nowrap">{drawsFormula(MAIN_DIRS)}</span> draws.{" "}
                <span className="font-medium text-fg">The recession and inflation odds and the markets-vs-data readouts</span> use every shift,{" "}
                {dirWords(OTHER_DIRS)}, so the same window gives <span className="whitespace-nowrap">{drawsFormula(OTHER_DIRS)}</span>.
              </p>
              {forwardOnly(MAIN_DIRS) ? (
                <p>
                  <span className="font-medium text-fg">Why the main tests shift forward only.</span> An asset&apos;s trend signal is built from its own recent returns. When time is reversed,
                  some months&apos; shifted outcome is a return from the very stretch that month&apos;s trend was built from, so the draw partly
                  overlaps the signal&apos;s own past instead of being unrelated to it. On synthetic data with no real predictability, that made the
                  trend test too cautious: it rejected far less often than its nominal rate, so it would also have missed real effects. Forward
                  shifts alone do not overlap this way
                  {trendNull ? (
                    <>
                      : on the synthetic check below the trend rung now rejects {fmtPct(trendNull.rejection5 * 100)} at a nominal{" "}
                      {fmtPct(EV.calibration.nominal * 100, 0)}
                    </>
                  ) : null}
                  .
                </p>
              ) : null}
              {OTHER_DIRS.length > 1 ? (
              <p>
                The other tests keep both directions. Their outcomes are macro data, not asset returns, so their results were never hidden and were
                seen while the system was built; changing their placebo now would be a change made after seeing results, which pre-registration
                rules out. The change to the main tests was made before any asset-return result was unblinded and is listed under{" "}
                <a href="#versions" className="!text-fg-soft underline decoration-dotted underline-offset-2 hover:!text-fg">
                  Versions
                </a>
                .
              </p>
              ) : null}
            </>
          )}
        </div>
        {draws.length ? (
          <>
            <Sub>Draws in this record</Sub>
            <ul className="divide-y divide-rule border-y border-rule text-[12px]">
              {draws.map((d) => (
                <li key={d.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
                  <span className="min-w-0 text-fg-soft">
                    {d.family ? <span className="font-medium text-fg">{d.family} · </span> : null}
                    <span className="whitespace-nowrap">{fmtMonthSpan(d.window[0], d.window[1])}</span>
                  </span>
                  <span className="tabular-nums text-fg">
                    <span className="font-medium">{fmtCount(d.n)} draws</span>
                    {d.dirs ? <span className="text-muted"> · {d.dirs}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {recordVersionDiffers ? (
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                This record was written by version {record?.meta.version}; the rules described above are version {cfg.version}&apos;s, so its counts
                follow the earlier rules.
              </p>
            ) : null}
          </>
        ) : null}
      </Block>

      <Block
        id="calibration"
        title="Do the tests reject too often when nothing is there?"
        meta={
          oversizeCount ? (
            <span className="tabular-nums">
              {oversizeCount} {oversizeCount === 1 ? "test" : "tests"} over the {fmtPct(EV.calibration.maxRejection * 100)} limit
            </span>
          ) : nullMax != null ? (
            <span className="tabular-nums">
              worst {fmtCalibrationRate(nullMax)} vs limit {CALIBRATION_LIMIT_TEXT}
            </span>
          ) : undefined
        }
        caption={
          <p>
            {calMeta ? `${fmtCount(calMeta.datasets)} synthetic datasets (at least ${EV.calibration.minDatasets} required)` : `At least ${EV.calibration.minDatasets} synthetic datasets`}{" "}
            with the real panel&apos;s length and gaps, persistent predictors (AR(1), φ {EV.calibration.ar1Phi}) and a trend built from the synthetic
            returns, and no true predictability, each run through the whole pipeline{" "}
            {calAtTestDensity
              ? `with the same placebo draws as the real test (every admissible shift, ${dirWords(calDirs)}), so each test is checked at the draw density it actually runs at`
              : `with a reduced set of placebo draws (every ${ordinal(calStride)} admissible shift, ${dirWords(calDirs)})`}
            . A test at a nominal {fmtPct(EV.calibration.nominal * 100, 0)} should pass on about {fmtPct(EV.calibration.nominal * 100, 0)} of them;
            one that passes on more than {fmtPct(EV.calibration.maxRejection * 100)} is oversize. The penalty matches the test&apos;s reach: an
            oversize ladder rung cannot pass, so it cannot open the system gate or feed the forecasts; an asset whose 1-month test is oversize is
            capped at Watch and its card is flagged &ldquo;calibration oversize&rdquo;. Nothing is graded only when the check as a whole fails: the
            file is missing, run for another configuration or method, or too small, or the system gate itself opens on more than{" "}
            {fmtPct(EV.calibration.maxRejection * 100)} of the noise datasets. The check uses synthetic data only
            {EV.calibration.file.startsWith("data/") ? (
              <>
                , and its result is committed with the data (<span className="break-all font-mono text-[11px]">{EV.calibration.file}</span>), so every
                build, the scheduled ones included, grades against the same check
              </>
            ) : null}
            .{runRule ? ` Run rule: ${sentenceCase(runRule)}` : ""}
          </p>
        }
      >
        {record ? (
          <>
            {calMeta ? (
              <KeyFacts
                className="mb-4 border-b border-rule pb-4"
                items={[
                  { label: "Datasets run", value: fmtCount(calMeta.datasets), note: `at least ${EV.calibration.minDatasets} required` },
                  {
                    label: "Result",
                    value: calMeta.pass ? "Passes" : "Fails",
                    note: calMeta.accepted ? "accepted by the build's calibration gate" : "not accepted by the build's calibration gate, so nothing is graded",
                  },
                  {
                    label: "Oversize tests",
                    value: calMeta.accepted ? fmtCount(oversizeCount) : "—",
                    note: !calMeta.accepted
                      ? "not applied: nothing is graded"
                      : oversizeCount
                        ? `over the ${fmtPct(EV.calibration.maxRejection * 100)} limit; each penalised below`
                        : `every test within the ${fmtPct(EV.calibration.maxRejection * 100)} limit`,
                  },
                  {
                    label: "System gate",
                    value: calMeta.systemGate ? fmtPct(calMeta.systemGate.rejection5 * 100) : "—",
                    note: calMeta.systemGate
                      ? calMeta.systemGate.calibrated
                        ? `of null datasets opened the gate falsely${gateDesign != null ? `; built to hold ${fmtPct(gateDesign * 100)}` : ""}`
                        : "not calibrated: refused at the production draw density"
                      : "no system-gate result in the file",
                  },
                  {
                    label: "Run",
                    value: <span className="whitespace-nowrap">{/^\d{4}-\d{2}-\d{2}/.test(calMeta.createdAt) ? fmtRunTime(calMeta.createdAt) : calMeta.createdAt}</span>,
                    note: (
                      <>
                        {/^\d{4}-\d{2}-\d{2}T/.test(calMeta.createdAt) && calMeta.createdAt < now.meta.generatedAt && src?.kind !== "fixture"
                          ? `completed before the unblinded run (generated ${fmtRunTime(now.meta.generatedAt)}); `
                          : ""}
                        method <span className="break-all font-mono text-[10px]">{calMeta.method}</span>, {calStride === 1 ? "every" : `every ${ordinal(calStride)}`} admissible shift,{" "}
                        {dirWords(calDirs)}
                      </>
                    ),
                  },
                ]}
              />
            ) : null}
            {record.nullSize.length ? null : (
              <p className="text-[12px] text-muted">No null-size result in this record. Without a passing check the build refuses to grade.</p>
            )}
            {oversizeList.length ? (
              <div className="mb-4">
                <Sub>Oversize tests and what they cost</Sub>
                <ul className="space-y-2">
                  {oversizeList.map((o) => (
                    <li key={o.test} className="border-b border-rule pb-2 text-[12px] leading-relaxed">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium text-fg">{testName(o.test)}</span>
                        <span className="tabular-nums text-fg">
                          passed {fmtCalibrationRate(o.rejection5)} on pure noise <span className="text-muted">· limit {CALIBRATION_LIMIT_TEXT}</span>
                        </span>
                      </span>
                      <span className="block text-fg-soft">{sentenceCase(o.consequence)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] leading-snug text-muted">
                  In the corrections for testing several things at once (across the assets, and across the ladder rungs), an oversize test still
                  counts, but as if it had found nothing, so it cannot make another asset&apos;s or rung&apos;s bar easier to clear. Its own figures
                  are shown as it scored them.
                </p>
              </div>
            ) : null}
            <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              {record.nullSize.map((n) => {
                const over = isOversize(n.test);
                const overRate = oversizeList.find((o) => o.test === n.test)?.rejection5 ?? null;
                return (
                  <li key={n.test} className="flex items-center justify-between gap-3 border-b border-rule py-1.5 text-[12px]">
                    <span className="text-fg-soft">
                      {testName(n.test)}
                      {over ? <span className="text-muted"> · oversize</span> : null}
                    </span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums text-fg">
                      <CheckGlyph ok={!over && n.rejection5 <= EV.calibration.maxRejection} />
                      {fmtCalibrationRate(overRate ?? n.rejection5)}
                    </span>
                  </li>
                );
              })}
            </ul>
            {gateFloor != null && mainDraws != null && ladderFamily?.alpha != null ? (
              <p className="mt-4 border-t border-rule pt-3 text-[13px] leading-relaxed text-fg-soft">
                <span className="font-medium text-fg">Why the draw density matters. </span>
                The main tests have {fmtCount(mainDraws)} draws, so the smallest p a ladder rung can reach is 1 in {fmtCount(mainDraws + 1)}. After the ×
                {cfg.specSearch.kSpec} search penalty and Holm&apos;s adjustment for {ladderFamily.tests} rungs, that is {num(gateFloor, 3)},{" "}
                {gateFloor <= ladderFamily.alpha
                  ? `under the ${num(ladderFamily.alpha, 2)} bar, so the system gate can open.`
                  : `above the ${num(ladderFamily.alpha, 2)} bar, so no rung can pass and the system gate stays shut.`}
                {calAtTestDensity && gateFloor <= ladderFamily.alpha
                  ? " Checking at the same density tests the gate and the per-asset tests as they actually run; a much thinner draw set could not reach the bar at all, so it could not check the gate."
                  : ""}
              </p>
            ) : null}
            {barRows.length ? (
              <>
                <Sub>Family-wise bars on the same noise</Sub>
                <p className="mb-1 text-[11px] leading-snug text-muted">
                  How often each bar opened on the noise datasets, beside the rate it is built to hold. Only the system gate is held to the{" "}
                  {fmtPct(EV.calibration.maxRejection * 100)} limit; the others are reported.
                </p>
                <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                  {barRows.map((f) => (
                    <li key={f.family} className="flex items-center justify-between gap-3 border-b border-rule py-1.5 text-[12px]">
                      <span className="text-fg-soft">{testName(f.family)}</span>
                      <span className="text-right tabular-nums text-fg">
                        {ratePct(f.rejection5)}
                        {f.designLevel != null ? <span className="text-muted"> · built for {ratePct(f.designLevel)}</span> : null}
                        {f.n != null ? <span className="text-muted"> · {fmtCount(f.n)} runs</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {floorRows.length ? (
              <>
                <Sub>How often a p value sits at its floor</Sub>
                <p className="mb-1 text-[11px] leading-snug text-muted">
                  The share of tests on the noise datasets whose placebo p was the smallest it can be, beside the share expected if every draw were a
                  fresh, independent test
                  {calFloorDraws != null
                    ? ` (1 in ${fmtCount(calFloorDraws + 1)}, from the calibration's ${fmtCount(calFloorDraws)} draws${mainDraws != null && mainDraws !== calFloorDraws ? `; this month's tests have ${fmtCount(mainDraws)}` : ""})`
                    : ""}
                  . Reported, not gated.
                </p>
                <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                  {floorRows.map((f) => (
                    <li key={f.family} className="flex items-center justify-between gap-3 border-b border-rule py-1.5 text-[12px]">
                      <span className="text-fg-soft">{testName(f.family)}</span>
                      <span className="text-right tabular-nums text-fg">
                        {ratePct(f.rejection5)}
                        {f.designLevel != null ? <span className="text-muted"> · expected {ratePct(f.designLevel)}{oneIn(f.designLevel)}</span> : null}
                        {f.n != null ? <span className="text-muted"> · {fmtCount(f.n)} tests</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {byTargetSet.length ? (
              <>
                <Sub>Asset tests under one signal set</Sub>
                <p className="mb-1 text-[11px] leading-snug text-muted">
                  Each asset&apos;s 1-month test is checked under five signal sets (each ladder rung alone, and all four together), and its row above
                  pools the five. A month&apos;s test runs under one set only, so here is each set on its own. Reported, not gated: the{" "}
                  {CALIBRATION_LIMIT_TEXT} limit applies to the pooled row.
                </p>
                {setAbove.length ? (
                  <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                    {setAbove.map((b) => (
                      <li key={`${b.target}:${b.set}`} className="flex items-center justify-between gap-3 border-b border-rule py-1.5 text-[12px]">
                        <span className="text-fg-soft">
                          {TARGET_SHORT[b.target]}, {setWords(b.set)}
                          {b.set === thisMonthSet ? <span className="text-muted"> · this month&apos;s set</span> : null}
                        </span>
                        <span className="text-right tabular-nums text-fg">
                          {fmtCalibrationRate(b.rejection5)}
                          <span className="text-muted">
                            {" "}
                            · limit {CALIBRATION_LIMIT_TEXT} · {fmtCount(b.n)} datasets
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] text-fg-soft">
                    Under every single set, each asset&apos;s test stays within the {CALIBRATION_LIMIT_TEXT} limit ({fmtCount(byTargetSet.length)} checks).
                  </p>
                )}
              </>
            ) : null}
            <p className="mt-4 border-t border-rule pt-3 text-[13px] leading-relaxed text-fg-soft">
              <span className="font-medium text-fg">
                {floorWithDesign.length && !floorOver.length ? "Does a p value at its floor overstate the evidence? " : "Why a p value at its floor overstates the evidence. "}
              </span>
              Adjacent placebo shifts are nearly the same test: they share all but a few months, so the draws can behave like far fewer independent
              ones.{" "}
              {floorWithDesign.length ? (
                <>
                  {floorSentence(floorWithDesign, oneIn)} {floorVerdict(floorWithDesign, floorOver)}
                </>
              ) : (
                "In the design's synthetic pilots a test landed on its smallest possible p about five times as often as its nominal 1 in D + 1."
              )}
              {sysRate != null && gateDesign != null ? (
                <>
                  {" "}
                  The system gate opened on {ratePct(sysRate)} of the noise datasets, against the {ratePct(gateDesign)} it is built to hold
                  {gateOver ? ": more often than designed." : ": within that level."}
                </>
              ) : null}{" "}
              {floorOver.length || !floorWithDesign.length
                ? "So a placebo p at its floor is weaker evidence than its value suggests."
                : gateOver
                  ? "So the gate's nominal level understates how often it opens on noise."
                  : "So in this check a p at its floor is not weaker evidence than its value suggests."}{" "}
              {sysRate != null && gateDesign != null
                ? `The calibration accepts the gate if it opens on no more than ${CALIBRATION_LIMIT_TEXT} of noise datasets. It measured ${ratePct(sysRate)}, so it is ${sysRate <= CALIBRATION_BAR.max ? "accepted" : "not accepted"}${sysRate > gateDesign ? `, but that is about ${num(sysRate / gateDesign, 1)} times the ${ratePct(gateDesign)} it was designed for` : ""}.`
                : `The calibration accepts the gate if it opens on no more than ${CALIBRATION_LIMIT_TEXT} of noise datasets.`}
            </p>
            {loneFloor != null && mainDraws != null ? (
              <p id="lone-asset" className="mt-4 scroll-mt-16 border-t border-rule pt-3 text-[13px] leading-relaxed text-fg-soft">
                <span className="font-medium text-fg">One asset on its own. </span>
                Moderate needs a Benjamini-Hochberg q of at most {num(qBar, 2)} across the {nAssets} assets, after the ×{kSpec} penalty. An asset
                that beats every one of the {fmtCount(mainDraws)} draws while the other {nAssets - 1} show nothing gets q = {kSpec} × {nAssets} /{" "}
                {fmtCount(mainDraws + 1)} = {num(loneFloor, 3)},{" "}
                {loneFloor <= qBar
                  ? "within the bar, so a single asset can reach Moderate."
                  : `above the bar, so no asset can reach Moderate alone: it takes at least two assets that each beat every draw, or more that nearly do (an asset whose test fires too often on pure noise does not count). A lone asset can first qualify at ${fmtCount(loneFirst)} draws${loneFirstMonth ? `, from decision month ${fmtMonth(loneFirstMonth)}` : ""}.`}{" "}
                Strong also needs {EV.grades.strong.liveMonthsMin} live months, so it cannot appear before {fmtMonth(EV.grades.strong.earliestDecisionMonth)}.
              </p>
            ) : null}
            <p className="mt-4 border-t border-rule pt-3 text-[13px] leading-relaxed text-fg-soft">
              <span className="font-medium text-fg">The old rule, for comparison. </span>
              The previous Signals page flagged a reading when |t| ≥ 2.5 (Newey-West), nominally a {fmtPct(record.oldRuleCalibration.nominal * 100, 2)}{" "}
              false-positive rate. Under this placebo it passes {fmtPct(record.oldRuleCalibration.placebo * 100)} of the time, about{" "}
              {num(record.oldRuleCalibration.placebo / record.oldRuleCalibration.nominal, 1)} times its nominal rate, before counting how many readings
              it was applied to.
            </p>
          </>
        ) : (
          <p className="text-[12px] text-muted">{recordMissing}</p>
        )}
      </Block>

      <Block
        id="power"
        title="How large an effect the tests can see"
        caption={
          <p>
            A known effect of each size is injected into real outcomes and run against the real placebo bar for that test, penalty and family-wise
            control included, on up to {EV.power.maxDraws} shifts per size (every {EV.power.offsetStride === 1 ? "admissible shift" : `${ordinal(EV.power.offsetStride)} admissible shift`},{" "}
            {dirWords(EV.power.directions)}). Power is the share of runs that pass. Detectable: the smallest effect found{" "}
            {fmtProb(EV.power.mdePower)} of the time. Effects below it are found less than {fmtProb(EV.power.mdePower)} of the time, often far less,
            so small real effects will usually be missed at this depth of history. A test that fires too often on pure noise cannot pass, so its
            power is 0.
          </p>
        }
      >
        {record && record.power.length ? <PowerGrid power={record.power} mde={record.mde} testLabel={testName} /> : <p className="text-[12px] text-muted">{record ? "No power table in this build." : recordMissing}</p>}
      </Block>

      <Block
        id="data"
        title="Data depth"
        meta={record ? `${new Set(record.dataDepth.map((d) => d.input)).size} inputs` : undefined}
        caption={
          <p>
            Decision month D uses each input&apos;s observation month as shown: D minus 1 for macro releases, D for market data, D minus 6 for Shiller
            earnings. Before ALFRED vintages exist, payrolls, unemployment and industrial production use the latest data with the same lag (pseudo
            real time), so each has two rows; that warm-up is never scored. The NBER recession dates are known only later and are used for outcomes
            and chart shading, never as an input.
          </p>
        }
      >
        {record ? <ResponsiveTable columns={depthCols} rows={record.dataDepth} rowKey={(d) => `${d.input}-${d.vintage}`} caption="Data depth per input" /> : null}
      </Block>

      <Block
        id="splices"
        title="Splices"
        meta={record ? `${record.splices.filter((s) => s.pass).length} of ${record.splices.length} pass` : undefined}
        caption={
          <p>
            Long academic series are joined to tradable or current ones where both exist. Each join is checked on the overlap: below its minimum
            correlation it fails closed and the asset or input is stale. Tracking error is the annualised standard deviation of the monthly
            difference.
          </p>
        }
      >
        {record ? <ResponsiveTable columns={spliceCols} rows={record.splices} rowKey={(s) => s.id} caption="Splices with overlap statistics" breakpoint="lg" /> : null}
      </Block>

      <Block id="licensing" title="Licensing">
        <p className="text-[13px] leading-relaxed text-fg-soft">
          The repository is public. Raw data from Ken French, AQR, Goyal (Ibbotson/CRSP-derived), Shiller, Moody&apos;s (via FRED), ICE (the dollar
          index), the Bank of England and Yahoo are cached for the build and never committed. Only derived statistics are published: z-scores to 2
          decimals, scores to 0.1, probabilities, spell aggregates over at least 3 months rounded to 0.5 pp, histograms and test statistics. A
          no-leak check compares every published monthly series with the cached returns. The site&apos;s owner reports that AQR and the Federal
          Reserve Bank of St. Louis (FRED) have consented to this use (December 2026), and has directed the use of every AQR dataset, including
          publishing derived statistics, and of FRED&apos;s datasets. FRED&apos;s consent is read as covering FRED&apos;s own content: it cannot license
          series FRED redistributes for other owners, such as Moody&apos;s yields, which are used on the owner&apos;s decision
          rather than under their owners&apos; licence. The OECD series v2 reads through FRED are used under the OECD&apos;s terms. Where the
          OECD attributes an interest rate to a benchmark whose administrator restricts reuse (such as EURIBOR or LIBOR), the rate is used on
          the owner&apos;s decision, not under its administrator&apos;s licence, and only derived statistics are published.
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-soft">
          This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.
        </p>
      </Block>

      <Block
        id="versions"
        title="Versions and changes"
        caption={
          <p>
            Version rules. Bug fixes and new data sources: {cfg.specSearch.versionRules.bugfixOrDataSource}. Any loosening of a gate, threshold or
            family: {cfg.specSearch.versionRules.loosening}. Anything else: {cfg.specSearch.versionRules.anyOtherChange}.
          </p>
        }
      >
        {record ? (
          <>
            <ul className="divide-y divide-rule border-y border-rule text-[12px]">
              {record.variantLog.map((v, i) => (
                // Several entries can share a version and a date (the pre-unblinding fixes), so the index keeps keys unique.
                <li key={`${i}-${v.version}-${v.date}`} className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[5rem_6.5rem_minmax(0,1fr)_5rem]">
                  <span className="font-semibold text-fg">v{v.version}</span>
                  <span className="tabular-nums text-muted">{v.date}</span>
                  <span className="min-w-0 text-fg-soft [overflow-wrap:anywhere]">{v.change}</span>
                  <span className="tabular-nums text-muted sm:text-right">K_spec {v.kSpec}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-muted">
              {/^\d{4}-\d{2}-\d{2}$/.test(record.meta.unblindedAt)
                ? `First production run (unblinded): ${fmtDayYear(record.meta.unblindedAt)}, New York time. Later builds carry a new code hash when page wording in the engine changes; a rebuild of the same month must reproduce the same statistics. The engine version, the calibration it was checked against and the one hand correction (a variant-log date) are recorded in lib/regime/ENGINE.md under "The unblinded run".`
                : `Not unblinded yet: ${record.meta.unblindedAt}.`}
            </p>
          </>
        ) : null}
      </Block>

      <Block
        id="live-log"
        title="The live log"
        meta={log ? `${log.entries.length} ${log.entries.length === 1 ? "month" : "months"}` : regimeFileState("log") === "failed" ? "Not readable" : "0 months"}
        caption={
          <p>
            Written once per official decision month from {fmtMonth(cfg.liveLogStart)}, early in the following month, and never changed. The log holds
            every score, call, Watch item and regime probability; live statistics on the other pages are computed only from these entries.
          </p>
        }
      >
        {log && log.entries.length ? (
          <ResponsiveTable columns={logCols} rows={[...log.entries].reverse()} rowKey={(e) => e.decisionMonth} caption="Live log" breakpoint="lg" dense />
        ) : regimeFileState("log") === "failed" ? (
          <p className="text-[13px] text-fg-soft">Hidden: the live log file (regime-log.json) failed its checks for this build.</p>
        ) : (
          <p className="text-[13px] text-fg-soft">
            No live month logged yet. The first entry is the {fmtMonth(cfg.liveLogStart)} decision, written in early January 2027.
          </p>
        )}
      </Block>

      <Block
        id="checks"
        title="Cross-file checks"
        meta={crossFile.length ? `${crossFile.length} ${crossFile.length === 1 ? "disagreement" : "disagreements"}` : "All agree"}
        caption={
          <p>
            The same number is stored in more than one of the four files (this month&apos;s output, the history, the record and the live log). Each
            check compares two stored values; nothing is recomputed. A disagreement means one file is stale or wrong: the pages show each number
            as published and list the disagreement here.
          </p>
        }
      >
        {crossFile.length ? (
          <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-fg-soft">
            {crossFile.map((line, i) => (
              <li key={i}>{tidy(line)}</li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-fg-soft">
            Every cross-file check passes: the history&apos;s last month against this month&apos;s odds, readouts and scores; grades, badges,
            call records and calibration caps against the record; and the run&apos;s configuration hash, version, placebo window, chance meter,
            Watch count and statistics examined in both files.
          </p>
        )}
      </Block>

      <Block id="omitted" title="Omitted in v1" meta={<Tag kind="context">Scope</Tag>}>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-soft">
          <li>
            <span className="font-medium text-fg">No month-to-date reading.</span> The page shows the last official month only; nothing is
            estimated from partial-month data.
          </li>
          <li>
            <span className="font-medium text-fg">No RTDSM cross-check.</span> ALFRED is the single source of real-time vintages; the Philadelphia
            Fed&apos;s real-time data set is not used to check it.
          </li>
          <li>
            <span className="font-medium text-fg">One macro source.</span> FRED and ALFRED only, with no BLS or H.15 fallback: if they cannot be
            reached, the official month is held rather than filled from elsewhere.
          </li>
          <li>
            <span className="font-medium text-fg">No byte-for-byte rebuild check in CI.</span> Inputs are hashed and a determinism unit test runs,
            but CI does not rebuild and compare every output.
          </li>
        </ul>
      </Block>

      <Block id="risks" title="Known limits">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-fg-soft">
          <li>
            <span className="font-medium text-fg">Thin history.</span> About 6 recessions, 8 inflation surges and 12 hiking cycles since 1972.
            Real but small effects will be missed by design.
          </li>
          <li>
            <span className="font-medium text-fg">A seen history.</span> Every design pilot saw 1970–2026; the ×{cfg.specSearch.kSpec} penalty
            is a crude correction, and the live log is the only clean test.
          </li>
          <li>
            <span className="font-medium text-fg">Real-time fidelity.</span> Without an RTDSM cross-check, errors in the ALFRED reconstruction go
            unchecked. Shiller earnings and academic return series are rebuilt over time.
          </li>
          <li>
            <span className="font-medium text-fg">Trend dominance.</span> An asset&apos;s own trend is built from its past returns; trend calls
            whipsaw at turning points.
          </li>
          <li>
            <span className="font-medium text-fg">Breaks.</span> Pre-1980 policy, the zero-bound years and a price-only dollar index. Growth and
            inflation levels against the last 10 years can label eras.
          </li>
          <li>
            <span className="font-medium text-fg">Too short to grade.</span> {cfg.ungraded.list.map((u) => u.label).join(", ")} are listed but not
            scored.
          </li>
        </ul>
      </Block>

      <ClickInFoot current="method" />
    </div>
  );
}
