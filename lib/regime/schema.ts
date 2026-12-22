// zod schemas for the four committed regime files (spec 6.5, as amended):
// data/regime-now.json, data/regime-history.json, data/regime-record.json and
// data/regime-log.json. The build validates against these before writing, and
// pages import the inferred types:
//
//   import type { RegimeNow, Card } from "@/lib/regime/schema";
//
// Conventions used throughout:
// - months are "YYYY-MM" (Month), dates "YYYY-MM-DD";
// - z values are robust z-scores (clipped at ±3), 2 dp;
// - p and share fields are probabilities or fractions in [0, 1];
// - pct fields are one-sided placebo percentiles or percentile ranks, 0–100;
// - pp = percentage points of return (or of a rate), bp = basis points;
// - s is the standardised 12-month call strength (spec 4.5), roughly −3..3;
// - icU is the uncentred information coefficient (spec 5.3).
// Objects are strict: unknown keys fail validation (this also guards against
// leaking fields the no-leak test forbids). Lists keyed by id must hold every
// id exactly once, in the order of lib/regime/ids.ts, and sets of
// probabilities that partition an outcome (named-regime memberships, regime
// mixes) must sum to 1 within PROB_SUM_TOLERANCE: round them with largest
// remainders, not one by one.
//
// Fields marked "addition" are not in the spec 6.5 type; each is needed by a
// page in spec section 7 (or by amendment A1) and is noted where it appears.

import { z } from "zod";
import { BLOCK_IDS, COORD_BLOCK, COORD_IDS, GRADES, MACRO_OUTCOME_IDS, NAME_IDS, PRICING_IDS, REGIME_AXES, TARGET_IDS } from "./ids.ts";

// ---------------------------------------------------------------- atoms

/** "YYYY-MM". */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "expected YYYY-MM");
/** "YYYY-MM-DD". */
export const DateSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "expected YYYY-MM-DD");
/** ISO 8601 timestamp with offset, e.g. "2026-12-21T06:00:00.000Z". */
export const TimestampSchema = z.string().datetime({ offset: true });
/** Lower-case hex SHA-256. */
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, "expected sha256 hex");
/** Probability or fraction in [0, 1]. */
export const ProbSchema = z.number().min(0).max(1);
/** Percentile, 0–100. */
export const PctSchema = z.number().min(0).max(100);
const int = z.number().int();
const count = z.number().int().nonnegative();
const finiteNum = z.number().finite();
const nullableNum = finiteNum.nullable();

export const CoordIdSchema = z.enum(COORD_IDS);
export const BlockIdSchema = z.enum(BLOCK_IDS);
export const TargetIdSchema = z.enum(TARGET_IDS);
export const NameIdSchema = z.enum(NAME_IDS);
export const GradeSchema = z.enum(GRADES);
export const PricingIdSchema = z.enum(PRICING_IDS);
export const MacroOutcomeIdSchema = z.enum(MACRO_OUTCOME_IDS);
export const RegimeAxisSchema = z.enum(REGIME_AXES);

/** Memberships and regime mixes must sum to 1 within this (spec 6.5; config output.validation.probSumTolerance). */
export const PROB_SUM_TOLERANCE = 1e-6;

/** An object with exactly the given keys, each holding a value of the given schema (exhaustive, unlike z.record with enum keys). */
function exhaustive<K extends string, V extends z.ZodTypeAny>(keys: readonly K[], value: V) {
  const shape = {} as { [P in K]: V };
  for (const k of keys) shape[k] = value;
  return z.object(shape).strict();
}

type Path = (string | number)[];

function issue(ctx: z.RefinementCtx, path: Path, message: string): void {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
}

/** Fails unless got lists exactly the wanted ids in the wanted order. */
function checkOrder(ctx: z.RefinementCtx, path: Path, got: readonly (string | number)[], want: readonly (string | number)[]): void {
  if (got.length !== want.length || got.some((g, i) => g !== want[i])) issue(ctx, path, `expected [${want.join(", ")}] in that order, got [${got.join(", ")}]`);
}

/** Fails if the ids repeat. */
function checkUnique(ctx: z.RefinementCtx, path: Path, ids: readonly (string | number)[]): void {
  if (new Set(ids).size !== ids.length) issue(ctx, path, `ids repeat: [${ids.join(", ")}]`);
}

/** Fails unless the probabilities sum to 1 within PROB_SUM_TOLERANCE. */
function checkSum(ctx: z.RefinementCtx, path: Path, ps: readonly number[]): void {
  let s = 0;
  for (const p of ps) s += p;
  if (!(Math.abs(s - 1) <= PROB_SUM_TOLERANCE)) issue(ctx, path, `probabilities sum to ${s}, not 1`);
}

/** Fails unless the arrays all have length n. */
function checkLengths(ctx: z.RefinementCtx, n: number, entries: [Path, readonly unknown[]][]): void {
  for (const [path, arr] of entries) if (arr.length !== n) issue(ctx, path, `length ${arr.length} != months ${n}`);
}

// ---------------------------------------------------------------- shared pieces

/**
 * What would change a call. coord is the state coordinate (or the target's own
 * trend "TR") whose move is described. now and threshold are native-unit
 * sentences ("1y yield +0.9 pp over 12 months", "falls 0.6 pp (→ neutral)").
 * effect: "flip" reverses the call's sign, "drop" takes |s| below 0.5,
 * "qualify" (no-call card only) is the move that would bring the nearest
 * candidate to a call (spec 5.9; an addition to the spec 6.5 type).
 * nextRelease: "YYYY-MM-DD" of the member's next scheduled release, or
 * "month-end" (market coordinates) or "next release" (date not verified).
 */
export const TriggerSchema = z
  .object({
    coord: z.union([CoordIdSchema, z.literal("TR")]),
    now: z.string(),
    threshold: z.string(),
    effect: z.enum(["flip", "drop", "qualify"]),
    nextRelease: z.string(),
  })
  .strict();

/** mean with a 5–95% placebo band (lo, hi), in counts. */
const BandSchema = z.object({ mean: finiteNum, lo: finiteNum, hi: finiteNum }).strict();

/**
 * Block of a driver line: one of the six state blocks, or "trend" for the
 * target's own trend (TR), which belongs to no block (the spec 6.5 type has
 * BlockId only; "trend" is an addition so the TR line is not filed under a
 * block it does not belong to).
 */
export const WhyBlockSchema = z.union([BlockIdSchema, z.literal("trend")]);

/**
 * One linear driver line of a tilt (spec 4.6). coord is a state coordinate,
 * "TR" (own trend, block "trend") or "V" (the target's own valuation, block
 * "valuation"); a state coordinate's block must be its own block. chip = the
 * block's regime chip text ("Inflation · heating", "Trend · falling");
 * native = the reading in native units; obsMonth = its observation month;
 * pp = its contribution to the 12-month tilt in pp.
 */
