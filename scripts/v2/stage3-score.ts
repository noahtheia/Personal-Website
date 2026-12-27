// Stage 3's results from confirm-mode panels (research/v2/PROTOCOL.md amendments
// A28, A33 (a) to (d), (f), (g) and (j), A34 (b) and A36): every score, its
// placebo p, Holm over the short list, the same-sign rule, (d)'s reported lines
// and the combined book. It reads no file: scripts/v2/stage3.ts gives it the
// panels and the frozen config, and keeps the monthly series through `save`.
// The dry run and the tests give it synthetic panels.

import { bookLines, calibrationLine, centreAndTail, equalCountBins, holmRows, nullPassRates, sameSign, scoredPairs, type CalibrationLine, type EqualCountBin, type HolmRow, type NullPass, type Slope } from "../../lib/v2/lab/confirm.ts";
import { combineSleeves, combinedLargestMonth, combinedStats, sleeveCorrelations, sleeveStats, type CombinedStats, type SleeveBook, type SleeveCorrelation, type SleeveStats } from "../../lib/v2/lab/combined.ts";
import { bookSeries, pearsonByMonth, statsBounds, type MonthValue } from "../../lib/v2/lab/diagnostics.ts";
import type { TrialMetrics, TrialSpec } from "../../lib/v2/lab/ledger.ts";
import type { ForecastMetrics } from "../../lib/v2/lab/metrics.ts";
import { deflatedSharpe, probabilisticSharpe, trialSharpeVariance, type BookStats } from "../../lib/v2/lab/portfolio.ts";
import type { ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Month, PanelId, QuarantinedPanel } from "../../lib/v2/types.ts";
import { ledgerMismatches, seriesOf } from "./a33-diagnostics.ts";
import { buildSleeves, combinedMetrics, singleSleeveProblems, type RebuiltEntry } from "./combined-book.ts";
import { finiteOrNull, ledgerMetrics, POST_HOC_A33_LABEL, sameNumber } from "./explore.ts";
import type { FrozenConfig, FrozenEntry } from "./stage3-config.ts";
import type { CenturyCheck, Stage3PanelId } from "./stage3-inputs.ts";
import { buildSet, explorationSet, placebo, scoreSet, type Placebo, type SetKind, type SetScore, type Stage3Set } from "./stage3-sets.ts";
import { CAVEATS, SAME_SIGN_EFFECT, type Prediction } from "./stage3-text.ts";

const MONTHS_A_YEAR = 12;
/** A33 (b): the correlations and levels the broad set's pass rates are given at. */
export const PASS_RATE_RHOS = [0.3, 0.5, 0.7, 0.8] as const;
export const PASS_RATE_LEVELS = [0.05, 0.01] as const;

/** Keeps one text in the run's git-ignored cache; the report records its SHA-256. */
export type Save = (file: string, text: string, holds: string) => { file: string; sha256: string; bytes: number };

/** A maximum drawdown, or NaN where compounded wealth reached zero or less: a percentage fall has no meaning after that (A36 (j)). */
export const definedDrawdown = (dd: number): number => (dd < 1 ? dd : NaN);
const LOST = "a maximum drawdown is not defined where 1 + the book's return was at or below 0 in some month (A36 (j))";
const lost = (...dds: number[]) => (dds.some((dd) => dd >= 1) ? LOST : null);
const bookStats = (s: BookStats): BookStats => ({ ...s, maxDrawdown: definedDrawdown(s.maxDrawdown), netMaxDrawdown: definedDrawdown(s.netMaxDrawdown) });

const jsonNumbers = <T>(x: T): T => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "number" ? finiteOrNull(v) : v))) as T;

// ---------------------------------------------------------------------------
// One score
// ---------------------------------------------------------------------------

