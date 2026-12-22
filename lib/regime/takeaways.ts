// Takeaways: the verdict, call and Watch cards, the no-call card, target rows,
// macro and pricing lines, "since last month" (owner I8; spec 4.7–4.8, 5.9,
// 3.6 display, 4.9 display; config "calls", "evaluation.systemGate").
// Pure formatting and selection over evaluate/score/regimes/analog/macro/
// pricing results: no statistic is computed here except sums over already
// computed values (expected false calls). Full precision in, full precision
// out except sentences; output.ts rounds numbers.
//
// Text conventions (match scripts/fixtures/regime/make-fixtures.ts; U+2212
// minus everywhere; numbers in sentences rounded as shown):
// - headline: "Underweight 7-10y Treasuries vs cash, next 12 months"
//   ("Overweight"/"Underweight" + config label + " vs " + config vs);
// - basis (call): "placebo 99.7th, q 0.07 after search penalty · 10 of 14
//   strong-score spells right since 1972 · 12-month test agrees (93rd)" plus
//   " · revision-dependent" when flagged (a Strong call quotes its family-wise
//   p instead of q: "family-wise p 0.03 after search penalty"); (watch):
//   "placebo 93rd at h = 1, not a call: misses the family-wise bar (q 0.24
//   after search penalty)" or "placebo 91st at h = 12, not a call: <first
//   lacking condition>"; the reason is omitted when nothing is lacking;
// - conflicts: "Agrees: …", "Conflicts: …", "Neutral: …" built from the
//   target's config conflictChips in config order (chips by id, "rec" = the
//   REC macro line): agreement = sign(chip reading in the direction it moves
//   the target, from the target's sign vector) × sign(tilt); the reading moves
//   the target through G (g_mom: marketsGrowth, rec), I (i_mom:
//   marketsInflation), P (p_mom: pricedPath, marketsPolicy) or V (the
//   valuation chip of the target's own vCoord, times vSign); chips that enter
//   no sign (policy stance, stress, novelty, another target's valuation), mid
//   words and unsupported macro lines are "Neutral" (e.g. "Neutral: recession
//   odds 8% (context, not supported)"); EQ_DUR's effect is EQ's minus DUR's;
// - verdict sentences: no-edge "No demonstrated edge: no signal layer beats
//   chance out of sample. No tactical tilt is supported; the regime and pricing below
//   are descriptive." (calibration gate failed: "No demonstrated edge:
//   calibration failed or missing. No tactical tilt is supported; the regime
//   and pricing below are descriptive."; system demoted: "No demonstrated
//   edge: the live record no longer supports the signal layer. No tactical …"); no-call "No
//   asset call clears the bar this month: no tactical tilt is supported. Operative:
//   …"; calls "Three asset calls clear the bar this month. Operative: …"
//   (number words one..five);
// - operative clause from the passing rungs (1 price trend, 2 macro momentum,
//   3 valuation, 4 regime context): "Operative: price trend only; the macro
//   state adds nothing that clears the bar beyond it." for [1]; otherwise "Operative:
//   <list>; <failed rungs> add(s) nothing that clears the bar beyond them." or
//   "Operative: <list>." when all four pass;
// - sinceLastMonth (call changes only; Watch changes are muted): "New:
//   underweight 7-10y Treasuries", "Upgraded: overweight gold" (" (now
//   Strong)" when only the grade moved), "Downgraded: underweight US equities
//   (now Watch)", "Dropped: underweight 7-10y Treasuries (strength 0.4, below
//   0.5)", "Overheating 52% → 41%" (or "Overheating 48% → Late cycle 56%" when
//   the modal name changed; words instead of numbers under display "words";
//   omitted when nothing visible changed), "High yield stale: VWEHX not yet
//   through Nov" (stale targets).
//
// Dependencies on other engine modules go through TakeawayDeps (defaults: the
// real functions), so unit tests can run on synthetic data alone.

import { CONFIG, target as targetConfig } from "./config.ts";
import { activeWeightPct, contributions, episodeSpells, range80, sizeUnits, spreadContributions, spreadTriggers, triggers } from "./score.ts";
import { piDecomposition, shapleyBlocks } from "./analog.ts";
import { macroOutcomeAt } from "./macro.ts";
import { pricingRowAt } from "./pricing.ts";
import { realised12Pp } from "./returns.ts";
import { largestRemainder } from "./output.ts";
import { fmtLimitPct, fmtNearBar, fmtRateNearLimit } from "./rate-text.ts";
import { EQ_DUR_INDEX, MINUS, TARGET_INDEX, calIndex, fmtNum, fmtSigned, monthAbbr, nanVec } from "./engine-types.ts";
import type { AnalogResult, Card, Chip, DataHealth, EvaluationResult, MacroResult, PricingResult, Precomputed, RegimeResult, ReturnsBook, StatePanel, TakeawaysResult, TargetDerived, TargetEvaluation, Trigger, Vec, WhyLine } from "./engine-types.ts";
import type { StateMatrix } from "./analog.ts";
import type { MacroOutcome, NoCall, PricingRow, RegimeNow, TargetRow } from "./schema.ts";
import { BLOCK_IDS, COORD_TYPES, NAME_IDS, PRICING_IDS, TARGET_IDS } from "./ids.ts";
import type { BlockId, CoordId, Grade, Month, PrimitiveTargetId, TargetId } from "./types.ts";

// ================================================================ inputs and dependencies

/** The functions of other engine modules takeaways calls (injectable for tests). */
export type TakeawayDeps = {
  contributions: typeof contributions;
  spreadContributions: typeof spreadContributions;
  triggers: typeof triggers;
  spreadTriggers: typeof spreadTriggers;
  range80: typeof range80;
  episodeSpells: typeof episodeSpells;
  sizeUnits: typeof sizeUnits;
  activeWeightPct: typeof activeWeightPct;
  piDecomposition: typeof piDecomposition;
  shapleyBlocks: typeof shapleyBlocks;
  macroOutcomeAt: typeof macroOutcomeAt;
  pricingRowAt: typeof pricingRowAt;
  realised12Pp: typeof realised12Pp;
};

const DEFAULT_DEPS: TakeawayDeps = {
  contributions,
  spreadContributions,
  triggers,
  spreadTriggers,
  range80,
  episodeSpells,
  sizeUnits,
  activeWeightPct,
  piDecomposition,
  shapleyBlocks,
  macroOutcomeAt,
  pricingRowAt,
  realised12Pp,
};

/** Everything takeaways reads (assembled by the build after evaluation). */
export type TakeawayInputs = {
  D: Month;
  runDate: string;
  panel: StatePanel;
  derived: TargetDerived;
  pre: Precomputed;
  matrix: StateMatrix;
  evaluation: EvaluationResult;
  regimes: RegimeResult;
  analog: AnalogResult;
  macro: MacroResult;
  pricing: PricingResult;
  health: DataHealth;
  previousNow: RegimeNow | null;
  /** The base ReturnsBook the run used (80% ranges via returns.realised12Pp; stale reasons). Addition to the architect's contract. */
  returns: ReturnsBook;
  /** Test hook: replacements for the other modules' functions (defaults: the real ones). */
  deps?: Partial<TakeawayDeps>;
};