export const WhyLineSchema = z
  .object({
    block: WhyBlockSchema,
    chip: z.string(),
    coord: z.union([CoordIdSchema, z.literal("TR"), z.literal("V")]),
    native: z.string(),
    obsMonth: MonthSchema,
    pp: finiteNum,
  })
  .strict()
  .superRefine((w, ctx) => {
    const want = w.coord === "TR" ? "trend" : w.coord === "V" ? "valuation" : COORD_BLOCK[w.coord];
    if (w.block !== want) issue(ctx, ["block"], `coord ${w.coord} belongs to block ${want}, not ${w.block}`);
  });

/** The regime-context tilt split by named regime (spec 3.7), pp. */
const RegimeSplitSchema = z.array(z.object({ name: NameIdSchema, pp: finiteNum }).strict());

/**
 * A call or Watch card (spec 4.8).
 * - tiltPp12 / normalPp12: expected excess return over cash for the next 12
 *   months vs the asset's normal, and the normal itself, in pp over 12 months.
 *   direction follows the sign of the tilt.
 * - range80: 10th–90th percentile of realised 12-month excess returns in pp,
 *   or null ("range: too few comparable episodes"); rangeSpells = distinct
 *   strong-score spells behind it.
 * - basis: one-line grade basis (placebo percentile, q, spells, 12-month test).
 * - status.since: "YYYY-MM" (for "new", the current decision month).
 * - size: units 0 / 0.5 / 1 risk unit (call: 1 if Strong, 0.5 if Moderate;
 *   watch: 0); activeWeightPct = approximate active weight in % of portfolio
 *   (1 unit = 1% / annual volatility).
 * - why: 3–5 driver lines (WhyLineSchema).
 * - regimeContext: the regime-context split by named regime in pp, or null
 *   when rung 4 is not operative.
 * - record: walk-forward call episodes (spells = count, hit = hit rate 0–1,
 *   meanVsNormalPp in pp per 12 months) and the live record (liveMonths,
 *   liveIcU or null before any live month).
 * - flags: "revision-dependent" when the real-time IC is well below the
 *   revised-data IC; "calibration oversize" (amendment A9, config
 *   calibration.onOversize.flag) when the target's 1-month test rejected more
 *   than maxRejection of the time on synthetic noise, so the target is capped
 *   at Watch (such a card is always a Watch card).
 */
export const CardSchema = z
  .object({
    target: TargetIdSchema,
    kind: z.enum(["call", "watch"]),
    headline: z.string(),
    direction: z.enum(["overweight", "underweight"]),
    tiltPp12: finiteNum,
    normalPp12: finiteNum,
    range80: z.tuple([finiteNum, finiteNum]).nullable(),
    rangeSpells: count,
    grade: GradeSchema,
    basis: z.string(),
    status: z.object({ kind: z.enum(["new", "unchanged", "upgraded", "downgraded"]), since: MonthSchema }).strict(),
    size: z.object({ units: z.union([z.literal(0), z.literal(0.5), z.literal(1)]), activeWeightPct: finiteNum.nonnegative() }).strict(),
    why: z.array(WhyLineSchema),
    regimeContext: RegimeSplitSchema.nullable(),
    conflicts: z.array(z.string()),
    triggers: z.array(TriggerSchema),
    record: z
      .object({
        spells: count,
        hit: ProbSchema,
        meanVsNormalPp: finiteNum,
        liveMonths: count,
        liveIcU: nullableNum,
      })
      .strict(),
    flags: z.array(z.enum(["revision-dependent", "calibration oversize"])),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.kind === "call" && c.grade !== "moderate" && c.grade !== "strong") issue(ctx, ["grade"], "a call needs grade moderate or strong (spec 4.7)");
    const units = c.kind === "watch" ? 0 : c.grade === "strong" ? 1 : 0.5;
    if (c.size.units !== units) issue(ctx, ["size", "units"], `a ${c.kind} graded ${c.grade} is sized ${units} units (spec 4.7)`);
    if ((c.tiltPp12 > 0 && c.direction !== "overweight") || (c.tiltPp12 < 0 && c.direction !== "underweight")) issue(ctx, ["direction"], "direction must follow the sign of tiltPp12");
    if (c.range80 && c.range80[0] > c.range80[1]) issue(ctx, ["range80"], "range80 must be [low, high]");
    if (c.flags.includes("calibration oversize") && c.kind !== "watch") issue(ctx, ["flags"], "a calibration-oversize target is capped at Watch: it cannot be a call (amendment A9)");
  });

/**
 * A tested macro outcome (spec 3.6). p, benchmark and baseRate are
 * probabilities of the event within 12 months (analog estimate, yield-curve /
 * Sahm or inflation benchmark, pool base rate). dBrier = Brier(benchmark) −
 * Brier(combo), positive is better. pPen = penalised one-sided placebo p.
 * loro: leave-one-recession-out held (REC), null for INF. sentence: the card
 * or context line.
 */
export const MacroOutcomeSchema = z
  .object({
    p: ProbSchema,
    benchmark: ProbSchema,
    baseRate: ProbSchema,
    supported: z.boolean(),
    dBrier: finiteNum,
    pPen: ProbSchema,
    loro: z.boolean().nullable(),
    sentence: z.string(),
  })
  .strict();

/**
 * A "what markets price" row (spec 4.9). Forecasts are changes in native
 * units: unit "pp" for growth (payrolls y/y change over 6 months) and
 * inflation (core CPI y/y change over 6 months), "bp" for policy (fed funds
 * change over 12 months). now = the current level of the underlying reading at
 * obsMonth, in % (payrolls y/y, core CPI y/y, fed funds). marketImplied = the
 * market-augmented forecast (data plus markets); dataOnly = the data-only
 * forecast (for policy, the reaction function); gap = marketImplied −
 * dataOnly. (The policy row's pure market-implied change, from 1y − fed funds
 * alone, drives the priced-path chip and is shown in that chip's text.)
 * flagged when |gap| ≥ 0.5 × the data-only out-of-sample RMSE; badge =
 * "Markets have led this data" earned; pPen = penalised placebo p;
 * convergenceShare = share (0–1) of past flagged months in which the data
 * then moved toward markets; convergenceN = how many past flagged months (with
 * a published outcome) that share is over (addition, reviewer fix CONF-3:
 * with convergenceN = 0 the share is 0 by convention and means "no flagged
 * months yet", not "the data never moved toward markets"; optional so files
 * written before the field still parse). gapPctile = how unusual today's gap
 * is: the one-sided percentile (0–100, 1 dp) of today's |gap| among the row's
 * own past |gaps| (window start to the month before D, only months whose gap
 * was computable as of their own date), i.e. the share of those months with a
 * smaller |gap|; null when today's readout is not available or there is no
 * past month; gapPctileN = how many past months it is over; convergenceHits =
 * how many of the convergenceN months the data then moved toward markets
 * (≤ convergenceN; convergenceShare = convergenceHits / convergenceN when N >
 * 0), so the page can show an exact "X of N" (additions, amendment A8 round;
 * optional so files written before them still parse).
 */