export type ScoreRecord = {
  /** Its name in the report: "entry-1", "entry-5-broad", "entry-1-variant", ... */
  key: string;
  entry: number;
  specHash: string;
  set: SetKind;
  /** Whether its p enters Holm; every other score is reported only. */
  decides: boolean;
  variant: boolean;
  label: string;
  /** Why the set could not be scored; null otherwise. */
  notScored: string | null;
  members: { set: number; explored: number; heldOut: number; withReturns: number; leftOut: Stage3Set["leftOut"] } | null;
  /** W, and the set's calendar. */
  windowStart: Month | null;
  calendar: [Month, Month] | null;
  /** Broad set: explored member-months whose z is masked because the event would reach 1964-01. */
  maskedMemberMonths: number | null;
  forecast: ForecastMetrics | null;
  calibration: CalibrationLine | null;
  equalCountBins: EqualCountBin[] | null;
  centreSlope: Slope | null;
  tailSlope: Slope | null;
  /** A33 (c)'s slope: b at the last month of the set's calendar. */
  slope: { month: Month; b: number | null } | null;
  placebo: Placebo;
  /** Section 1's edge figures. dsr is deflated by the entry's family (A36 (d)); psr counts this score as one trial. */
  book: BookStats | null;
  /** Why a maximum drawdown of the book is missing; null when none is. */
  drawdownNote: string | null;
  deflation: { trials: number; sharpeVariance: number };
  buyAndHold: BookStats | null;
  costLines: { netSharpeTwiceCost: number; netSharpeWithDrift: number; driftNote: string | null } | null;
  /** A33 (d)7. The member's own return stays in the cache. */
  largestMonth: { month: Month; gross: number; member: string | null; series: string | null; weight: number | null; netSharpeWithoutMonth: number } | null;
  series: { file: string; sha256: string; bytes: number; months: number } | null;
};

export type Scored = { record: ScoreRecord; score: SetScore | null };

type Job = { key: string; entry: FrozenEntry; set: SetKind; variant: boolean; decides: boolean };

/** Every score of the run, the deciding ones first (A33 (a), (b) and (g), A34 (b), A36 (b)). */
export function stage3Jobs(entries: readonly FrozenEntry[]): Job[] {
  const jobs = entries.flatMap((entry): Job[] => {
    const sets: SetKind[] = [entry.stage3.decides, ...entry.stage3.reported];
    return [false, ...(entry.variant ? [true] : [])].flatMap((variant) => sets.map((set, k) => ({ key: `entry-${entry.entry}${k ? `-${set}` : ""}${variant ? "-variant" : ""}`, entry, set, variant, decides: !variant && k === 0 })));
  });
  return [...jobs.filter((j) => j.decides), ...jobs.filter((j) => !j.decides)];
}

const cacheAbout = "Signals v2, Stage 3. Kept in the git-ignored cache under owner's answer 4 (v2 publishes only statistics of its books, R5); research/v2/stage3.json records this file's SHA-256. Not for publication.";