type Ctx = {
  inp: TakeawayInputs;
  deps: TakeawayDeps;
  /** Index of D on the calendar. */
  t: number;
  ev: EvaluationResult;
  noEdge: boolean;
  rung4: boolean;
};

function ctxOf(inp: TakeawayInputs): Ctx {
  const cal = inp.pre.cal;
  const t = calIndex(cal, inp.D);
  if (t !== cal.n - 1) throw new Error(`takeaways: D ${inp.D} is not the calendar's last month (${cal.end})`);
  const ev = inp.evaluation;
  const noEdge = isNoEdge(ev);
  return { inp, deps: { ...DEFAULT_DEPS, ...inp.deps }, t, ev, noEdge, rung4: !noEdge && ev.operative.includes(4) };
}

/** Verdict no-edge: the calibration gate or the system gate failed, or the system was demoted (spec 5.5, 5.7; amendment A6). */
function isNoEdge(ev: EvaluationResult): boolean {
  return !ev.calibration.ok || !ev.systemGate || ev.systemDemoted;
}

// ================================================================ small helpers

const GRADE_RANK: Record<Grade, number> = { strong: 3, moderate: 2, watch: 1, none: 0 };
const KIND_RANK = { watch: 0, call: 1 } as const;
const GRADE_LABEL: Record<Grade, string> = { strong: "Strong", moderate: "Moderate", watch: "Watch", none: "Not reliable" };
const NUMBER_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const RUNG_NAMES: Record<1 | 2 | 3 | 4, string> = { 1: "price trend", 2: "macro momentum", 3: "valuation", 4: "regime context" };
const SQRT_H = Math.sqrt(CONFIG.forecast.displayHorizon);

const fin = (x: number): boolean => Number.isFinite(x);
const sgn = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** "a", "a and b", "a, b and c". */
function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** English ordinal suffix of an integer. */
function suffix(n: number): string {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}

/** A percentile as an ordinal: 93 → "93rd", 99.66 → "99.7th", 98.1 → "98.1st" (the fixtures' style). */
export function ordinal(pct: number): string {
  if (!fin(pct)) return "n/a";
  const r = Math.round(pct * 10) / 10;
  if (Number.isInteger(r)) return `${r}${suffix(r)}`;
  const s = r.toFixed(1);
  return `${s}${suffix(Number(s[s.length - 1]))}`;
}

/** A q or p value in a sentence: 2 dp, "< 0.01" below. */
function fmtP(p: number): string {
  if (!fin(p)) return "n/a";
  return p > 0 && p < 0.005 ? "< 0.01" : p.toFixed(2);
}

/** A config bar as written ("0.75", "0.5", "0.10" for q bars). */
function fmtBar(x: number, dp?: number): string {
  return dp === undefined ? String(x) : x.toFixed(dp);
}

const pct0 = (p: number): string => `${Math.round(100 * p)}%`;

/** Word bin of a probability (config regimes.measurement.wordBins; last bin includes 1). */
function probWord(p: number): string {
  const bins = CONFIG.regimes.measurement.wordBins;
  for (let i = 0; i < bins.length; i++) {
    const b = bins[i];
    if (p >= b.lo && (p < b.hi || (i === bins.length - 1 && p <= b.hi))) return b.word;
  }
  return bins[bins.length - 1].word;
}

function label(id: TargetId): string {
  return targetConfig(id).label;
}

function isStale(inp: TakeawayInputs, id: TargetId): boolean {
  const ok = inp.health.targetsOk;
  if (!ok[id]) return true;
  if (id === "EQ_DUR") return !ok.EQ || !ok.DUR;
  return false;
}

function evOf(ev: EvaluationResult, id: TargetId): TargetEvaluation {
  const e = ev.targets[TARGET_INDEX[id]];
  if (!e || e.id !== id) throw new Error(`takeaways: evaluation.targets is not in TARGET_IDS order (expected ${id} at ${TARGET_INDEX[id]})`);
  return e;
}

/** RMS of the finite values of v over [0, t] (the denominator of call strength), used when s(t) cannot give it. */
function rmsUpTo(v: Vec, t: number): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i <= t; i++) {
    const x = v[i];
    if (fin(x)) {
      s += x * x;
      n++;
    }
  }
  return n ? Math.sqrt(s / n) : NaN;
}

/** RMS_f at t for target k: f12/s when s is nonzero (exactly the call strength's denominator), else the RMS itself. */
function rmsF(ctx: Ctx, k: number): number {
  const f = ctx.ev.observed.f12[k][ctx.t];
  const s = ctx.ev.observed.s[k][ctx.t];
  return fin(f) && fin(s) && s !== 0 ? f / s : rmsUpTo(ctx.ev.observed.f12[k], ctx.t);
}

// ================================================================ target rows

type TriggerArgs = Parameters<typeof triggers>[0];

function triggerArgs(ctx: Ctx, a: PrimitiveTargetId, effects: readonly ("flip" | "drop" | "qualify")[]): TriggerArgs {
  const { inp, ev, t } = ctx;
  const k = TARGET_INDEX[a];
  const obs = ev.observed;
  return {
    a,
    t,
    effects,
    mask: obs.mask,
    rung4: ctx.rung4,
    scores: inp.pre.scores,
    b12: obs.b[1][t],
    f12: obs.f12[k][t],
    rmsF: rmsF(ctx, k),
    sigma: inp.pre.sigma[k][t],
    e12: ctx.rung4 ? obs.e[1][k] : null,
    weights: ctx.rung4 ? inp.pre.weights : null,
    matrix: ctx.rung4 ? inp.matrix : null,
    panel: inp.panel,
    derived: inp.derived,
    runDate: inp.runDate,
  };
}

/** Triggers of a target with the given effects (smallest move first, at most forecast.triggers.max). */
function triggersFor(ctx: Ctx, id: TargetId, effects: readonly ("flip" | "drop" | "qualify")[]): Trigger[] {
  const max = CONFIG.forecast.triggers.max;
  if (id === "EQ_DUR") {
    const k = EQ_DUR_INDEX;
    const out = ctx.deps.spreadTriggers({
      t: ctx.t,
      eqDur: { f12: ctx.ev.observed.f12[k][ctx.t], rmsF: rmsF(ctx, k), sigma: ctx.inp.pre.sigma[k][ctx.t] },
      legs: [triggerArgs(ctx, "EQ", effects), triggerArgs(ctx, "DUR", effects)],
    });
    return out.slice(0, max);
  }
  return ctx.deps.triggers(triggerArgs(ctx, id, effects)).triggers.slice(0, max);
}

function linearLines(ctx: Ctx, a: PrimitiveTargetId): WhyLine[] {
  const { inp, ev, t } = ctx;
  const k = TARGET_INDEX[a];
  return ctx.deps.contributions({ a, t, mask: ev.observed.mask, scores: inp.pre.scores, b12: ev.observed.b[1][t], sigma: inp.pre.sigma[k][t], panel: inp.panel, derived: inp.derived });
}