export const PricingRowSchema = z
  .object({
    id: PricingIdSchema,
    unit: z.enum(["pp", "bp"]),
    now: finiteNum,
    obsMonth: MonthSchema,
    marketImplied: finiteNum,
    dataOnly: finiteNum,
    gap: finiteNum,
    flagged: z.boolean(),
    badge: z.boolean(),
    pPen: ProbSchema,
    convergenceShare: ProbSchema,
    convergenceN: count.optional(),
    convergenceHits: count.optional(),
    gapPctile: PctSchema.nullable().optional(),
    gapPctileN: count.optional(),
    sentence: z.string(),
  })
  .strict();

/** convergenceHits ≤ convergenceN when both are present (pricing rows of regime-now and the record). */
function checkConvergence(ctx: z.RefinementCtx, path: (string | number)[], p: { convergenceN?: number; convergenceHits?: number }): void {
  if (p.convergenceHits === undefined) return;
  if (p.convergenceN === undefined) issue(ctx, path, "convergenceHits needs convergenceN");
  else if (p.convergenceHits > p.convergenceN) issue(ctx, path, "convergenceHits must be ≤ convergenceN");
}

/**
 * Σ at D (addition, needed for the growth × inflation map's 50%/80%
 * probability contours on /signals/regime, spec 7.2): the 4×4 covariance of
 * the 3-month-ahead revised-reading error (spec 3.1), rows and columns in
 * REGIME_AXES order [g_lvl, g_mom, i_lvl, i_mom], in z units. The map takes the
 * 2×2 block of the two axes it plots. Symmetric with a non-negative diagonal.
 */
export const AxesCovSchema = z
  .array(z.array(finiteNum).length(REGIME_AXES.length))
  .length(REGIME_AXES.length)
  .superRefine((m, ctx) => {
    for (let i = 0; i < m.length; i++) {
      if (m[i][i] < 0) issue(ctx, [i, i], "variance must be non-negative");
      for (let j = 0; j < i; j++) if (Math.abs(m[i][j] - m[j][i]) > 1e-12) issue(ctx, [i, j], "covariance must be symmetric");
    }
  });

// ---------------------------------------------------------------- regime-now.json

/**
 * One row per target (11, in TARGET_IDS order). status "stale" when an input
 * is late or its splice failed: a stale target carries no tilt (tiltPp12 = 0)
 * and is never a call (spec 5.6, 6.4). s = call strength; tiltPp12 /
 * normalPp12 in pp over 12 months; grade; isCall = the target has a card in
 * calls.
 *
 * Additions for the asset evidence page (spec 7.2, "Today's tilt, with a
 * driver waterfall (linear lines plus the Shapley regime-context part).
 * Triggers."), which needs them for every target, not only those with a card:
 * why = every linear driver line of today's tilt (empty when there is no
 * tilt); shapleyPp = the exact block-Shapley split of the regime-context tilt
 * in pp (spec 4.6; the six values sum to that tilt), or null when rung 4 is
 * not operative; triggers = what would flip or drop the tilt (spec 4.6). The
 * derived EQ_DUR row follows its rule forecast(EQ) − forecast(DUR): its why is
 * EQ's lines followed by DUR's with the sign reversed (chips prefixed with the
 * leg's label) and its shapleyPp is EQ's minus DUR's, so why plus shapleyPp
 * still sums to its tilt.
 */
export const TargetRowSchema = z
  .object({
    id: TargetIdSchema,
    status: z.enum(["ok", "stale"]),
    s: finiteNum,
    tiltPp12: finiteNum,
    normalPp12: finiteNum,
    grade: GradeSchema,
    isCall: z.boolean(),
    why: z.array(WhyLineSchema),
    shapleyPp: exhaustive(BLOCK_IDS, finiteNum).nullable(),
    triggers: z.array(TriggerSchema),
  })
  .strict();

/**
 * data/regime-now.json: the official month's verdict, cards and context.
 *
 * meta: version and configSha256 of the engine; codeRev = content hash of the engine code (12 hex);
 * generatedAt = ISO timestamp; decisionMonth = official D; obsMonths = per
 * coordinate the observation month(s) of its members ("YYYY-MM"); marketsAsOf
 * = last trading day of D; officialHeld = the previous official output kept
 * because a core input is missing (staleInputs lists them: expected and last
 * available observation months); nextOfficialUpdate = "YYYY-MM-DD";
 * statisticsExamined = the counter shown on the Method page. (Next release
 * dates for the as-of strip, e.g. "next CPI 13 Jan", come from
 * lib/regime/release-calendar.ts.)
 */