function scoreJob(job: Job, panel: QuarantinedPanel, save: Save, onDraw?: (k: number, D: number) => void): Scored {
  const { entry, variant } = job;
  const spec: TrialSpec = variant ? entry.variant!.spec : entry.spec;
  const hash = variant ? entry.variant!.specHash : entry.specHash;
  const deflation = variant ? entry.variant!.deflation : entry.exploration.deflation;
  const base = { key: job.key, entry: entry.entry, specHash: hash, set: job.set, decides: job.decides, variant, label: variant ? `${POST_HOC_A33_LABEL}; reported only` : job.decides ? entry.label : `${entry.label}; reported only`, deflation };
  const built = buildSet(panel, job.set, { variant });
  if (!built.set) {
    const p: Placebo = { p: null, note: built.notScored, e: null, n: null, pNetSharpe: null, draws: null, reach: NaN, window: null };
    return { record: { ...base, notScored: built.notScored, members: null, windowStart: null, calendar: null, maskedMemberMonths: null, forecast: null, calibration: null, equalCountBins: null, centreSlope: null, tailSlope: null, slope: null, placebo: p, book: null, drawdownNote: null, buyAndHold: null, costLines: null, largestMonth: null, series: null }, score: null };
  }
  const { set } = built;
  const s = scoreSet(set, spec, deflation);
  if (s.specHash !== hash) throw new Error(`stage 3: ${job.key}'s spec hashes to ${s.specHash.slice(0, 12)}, not ${hash.slice(0, 12)}`);
  const { months, members } = set.panel;
  const T = months.length;
  const ids = members.map((m) => m.id);
  const pairs = scoredPairs(s.fc, ids, set.from);
  if (pairs.length !== s.forecast.n) throw new Error(`stage 3: ${job.key}: ${pairs.length} scored pairs, but the forecast's metrics count ${s.forecast.n}`);
  const { centre, tail } = centreAndTail(pairs);
  const lines = bookLines({ book: s.book, excess: s.excess, ids, months, range: s.range });
  const [a, b] = statsBounds(T, s.range);
  const rows = bookSeries(s.book, a, b).map((r) => [months[r.s], r.gross, r.net, r.turnover]);
  const top = lines.largestMonth;
  const kept = save(`${job.key}-${hash.slice(0, 12)}.json`, `${JSON.stringify({ about: cacheAbout, specHash: hash, set: job.set, variant, columns: ["month", "gross", "net", "turnover"], rows, largestMonth: top })}\n`, `${job.key}'s monthly gross and net returns and turnover, and its largest month's member return`);
  return {
    record: {
      ...base,
      notScored: null,
      members: { set: members.length, explored: set.explored.filter(Boolean).length, heldOut: set.explored.filter((x) => !x).length, withReturns: members.filter((m) => m.excess.some((v) => Number.isFinite(v))).length, leftOut: set.leftOut },
      windowStart: set.windowStart,
      calendar: [months[0], months[T - 1]],
      maskedMemberMonths: job.set === "broad" ? s.masked : null,
      forecast: s.forecast,
      calibration: calibrationLine(pairs),
      equalCountBins: equalCountBins(pairs),
      centreSlope: centre,
      tailSlope: tail,
      slope: { month: months[T - 1], b: finiteOrNull(s.fc.b[T - 1]) },
      placebo: placebo(s, onDraw),
      book: bookStats(s.book.stats),
      drawdownNote: lost(s.book.stats.maxDrawdown, s.book.stats.netMaxDrawdown),
      buyAndHold: s.buyAndHold && bookStats(s.buyAndHold),
      costLines: { netSharpeTwiceCost: lines.netSharpeTwiceCost, netSharpeWithDrift: lines.netSharpeWithDrift, driftNote: lines.driftNote },
      largestMonth: top && { month: top.month, gross: top.gross, member: top.member, series: top.member ? seriesOf(set.panel.id, top.member) : null, weight: top.weight, netSharpeWithoutMonth: top.netSharpeWithoutMonth },
      series: { ...{ file: kept.file, sha256: kept.sha256, bytes: kept.bytes }, months: rows.length },
    },
    score: s,
  };
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

export type Verdict = {
  entry: number;
  specHash: string;
  label: string;
  verdict: "confirmed" | "not confirmed";
  /** Every condition that failed. */
  failed: string[];
  holm: HolmRow;
  /** Why it has no p, and so p' = 1; null otherwise. */
  noP: string | null;
  sameSign: { decides: boolean; exploration: number; heldOut: number | null; holds: boolean };
  /** The result beside its row of A33 (j). */
  prediction: Prediction;
  result: { bss: number | null; netSharpe: number | null };
};

/** Holm over the entries' deciding p, then the same-sign rule (A33 (c) and (h), A34 (b), A36 (c)). */
export function decide(config: Pick<FrozenConfig, "entries" | "holm" | "predictions">, records: readonly ScoreRecord[]): Verdict[] {
  const own = config.entries.map((e) => {
    const r = records.filter((x) => x.entry === e.entry && x.decides);
    if (r.length !== 1) throw new Error(`stage 3: entry ${e.entry} has ${r.length} deciding scores`);
    return r[0];
  });
  const rows = holmRows(
    config.entries.map((e, i) => ({ entry: e.entry, p: own[i].placebo.p, multiplier: e.stage3.multiplier })),
    config.holm.level,
  );
  return config.entries.map((e, i): Verdict => {
    const r = own[i];
    const heldOut = r.slope?.b ?? null;
    const holds = sameSign(e.exploration.slope.b, heldOut);
    const failed: string[] = [];
    if (r.placebo.p === null) failed.push(`no placebo p (${r.placebo.note}), so p' = 1`);
    if (!rows[i].rejected) failed.push(rows[i].pPrime <= rows[i].bar ? "Holm stopped at an entry before it" : "p' is above its Holm bar");
    if (e.stage3.sameSignDecides && !holds) failed.push("the held-out slope does not have the exploration slope's sign");
    const prediction = config.predictions.entries.find((p) => p.entry === e.entry);
    if (!prediction) throw new Error(`stage 3: A33 (j) has no row for entry ${e.entry}`);
    return {
      entry: e.entry,
      specHash: e.specHash,
      label: e.label,
      verdict: failed.length ? "not confirmed" : "confirmed",
      failed,
      holm: rows[i],
      noP: r.placebo.p === null ? r.placebo.note : null,
      sameSign: { decides: e.stage3.sameSignDecides, exploration: e.exploration.slope.b, heldOut, holds },
      prediction,
      result: { bss: r.forecast ? finiteOrNull(r.forecast.bss) : null, netSharpe: r.book ? finiteOrNull(r.book.netSharpe) : null },
    };
  });
}

/** The list's result beside A33 (j)'s odds, which are for a Holm pass: whether Holm rejects any entry, and whether any is confirmed (A36 (j)). */
export const atLeastOne = (predicted: FrozenConfig["predictions"]["atLeastOne"], verdicts: readonly Pick<Verdict, "verdict" | "holm">[]) => ({
  predicted,
  predictedEvent: "Holm rejects at least one entry, before the same-sign rule",
  holmRejectsAny: verdicts.some((v) => v.holm.rejected),
  anyConfirmed: verdicts.some((v) => v.verdict === "confirmed"),
});

// ---------------------------------------------------------------------------
// The combined book
// ---------------------------------------------------------------------------

export type CombinedRecord = {
  specHash: string;
  signal: string;
  label: string;
  /** dsr: over family H's two exploration trials; psr: this book as one trial (A36 (d)). */
  book: CombinedStats & { dsr: number; psr: number };
  /** Why a maximum drawdown of the book is missing; null when none is. */
  drawdownNote: string | null;
  sleeves: (SleeveStats & { shareCut: number })[];
  netReturnCorrelations: SleeveCorrelation[];
  largestMonth: { month: Month; gross: number; panel: PanelId | null; member: string | null; series: string | null; weight: number | null; netSharpeWithoutMonth: number } | null;
  series: { file: string; sha256: string; bytes: number; months: number };
};

/** An entry's held weights on its set, for its sleeve; without a score it holds nothing (A36 (e)). */
function rebuilt(s: SetScore | null, panel: Pick<QuarantinedPanel, "id" | "months" | "publicationGap">): RebuiltEntry {
  if (s) return { panel: s.set.panel, book: s.book, holdings: { members: s.set.panel.members.map((m) => m.id), excess: s.excess, book: s.book } };
  const none = () => new Float64Array(panel.months.length).fill(NaN);
  const book = { gross: none(), net: none(), turnover: none(), weights: [] };
  return { panel, book, holdings: { members: [], excess: [], book } };
}

/** Family H's two books from the entries' books (A33 (f), A34 (c)); each sleeve of one entry must be that entry's own book. */
function combinedBooks(config: Pick<FrozenConfig, "combinedBook">, books: ReadonlyMap<string, RebuiltEntry>) {
  return config.combinedBook.specs.map(({ specHash, spec }) => {
    const capMultiple = spec.extra === null ? null : (spec.extra.capMultiple as 3);
    const sleeves = buildSleeves(spec.sleeves!, books, capMultiple);
    if (capMultiple === null) {
      const bad = singleSleeveProblems(sleeves, spec.sleeves!, books);
      if (bad.length) throw new Error(`stage 3: ${bad.join("; ")}`);
    }
    const book = combineSleeves(sleeves);
    return { specHash, spec, book, stats: combinedStats(book) };
  });
}

function combinedRecords(config: Pick<FrozenConfig, "combinedBook">, books: ReadonlyMap<string, RebuiltEntry>, save: Save): CombinedRecord[] {
  const V = trialSharpeVariance(config.combinedBook.specs.map((s) => s.exploration.grossSharpe!)) / MONTHS_A_YEAR;
  return combinedBooks(config, books).map(({ specHash, spec, book, stats }): CombinedRecord => {
    const one = { sharpe: stats.gross.sharpe / Math.sqrt(MONTHS_A_YEAR), n: stats.n, skew: stats.skew, kurtosis: stats.kurtosis };
    const at = (b: SleeveBook, m: Month) => b.months.indexOf(m);
    const rows = book.months.map((m, k) => [m, book.gross[k], book.net[k], book.turnover[k], ...book.sleeves.flatMap((b) => (at(b, m) < 1 || !Number.isFinite(b.gross[at(b, m)]) ? [null, null, null] : [b.gross[at(b, m)], b.net[at(b, m)], b.turnover[at(b, m) - 1]]))]);
    const top = book.months.length ? combinedLargestMonth(book) : null;
    const kept = save(
      `${spec.signal}-${specHash.slice(0, 12)}.json`,
      `${JSON.stringify({ about: cacheAbout, specHash, columns: ["month", "gross", "net", "turnover", ...book.sleeves.flatMap((b) => [`${b.panel}.gross`, `${b.panel}.net`, `${b.panel}.turnover`])], rows, largestMonth: top })}\n`,
      `the ${spec.signal} book's monthly returns and turnover, each sleeve's, and the largest month's member return`,
    );
    return {
      specHash,
      signal: spec.signal,
      label: `${config.combinedBook.label}; reported only`,
      book: { ...stats, gross: { ...stats.gross, maxDrawdown: definedDrawdown(stats.gross.maxDrawdown) }, net: { ...stats.net, maxDrawdown: definedDrawdown(stats.net.maxDrawdown) }, dsr: deflatedSharpe({ ...one, trials: config.combinedBook.specs.length, sharpeVariance: V }), psr: probabilisticSharpe(one.sharpe, 0, one.n, one.skew, one.kurtosis) },
      drawdownNote: lost(stats.gross.maxDrawdown, stats.net.maxDrawdown),
      sleeves: book.sleeves.map((b) => ({ ...sleeveStats(b), shareCut: b.held ? b.cut / b.held : 0 })),
      netReturnCorrelations: sleeveCorrelations(book.sleeves),
      largestMonth: top && { month: top.month, gross: top.gross, panel: top.top?.panel ?? null, member: top.top?.id ?? null, series: top.top ? seriesOf(top.top.panel, top.top.id) : null, weight: top.top?.weight ?? null, netSharpeWithoutMonth: top.netSharpeWithoutMonth },
      series: { file: kept.file, sha256: kept.sha256, bytes: kept.bytes, months: rows.length },
    };
  });
}

// ---------------------------------------------------------------------------
// The whole of Stage 3
// ---------------------------------------------------------------------------

export type Stage3Results = {
  /** The entries the run confirmed, by A33's numbers. */
  confirmed: number[];
  holm: { level: number; m: number; bars: number[] };
  verdicts: Verdict[];
  sameSignEffect: string;
  /** A33 (j)'s odds of at least one Holm pass, beside what happened: the odds are before the same-sign rule, so both events are given (A36 (j)). */
  atLeastOne: ReturnType<typeof atLeastOne>;
  /** A17's publication-year variants on exploration data, with the member-months they score, beside their entries' (A33 (g)). In-sample. */
  explorationVariants: { entry: number; entryResult: ExplorationLine; variant: ExplorationLine & { specHash: string } }[];
  scores: ScoreRecord[];
  /** Net-return correlations between the entries' books, over common months. */
  netReturnCorrelations: { a: string; b: string; n: number; r: number | null; first: Month | null; last: Month | null }[];
  /** [theory] A33 (b): the share of null entries, chosen as entry 5 was, that would pass on the broad set. */
  broadSetNullPassRates: { selectionP: number; rows: NullPass[] };
  combinedBook: { predictedNetSharpe: FrozenConfig["predictions"]["combinedNetSharpe"]; books: CombinedRecord[] };
  century: { check: CenturyCheck; notComputed: null } | { check: null; notComputed: string };
  caveats: { entry: number; text: readonly string[] }[];
};

/** An exploration result's ledger figures; nForecasts is the member-months it scores. */
export type ExplorationLine = Pick<TrialMetrics, "nForecasts" | "bss" | "netSharpe" | "nwT">;
const explorationLine = (m: TrialMetrics): ExplorationLine => ({ nForecasts: m.nForecasts, bss: m.bss, netSharpe: m.netSharpe, nwT: m.nwT });

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function computeStage3(o: { panels: Readonly<Record<Stage3PanelId, QuarantinedPanel>>; config: FrozenConfig; century: () => CenturyCheck; save: Save; log?: (line: string) => void }): Stage3Results {
  const { config, panels } = o;
  const log = o.log ?? (() => {});
  const scored = stage3Jobs(config.entries).map((job): Scored & { job: Job } => {
    const t0 = Date.now();
    const s = scoreJob(job, panels[job.entry.spec.panel as Stage3PanelId], o.save);
    // Kept as soon as it exists, so a run that stops later loses nothing it computed (A36 (g)).
    o.save(`${job.key}.score.json`, `${JSON.stringify(jsonNumbers(s.record), null, 1)}\n`, `${job.key}'s record, as the report gives it`);
    log(`${job.key}: ${s.record.notScored ? `not scored (${s.record.notScored})` : `${s.record.forecast!.n} forecasts, ${s.record.placebo.n ?? 0} placebo draws`}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return { ...s, job };
  });
  const records = scored.map((s) => s.record);
  const verdicts = decide(config, records);

  // The five books of A33 (d)4: each entry's deciding set, and entry 5's broad set.
  const booksOf = scored.filter((s) => !s.job.variant);
  const net = booksOf.map((s): MonthValue[] => (s.score ? s.score.set.panel.months.flatMap((month, k) => (Number.isFinite(s.score!.book.net[k]) ? [{ month, value: s.score!.book.net[k] }] : [])) : []));
  const netReturnCorrelations = booksOf.flatMap((x, i) => booksOf.slice(i + 1).map((y, j) => {
    const c = pearsonByMonth(net[i], net[i + 1 + j]);
    return { a: x.record.key, b: y.record.key, n: c.n, r: finiteOrNull(c.r), first: c.first, last: c.last };
  }));

  // The combined book takes entry 5 from the broad set (A33 (f)).
  const books = new Map(
    config.entries.map((e) => {
      const set = e.stage3.reported[0] ?? e.stage3.decides;
      const s = scored.find((x) => x.job.entry === e && x.job.set === set && !x.job.variant)!;
      return [e.specHash, rebuilt(s.score, panels[e.spec.panel as Stage3PanelId])] as const;
    }),
  );
  const combined = combinedRecords(config, books, o.save);
  log(`combined book: ${combined.map((c) => `${c.signal} ${c.book.n} months`).join(", ")}`);

  let century: Stage3Results["century"];
  try {
    century = { check: o.century(), notComputed: null };
  } catch (error) {
    // Reported, never retried another way (A36 (f)); it decides nothing.
    century = { check: null, notComputed: errorText(error) };
  }
  const broad = config.entries.find((e) => e.stage3.reported.includes("broad"));
  if (!broad) throw new Error("stage 3: no entry has a broad set");
  return jsonNumbers({
    confirmed: verdicts.filter((v) => v.verdict === "confirmed").map((v) => v.entry),
    holm: config.holm,
    verdicts,
    sameSignEffect: SAME_SIGN_EFFECT,
    atLeastOne: atLeastOne(config.predictions.atLeastOne, verdicts),
    explorationVariants: config.entries.flatMap((e) => (e.variant ? [{ entry: e.entry, entryResult: explorationLine(e.exploration.metrics), variant: { specHash: e.variant.specHash, ...explorationLine(e.variant.metrics) } }] : [])),
    scores: records,
    netReturnCorrelations,
    broadSetNullPassRates: { selectionP: broad.selection.p, rows: nullPassRates(broad.selection.p, PASS_RATE_RHOS, PASS_RATE_LEVELS) },
    combinedBook: { predictedNetSharpe: config.predictions.combinedNetSharpe, books: combined },
    century,
    caveats: config.entries.map((e) => ({ entry: e.entry, text: CAVEATS[e.entry] })),
  });
}

// ---------------------------------------------------------------------------
// The reproduction that comes first (A36 (a))
// ---------------------------------------------------------------------------

export type ReproducedRow = { name: string; specHash: string; ok: boolean; largestRelativeDifference: number; mismatches: string[] };

/** The entries, their variants and the combined books, scored on the explore-mode panels by the functions that score the held-out sets, against their ledger lines. */
export function reproduceExploration(panels: Readonly<Record<Stage3PanelId, ExplorePanel>>, config: FrozenConfig): ReproducedRow[] {
  const rows: ReproducedRow[] = [];
  const add = (name: string, specHash: string, recorded: TrialMetrics, now: Parameters<typeof ledgerMismatches>[1], extra: string[] = []) => {
    const { mismatches, maxRelDiff } = ledgerMismatches(recorded, now);
    rows.push({ name, specHash, ok: !mismatches.length && !extra.length, largestRelativeDifference: maxRelDiff, mismatches: [...mismatches, ...extra] });
  };
  const own = (s: SetScore) => ledgerMetrics({ forecast: s.forecast, book: s.book.stats, buyAndHold: s.buyAndHold }, NaN);
  const books = new Map<string, RebuiltEntry>();
  for (const e of config.entries) {
    const panel = panels[e.spec.panel as Stage3PanelId];
    const s = scoreSet(explorationSet(panel), e.spec);
    const b = s.fc.b[panel.months.length - 1];
    const slope = e.exploration.slope;
    const at = panel.months[panel.months.length - 1];
    add(`entry ${e.entry}`, e.specHash, e.exploration.metrics, own(s), slope.month === at && sameNumber(slope.b, b) ? [] : [`exploration slope: recorded ${slope.b} at ${slope.month}, recomputed ${b} at ${at}`]);
    books.set(e.specHash, rebuilt(s, panel));
    if (e.variant) add(`entry ${e.entry}'s publication-year variant`, e.variant.specHash, e.variant.metrics, own(scoreSet(explorationSet(panel, { variant: true }), e.variant.spec)));
  }
  const byHash = new Map(config.combinedBook.specs.map((s) => [s.specHash, s.exploration]));
  for (const c of combinedBooks(config, books)) add(c.spec.signal, c.specHash, byHash.get(c.specHash)!, combinedMetrics({ stats: c.stats, dsr: NaN }));
  return rows;
}