function buildRows(ctx: Ctx): TargetRow[] {
  const { inp, ev, t } = ctx;
  const obs = ev.observed;
  const H = CONFIG.forecast.displayHorizon;

  const base = TARGET_IDS.map((id, k) => {
    const stale = isStale(inp, id);
    const sRaw = ev.scores[k][t];
    const tiltRaw = obs.tiltPp12[k][t];
    const tilt = stale || ctx.noEdge || !fin(tiltRaw) ? 0 : tiltRaw;
    const nRaw = obs.normalPp12[k][t];
    const nFall = 100 * H * inp.pre.m[k][t];
    const normal = fin(nRaw) ? nRaw : fin(nFall) ? nFall : 0;
    const grade: Grade = ctx.noEdge ? "none" : evOf(ev, id).grade;
    return { id, stale, s: fin(sRaw) ? sRaw : 0, tilt, normal, grade };
  });

  // Linear lines (computed once per primitive that needs them; EQ_DUR reuses its legs').
  const lines = new Map<PrimitiveTargetId, WhyLine[]>();
  const linesOf = (a: PrimitiveTargetId): WhyLine[] => {
    let l = lines.get(a);
    if (!l) {
      l = linearLines(ctx, a);
      lines.set(a, l);
    }
    return l;
  };
  const eqDurTilt = base[EQ_DUR_INDEX].tilt !== 0;

  // Block-Shapley split of the regime-context tilt, one call for every series that needs it.
  const shapleyPp = new Map<PrimitiveTargetId, Record<BlockId, number>>();
  if (ctx.rung4) {
    const need: PrimitiveTargetId[] = [];
    for (const r of base) if (r.id !== "EQ_DUR" && (r.tilt !== 0 || (eqDurTilt && (r.id === "EQ" || r.id === "DUR")))) need.push(r.id);
    if (need.length) {
      const e = need.map((a) => obs.e[1][TARGET_INDEX[a]]);
      const sh = ctx.deps.shapleyBlocks(inp.matrix, inp.pre.weights, e, t);
      need.forEach((a, j) => {
        const scale = 100 * inp.pre.sigma[TARGET_INDEX[a]][t] * SQRT_H;
        const pp = Object.fromEntries(BLOCK_IDS.map((b) => [b, scale * sh[j][b]])) as Record<BlockId, number>;
        // No weight row at D (all NaN): no split rather than a non-finite one (the schema needs finite numbers).
        if (BLOCK_IDS.every((b) => fin(pp[b]))) shapleyPp.set(a, pp);
      });
    }
  }

  return base.map((r) => {
    let why: WhyLine[] = [];
    let shap: Record<BlockId, number> | null = null;
    let trig: Trigger[] = [];
    if (r.tilt !== 0) {
      if (r.id === "EQ_DUR") {
        why = ctx.deps.spreadContributions(linesOf("EQ"), linesOf("DUR"));
        const eq = shapleyPp.get("EQ");
        const dur = shapleyPp.get("DUR");
        if (ctx.rung4 && eq && dur) shap = Object.fromEntries(BLOCK_IDS.map((b) => [b, eq[b] - dur[b]])) as Record<BlockId, number>;
      } else {
        why = linesOf(r.id);
        shap = ctx.rung4 ? (shapleyPp.get(r.id) ?? null) : null;
      }
      trig = triggersFor(ctx, r.id, ["flip", "drop"]);
    }
    return { id: r.id, status: r.stale ? "stale" : "ok", s: r.s, tiltPp12: r.tilt, normalPp12: r.normal, grade: r.grade, isCall: false, why, shapleyPp: shap, triggers: trig };
  });
}

/**
 * The 11 target rows (schema TargetRowSchema): status stale when
 * health.targetsOk is false (or a leg's for EQ_DUR); s = evaluation.scores
 * at D (descriptive scores under an empty operative set; 0 when NaN, e.g. a
 * stale target); tiltPp12 = 0 when stale or no-edge, else the observed tiltPp12(D);
 * normalPp12; grade (after caps; "none" under no-edge); isCall; why (all
 * linear lines; [] when the tilt is 0); shapleyPp (100·σ·√12 × the block
 * Shapley of A12 when rung 4 is operative and the tilt is not 0, else null;
 * EQ_DUR: EQ's minus DUR's); triggers (flip and drop, at most 2; [] when
 * none within ±2 or tilt 0). why + Σ shapleyPp = tiltPp12 (unit test).
 * isCall = the target has a card in calls (after calls.maxCards and the EQ_DUR
 * rule), so the rows always agree with the cards.
 */
export function targetRows(inp: TakeawayInputs): TargetRow[] {
  const ctx = ctxOf(inp);
  const rows = buildRows(ctx);
  const sel = selectCards(ctx, rows);
  const calls = new Set(sel.calls);
  for (const r of rows) r.isCall = calls.has(r.id);
  return rows;
}

// ================================================================ cards

/** Card ordering key: grade first, then |tilt| in risk units (|f12|), then TARGET_IDS order. */
function orderTargets(ctx: Ctx, ids: TargetId[], grade: (id: TargetId) => Grade): TargetId[] {
  const f = (id: TargetId) => {
    const x = ctx.ev.observed.f12[TARGET_INDEX[id]][ctx.t];
    return fin(x) ? Math.abs(x) : 0;
  };
  return [...ids].sort((a, b) => GRADE_RANK[grade(b)] - GRADE_RANK[grade(a)] || f(b) - f(a) || TARGET_INDEX[a] - TARGET_INDEX[b]);
}

function selectCards(ctx: Ctx, rows: readonly TargetRow[]): { calls: TargetId[]; watch: TargetId[] } {
  if (ctx.noEdge) return { calls: [], watch: [] };
  const row = (id: TargetId) => rows[TARGET_INDEX[id]];
  const grade = (id: TargetId) => row(id).grade;
  const callable = (id: TargetId) => {
    const e = evOf(ctx.ev, id);
    return e.isCall && !isStale(ctx.inp, id) && (e.grade === "moderate" || e.grade === "strong") && row(id).tiltPp12 !== 0;
  };
  const candidates = TARGET_IDS.filter(callable);
  const legCall = candidates.includes("EQ") || candidates.includes("DUR");
  const callIds = orderTargets(
    ctx,
    candidates.filter((id) => !(id === "EQ_DUR" && CONFIG.calls.spreadOnlyIfNoLegCall && legCall)),
    grade,
  ).slice(0, CONFIG.calls.maxCards);
  const watchIds = orderTargets(
    ctx,
    TARGET_IDS.filter((id) => {
      if (callIds.includes(id) || isStale(ctx.inp, id)) return false;
      const e = evOf(ctx.ev, id);
      if (!e.isWatch || e.isCall || e.grade === "none") return false;
      return !(id === "EQ_DUR" && CONFIG.calls.spreadOnlyIfNoLegCall && legCall);
    }),
    grade,
  );
  return { calls: callIds, watch: watchIds };
}

/**
 * Card candidates and ordering (spec 4.7): calls = targets with isCall; order
 * by grade (strong, moderate) then |f12| (|tilt| in risk units) descending; at
 * most calls.maxCards; EQ_DUR only if neither EQ nor DUR is a call. Watch =
 * targets with TargetEvaluation.isWatch (evaluate.isWatchNow, the one rule the
 * chance meter, the log and history.status also use; none under no-edge), so
 * a Moderate target that is not a call can be a Watch card sized 0; same
 * ordering. Each card per cardFor().
 */