export const RegimeNowSchema = z
  .object({
    meta: z
      .object({
        version: z.string(),
        configSha256: Sha256Schema,
        codeRev: z.string(),
        generatedAt: TimestampSchema,
        decisionMonth: MonthSchema,
        obsMonths: exhaustive(COORD_IDS, z.array(MonthSchema).min(1)),
        marketsAsOf: DateSchema,
        officialHeld: z.boolean(),
        staleInputs: z.array(z.object({ id: z.string(), expected: z.string(), last: z.string() }).strict()),
        nextOfficialUpdate: DateSchema,
        statisticsExamined: count,
      })
      .strict(),
    /**
     * verdict: kind "no-edge" (system gate failed, or calibration failed or
     * missing), "no-call" (gate passed, no call) or "calls"; sentence = the
     * banner; sinceLastMonth = diff lines; operativeRungs = passing ladder
     * rungs (1 trend, 2 macro momentum, 3 valuation, 4 regime context);
     * chance = the chance meter (tests run, raw passes, raw passes and Watch
     * count expected by chance with 5–95% bands, expected false calls = sum of
     * BH q of the calls shown).
     */
    verdict: z
      .object({
        kind: z.enum(["no-edge", "no-call", "calls"]),
        sentence: z.string(),
        sinceLastMonth: z.array(z.string()),
        operativeRungs: z.array(z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])),
        chance: z
          .object({
            tests: count,
            rawPasses: count,
            rawExpected: BandSchema,
            watchExpected: BandSchema,
            expectedFalseCalls: finiteNum.nonnegative(),
          })
          .strict(),
      })
      .strict(),
    /** At most 5 call cards (kind "call", non-empty only for verdict "calls"); Watch cards (kind "watch", shown on the main page only when watchOnMain). */
    calls: z.array(CardSchema).max(5),
    watch: z.array(CardSchema),
    watchOnMain: z.boolean(),
    /**
     * The no-call card (verdict "no-call"), else null: the nearest candidates
     * with the gates they lack and the trigger that would qualify them, and
     * noCallShare = share (0–1) of walk-forward months with no call.
     */
    noCall: z
      .object({
        nearest: z.array(
          z
            .object({
              target: TargetIdSchema,
              grade: GradeSchema,
              lacks: z.array(z.string()),
              trigger: TriggerSchema.nullable(),
            })
            .strict(),
        ),
        noCallShare: ProbSchema,
      })
      .strict()
      .nullable(),
    macro: z.object({ rec: MacroOutcomeSchema, inf: MacroOutcomeSchema }).strict(),
    /** Growth, inflation, policy, in that order. */
    pricing: z.array(PricingRowSchema).length(3),
    /**
     * Where we are. names: the 8 named-regime probabilities in NAME_IDS order
     * (sum to 1); modal (the most likely name) and since ("YYYY-MM", when the
     * modal name last crossed 0.5); mixed = modal p below 0.5; inflationDir =
     * P(i_mom > 0) and its word; display "numeric" when calibration allows
     * numbers, else "words"; alert = regime-change alert text or null. chips:
     * label = the chip's name ("Policy stance"), word = its reading
     * ("restrictive", "cheap", "calm", "pricing hikes"; addition, needed by the
     * overview's regime chip, spec 7.3), z (null for native-unit chips),
     * native sentence, obsMonth. frameNote and altFrame = the same distribution
     * on the expanding frame. flips: smallest move per axis that changes the
     * modal name (native text, next release) or "not close". novelty.pct =
     * 0–100 percentile. analogs: Kish N, spells carrying 80% of the weight,
     * the nearest spells (share 0–1 of weight, named regime then, and
     * outcomes = per-spell mean realised 12-month log excess return of the
     * main targets in pp, rounded to 0.5 pp, targets without data in the spell
     * omitted; outcomes is an addition, spec 3.5 and 7.2). forward12:
     * descriptive regime mix 12 months after analog months (not tested), in
     * NAME_IDS order summing to 1, or empty. measurementCov: AxesCovSchema
     * (addition).
     */
    regime: z
      .object({
        names: z.array(z.object({ id: NameIdSchema, label: z.string(), p: ProbSchema }).strict()).length(NAME_IDS.length),
        modal: NameIdSchema,
        since: MonthSchema,
        mixed: z.boolean(),
        inflationDir: z.object({ p: ProbSchema, word: z.enum(["rising", "flat", "falling"]) }).strict(),
        display: z.enum(["numeric", "words"]),
        alert: z.string().nullable(),
        chips: z.array(z.object({ id: z.string(), label: z.string(), word: z.string(), z: nullableNum, native: z.string(), obsMonth: MonthSchema }).strict()),
        frameNote: z.string(),
        altFrame: z.object({ modal: NameIdSchema, p: ProbSchema }).strict(),
        flips: z.union([z.array(z.object({ coord: CoordIdSchema, move: z.string(), nextRelease: z.string() }).strict()), z.literal("not close")]),
        novelty: z.object({ pct: PctSchema, unusual: z.boolean() }).strict(),
        analogs: z
          .object({
            kish: finiteNum.nonnegative(),
            spells80: count,
            spells: z.array(
              z
                .object({
                  start: MonthSchema,
                  end: MonthSchema,
                  share: ProbSchema,
                  regime: NameIdSchema,
                  outcomes: z.array(z.object({ target: TargetIdSchema, pp12: finiteNum }).strict()),
                })
                .strict(),
            ),
          })
          .strict(),
        forward12: z.array(z.object({ id: NameIdSchema, p: ProbSchema }).strict()),
        measurementCov: AxesCovSchema,
      })
      .strict(),
    /**
     * The 14 coordinates at D, in COORD_IDS order: block (its own), z (2 dp),
     * pct = percentile rank 0–100 within the frame, d1 / d3 = change in z
     * over 1 and 3 months, native reading with its obsMonth, and the
     * reference frame.
     */
    state: z
      .array(
        z
          .object({
            id: CoordIdSchema,
            block: BlockIdSchema,
            z: finiteNum,
            pct: PctSchema,
            d1: finiteNum,
            d3: finiteNum,
            native: z.string(),
            obsMonth: MonthSchema,
            frame: z.enum(["trailing120", "expanding"]),
          })
          .strict(),
      )
      .length(COORD_IDS.length),
    targets: z.array(TargetRowSchema).length(TARGET_IDS.length),
    /** Always null in v1 (amendment A1: no provisional month-to-date block); kept for a later version. */
    provisional: z.null(),
  })
  .strict()
  .superRefine((n, ctx) => {
    checkOrder(
      ctx,
      ["targets"],
      n.targets.map((t) => t.id),
      TARGET_IDS,
    );
    checkOrder(
      ctx,
      ["state"],
      n.state.map((s) => s.id),
      COORD_IDS,
    );
    n.state.forEach((s, i) => {
      if (s.block !== COORD_BLOCK[s.id]) issue(ctx, ["state", i, "block"], `${s.id} belongs to block ${COORD_BLOCK[s.id]}`);
    });
    checkOrder(
      ctx,
      ["pricing"],
      n.pricing.map((p) => p.id),
      PRICING_IDS,
    );
    n.pricing.forEach((p, i) => checkConvergence(ctx, ["pricing", i, "convergenceHits"], p));
    const r = n.regime;
    checkOrder(
      ctx,
      ["regime", "names"],
      r.names.map((x) => x.id),
      NAME_IDS,
    );
    checkSum(
      ctx,
      ["regime", "names"],
      r.names.map((x) => x.p),
    );
    const pModal = r.names.find((x) => x.id === r.modal)?.p ?? -1;
    if (r.names.some((x) => x.p > pModal)) issue(ctx, ["regime", "modal"], "modal must be the most likely name");
    if (r.forward12.length) {
      checkOrder(
        ctx,
        ["regime", "forward12"],
        r.forward12.map((x) => x.id),
        NAME_IDS,
      );
      checkSum(
        ctx,
        ["regime", "forward12"],
        r.forward12.map((x) => x.p),
      );
    }

    // Verdict, cards and target rows agree (spec 4.7, 5.5, 5.9).
    const kind = n.verdict.kind;
    if ((kind === "calls") !== (n.calls.length > 0)) issue(ctx, ["calls"], `verdict ${kind} with ${n.calls.length} call cards`);
    if ((kind === "no-call") !== (n.noCall !== null)) issue(ctx, ["noCall"], `verdict ${kind} ${n.noCall ? "with" : "without"} a no-call card`);
    if (kind === "no-edge" && n.watch.length) issue(ctx, ["watch"], "no Watch list without a demonstrated edge (spec 5.5)");
    if (n.watchOnMain && !n.watch.length) issue(ctx, ["watchOnMain"], "watchOnMain with an empty Watch list");
    n.calls.forEach((c, i) => {
      if (c.kind !== "call") issue(ctx, ["calls", i, "kind"], "cards in calls have kind call");
    });
    n.watch.forEach((c, i) => {
      if (c.kind !== "watch") issue(ctx, ["watch", i, "kind"], "cards in watch have kind watch");
    });
    const carded = [...n.calls, ...n.watch].map((c) => c.target);
    checkUnique(ctx, ["calls"], carded);
    const callTargets = new Set(n.calls.map((c) => c.target));
    if (callTargets.has("EQ_DUR") && (callTargets.has("EQ") || callTargets.has("DUR"))) issue(ctx, ["calls"], "EQ_DUR is shown only if neither leg is a call (spec 4.7)");
    const row = new Map(n.targets.map((t) => [t.id, t]));
    for (const [list, cards] of [
      ["calls", n.calls],
      ["watch", n.watch],
    ] as const) {
      cards.forEach((c, i) => {
        const t = row.get(c.target);
        if (t && (t.tiltPp12 !== c.tiltPp12 || t.normalPp12 !== c.normalPp12)) issue(ctx, [list, i, "tiltPp12"], `${c.target} card and target row disagree on tilt or normal`);
      });
    }
    n.targets.forEach((t, i) => {
      if (t.isCall !== callTargets.has(t.id)) issue(ctx, ["targets", i, "isCall"], `${t.id}: isCall must match the call cards`);
      if (t.status === "stale" && t.tiltPp12 !== 0) issue(ctx, ["targets", i, "tiltPp12"], `${t.id} is stale and carries no tilt`);
      if (kind === "no-edge" && t.tiltPp12 !== 0) issue(ctx, ["targets", i, "tiltPp12"], "no tilts without a demonstrated edge (spec 5.5)");
    });
  });

// ---------------------------------------------------------------- regime-history.json

const series = z.array(nullableNum);
const pricingHistory = z.object({ marketImplied: series, dataOnly: series, actual: series, flagged: z.array(z.boolean()) }).strict();

/**
 * data/regime-history.json: monthly from 1964-01 to D, every array aligned
 * with months. coords: z (2 dp, null before a coordinate exists); names:
 * real-time memberships (2 dp, each month summing to 1, live months copied
 * from the log); and namesHindsight: latest-vintage memberships (label them as
 * hindsight); scores: s per target (1 dp); status: walk-forward "C" call,
 * "W" Watch or ""; rec / inf: analog probabilities (2 dp); recBenchmark /
 * infBenchmark: the walk-forward benchmark probabilities (yield curve + Sahm;
 * inflation logit), 2 dp (addition, needed for "REC and INF probability
 * histories against their benchmarks", spec 7.2); pricing: market-implied,
 * data-only and actual paths in native units (pp or bp; macro data only) and
 * flagged = the month's gap was flagged (addition, needed for "gap history
 * with flagged months shaded", spec 7.2); nber: NBER recession shading as
 * [first month, last month] pairs.
 */
export const RegimeHistorySchema = z
  .object({
    months: z.array(MonthSchema).min(1),
    coords: exhaustive(COORD_IDS, series),
    names: exhaustive(NAME_IDS, z.array(ProbSchema)),
    namesHindsight: exhaustive(NAME_IDS, z.array(ProbSchema)),
    scores: exhaustive(TARGET_IDS, series),
    status: exhaustive(TARGET_IDS, z.array(z.enum(["C", "W", ""]))),
    rec: z.array(ProbSchema.nullable()),
    inf: z.array(ProbSchema.nullable()),
    recBenchmark: z.array(ProbSchema.nullable()),
    infBenchmark: z.array(ProbSchema.nullable()),
    pricing: exhaustive(PRICING_IDS, pricingHistory),
    nber: z.array(z.tuple([MonthSchema, MonthSchema])),
  })
  .strict()
  .superRefine((h, ctx) => {
    const n = h.months.length;
    const entries: [Path, readonly unknown[]][] = [
      [["rec"], h.rec],
      [["inf"], h.inf],
      [["recBenchmark"], h.recBenchmark],
      [["infBenchmark"], h.infBenchmark],
    ];
    for (const k of COORD_IDS) entries.push([["coords", k], h.coords[k]]);
    for (const k of NAME_IDS) entries.push([["names", k], h.names[k]], [["namesHindsight", k], h.namesHindsight[k]]);
    for (const k of TARGET_IDS) entries.push([["scores", k], h.scores[k]], [["status", k], h.status[k]]);
    for (const k of PRICING_IDS) for (const f of ["marketImplied", "dataOnly", "actual", "flagged"] as const) entries.push([["pricing", k, f], h.pricing[k][f]]);
    checkLengths(ctx, n, entries);
    for (let i = 1; i < n; i++) {
      if (h.months[i] <= h.months[i - 1]) {
        issue(ctx, ["months", i], "months must be strictly increasing");
        break;
      }
    }
    for (const key of ["names", "namesHindsight"] as const) {
      if (NAME_IDS.some((k) => h[key][k].length !== n)) continue;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (const k of NAME_IDS) s += h[key][k][i];
        if (!(Math.abs(s - 1) <= PROB_SUM_TOLERANCE)) {
          issue(ctx, [key], `memberships at ${h.months[i]} sum to ${s}, not 1`);
          break;
        }
      }
    }
    h.nber.forEach(([a, b], i) => {
      if (a > b) issue(ctx, ["nber", i], "recession start after end");
    });
  });

// ---------------------------------------------------------------- regime-record.json

const monthWindow = z.tuple([MonthSchema, MonthSchema]);
const triple = z.tuple([finiteNum, finiteNum, finiteNum]);

/**
 * A placebo family's id (record.meta.draws[].family): "main" (the ladder and
 * the per-target h = 1 and h = 12 tests; forward shifts only since amendment
 * A8), "macro", or "pricing:<row>" (both directions).
 */
export const DrawFamilyIdSchema = z.enum(["main", "macro", ...PRICING_IDS.map((id) => `pricing:${id}` as const)] as ["main", "macro", ...`pricing:${(typeof PRICING_IDS)[number]}`[]]);

/**
 * record.nullSizeMeta (addition for the Method page, A8 round): what the
 * null-size calibration behind nullSize was. datasets = synthetic datasets
 * run; method = evaluate.CALIBRATION_METHOD of the run; drawStride and
 * directions = the main-family draw set it used; pass = the run's own
 * verdict; accepted = whether the build's calibration gate accepted the file
 * (config hash, method, at least minDatasets datasets, the configured density,
 * pass true, every gated test exercised and the system gate within
 * maxRejection; since amendment A9 an oversize gated test no longer refuses
 * the file, see oversize); createdAt = when
 * the file was written; systemGate = the family-wise false-opening rate of the
 * system gate on the synthetic nulls (0–1) and whether it was calibrated (false
 * only at a draw density where the gate cannot open), null when the file has
 * no system-gate row. null when no calibration file of this configuration and
 * method exists (nullSize is then empty too). familyWise (addition, A8 review
 * round; optional so files written before it still parse) = every family-wise
 * row of the file: family id ("ladder:holm", "h1:westfall-young",
 * "system-gate", "h1:strong-bar", "h1:moderate-bar", and since amendment A9
 * "ladder:p-floor" and "h1:p-floor"), its false-alarm rate on the synthetic
 * nulls (0–1) and, when the file states it, the design level the bar is built
 * to hold (0–1, 6 significant digits; for the p-floor rows the floor
 * 1/(1 + draws), so the calibration's draw count reads back), n = the
 * observations behind the rate and se = its standard error clustered by
 * dataset (0–1; additions, A9; optional, null when the file lacks them).
 * Amendment A9 additions (optional so files written before them still parse):
 * oversize = the gated tests whose rate exceeds maxRejection, recomputed from
 * the file's test rows: test id ("ladder:r1".."ladder:r4", "h1:<target>"),
 * rate (0–1) and the consequence in words (a rung cannot pass; a target is
 * capped at Watch with the flag "calibration oversize"); the consequence
 * applies only when accepted is true. runRule = the run rule the file echoes
 * ("one full run at the configured sizing; its result stands for this
 * version"), null when the file lacks it. pass is the run's verdict on the
 * system-level checks only (every gated test exercised, the system gate
 * within maxRejection); an oversize test does not make it false. byTargetSet
 * (A9 review, A9-STAT-3; optional; reported, never gated) = per target and
 * forced operative set ("1", "2", "3", "4", "1+2+3+4"), the 1-month test's
 * rejection rate on the synthetic nulls (0–1, 4 dp), n = the datasets that
 * exercised it and se (4 dp; null when the file lacks it). Oversize is judged
 * on the pooled h1:<target> row; these rows show the size under each set.
 */