export function buildCards(inp: TakeawayInputs): { calls: Card[]; watch: Card[] } {
  return cardsFromRows(inp, targetRows(inp));
}

function cardsFromRows(inp: TakeawayInputs, rows: readonly TargetRow[]): { calls: Card[]; watch: Card[] } {
  const ctx = ctxOf(inp);
  const sel = selectCards(ctx, rows);
  const make = (kind: "call" | "watch") => (id: TargetId) => cardFor(inp, id, kind, rows[TARGET_INDEX[id]], evOf(ctx.ev, id));
  return { calls: sel.calls.map(make("call")), watch: sel.watch.map(make("watch")) };
}

/** The 3–5 largest |pp| driver lines (config forecast.drivers.lines): always the first `lo`, the rest up to `hi` only when visible at 1 dp. The line objects are the row's own (output rounds them once). */
function cardWhy(lines: readonly WhyLine[]): WhyLine[] {
  const [lo, hi] = CONFIG.forecast.drivers.lines;
  const sorted = [...lines].sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp));
  return sorted.filter((l, i) => i < lo || (i < hi && Math.abs(l.pp) >= 0.05));
}

/** π split of the regime-context tilt in pp per name (|pp| ≥ 0.05, largest first); null when rung 4 is not operative. */
function regimeSplit(ctx: Ctx, id: TargetId): Card["regimeContext"] {
  if (!ctx.rung4) return null;
  const { inp, t } = ctx;
  const legPp = (a: PrimitiveTargetId): Map<string, number> => {
    const k = TARGET_INDEX[a];
    const scale = 100 * inp.pre.sigma[k][t] * SQRT_H;
    const out = new Map<string, number>();
    for (const x of ctx.deps.piDecomposition(inp.pre.weights, inp.pre.memberships, ctx.ev.observed.e[1][k], t)) out.set(x.name, scale * x.pi * x.A);
    return out;
  };
  let pp: Map<string, number>;
  if (id === "EQ_DUR") {
    const eq = legPp("EQ");
    const dur = legPp("DUR");
    pp = new Map(NAME_IDS.map((n) => [n, (eq.get(n) ?? 0) - (dur.get(n) ?? 0)]));
  } else pp = legPp(id);
  return NAME_IDS.map((name) => ({ name, pp: pp.get(name) ?? 0 }))
    .filter((x) => fin(x.pp) && Math.abs(x.pp) >= 0.05)
    .sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp));
}

/** Strong-score spells with today's sign in the observed record, and how many were right. */
function spellTally(ev: TargetEvaluation, sToday: number): { n: number; right: number } {
  const sign = sToday < 0 ? -1 : 1;
  const own = ev.spells.filter((sp) => sp.sign === sign);
  return { n: own.length, right: own.filter((sp) => sp.meanYSign === sp.sign).length };
}

function basisFor(ctx: Ctx, id: TargetId, kind: "call" | "watch", ev: TargetEvaluation): string {
  const mod = CONFIG.evaluation.grades.moderate;
  if (kind === "call") {
    const p = ev.grade === "strong" ? `family-wise p ${fmtP(ev.h1.pWY)} after search penalty` : `q ${fmtNearBar(ev.h1.q, mod.qBHPenMax)} after search penalty`;
    // The card's own record (callRecord), so the basis and the record line agree.
    const n = ev.callRecord.spells;
    const right = Math.round(ev.callRecord.hit * n);
    const agrees = ev.h12.pct >= mod.h12PctMin ? "agrees" : "disagrees";
    const parts = [`placebo ${ordinal(ev.h1.pct)}, ${p}`, `${right} of ${n} strong-score spells right since ${ev.start.slice(0, 4)}`, `12-month test ${agrees} (${ordinal(ev.h12.pct)})`];
    if (ev.flags.revisionDependent) parts.push(CONFIG.evaluation.integrity.revisionDependence.flag);
    return parts.join(" · ");
  }
  const w = CONFIG.evaluation.grades.watch;
  const h1 = ev.h1.pct >= w.pctMin || !(ev.h12.pct >= w.pctMin);
  const head = `placebo ${ordinal(h1 ? ev.h1.pct : ev.h12.pct)} at h = ${h1 ? 1 : 12}, ${w.label}`;
  const qFails = !(ev.h1.q <= mod.qBHPenMax);
  if (qFails && ev.gradeUncapped !== "moderate" && ev.gradeUncapped !== "strong") return `${head}: misses the family-wise bar (q ${fmtNearBar(ev.h1.q, mod.qBHPenMax)} after search penalty)`;
  // amendment A9: the head already says "not a call", so the oversize reason drops its own "so it can be on Watch but not a call"
  if (ev.flags.calibrationOversize) return `${head}: ${oversizeLack(ctx, id, false)}`;
  const lacks = lacksFor(ctx, id, ev);
  return lacks.length ? `${head}: ${lacks[0]}` : head;
}

/**
 * One card (spec 4.8; schema CardSchema): headline, direction (sign of the
 * tilt), tiltPp12 and normalPp12 (as the target row), range80 and rangeSpells
 * (score.range80), grade, basis, status (statusFor), size (score.sizeUnits,
 * score.activeWeightPct), why (the 3–5 largest |pp| lines of the row's why;
 * config forecast.drivers.lines), regimeContext (π split in pp:
 * 100·π·A_name·σ·√12 per name with |pp| ≥ 0.05, largest first, or null when
 * rung 4 is not operative), conflicts, triggers (the row's, at most 2),
 * record (callRecord + live), flags ("revision-dependent" when flagged;
 * "calibration oversize", config calibration.onOversize.flag, when the
 * accepted calibration capped the target at Watch: amendment A9).
 */