export const NullSizeMetaSchema = z
  .object({
    datasets: count,
    method: z.string(),
    drawStride: int.positive(),
    directions: z.array(z.enum(["forward", "reversed"])),
    pass: z.boolean(),
    accepted: z.boolean(),
    createdAt: z.string(),
    systemGate: z.object({ rejection5: ProbSchema, calibrated: z.boolean() }).strict().nullable(),
    familyWise: z
      .array(
        z
          .object({ family: z.string(), rejection5: ProbSchema, designLevel: ProbSchema.nullable(), n: count.nullable().optional(), se: ProbSchema.nullable().optional() })
          .strict(),
      )
      .optional(),
    oversize: z.array(z.object({ test: z.string(), rejection5: ProbSchema, consequence: z.string() }).strict()).optional(),
    runRule: z.string().nullable().optional(),
    byTargetSet: z
      .array(z.object({ target: TargetIdSchema, set: z.string(), rejection5: ProbSchema, n: count, se: ProbSchema.nullable() }).strict())
      .optional(),
  })
  .strict();

/**
 * data/regime-record.json: the walk-forward and live evidence. Percentiles are
 * one-sided placebo percentiles (0–100); p values are one-sided ("pPen" after
 * the ×K_spec search penalty, "pHolm" / "pWY" after family-wise control, q =
 * BH q). Windows are ["YYYY-MM", "YYYY-MM"].
 */