export function cardFor(inp: TakeawayInputs, target: TargetId, kind: "call" | "watch", row: TargetRow, ev: TargetEvaluation): Card {
  const ctx = ctxOf(inp);
  const { t } = ctx;
  const k = TARGET_INDEX[target];
  const cfg = targetConfig(target);
  const direction = row.tiltPp12 >= 0 ? "overweight" : "underweight";
  const headline = `${direction === "overweight" ? "Overweight" : "Underweight"} ${cfg.label} vs ${cfg.vs}, next ${CONFIG.forecast.displayHorizon} months`;

  // 80% range over past decision months with a similar call strength (windows closed by D).
  const s = ctx.ev.observed.s[k];
  const wf = Math.max(0, calIndex(inp.pre.cal, CONFIG.evaluation.windows.walkForwardFrom));
  const last = t - CONFIG.forecast.displayHorizon;
  const realised = nanVec(inp.pre.cal.n);
  for (let u = wf; u <= last; u++) realised[u] = ctx.deps.realised12Pp(inp.returns, target, u);
  const spells = last >= wf ? ctx.deps.episodeSpells(s, [wf, last]) : [];
  const range = ctx.deps.range80(s, realised, t, spells);

  const units = ctx.deps.sizeUnits(kind, row.grade);
  const sigma = inp.pre.sigma[k][t];
  const tiltSign = sgn(row.tiltPp12);
  return {
    target,
    kind,
    headline,
    direction,
    tiltPp12: row.tiltPp12,
    normalPp12: row.normalPp12,
    range80: range.range,
    rangeSpells: range.spells,
    grade: row.grade,
    basis: basisFor(ctx, target, kind, ev),
    status: statusFor(target, kind, row.grade, inp.previousNow, inp.D, direction),
    size: { units, activeWeightPct: units === 0 ? 0 : ctx.deps.activeWeightPct(units, sigma) },
    why: cardWhy(row.why),
    regimeContext: regimeSplit(ctx, target),
    conflicts: conflictsFor(target, tiltSign, inp.regimes.now.chips, { rec: macroLinesCtx(ctx).rec }, pricingRowsCtx(ctx)),
    triggers: row.triggers.slice(0, CONFIG.forecast.triggers.max),
    record: { spells: ev.callRecord.spells, hit: ev.callRecord.hit, meanVsNormalPp: ev.callRecord.meanVsNormalPp, liveMonths: ev.live.months, liveIcU: ev.live.icU !== null && fin(ev.live.icU) ? ev.live.icU : null },
    flags: [...(ev.flags.revisionDependent ? (["revision-dependent"] as const) : []), ...(ev.flags.calibrationOversize ? (["calibration oversize"] as const) : [])],
  };
}

// ================================================================ status and "since last month"

/** The previous file's card for a target (calls first), or null. */
function previousCard(previous: RegimeNow | null, target: TargetId): Card | null {
  if (!previous) return null;
  return previous.calls.find((c) => c.target === target) ?? previous.watch.find((c) => c.target === target) ?? null;
}

/**
 * Card status vs the previous committed regime-now (spec 4.7): new (not
 * carded with this kind last month; since = D), unchanged (same kind and
 * grade; since = the previous card's since), upgraded / downgraded (grade or
 * kind moved up/down; since = D). "dropped" items appear only in
 * sinceLastMonth.
 * Precisely: no previous card → new; a previous card in the other direction
 * (when `direction` is given) → new (a reversed call is a new call); kind
 * changed → upgraded (watch → call) or downgraded (call → watch); same kind,
 * grade moved → upgraded / downgraded; otherwise unchanged with the previous
 * since. A previous file for the same month D (a rebuild) keeps the previous
 * status when nothing changed.
 */
export function statusFor(target: TargetId, kind: "call" | "watch", grade: Card["grade"], previous: RegimeNow | null, D: Month, direction?: Card["direction"]): Card["status"] {
  const prev = previousCard(previous, target);
  if (!prev || (direction !== undefined && prev.direction !== direction)) return { kind: "new", since: D };
  const dKind = KIND_RANK[kind] - KIND_RANK[prev.kind];
  const dGrade = GRADE_RANK[grade] - GRADE_RANK[prev.grade];
  if (dKind === 0 && dGrade === 0) return previous && previous.meta.decisionMonth === D ? prev.status : { kind: "unchanged", since: prev.status.since };
  const up = dKind > 0 || (dKind === 0 && dGrade > 0);
  return { kind: up ? "upgraded" : "downgraded", since: D };
}