export const RegimeRecordSchema = z
  .object({
    /**
     * inputsSha256 = hash of the inputs as a run at the decision month can use
     * them (realtime.inputsSha256: values through D, vintages dated by its last
     * day); draws = placebo windows and their draw counts, in the order main,
     * macro, pricing growth / inflation / policy, each with its family id
     * (addition, A8 round; optional so files written before it still parse);
     * unblindedAt = first production run date.
     */
    meta: z
      .object({
        inputsSha256: Sha256Schema,
        configSha256: Sha256Schema,
        version: z.string(),
        draws: z.array(z.object({ window: monthWindow, n: count, family: DrawFamilyIdSchema.optional() }).strict()),
        unblindedAt: z.string(),
      })
      .strict(),
    /**
     * The benchmark ladder (rungs 1–4 in order): increment IC_u, percentile,
     * penalised and Holm p, sub-period ICs (A before 2000, B from 2000), B
     * percentile, pass, null mean. oversize (amendment A9; optional so files
     * written before it still parse) = the rung's test rejected more than
     * maxRejection of the time in the accepted calibration, so it cannot pass
     * (pass is then false whatever its p).
     */
    ladder: z
      .array(
        z
          .object({
            rung: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
            window: monthWindow,
            icU: finiteNum,
            pct: PctSchema,
            pPen: ProbSchema,
            pHolm: ProbSchema,
            icA: finiteNum,
            icB: finiteNum,
            pctB: PctSchema,
            pass: z.boolean(),
            nullMean: finiteNum,
            oversize: z.boolean().optional(),
          })
          .strict()
          .refine((l) => !(l.oversize === true && l.pass), "an oversize rung cannot pass (amendment A9)"),
      )
      .length(4),
    /**
     * Per target (11, in TARGET_IDS order). start = inference start; h1 / h12
     * tests; decades = IC_u by decade ("1970s"…); lodo / loeo =
     * leave-one-decade/episode-out held; spells = strong-score spells with
     * sign, sign of mean y, and mean vs normal in pp (rounded to 0.5 pp);
     * placeboHist = 20-bin histogram of the h = 1 null IC (counts), with
     * placeboRange = [low edge of the first bin, high edge of the last] of its
     * equal-width bins (addition, needed to place the observed marker on the
     * evidence page, spec 7.2); realtimeVsRevised IC_u; splice = the live-tail
     * splice's overlap statistics (corr, annualised tracking error in %) and
     * sensitivity, or null; ctR2 = Campbell-Thompson OOS R² (fraction), cwT =
     * Clark-West t; live record (call outcomes rounded to 1 pp).
     */
    targets: z
      .array(
        z
          .object({
            id: TargetIdSchema,
            start: MonthSchema,
            h1: z.object({ icU: finiteNum, pct: PctSchema, pWY: ProbSchema, pPen: ProbSchema, q: ProbSchema }).strict(),
            h12: z.object({ icU: finiteNum, pct: PctSchema }).strict(),
            icA: finiteNum,
            icB: finiteNum,
            decades: z.array(z.object({ decade: z.string(), icU: finiteNum }).strict()),
            lodo: z.boolean(),
            loeo: z.boolean(),
            spells: z.array(
              z
                .object({
                  start: MonthSchema,
                  end: MonthSchema,
                  sign: z.union([z.literal(1), z.literal(-1)]),
                  meanYSign: z.union([z.literal(1), z.literal(-1)]),
                  meanVsNormalPp: finiteNum,
                })
                .strict(),
            ),
            callRecord: z.object({ spells: count, hit: ProbSchema, meanVsNormalPp: finiteNum }).strict(),
            placeboHist: z.array(count).length(20),
            placeboRange: z.tuple([finiteNum, finiteNum]).refine(([lo, hi]) => lo < hi, "placeboRange must be [low, high]"),
            realtimeVsRevised: z.object({ rt: finiteNum, rev: finiteNum, flag: z.boolean() }).strict(),
            splice: z
              .object({ tail: z.string(), overlap: monthWindow, corr: finiteNum, teAnnPct: finiteNum, sensitive: z.boolean() })
              .strict()
              .nullable(),
            nullMean: finiteNum,
            ctR2: finiteNum,
            cwT: finiteNum,
            grade: GradeSchema,
            /**
             * The episode condition of the Strong and Moderate grades as this
             * run measured it, whatever the grade (addition, A8 round;
             * optional): spells = distinct strong-score spells over the h = 1
             * window with today's sign of the score; hits = how many of them
             * the target's mean outcome over the spell matched in sign;
             * hitRate = hits / spells (0–1), null when spells = 0; loeoPass /
             * lodoPass = the leave-one-episode-out / leave-one-decade-out
             * checks held; pass = spells ≥ 8, hitRate ≥ 0.6, loeoPass and
             * lodoPass (config grades.strong.episodes). Computed on every run
             * from the observed scores; when no rung is operative every score
             * is 0, so spells = 0, hitRate null and the checks false.
             */
            episodes: z
              .object({ spells: count, hits: count, hitRate: ProbSchema.nullable(), loeoPass: z.boolean(), lodoPass: z.boolean(), pass: z.boolean() })
              .strict()
              .refine((e) => e.hits <= e.spells && (e.hitRate === null) === (e.spells === 0), "episodes: hits ≤ spells; hitRate null exactly when spells = 0")
              .optional(),
            live: z
              .object({
                months: count,
                icU: nullableNum,
                callOutcomes: z.array(z.object({ month: MonthSchema, hit: z.boolean(), vsNormalPp: finiteNum }).strict()),
              })
              .strict(),
          })
          .strict(),
      )
      .length(TARGET_IDS.length),
    /**
     * Every splice's overlap check (addition, needed by "Splices with overlap
     * statistics" on /signals/method, spec 7.2, and by spec 6.4, which
     * publishes them): one row per config splice, i.e. the target splices
     * (EQ_SPY, CD_SPDR, SL_IWM, IG_LQD, CM_DBC, AU_GLD, INTL_DEVEXUS,
     * INTL_EFA), cash and the state-input splices (s_vol_daily, v_eq_price).
     * target is null for cash and state inputs; academic and tail name the two
     * legs; corr = overlap correlation against minCorr; teAnnPct = annualised
     * tracking error in %; pass = corr ≥ minCorr (a failed splice fails
     * closed).
     */
    splices: z.array(
      z
        .object({
          id: z.string(),
          target: TargetIdSchema.nullable(),
          academic: z.string(),
          tail: z.string(),
          overlap: monthWindow,
          corr: finiteNum,
          minCorr: finiteNum,
          teAnnPct: finiteNum.nonnegative(),
          pass: z.boolean(),
        })
        .strict(),
    ),
    /** Macro outcomes (rec then inf): dBrier, percentile, penalised and Holm p, leave-one-recession-out dBrier per left-out recession, reliability bins (p = mean forecast, freq = realised frequency, n months). */
    macro: z
      .array(
        z
          .object({
            id: MacroOutcomeIdSchema,
            dBrier: finiteNum,
            pct: PctSchema,
            pPen: ProbSchema,
            pHolm: ProbSchema,
            loro: z.array(z.object({ left: z.string(), dBrier: finiteNum }).strict()),
            reliability: z.array(z.object({ bin: z.string(), p: ProbSchema, freq: ProbSchema, n: count }).strict()),
          })
          .strict(),
      )
      .length(2),
    /** Pricing readouts (growth, inflation, policy): IC_u of the market increment, percentile, p values, data-only OOS RMSE (native units), convergence share 0–1. */
    pricing: z
      .array(
        z
          .object({
            id: PricingIdSchema,
            icU: finiteNum,
            pct: PctSchema,
            pPen: ProbSchema,
            pHolm: ProbSchema,
            oosRmseDataOnly: finiteNum.nonnegative(),
            convergenceShare: ProbSchema,
            /** Flagged months behind convergenceShare (addition, CONF-3; 0 = none yet, the share is then 0 by convention). */
            convergenceN: count.optional(),
            /** As regime-now pricing rows: how many of the convergenceN months the data then moved toward markets (≤ convergenceN; addition, A8 round; optional). */
            convergenceHits: count.optional(),
            /** As regime-now pricing rows: percentile (0–100, 1 dp) of today's |gap| among the row's own past |gaps|, null when unavailable; and how many past months (additions, A8 round; optional). */
            gapPctile: PctSchema.nullable().optional(),
            gapPctileN: count.optional(),
          })
          .strict(),
      )
      .length(3),
    /** Regime-probability calibration per axis (each of the four axes at most once): logit slope and reliability bins. */
    calibration: z.array(
      z
        .object({ axis: RegimeAxisSchema, slope: finiteNum, bins: z.array(z.object({ p: ProbSchema, freq: ProbSchema, n: count }).strict()) })
        .strict(),
    ),
    /** Power by test and rho (power 0–1); mde = smallest rho with power ≥ 0.8 per test, null if none. */
    power: z.array(z.object({ test: z.string(), rho: finiteNum, power: ProbSchema }).strict()),
    mde: z.record(z.string(), nullableNum),
    /**
     * Chance meter: observed counts and placebo [mean, 5th, 95th] percentiles.
     * The Watch and call bands hold the observed ladder selection and the
     * effective gate fixed in every draw (reviewer fix F1). gateOpenRate
     * (addition, A8 review round; optional so files written before it still
     * parse) = share (0–1) of the main family's draws whose own ladder
     * re-selection opens the system gate: how often chance alone opens it.
     */
    chance: z
      .object({
        rawPasses: count,
        rawExpected: triple,
        watch: count,
        watchExpected: triple,
        calls: count,
        callsExpected: triple,
        gateOpenRate: ProbSchema.optional(),
      })
      .strict(),
    /** Null-size calibration summary (amendment A6): rejection rate at nominal 5% per gated test, 0–1. */
    nullSize: z.array(z.object({ test: z.string(), rejection5: ProbSchema }).strict()),
    /** What the calibration behind nullSize was (NullSizeMetaSchema; addition, A8 round; optional so files written before it still parse; null with no calibration file of this configuration and method). */
    nullSizeMeta: NullSizeMetaSchema.nullable().optional(),
    /** The old |t| ≥ 2.5 Newey-West rule: nominal 0.0124 vs its rate under placebo (0–1). */
    oldRuleCalibration: z.object({ nominal: z.literal(0.0124), placebo: ProbSchema }).strict(),
    statisticsExamined: z.object({ oldPage: z.literal(1118), pilots: count, v1: z.literal(31), total: count }).strict(),
    variantLog: z.array(z.object({ version: z.string(), date: z.string(), change: z.string(), kSpec: int.positive() }).strict()),
    /** Data depth per input: first month, observation lag text ("D−1"), and vintage source. */
    dataDepth: z
      .array(
        z
          .object({ input: z.string(), first: MonthSchema, lag: z.string(), vintage: z.enum(["alfred", "nsa-unrevised", "market", "pseudo"]) })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((r, ctx) => {
    checkOrder(
      ctx,
      ["ladder"],
      r.ladder.map((l) => l.rung),
      [1, 2, 3, 4],
    );
    checkOrder(
      ctx,
      ["targets"],
      r.targets.map((t) => t.id),
      TARGET_IDS,
    );
    checkOrder(
      ctx,
      ["macro"],
      r.macro.map((m) => m.id),
      MACRO_OUTCOME_IDS,
    );
    checkOrder(
      ctx,
      ["pricing"],
      r.pricing.map((p) => p.id),
      PRICING_IDS,
    );
    r.pricing.forEach((p, i) => checkConvergence(ctx, ["pricing", i, "convergenceHits"], p));
    checkUnique(
      ctx,
      ["meta", "draws"],
      r.meta.draws.flatMap((d) => (d.family === undefined ? [] : [d.family])),
    );
    checkUnique(
      ctx,
      ["calibration"],
      r.calibration.map((c) => c.axis),
    );
    checkUnique(
      ctx,
      ["splices"],
      r.splices.map((s) => s.id),
    );
    r.splices.forEach((s, i) => {
      if (s.pass !== s.corr >= s.minCorr) issue(ctx, ["splices", i, "pass"], `${s.id}: pass must equal corr >= minCorr`);
    });
    const s = r.statisticsExamined;
    if (s.total !== s.oldPage + s.pilots + s.v1) issue(ctx, ["statisticsExamined", "total"], "total = oldPage + pilots + v1");
  });

// ---------------------------------------------------------------- regime-log.json

/**
 * One live-log entry, written once per official decision month from 2026-12
 * and never changed: names = memberships (0–1, summing to 1); calls with
 * direction (1 overweight, −1 underweight), grade and 12-month tilt in pp;
 * watch targets; s = every target's score (rounded to 0.1); rec / inf =
 * analog probabilities.
 */
export const RegimeLogEntrySchema = z
  .object({
    decisionMonth: MonthSchema,
    loggedAt: TimestampSchema,
    configSha256: Sha256Schema,
    operativeRungs: z.array(int.min(1).max(4)),
    names: exhaustive(NAME_IDS, ProbSchema),
    calls: z.array(
      z.object({ target: TargetIdSchema, dir: z.union([z.literal(1), z.literal(-1)]), grade: GradeSchema, tiltPp12: finiteNum }).strict(),
    ),
    watch: z.array(TargetIdSchema),
    s: exhaustive(TARGET_IDS, finiteNum),
    rec: ProbSchema,
    inf: ProbSchema,
  })
  .strict()
  .superRefine((e, ctx) => {
    checkSum(
      ctx,
      ["names"],
      NAME_IDS.map((k) => e.names[k]),
    );
    checkUnique(ctx, ["calls"], [...e.calls.map((c) => c.target), ...e.watch]);
  });

/** data/regime-log.json: append-only; entries in decision-month order. */
export const RegimeLogSchema = z
  .object({ about: z.string(), entries: z.array(RegimeLogEntrySchema) })
  .strict()
  .superRefine((log, ctx) => {
    for (let i = 1; i < log.entries.length; i++) {
      if (log.entries[i].decisionMonth <= log.entries[i - 1].decisionMonth) {
        issue(ctx, ["entries", i, "decisionMonth"], "entries must be in strictly increasing decision-month order");
      }
    }
  });

// ---------------------------------------------------------------- regime-calibration.json

/**
 * data/regime-calibration.json (amendment A8: the committed null-size
 * calibration written by scripts/regime-calibrate.ts; the TypeScript type is
 * engine-types.CalibrationFile). The build reads the file through this schema:
 * a file that does not parse counts as missing (verdict no-edge, "calibration
 * failed or missing"), so a malformed file can never make the record fail
 * validation. Unknown keys are dropped, not refused.
 */
export const CalibrationFileSchema = z.object({
  configSha256: Sha256Schema,
  codeRev: z.string(),
  createdAt: z.string(),
  datasets: count,
  drawStride: int.positive(),
  directions: z.array(z.enum(["forward", "reversed"])).optional(),
  decisionMonth: MonthSchema.optional(),
  maxRejection: ProbSchema.optional(),
  seconds: z.number().nonnegative(),
  method: z.string().optional(),
  forcedSets: z.array(z.string()).optional(),
  tests: z.array(z.object({ test: z.string(), rejection5: ProbSchema, n: count, gated: z.boolean(), se: z.number().nonnegative().optional(), clusters: count.optional() })),
  familyWise: z.array(
    z.object({
      family: z.string(),
      rejection5: ProbSchema,
      calibrated: z.boolean().optional(),
      note: z.string().optional(),
      designLevel: ProbSchema.optional(),
      n: count.optional(),
      se: z.number().nonnegative().optional(),
    }),
  ),
  pass: z.boolean(),
  /** Amendment A9 (informational; the gate recomputes it): gated tests above the run's maxRejection with their consequence. */
  oversize: z.array(z.object({ test: z.string(), rejection5: ProbSchema, consequence: z.string() })).optional(),
  undersize: z.array(z.string()),
  /** Amendment A9: config calibration.runRule, echoed. */
  runRule: z.string().optional(),
  /** A9 review (A9-STAT-3; reported, never gated): per (target, forced set) h = 1 rejection rates. */
  byTargetSet: z.array(z.object({ target: TargetIdSchema, set: z.string(), rejection5: ProbSchema, n: count, se: z.number().nonnegative().optional() })).optional(),
});

// ---------------------------------------------------------------- types

export type Trigger = z.infer<typeof TriggerSchema>;
export type WhyBlock = z.infer<typeof WhyBlockSchema>;
export type WhyLine = z.infer<typeof WhyLineSchema>;
export type Card = z.infer<typeof CardSchema>;
export type MacroOutcome = z.infer<typeof MacroOutcomeSchema>;
export type PricingRow = z.infer<typeof PricingRowSchema>;
export type RegimeNow = z.infer<typeof RegimeNowSchema>;
export type RegimeHistory = z.infer<typeof RegimeHistorySchema>;
export type RegimeRecord = z.infer<typeof RegimeRecordSchema>;
export type RegimeRecordTarget = RegimeRecord["targets"][number];
export type SpliceRow = RegimeRecord["splices"][number];
export type NullSizeMeta = z.infer<typeof NullSizeMetaSchema>;
export type DrawFamilyId = z.infer<typeof DrawFamilyIdSchema>;
export type RegimeLogEntry = z.infer<typeof RegimeLogEntrySchema>;
export type RegimeLog = z.infer<typeof RegimeLogSchema>;
export type NoCall = NonNullable<RegimeNow["noCall"]>;
export type RegimeView = RegimeNow["regime"];
export type StateRow = RegimeNow["state"][number];
export type TargetRow = z.infer<typeof TargetRowSchema>;

/** The four committed files by name, with their schemas. */
export const REGIME_FILES = {
  now: { file: "regime-now.json", schema: RegimeNowSchema },
  history: { file: "regime-history.json", schema: RegimeHistorySchema },
  record: { file: "regime-record.json", schema: RegimeRecordSchema },
  log: { file: "regime-log.json", schema: RegimeLogSchema },
} as const;