/** A label inside a sentence: "Gold" → "gold", "High yield" → "high yield"; acronyms and digits kept ("US equities", "IG credit", "7-10y Treasuries"). */
function inSentence(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

const cardName = (c: { direction: Card["direction"]; target: TargetId }): string => `${c.direction} ${inSentence(label(c.target))}`;

function staleLines(ctx: Ctx): string[] {
  const { inp } = ctx;
  const out: string[] = [];
  for (const id of TARGET_IDS) {
    if (!isStale(inp, id)) continue;
    if (id === "EQ_DUR" && (isStale(inp, "EQ") || isStale(inp, "DUR"))) continue;
    const inputs = inp.health.stale.filter((s) => s.affects.includes(id)).map((s) => `${s.id} not yet through ${monthAbbr(s.expected)}`);
    const why = inputs.length ? inputs.join("; ") : (inp.returns.stale[TARGET_INDEX[id]] ?? "inputs not at their expected months");
    out.push(`${label(id)} stale: ${why}`);
  }
  return out;
}

function regimeLine(ctx: Ctx, previous: RegimeNow): string | null {
  const now = ctx.inp.regimes.now;
  const words = now.display === "words";
  const ps = roundedNames(now.names.map((n) => n.p));
  const pNow = (id: string) => ps[now.names.findIndex((n) => n.id === id)] ?? NaN;
  const pPrev = (id: string) => previous.regime.names.find((n) => n.id === id)?.p ?? NaN;
  const show = (p: number) => (words ? probWord(p) : pct0(p));
  const lbl = (id: string) => now.names.find((n) => n.id === id)?.label ?? previous.regime.names.find((n) => n.id === id)?.label ?? id;
  const modal = now.modal;
  const prevModal = previous.regime.modal;
  if (modal === prevModal) {
    const a = show(pPrev(modal));
    const b = show(pNow(modal));
    return a === b ? null : `${lbl(modal)} ${a} → ${b}`;
  }
  return `${lbl(prevModal)} ${show(pPrev(prevModal))} → ${lbl(modal)} ${show(pNow(modal))}`;
}

/** Memberships rounded as output publishes them (largest remainder, 2 dp), normalised first when within the schema tolerance. */
function roundedNames(ps: readonly number[]): number[] {
  let s = 0;
  for (const p of ps) s += p;
  if (ps.every(fin) && Math.abs(s - 1) <= CONFIG.output.validation.probSumTolerance) return largestRemainder(ps.map((p) => p / s), CONFIG.output.rounding.probability);
  return ps.map((p) => Math.round(p * 100) / 100);
}

/** Why a target that was a call last month is no longer one. */
function dropReason(ctx: Ctx, id: TargetId, calls: readonly Card[]): string {
  if (ctx.noEdge) return "no demonstrated edge";
  if (isStale(ctx.inp, id)) return "stale";
  const e = evOf(ctx.ev, id);
  if (e.isCall && !calls.some((c) => c.target === id)) {
    if (id === "EQ_DUR") return "a leg is a call";
    return `beyond the ${CONFIG.calls.maxCards}-card limit`;
  }
  return lacksFor(ctx, id, e)[0] ?? "no longer clears the bar";
}

/** The sinceLastMonth lines (header conventions), in order: card changes (new, upgraded, downgraded, dropped), regime change, stale targets. [] on the first run. */
export function sinceLastMonth(inp: TakeawayInputs, calls: readonly Card[], watch: readonly Card[]): string[] {
  const previous = inp.previousNow;
  if (!previous) return [];
  const ctx = ctxOf(inp);
  const sig = (cs: readonly Card[]) => cs.map((c) => `${c.kind}:${c.target}:${c.grade}:${c.direction}`).join("|");
  if (previous.meta.decisionMonth === inp.D && sig([...previous.calls, ...previous.watch]) === sig([...calls, ...watch])) return [...previous.verdict.sinceLastMonth];

  const out: string[] = [];
  const byKind = (k: Card["status"]["kind"]) => calls.filter((c) => c.status.kind === k && !(previous.meta.decisionMonth === inp.D && k === "unchanged"));
  for (const c of byKind("new")) out.push(`New: ${cardName(c)}`);
  for (const c of byKind("upgraded")) {
    const prev = previousCard(previous, c.target);
    out.push(`Upgraded: ${cardName(c)}${prev && prev.kind === "call" ? ` (now ${GRADE_LABEL[c.grade]})` : ""}`);
  }
  for (const prev of previous.calls) {
    const w = watch.find((c) => c.target === prev.target);
    if (w) out.push(`Downgraded: ${cardName(w)} (now Watch)`);
  }
  for (const c of byKind("downgraded")) out.push(`Downgraded: ${cardName(c)} (now ${GRADE_LABEL[c.grade]})`);
  for (const prev of previous.calls) {
    if (calls.some((c) => c.target === prev.target) || watch.some((c) => c.target === prev.target)) continue;
    out.push(`Dropped: ${cardName(prev)} (${dropReason(ctx, prev.target, calls)})`);
  }
  const reg = regimeLine(ctx, previous);
  if (reg) out.push(reg);
  out.push(...staleLines(ctx));
  return out;
}

// ================================================================ lacks, no-call card

/**
 * What keeps a target from being a call, in plain words (no-call card, the
 * Watch basis, "Dropped" reasons). Computed from the typed TargetEvaluation
 * fields and the config bars (the gate names of TargetEvaluation.gates are not
 * parsed): the Moderate requirements when the uncapped grade is below
 * Moderate, the calibration-oversize cap (amendment A9) and the integrity
 * caps (or a demotion) when they removed the grade, then the call conditions
 * (strength with hysteresis, horizon coherence, novelty).
 */
function lacksFor(ctx: Ctx, id: TargetId, ev: TargetEvaluation): string[] {
  const k = TARGET_INDEX[id];
  const out: string[] = [];
  const mod = CONFIG.evaluation.grades.moderate;
  const ep = CONFIG.evaluation.episodes;
  const split = CONFIG.evaluation.windows.subPeriodSplit.slice(0, 4);
  const s = ctx.ev.scores[k][ctx.t];
  const sToday = fin(s) ? s : 0;
  const reachesModerate = ev.gradeUncapped === "moderate" || ev.gradeUncapped === "strong";
  if (!reachesModerate) {
    if (!(ev.h1.q <= mod.qBHPenMax)) out.push(`q ${fmtNearBar(ev.h1.q, mod.qBHPenMax)} after search penalty, above ${fmtBar(mod.qBHPenMax, 2)}`);
    if (!(ev.h12.pct >= mod.h12PctMin)) out.push(`12-month test ${ordinal(ev.h12.pct)}, below ${ordinal(mod.h12PctMin)}`);
    if (!(ev.icA > 0)) out.push(`IC before ${split} ${fmtSigned(ev.icA, 3)}, not positive`);
    if (!(ev.icB > 0)) out.push(`IC since ${split} ${fmtSigned(ev.icB, 3)}, not positive`);
    const { n, right } = spellTally(ev, sToday);
    if (n < ep.minSpells) out.push(`${n} strong-score spells with today's sign, below ${ep.minSpells}`);
    if (n > 0 && right / n < ep.minHitRate) out.push(`${right} of ${n} spells right, below ${ep.minHitRate}`);
    if (!ev.loeo) out.push("IC not positive with one episode left out");
    if (!ev.lodo) out.push("IC not positive with one decade left out");
  }
  const integ = CONFIG.evaluation.integrity;
  const oversize = ev.flags.calibrationOversize ?? false;
  if (oversize) out.push(oversizeLack(ctx, id));
  if (ev.flags.nullOffCentre) out.push(integ.nullCentring.flag);
  if (ev.flags.spliceSensitive) out.push(integ.spliceSensitivity.flag);
  const unusual = ev.flags.novelty || ctx.inp.pre.novelty.unusual[ctx.t] === 1;
  if (unusual) out.push(`novelty above ${ordinal(integ.novelty.pct)} percentile`);
  if (reachesModerate && GRADE_RANK[ev.grade] < GRADE_RANK.moderate && !ev.flags.nullOffCentre && !ev.flags.spliceSensitive && !unusual && !oversize) out.push("demoted on its live record");

  const wasCall = ctx.inp.previousNow?.calls.some((c) => c.target === id) ?? false;
  const bar = wasCall ? CONFIG.calls.hysteresis : CONFIG.calls.enter;
  if (!(Math.abs(sToday) >= bar)) out.push(`strength ${fmtNum(Math.abs(sToday), 1)}, below ${fmtBar(bar)}`);
  const f1 = ctx.ev.observed.f1[k][ctx.t];
  const f12 = ctx.ev.observed.f12[k][ctx.t];
  if (CONFIG.calls.horizonCoherence && fin(f1) && fin(f12) && f12 !== 0 && sgn(f1) !== sgn(f12)) out.push("1-month and 12-month forecasts disagree in sign");
  return out;
}

/**
 * The calibration-oversize cap in plain words (amendment A9): "its test fires
 * too often on pure noise (8.1% against a 7.5% limit), so it can be on Watch
 * but not a call". The rate is the accepted calibration's rejection rate of
 * the target's 1-month test (evaluation.calibration.oversize), 1 dp, with
 * more decimals when 1 dp would read as equal to the limit ("7.52% against a
 * 7.5% limit"; rate-text.fmtRateNearLimit, A9-TEXT-1). The Watch card's basis
 * uses it without the consequence clause ("placebo 93rd at h = 1, not a call:
 * its test fires too often on pure noise (8.1% against a 7.5% limit)").
 * Exported for the fixture generator, so the fixtures word it as the engine does.
 */
export function oversizeReason(rate: number | null | undefined, withConsequence = true): string {
  const max = CONFIG.evaluation.calibration.maxRejection;
  const measured = rate != null && fin(rate) ? `${fmtRateNearLimit(rate, max)} against a ${fmtLimitPct(max)} limit` : `more than the ${fmtLimitPct(max)} limit`;
  return `its test fires too often on pure noise (${measured})${withConsequence ? ", so it can be on Watch but not a call" : ""}`;
}

function oversizeLack(ctx: Ctx, id: TargetId, withConsequence = true): string {
  return oversizeReason(ctx.ev.calibration.oversize?.targets.find((t) => t.target === id)?.rejection5, withConsequence);
}

/** True when the only thing between the target and a call is its strength. */
function onlyStrengthLacks(lacks: readonly string[]): boolean {
  return lacks.length === 1 && lacks[0].startsWith("strength ");
}

/**
 * The no-call card (verdict no-call only; spec 5.9): nearest = up to 3
 * targets not stale, ranked by grade then |s(D)|, each with lacks = the
 * failed gates from TargetEvaluation.gates and call conditions in plain words
 * ("strength 0.6, below 0.75", "q 0.24 after search penalty, above 0.10",
 * "8 of 11 spells right, below 0.6", "12-month test 71st, below 80th", "its
 * test fires too often on pure noise (8.1% against a 7.5% limit), so it can
 * be on Watch but not a call" (amendment A9), "null off-centre",
 * "splice-sensitive", "novelty above 99th percentile"), and
 * trigger = the "qualify" trigger when the only lacking gate is strength, else
 * null; noCallShare from evaluation.
 */
export function buildNoCall(inp: TakeawayInputs): NoCall {
  const ctx = ctxOf(inp);
  const NEAREST = 3;
  const absS = (id: TargetId) => {
    const s = ctx.ev.scores[TARGET_INDEX[id]][ctx.t];
    return fin(s) ? Math.abs(s) : 0;
  };
  const grade = (id: TargetId): Grade => (ctx.noEdge ? "none" : evOf(ctx.ev, id).grade);
  const ids = TARGET_IDS.filter((id) => !isStale(inp, id)).sort((a, b) => GRADE_RANK[grade(b)] - GRADE_RANK[grade(a)] || absS(b) - absS(a) || TARGET_INDEX[a] - TARGET_INDEX[b]);
  const nearest = ids.slice(0, NEAREST).map((id) => {
    const e = evOf(ctx.ev, id);
    const lacks = lacksFor(ctx, id, e);
    let trigger: Trigger | null = null;
    if (!ctx.noEdge && onlyStrengthLacks(lacks)) trigger = triggersFor(ctx, id, ["qualify"])[0] ?? null;
    return { target: id, grade: grade(id), lacks, trigger };
  });
  return { nearest, noCallShare: ctx.ev.noCallShare };
}

// ================================================================ conflicts

type Driver = "G" | "I" | "P" | "V";
const DRIVER_INDEX: Record<Driver, number> = { G: COORD_TYPES.indexOf("G"), I: COORD_TYPES.indexOf("I"), P: COORD_TYPES.indexOf("P"), V: COORD_TYPES.indexOf("V") };

/** ∂(score of target)/∂(reading) through one driver: the sign vector entry (V: times vSign, only for the target's own vCoord). EQ_DUR: EQ's minus DUR's. */
function driverEffect(target: TargetId, driver: Driver, vCoord?: CoordId): number {
  if (target === "EQ_DUR") return driverEffect("EQ", driver, vCoord) - driverEffect("DUR", driver, vCoord);
  const t = targetConfig(target);
  if (!t.signs) return 0;
  const s = t.signs[DRIVER_INDEX[driver]];
  if (driver !== "V") return s;
  return vCoord && t.vCoord === vCoord ? s * t.vSign : 0;
}

function zWordSign(z: number | null, up: number, down: number): number {
  if (z === null || !fin(z)) return 0;
  return z >= up ? 1 : z <= down ? -1 : 0;
}

/** The conflict lines of a target (header conventions). */
export function conflictsFor(target: TargetId, tiltSign: number, chips: readonly Chip[], macro: { rec: MacroOutcome }, pricing: readonly PricingRow[]): string[] {
  const out: string[] = [];
  const tilt = sgn(tiltSign);
  for (const id of targetConfig(target).conflictChips) {
    let reading = 0;
    let effect = 0;
    let text: string;
    if (id === "rec") {
      const r = macro.rec;
      reading = r.supported ? sgn(r.baseRate - r.p) : 0;
      effect = driverEffect(target, "G");
      text = r.supported ? `recession odds ${pct0(r.p)} (base rate ${pct0(r.baseRate)})` : `recession odds ${pct0(r.p)} (context, not supported)`;
    } else if (id === "inf") {
      continue; // no target lists INF in v1; it would need its own line
    } else {
      const chip = chips.find((c) => c.id === id);
      const cfg = CONFIG.chips.list.find((c) => c.id === id);
      if (!chip || !cfg) continue;
      const z = chip.z === null ? null : fmtSigned(chip.z, 1);
      switch (cfg.id) {
        case "valuationEq":
        case "valuationBond":
        case "valuationCredit": {
          reading = zWordSign(chip.z, cfg.upAt, cfg.downAt);
          effect = driverEffect(target, "V", cfg.coords[0]);
          text =
            cfg.id === "valuationEq"
              ? `equities ${chip.word} vs bonds (z ${z})`
              : cfg.id === "valuationBond"
                ? `bonds ${chip.word} (real yield z ${z})`
                : `credit ${chip.word} (Baa ${MINUS} Aaa z ${z})`;
          break;
        }
        case "policy":
          text = `policy ${chip.word} (z ${z})`;
          break;
        case "pricedPath": {
          reading = chip.word === cfg.words.up ? 1 : chip.word === cfg.words.down ? -1 : 0;
          effect = driverEffect(target, "P");
          const bp = /([+\u2212-]?\d+(?:\.\d+)?) bp/.exec(chip.native)?.[1];
          text = `priced path, ${chip.word}${bp ? ` (${bp} bp)` : ""}`;
          break;
        }
        case "marketsGrowth":
        case "marketsInflation":
        case "marketsPolicy": {
          const rowId = cfg.id === "marketsGrowth" ? "growth" : cfg.id === "marketsInflation" ? "inflation" : "policy";
          const row = pricing.find((p) => p.id === rowId);
          if (!row) continue;
          reading = row.flagged ? sgn(row.gap) : 0;
          effect = driverEffect(target, rowId === "growth" ? "G" : rowId === "inflation" ? "I" : "P");
          const gap = `${fmtSigned(row.gap, row.unit === "bp" ? 0 : 1)} ${row.unit}`;
          const noun = rowId === "growth" ? "growth" : rowId === "inflation" ? "inflation" : "rate path";
          const adj = rowId === "growth" ? (row.gap > 0 ? "firmer" : "weaker") : rowId === "inflation" ? (row.gap > 0 ? "hotter" : "cooler") : row.gap > 0 ? "a higher" : "a lower";
          text = row.flagged ? `markets price ${adj} ${noun} than the data (${gap})` : `markets price ${rowId === "policy" ? "the rate path" : noun} in line with the data (${gap})`;
          break;
        }
        case "stress":
          text = `stress ${chip.word}`;
          break;
        case "novelty":
          text = `state ${chip.word}`;
          break;
      }
    }
    const agreement = sgn(reading * effect) * tilt;
    out.push(`${agreement > 0 ? "Agrees" : agreement < 0 ? "Conflicts" : "Neutral"}: ${text}`);
  }
  return out;
}

// ================================================================ macro, pricing, verdict

function macroLinesCtx(ctx: Ctx): { rec: MacroOutcome; inf: MacroOutcome } {
  const at = (id: "rec" | "inf") => {
    const test = ctx.ev.macro[id];
    return ctx.deps.macroOutcomeAt(id, ctx.inp.macro, ctx.t, { supported: test.supported, pPen: test.pPen, loroOk: id === "rec" ? test.loroOk : null });
  };
  return { rec: at("rec"), inf: at("inf") };
}

/** regime-now.macro: macro.macroOutcomeAt for rec and inf with the evaluation's tests. */
export function macroLines(inp: TakeawayInputs): { rec: MacroOutcome; inf: MacroOutcome } {
  return macroLinesCtx(ctxOf(inp));
}

function pricingRowsCtx(ctx: Ctx): PricingRow[] {
  return PRICING_IDS.map((id) => ctx.deps.pricingRowAt(id, ctx.inp.pricing, ctx.t, ctx.inp.pre.cal, { badge: ctx.ev.pricing[id].badge, pPen: ctx.ev.pricing[id].pPen }));
}

/** regime-now.pricing: pricing.pricingRowAt for growth, inflation, policy with the evaluation's badges. */
export function pricingRows(inp: TakeawayInputs): PricingRow[] {
  return pricingRowsCtx(ctxOf(inp));
}

/** Expected false calls (spec 4.7): Σ of the penalised BH q of the calls shown. */
export function expectedFalseCalls(calls: readonly Card[], targets: readonly TargetEvaluation[]): number {
  let s = 0;
  for (const c of calls) {
    const q = targets.find((t) => t.id === c.target)?.h1.q;
    if (q !== undefined && fin(q)) s += q;
  }
  return s;
}

/**
 * The sentence on oversize rungs (amendment A9), "" when none: "Valuation is
 * not counted: its test fires too often on pure noise (8.1% against a 7.5%
 * limit)." / "Price trend and valuation are not counted: their tests fire too
 * often on pure noise (8.1% and 7.9% against a 7.5% limit)." Rates as in
 * oversizeReason (more decimals when 1 dp would read as the limit).
 */
export function oversizeRungClause(oversize: readonly { rung: 1 | 2 | 3 | 4; rejection5: number }[]): string {
  const rows = [...oversize].sort((a, b) => a.rung - b.rung);
  if (!rows.length) return "";
  const names = joinAnd(rows.map((r) => RUNG_NAMES[r.rung]));
  const head = names[0].toUpperCase() + names.slice(1);
  const max = CONFIG.evaluation.calibration.maxRejection;
  const limit = fmtLimitPct(max);
  const rates = joinAnd(rows.map((r) => (fin(r.rejection5) ? fmtRateNearLimit(r.rejection5, max) : "a rate")));
  return rows.length === 1
    ? `${head} is not counted: its test fires too often on pure noise (${rates} against a ${limit} limit).`
    : `${head} are not counted: their tests fire too often on pure noise (${rates} against a ${limit} limit).`;
}

/**
 * The operative clause of the verdict sentence (header conventions). "" when
 * no rung operates. oversize (amendment A9): rungs the accepted calibration
 * found oversize are not said to "add nothing that clears the bar" (they cannot pass);
 * oversizeRungClause names them instead.
 */
export function operativeClause(operative: readonly (1 | 2 | 3 | 4)[], oversize: readonly { rung: 1 | 2 | 3 | 4; rejection5: number }[] = []): string {
  const on = ([1, 2, 3, 4] as const).filter((r) => operative.includes(r));
  if (!on.length) return "";
  const over = oversize.filter((o) => !on.includes(o.rung));
  const extra = over.length ? ` ${oversizeRungClause(over)}` : "";
  const off = ([1, 2, 3, 4] as const).filter((r) => !on.includes(r) && !over.some((o) => o.rung === r));
  if (on.length === 1 && on[0] === 1 && off.length === 3) return `Operative: ${RUNG_NAMES[1]} only; the macro state adds nothing that clears the bar beyond it.`;
  const names = joinAnd(on.map((r) => RUNG_NAMES[r]));
  if (!off.length) return `Operative: ${names}${on.length === 1 ? " only" : ""}.${extra}`;
  const offNames = joinAnd(off.map((r) => RUNG_NAMES[r]));
  const verb = off.length === 1 ? "adds" : "add";
  return on.length === 1 ? `Operative: ${names} only; ${offNames} ${verb} nothing that clears the bar beyond it.${extra}` : `Operative: ${names}; ${offNames} ${verb} nothing that clears the bar beyond them.${extra}`;
}

function verdictSentence(ctx: Ctx, calls: number): { kind: RegimeNow["verdict"]["kind"]; sentence: string } {
  const ev = ctx.ev;
  const hold = "No tactical tilt is supported; the regime and pricing below are descriptive.";
  if (!ev.calibration.ok) return { kind: "no-edge", sentence: `No demonstrated edge: ${ev.calibration.reason ?? CONFIG.evaluation.calibration.onMissingOrFailed.reason}. ${hold}` };
  if (ev.systemDemoted) return { kind: "no-edge", sentence: `No demonstrated edge: the live record no longer supports the signal layer. ${hold}` };
  const overRungs = ev.calibration.oversize?.rungs ?? [];
  if (!ev.systemGate) {
    const over = overRungs.length ? ` ${oversizeRungClause(overRungs)}` : "";
    return { kind: "no-edge", sentence: `No demonstrated edge: no signal layer beats chance out of sample.${over} ${hold}` };
  }
  const clause = operativeClause(ev.operative, overRungs);
  const tail = clause ? ` ${clause}` : "";
  if (calls === 0) return { kind: "no-call", sentence: `No asset call clears the bar this month: no tactical tilt is supported.${tail}` };
  const word = NUMBER_WORDS[calls] ?? String(calls);
  return { kind: "calls", sentence: `${word} asset call${calls === 1 ? " clears" : "s clear"} the bar this month.${tail}` };
}

/**
 * The verdict (spec 5.9): kind no-edge when the calibration gate or the system
 * gate fails (or the system was demoted); else calls when at least one call
 * card, else no-call. sentence per the header; sinceLastMonth from
 * sinceLastMonth(); operativeRungs (the passing rungs; [] under no-edge, the
 * same list the log records); chance {tests 31, rawPasses, rawExpected and
 * watchExpected as {mean, lo, hi} from the [mean, 5th, 95th] bands,
 * expectedFalseCalls}.
 */
export function verdict(inp: TakeawayInputs, calls: readonly Card[], watch: readonly Card[]): RegimeNow["verdict"] {
  const ctx = ctxOf(inp);
  const ch = ctx.ev.chance;
  const { kind, sentence } = verdictSentence(ctx, ctx.noEdge ? 0 : calls.length);
  const band = (b: readonly [number, number, number]) => ({ mean: b[0], lo: b[1], hi: b[2] });
  return {
    kind,
    sentence,
    sinceLastMonth: sinceLastMonth(inp, calls, watch),
    operativeRungs: ctx.noEdge ? [] : [...ctx.ev.operative].sort((a, b) => a - b),
    chance: {
      tests: ch.tests,
      rawPasses: ch.rawPasses,
      rawExpected: band(ch.rawExpected),
      watchExpected: band(ch.watchExpected),
      expectedFalseCalls: expectedFalseCalls(calls, ctx.ev.targets),
    },
  };
}

/** Everything takeaways contributes, in one call for the build. */
export function runTakeaways(inp: TakeawayInputs): TakeawaysResult {
  const ctx = ctxOf(inp);
  const targets = targetRows(inp);
  const { calls, watch } = cardsFromRows(inp, targets);
  const v = verdict(inp, calls, watch);
  return {
    verdict: v,
    calls,
    watch,
    noCall: v.kind === "no-call" ? buildNoCall(inp) : null,
    targets,
    macro: macroLinesCtx(ctx),
    pricing: pricingRowsCtx(ctx),
  };
}
