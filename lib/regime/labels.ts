// Display labels and formatters for the Signals pages (spec section 7).
// Client-safe: no Node imports, and only type imports from schema.ts, so
// client components can use it. Labels come from config-v1.json where the
// config names a thing (targets, coordinates, blocks, regime names, chips,
// pricing rows, macro outcomes); words the config does not hold live here.
//
// Number conventions: a true minus sign (U+2212) for negatives, an explicit
// plus for positive changes, a thin set of units ("pp", "bp", "%", "z"), and
// months written "Nov 2026".

import config from "./config-v1.json";
import { NAME_IDS, TARGET_IDS } from "./ids.ts";
import { fmtLimitPct, fmtNearBar, fmtRateNearLimit } from "./rate-text.ts";
import type { BlockId, CoordId, Grade, MacroOutcomeId, NameId, PricingId, TargetId } from "./types.ts";
import type { Card, PricingRow, Trigger, WhyBlock } from "./schema.ts";

// ---------------------------------------------------------------- numbers

export const MINUS = "\u2212";

/** "+1.8", "−1.8", "0.0" (zero carries no sign). */
export function signed(v: number, digits = 1): string {
  const body = Math.abs(v).toFixed(digits);
  if (Number(body) === 0) return (0).toFixed(digits);
  return v > 0 ? `+${body}` : `${MINUS}${body}`;
}

/** A plain number with a true minus sign: "2.8", "−0.3". */
export function num(v: number, digits = 1): string {
  const body = Math.abs(v).toFixed(digits);
  return v < 0 && Number(body) !== 0 ? `${MINUS}${body}` : body;
}

/** Percentage points: "+1.8 pp" (signed by default). */
export function fmtPp(v: number, digits = 1, sign = true): string {
  return `${sign ? signed(v, digits) : num(v, digits)} pp`;
}

/** Basis points: "+40 bp". */
export function fmtBp(v: number, sign = true): string {
  return `${sign ? signed(v, 0) : num(v, 0)} bp`;
}

/** A value already in percent: "2.8%". */
export function fmtPct(v: number, digits = 1): string {
  return `${num(v, digits)}%`;
}

/** A probability or share in [0, 1] as a whole percent: "41%". */
export function fmtProb(p: number): string {
  return `${Math.round(p * 100)}%`;
}

/** A z value: "z +0.74". */
export function fmtZ(z: number, digits = 2): string {
  return `z ${signed(z, digits)}`;
}

/** A count with thousands separators: "1,458". */
export function fmtCount(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** A count or mean that may be fractional: "1.6", "4". */
export function fmtMean(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** "1st", "2nd", "62nd", "99.7th", "99.2nd", "98.1st" (a decimal takes the suffix of its last digit). */
export function ordinal(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const last = Number(text.slice(-1));
  const n = Number.isInteger(rounded) ? Math.abs(rounded) % 100 : last;
  const suffix = Number.isInteger(rounded) && n >= 11 && n <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${text}${suffix}`;
}

/** A 12-month excess return level in percent, signed: "−0.4%", "+4.1%". */
export function fmtRet(v: number, digits = 1): string {
  return `${signed(v, digits)}%`;
}

/**
 * The expected 12-month excess return over cash: the asset's normal plus the
 * tilt (schema: tiltPp12 is the deviation from normalPp12). Addition of two
 * stored numbers for display, rounded to 0.1.
 */
export function expectedPp12(normalPp12: number, tiltPp12: number): number {
  return Math.round((normalPp12 + tiltPp12) * 10) / 10;
}

/** "Expected excess return −0.4% over 12 months vs a normal +1.4% (tilt −1.8 pp)" as parts, for cards, rows and asset pages. */
export function edgeParts(normalPp12: number, tiltPp12: number): { expected: string; normal: string; tilt: string } {
  return { expected: fmtRet(expectedPp12(normalPp12, tiltPp12)), normal: fmtRet(normalPp12), tilt: fmtPp(tiltPp12) };
}

/** "80% range of past 12-month excess returns −6.1% to +3.0%" (range80 is in absolute excess-return terms). */
export function rangeText(range80: [number, number] | null, spells?: number): string {
  if (!range80) return "80% range: too few comparable episodes";
  return `80% range of past 12-month excess returns ${fmtRet(range80[0])} to ${fmtRet(range80[1])}${spells != null ? ` · ${spells} comparable ${spells === 1 ? "spell" : "spells"}` : ""}`;
}

/** An information coefficient: "0.06" (no leading plus). */
export function fmtIc(v: number, digits = 2): string {
  return num(v, digits);
}

/** A value in a unit the pricing rows use ("pp" or "bp"). */
export function fmtUnit(v: number, unit: "pp" | "bp", sign = true): string {
  return unit === "bp" ? fmtBp(v, sign) : fmtPp(v, 1, sign);
}

/**
 * Typographic tidy-up for engine-written sentences: an en dash between
 * numbers ("7-10y" → "7–10y") and a true minus before a number ("-0.3 pp" →
 * "−0.3 pp"). Leaves words with hyphens alone.
 */
export function tidy(text: string): string {
  return text
    .replace(/(\d)-(\d)/g, "$1–$2")
    .replace(/(^|[\s(:])-(\d)/g, `$1${MINUS}$2`)
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, (_, n: string) => ordinal(Number(n)));
}

// ---------------------------------------------------------------- dates

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function monthIndex(ym: string): number {
  return Number(ym.slice(5, 7)) - 1;
}

/** "2026-11" → "Nov 2026". */
export function fmtMonth(ym: string): string {
  return `${MONTHS[monthIndex(ym)]} ${ym.slice(0, 4)}`;
}

/** "2026-11" → "Nov". */
export function fmtMonthShort(ym: string): string {
  return MONTHS[monthIndex(ym)];
}

/** "2027-01-13" → "13 Jan". */
export function fmtDay(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTHS[monthIndex(date)]}`;
}

/** "2027-01-13" → "13 Jan 2027". */
export function fmtDayYear(date: string): string {
  return `${fmtDay(date)} ${date.slice(0, 4)}`;
}

/**
 * A run timestamp (an ISO instant such as meta.generatedAt, the calibration's
 * createdAt or a log entry's loggedAt) in New York time, the zone the engine
 * dates its runs in (record.meta.unblindedAt): "21 Dec 2026, 20:52 ET" (audit
 * PAGES-04, CONSISTENCY-09). A string that is not an instant is returned as
 * it is.
 */
export function fmtRunTime(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(t);
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ET`;
}

/** A run timestamp's New York calendar date, "YYYY-MM-DD" (fmtRunTime's day), for comparing with dates the engine writes in that zone. */
export function runDateNy(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** A spell's years: "1965–66", "2006", "1999–2001". */
export function fmtYears(start: string, end: string): string {
  const a = start.slice(0, 4);
  const b = end.slice(0, 4);
  if (a === b) return a;
  return a.slice(0, 2) === b.slice(0, 2) ? `${a}–${b.slice(2)}` : `${a}–${b}`;
}

/** A spell's months: "Mar 1965 – Aug 1966". */
export function fmtMonthSpan(start: string, end: string): string {
  return start === end ? fmtMonth(start) : `${fmtMonth(start)} – ${fmtMonth(end)}`;
}

// ---------------------------------------------------------------- config shapes (the parts read here)

type Cfg = {
  blocks: { list: { id: BlockId; label: string }[] };
  coordinates: { list: { id: CoordId; label: string; members: { id: string; label: string; unit: string }[] }[] };
  regimes: {
    phases: { id: PhaseId; label: string }[];
    names: { id: NameId; label: string; phase: PhaseId; inflation: "hot" | "cool" }[];
    measurement: { wordBins: { lo: number; hi: number; word: string }[] };
    direction: { words: Record<"rising" | "flat" | "falling", string> };
  };
  chips: { list: { id: string; label: string }[] };
  targets: {
    list: {
      id: TargetId;
      label: string;
      vs: string;
      inferenceStart: string;
      signs: number[] | null;
      vCoord: CoordId | null;
      vSign: number;
      derived?: { long: TargetId; short: TargetId };
    }[];
  };
  pricing: { rows: { id: PricingId; label: string; unit: "pp" | "bp"; outcome: { months: number } }[]; badge: string; noBadge: string; alpha: number };
  calls: { enter: number; hysteresis: number; noveltyCapPct: number };
  evaluation: {
    grades: { moderate: { qBHPenMax: number; h12PctMin: number }; watch: { pctMin: number; absSMin: number } };
    episodes: { minSpells: number; minHitRate: number; loeo: boolean };
    placebo: { minOffset: number; directions: ("forward" | "reversed")[]; directionsByFamily?: { main?: ("forward" | "reversed")[] } };
    calibration: { nominal: number; maxRejection: number };
    chance: { rawPassPct: number };
    integrity: { nullCentring: { maxAbsMean: number }; spliceSensitivity: { shiftMonths: number } };
  };
  forecast: { callStrength: { rmsMinCount: number }; triggers: { dropLevel: number } };
  macroOutcomes: { outcomes: { id: MacroOutcomeId; label: string; definition: string }[] };
  ungraded: { label: string; list: { id: string; label: string }[] };
};
const cfg = config as unknown as Cfg;

/** Turn "7-10y" into "7–10y" (an en dash between numbers). */
function dashes(s: string): string {
  return s.replace(/(\d)-(\d)/g, "$1–$2");
}

// ---------------------------------------------------------------- targets

/** "7–10y Treasuries", "Cyclicals", "US dollar" (config label). */
export const TARGET_LABEL = Object.fromEntries(cfg.targets.list.map((t) => [t.id, dashes(t.label)])) as Record<TargetId, string>;

/** What the target is measured against: "cash", "defensives", "basket of currencies". */
export const TARGET_VS = Object.fromEntries(cfg.targets.list.map((t) => [t.id, dashes(t.vs)])) as Record<TargetId, string>;

/** First month of the tested record (inference start), "YYYY-MM". */
export const TARGET_SINCE = Object.fromEntries(cfg.targets.list.map((t) => [t.id, t.inferenceStart])) as Record<TargetId, string>;

/** The full pair: "7–10y Treasuries vs cash", "Cyclicals vs defensives". */
export function targetPair(id: TargetId): string {
  return `${TARGET_LABEL[id]} vs ${TARGET_VS[id]}`;
}

/** Short names for chips, tiles and lists. */
export const TARGET_SHORT: Record<TargetId, string> = {
  EQ: "US equities",
  DUR: "7–10y Treasuries",
  IG: "IG credit",
  HY: "High yield",
  CD: "Cyclicals vs defensives",
  SL: "Small vs large caps",
  CM: "Commodities",
  AU: "Gold",
  USD: "US dollar",
  INTL: "Intl vs US equities",
  EQ_DUR: "Equities vs bonds",
};

/** Ungraded display-only assets ("history too short to grade"). */
export const UNGRADED = cfg.ungraded.list.map((u) => ({ id: u.id, label: u.label }));
export const UNGRADED_NOTE = cfg.ungraded.label;

export { TARGET_IDS };

// ---------------------------------------------------------------- coordinates and blocks

/** "Growth level", "Policy stance", "Bond valuation (real 10-year yield)". */
export const COORD_LABEL = Object.fromEntries(cfg.coordinates.list.map((c) => [c.id, dashes(c.label)])) as Record<CoordId, string>;

const UNIT_WORD: Record<string, string> = { pct: "%", pp: "pp", logret: "log return", log: "log" };

/** Each coordinate's members with their native units: [{ label: "Payrolls y/y", unit: "%" }, …]. */
export const COORD_MEMBERS = Object.fromEntries(
  cfg.coordinates.list.map((c) => [c.id, c.members.map((m) => ({ id: m.id, label: m.label, unit: UNIT_WORD[m.unit] ?? m.unit }))]),
) as Record<CoordId, { id: string; label: string; unit: string }[]>;

/** One line per coordinate: "Payrolls y/y (%), IP y/y (%), …". */
export function coordNativeUnits(id: CoordId): string {
  return COORD_MEMBERS[id].map((m) => `${m.label} (${m.unit})`).join(", ");
}

// ---------------------------------------------------------------- what each score listens to (config sign vectors)

/** The config's sign order (targets.signOrder): growth, inflation and policy momentum, the target's own trend, its valuation. */
export type SignType = "G" | "I" | "P" | "TR" | "V";
const SIGN_TYPES: readonly SignType[] = ["G", "I", "P", "TR", "V"];
/** The shared state coordinate behind G, I and P (config targets.coordTypes). TR and V are each target's own series. */
const SIGN_COORD: Record<"G" | "I" | "P", CoordId> = { G: "g_mom", I: "i_mom", P: "p_mom" };

/** A derived target's legs, from the config (EQ_DUR: EQ minus DUR). */
export const TARGET_DERIVED = Object.fromEntries(cfg.targets.list.filter((t) => t.derived).map((t) => [t.id, { long: t.derived!.long, short: t.derived!.short }])) as Partial<
  Record<TargetId, { long: TargetId; short: TargetId }>
>;

/**
 * The sign a primitive target puts on an input: the config sign; for V the
 * sign on its valuation coordinate (sign × vSign, config "V = vCoord times
 * vSign"), 0 when it has none.
 */
function inputSign(id: TargetId, k: SignType): number {
  const t = cfg.targets.list.find((x) => x.id === id);
  if (!t?.signs) return 0;
  const s = t.signs[SIGN_TYPES.indexOf(k)] ?? 0;
  if (k !== "V") return Math.sign(s);
  return t.vCoord ? Math.sign(s * t.vSign) : 0;
}

/** The input types a target's score reads; a derived target reads its legs' (for which rungs can reach it). */
export function targetInputTypes(id: TargetId): SignType[] {
  const d = TARGET_DERIVED[id];
  const ids = d ? [d.long, d.short] : [id];
  return SIGN_TYPES.filter((k) => ids.some((x) => inputSign(x, k) !== 0));
}

/** One line of "what the score listens to": the input, its effect, and for a derived target what each leg does. */
export type SignRow = { key: string; input: string; word: string; note?: string };

function effectWord(sign: number, k: SignType): string {
  if (k === "V") return sign > 0 ? "cheaper helps" : "cheaper hurts";
  return sign > 0 ? "higher helps" : "higher hurts";
}

function valuationName(id: TargetId): string {
  const v = cfg.targets.list.find((x) => x.id === id)?.vCoord;
  return v ? COORD_LABEL[v] : "Valuation";
}

/**
 * The config sign vectors in words, for the asset page's "What the score
 * listens to". A primitive target lists each input it reads ("Growth momentum:
 * higher helps"; valuation as "cheaper helps"). A derived target (EQ_DUR = EQ
 * minus DUR) lists each shared input with both legs' signs and the net
 * (long-leg sign minus short-leg sign): when both legs move the same way the
 * net is 0 and the row says "legs offset", never a sign it does not have. Each
 * leg's own trend and valuation are different series, so they get one row per
 * leg, the short leg's sign reversed. Config reads only; no statistic.
 */
export function targetSignRows(id: TargetId): SignRow[] {
  const d = TARGET_DERIVED[id];
  if (!d) {
    return SIGN_TYPES.flatMap((k) => {
      const s = inputSign(id, k);
      if (!s) return [];
      const input = k === "TR" ? "Own trend" : k === "V" ? valuationName(id) : COORD_LABEL[SIGN_COORD[k]];
      return [{ key: k, input, word: effectWord(s, k) }];
    });
  }
  const verb = (s: number) => (s > 0 ? "helps" : s < 0 ? "hurts" : "does not move");
  const rows: SignRow[] = [];
  for (const k of ["G", "I", "P"] as const) {
    const a = inputSign(d.long, k);
    const b = inputSign(d.short, k);
    if (!a && !b) continue;
    const net = a - b;
    const note =
      a === b
        ? `${verb(a)} ${TARGET_SHORT[d.long]} and ${TARGET_SHORT[d.short]} alike`
        : `${verb(a)} ${TARGET_SHORT[d.long]}, ${verb(b)} ${TARGET_SHORT[d.short]}`;
    rows.push({ key: k, input: COORD_LABEL[SIGN_COORD[k]], word: net === 0 ? "legs offset" : effectWord(net, k), note });
  }
  for (const k of ["TR", "V"] as const) {
    for (const [leg, flip] of [
      [d.long, 1],
      [d.short, -1],
    ] as const) {
      const s = inputSign(leg, k) * flip;
      if (!s) continue;
      const name = k === "TR" ? "Own trend" : valuationName(leg);
      rows.push({
        key: `${k}-${leg}`,
        input: `${name}, ${TARGET_SHORT[leg]} leg`,
        word: effectWord(s, k),
        note: flip < 0 ? "the subtracted leg, so its sign is reversed" : undefined,
      });
    }
  }
  return rows;
}

/** Block labels, plus "Trend" for a target's own trend line. */
export const BLOCK_LABEL = {
  ...(Object.fromEntries(cfg.blocks.list.map((b) => [b.id, b.label])) as Record<BlockId, string>),
  trend: "Trend",
} as Record<WhyBlock, string>;

/** Which scheduled print moves a coordinate (for trigger dates). */
const COORD_RELEASE: Partial<Record<CoordId | "TR", string>> = {
  i_lvl: "CPI",
  i_mom: "CPI",
  g_lvl: "next print",
  g_mom: "next print",
};

/**
 * When a trigger can next fire: "CPI 13 Jan", "at month-end", "next release
 * (date not confirmed)".
 */
export function releaseText(nextRelease: string, coord?: CoordId | "TR"): string {
  if (nextRelease === "month-end") return "at month-end";
  if (/^\d{4}-\d{2}-\d{2}$/.test(nextRelease)) return `${(coord && COORD_RELEASE[coord]) || "next print"} ${fmtDay(nextRelease)}`;
  return "next release, date not yet confirmed";
}

/**
 * When a trigger can next fire (releaseText), or null when its threshold
 * already says so ("… below −3.6% by month-end" needs no "· at month-end").
 */
export function triggerWhen(t: Pick<Trigger, "threshold" | "nextRelease" | "coord">): string | null {
  if (t.nextRelease === "month-end" && /month-end/i.test(t.threshold)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t.nextRelease) && t.threshold.includes(fmtDay(t.nextRelease))) return null;
  return releaseText(t.nextRelease, t.coord);
}

// ---------------------------------------------------------------- named regimes

export type PhaseId = "expansion" | "slowdown" | "contraction" | "recovery";

export const PHASE_LABEL = Object.fromEntries(cfg.regimes.phases.map((p) => [p.id, p.label])) as Record<PhaseId, string>;
export const PHASE_IDS: readonly PhaseId[] = cfg.regimes.phases.map((p) => p.id);

/** "Overheating", "Disinflationary slowdown". */
export const NAME_LABEL = Object.fromEntries(cfg.regimes.names.map((n) => [n.id, n.label])) as Record<NameId, string>;
export const NAME_PHASE = Object.fromEntries(cfg.regimes.names.map((n) => [n.id, n.phase])) as Record<NameId, PhaseId>;
export const NAME_INFLATION = Object.fromEntries(cfg.regimes.names.map((n) => [n.id, n.inflation])) as Record<NameId, "hot" | "cool">;

/** "Expansion, inflation above its 10-year norm". */
export function nameBlurb(id: NameId): string {
  return `${PHASE_LABEL[NAME_PHASE[id]]}, inflation ${NAME_INFLATION[id] === "hot" ? "above" : "below"} its 10-year norm`;
}

/**
 * One hue per growth phase and two steps per hue: the darker step for "hot"
 * inflation, the lighter for "cool". The eight names therefore read as one
 * system (phase = hue, inflation = lightness). Validated in this order as an
 * adjacent categorical set on white (dataviz validator: CVD ΔE ≥ 17.6,
 * normal-vision ΔE ≥ 18.5); the four light steps sit under 3:1 contrast, so
 * every use carries visible labels or a list. Late cycle is #93680a (not the
 * earlier #9c6f05) so white 11px ink on it clears 4.5:1 (4.97).
 */
export const NAME_COLOR: Record<NameId, string> = {
  overheating: "#0b7f57",
  goldilocks: "#46bb8a",
  late_cycle: "#93680a",
  disinflationary_slowdown: "#d6a52a",
  stagflation: "#b23d27",
  downturn: "#eb8068",
  reflation: "#2858b5",
  early_recovery: "#6f9ce8",
};

/** Text colour for a label set inside a NAME_COLOR fill. */
export const NAME_INK: Record<NameId, string> = {
  overheating: "#ffffff",
  goldilocks: "#0b0b0b",
  late_cycle: "#ffffff",
  disinflationary_slowdown: "#0b0b0b",
  stagflation: "#ffffff",
  downturn: "#0b0b0b",
  reflation: "#ffffff",
  early_recovery: "#0b0b0b",
};

export { NAME_IDS };

/** The calibration words for a probability (spec 3.1): "unlikely" … "very likely". */
export function probWord(p: number): string {
  const bins = cfg.regimes.measurement.wordBins;
  for (let i = 0; i < bins.length; i++) {
    const b = bins[i];
    if (p >= b.lo && (p < b.hi || (i === bins.length - 1 && p <= b.hi))) return b.word;
  }
  return bins[bins.length - 1].word;
}

/** A regime probability as a number or, when calibration fails, a word. */
export function fmtRegimeP(p: number, display: "numeric" | "words"): string {
  return display === "numeric" ? fmtProb(p) : probWord(p);
}

/** "inflation rising". */
export function inflationDirWord(word: "rising" | "flat" | "falling"): string {
  return cfg.regimes.direction.words[word];
}

// ---------------------------------------------------------------- grades, statuses, rungs

export const GRADE_WORD: Record<Grade, string> = {
  strong: "Strong",
  moderate: "Moderate",
  watch: "Watch",
  none: "Below Watch",
};

/**
 * What a grade says about the record. "12-month test" always means the
 * 12-month rank correlation against its placebo draws; the separate call gate
 * "1- and 12-month forecasts point the same way" is today's reading, not the
 * record, and is shown with the other call gates.
 */
export const GRADE_DESC: Record<Grade, string> = {
  strong:
    "The record passes the strict family-wise bar after the search penalty, the 12-month test clears its placebo bar, past episodes were mostly right, and it has at least 36 live months with a positive live record.",
  moderate: `The record passes the false-discovery bar after the search penalty (q ≤ ${cfg.evaluation.grades.moderate.qBHPenMax.toFixed(2)}), the 12-month test clears its placebo bar (the ${cfg.evaluation.grades.moderate.h12PctMin}th percentile) and past episodes were mostly right. Whether it is a call this month also depends on today's reading: see the call gates.`,
  watch: `Its 1- or 12-month test beats at least ${cfg.evaluation.grades.watch.pctMin}% of placebo draws (no penalty) and today's reading is strong (|s| ≥ ${cfg.evaluation.grades.watch.absSMin}), or a call-grade record is capped by an integrity check; either way the record does not clear the bar for a call. Not a call.`,
  none: `No grade this month: the record does not clear the call bar, and either its walk-forward tests are below the ${cfg.evaluation.grades.watch.pctMin}th placebo percentile or today's reading is weaker than ${cfg.evaluation.grades.watch.absSMin}.`,
};

/** GRADE_DESC.none in a month when no signal layer passes (the system gate is shut), so nothing is graded at all. */
export const GRADE_DESC_NO_EDGE = "No grade: no signal layer passed its test this month, so no asset is graded.";

/** The call gates' thresholds (spec 4.7), from the config. */
/**
 * How the per-asset placebo moves returns, for captions: the main family's
 * directions (config evaluation.placebo.directionsByFamily.main, amendment A8;
 * else the default directions) and the minimum offset. "shift returns forward
 * in time against the state by at least 5 years, wrapping round the window".
 */
export const ASSET_PLACEBO_SHIFT: string = (() => {
  const p = cfg.evaluation.placebo;
  const dirs = p.directionsByFamily?.main ?? p.directions;
  const by = p.minOffset % 12 === 0 ? `${p.minOffset / 12} years` : `${p.minOffset} months`;
  const how = dirs.length === 1 && dirs[0] === "forward" ? "forward in time " : dirs.length === 1 ? "backwards in time " : "";
  const both = dirs.length > 1 ? ", forward and time-reversed" : "";
  return `shift returns ${how}against the state by at least ${by}${both}, wrapping round the window`;
})();

/** The chance meter's raw-pass mark: a test passes "raw" at this one-sided placebo percentile, with no penalty (config evaluation.chance.rawPassPct). */
export const CHANCE_RAW_PASS_PCT = cfg.evaluation.chance.rawPassPct;

export const CALL_RULES = { enter: cfg.calls.enter, hysteresis: cfg.calls.hysteresis, noveltyCapPct: cfg.calls.noveltyCapPct, minSpells: cfg.evaluation.episodes.minSpells };

/** The episode condition's bars (config evaluation.episodes): spells with today's sign, share right, leave-one-episode-out. */
export const EPISODE_RULES = { minSpells: cfg.evaluation.episodes.minSpells, minHitRate: cfg.evaluation.episodes.minHitRate, loeo: cfg.evaluation.episodes.loeo };

/** The engine's stored episode counts for one target (record.targets[].episodes; structural, so labels.ts keeps type-only imports). */
export type EpisodeStats = { spells: number; hits: number; hitRate: number | null; loeoPass: boolean; lodoPass: boolean; pass: boolean };

/** "at least 8 spells with today's sign, 60% or more of them right, and a positive correlation with any one episode or any one decade left out". */
export const EPISODE_BAR = `at least ${EPISODE_RULES.minSpells} strong-score spells with today's sign, ${fmtProb(EPISODE_RULES.minHitRate)} or more of them right, and a positive correlation with any one ${EPISODE_RULES.loeo ? "episode or any one " : ""}decade left out`;

/** "11 strong-score spells with today's sign, 8 right (73%)", or "no strong-score spell with today's sign". Stored counts, nothing recounted. */
export function episodeSpellsText(ep: Pick<EpisodeStats, "spells" | "hits" | "hitRate">): string {
  if (ep.spells === 0) return "no strong-score spell with today's sign";
  const rate = ep.hitRate ?? ep.hits / ep.spells;
  return `${ep.spells} strong-score ${ep.spells === 1 ? "spell" : "spells"} with today's sign, ${ep.hits} right (${fmtProb(rate)})`;
}

/**
 * The whole episode condition in one line, from the stored counts: "11
 * strong-score spells with today's sign, 8 right (73%) · holds with any one
 * episode left out, holds with any one decade left out · episode condition met
 * (needs at least 8 spells, 60% right)".
 */
export function episodeLine(ep: EpisodeStats): string {
  const leave = `${ep.loeoPass ? "holds" : "fails"} with one episode left out, ${ep.lodoPass ? "holds" : "fails"} with one decade left out`;
  return `${episodeSpellsText(ep)} · ${leave} · episode condition ${ep.pass ? "met" : "not met"} (needs at least ${EPISODE_RULES.minSpells} spells, ${fmtProb(EPISODE_RULES.minHitRate)} right)`;
}

/**
 * Plain words for engine shorthand in grade bases, gate lists and verdict
 * lines: "placebo 93rd at h = 1" → "1-month test beats 93% of placebo draws",
 * "family-wise bar" → "strict bar for a call", "12-month test disagrees in
 * sign" → "1- and 12-month forecasts point opposite ways". The "Lacks" items
 * of a candidate are spelled out (audit HONESTY-11): "q 0.73 after search
 * penalty, above 0.10" → "false-discovery rate q 0.73 after the
 * design-search penalty (a call needs 0.10 or less)", "2 strong-score spells
 * with today's sign, below 8" → "only 2 past episodes with a strong reading
 * on today's side (a call needs 8)", "1 of 2 spells right, below 0.6" → "1 of
 * those 2 right, 50% (a call needs 60%)", the integrity flags with what they
 * do, "strength 0.7, below 0.75" → "today's reading strength 0.7 (a call
 * needs 0.75)". `q`, when given, is the record's stored q for the target: a q
 * the text prints at 2 dp is reprinted beside its bar with fmtNearBar, so a
 * q of 0.102 no longer reads "0.10, above 0.10" (audit STATS-01; the engine's
 * own text does this from the next build). Leaves anything it does not
 * recognise alone.
 */
export function plainWords(text: string, q?: number): string {
  const qBar = cfg.evaluation.grades.moderate.qBHPenMax;
  const qText = (shown: string) => (q != null && Number.isFinite(q) && Math.abs(Number(shown) - q) < 0.006 ? fmtNearBar(q, qBar) : shown);
  const shift = cfg.evaluation.integrity.spliceSensitivity.shiftMonths;
  const shiftText = shift % 12 === 0 ? `${shift / 12} ${shift === 12 ? "year" : "years"}` : `${shift} months`;
  return tidy(text)
    .replace(/\bplacebo (\d+(?:\.\d)?)(?:st|nd|rd|th) at h = 1\b/g, "1-month test beats $1% of placebo draws")
    .replace(/\bplacebo (\d+(?:\.\d)?)(?:st|nd|rd|th) at h = 12\b/g, "12-month test beats $1% of placebo draws")
    .replace(
      /\bmisses the family-wise bar \(q (\d\.\d+) after (?:the )?search penalty\)/g,
      (_m, v: string) => `misses the bar for a call (false-discovery rate q ${qText(v)} after the design-search penalty; a call needs ${qBar.toFixed(2)} or less)`,
    )
    .replace(/\bfamily-wise bar\b/g, "strict bar for a call")
    .replace(
      /(?<!false-discovery )\bq (\d\.\d+|< 0\.01) after (?:the )?search penalty(?:, above (\d\.\d+))?/g,
      (_m, v: string, bar?: string) => `false-discovery rate q ${qText(v)} after the design-search penalty${bar ? ` (a call needs ${bar} or less)` : ""}`,
    )
    .replace(/\b(\d+) strong-score spells? with today's sign, below (\d+)\b/g, (_m, n: string, bar: string) =>
      `only ${n} past ${n === "1" ? "episode" : "episodes"} with a strong reading on today's side (a call needs ${bar})`,
    )
    .replace(/\b(\d+) of (\d+) spells right, below (0\.\d+)\b/g, (_m, r: string, n: string, bar: string) =>
      `${r} of those ${n} right, ${fmtProb(Number(r) / Number(n))} (a call needs ${fmtProb(Number(bar))})`,
    )
    .replace(/\bnull off-centre\b/g, "its placebo draws average away from zero, which caps it at Watch")
    .replace(/\bsplice-sensitive\b/g, `its grade changes when the fund data are joined to the long history ${shiftText} earlier, which caps it at Watch`)
    .replace(/\bstrength (\d\.\d+), below (\d\.\d+)\b/g, "today's reading strength $1 (a call needs $2)")
    .replace(/\b12-month test disagrees in sign\b/g, "1- and 12-month forecasts point opposite ways")
    .replace(/\b1-month and 12-month forecasts disagree in sign\b/g, "1- and 12-month forecasts point opposite ways")
    .replace(/\b12-month test agrees in sign\b/g, "1- and 12-month forecasts point the same way")
    .replace(/; hold strategic weights\./g, ": no tactical tilt is supported.")
    .replace(/\bHold strategic weights;/g, "No tactical tilt is supported;")
    .replace(/\bOperative:\s*/g, "Signal layer in use: ")
    .replace(/\bStrength (\d\.\d+)/g, "Call strength $1");
}

/** Record facts the verdict sentence is spelled out with (verdictWords); built by view.verdictFacts from the record and the calibration metadata. */
export type VerdictFacts = {
  /** Placebo draws in the main family (record.meta.draws main n). */
  draws: number;
  /** The ladder rows as stored: rung, one-sided placebo percentile, penalised Holm p, pass, oversize. */
  ladder: { rung: 1 | 2 | 3 | 4; pct: number; pHolm: number; pass: boolean; oversize: boolean }[];
  /** The ladder's Holm bar (config families ladder alpha). */
  holmAlpha: number;
  /** How often the system gate opened on pure-noise datasets, and its design level (record.nullSizeMeta familyWise system-gate), or null. */
  gate: { rate: number; design: number; datasets: number } | null;
  /** Assets the ladder pools over. */
  pooledAssets: number;
};

/**
 * The verdict sentence in plain words (plainWords), with what the engine's
 * shorthand leaves out spelled out from the record (audit HONESTY-02, -12,
 * -13, -26): the layer in use with the strength and scope of its pass and the
 * system gate's measured false-alarm rate; the layers that did not pass with
 * how far they got; an oversize rung with its own result and the rate beside
 * the limit and the intended 5%. Without facts it is plainWords alone.
 */
export function verdictWords(sentence: string, facts: VerdictFacts | null): string {
  let out = plainWords(sentence);
  if (!facts) return out;
  const row = (r: 1 | 2 | 3 | 4) => facts.ladder.find((l) => l.rung === r);
  const beat = (pct: number) => (pct >= 100 ? `beating all ${fmtCount(facts.draws)} placebo draws, the strongest result that test can give` : `beating ${num(pct, pct % 1 ? 1 : 0)}% of placebo draws`);
  // "Signal layer in use: price trend only; valuation and regime context add nothing that clears the bar beyond it."
  out = out.replace(
    /Signal layer in use: ([a-z ,]+?)( only)?; ([a-z ,]+?) (?:adds?) nothing (?:measurable|that clears the bar) beyond (?:it|them)\./,
    (m, onText: string, only: string | undefined, offText: string) => {
      const names = (t: string) => t.split(/, | and /).map((x) => x.trim()).filter(Boolean);
      const ids = (t: string) => names(t).map((n) => (Object.entries(RUNG_LABEL).find(([, v]) => v === n)?.[0] ?? null)).map((k) => (k ? (Number(k) as 1 | 2 | 3 | 4) : null));
      const on = ids(onText);
      const off = ids(offText === "the macro state" ? "macro momentum, valuation and regime context" : offText);
      if (on.some((r) => r == null || !row(r)) || off.some((r) => r == null || !row(r))) return m;
      const onRows = on.map((r) => row(r!)!);
      const what = on.length === 1 && on[0] === 1 ? `${RUNG_LABEL[1]}${only ?? ""} (each asset's own 12-month return)` : `${onText}${only ?? ""}`;
      const pass =
        onRows.length === 1
          ? `It passed its test pooled across the ${NUMBER_WORD[facts.pooledAssets] ?? facts.pooledAssets} assets, ${beat(onRows[0].pct)}.`
          : `They passed their tests pooled across the ${NUMBER_WORD[facts.pooledAssets] ?? facts.pooledAssets} assets.`;
      const gate = facts.gate ? ` The system gate ${onRows.length === 1 ? "it" : "they"} opened is not perfect: on pure-noise data it opens about ${fmtProbFine(facts.gate.rate)} of the time, against the ${fmtProbFine(facts.gate.design)} designed.` : "";
      const offRows = off.map((r) => row(r!)!);
      const offWords = offRows.map((l) =>
        l.pct >= cfg.evaluation.chance.rawPassPct
          ? `${RUNG_LABEL[l.rung]} beat ${num(l.pct, l.pct % 1 ? 1 : 0)}% of placebo draws before the search penalty, but its p after the penalty and the Holm correction is ${num(l.pHolm, 2)}, against a ${facts.holmAlpha.toFixed(2)} bar`
          : `${RUNG_LABEL[l.rung]} beat ${num(l.pct, l.pct % 1 ? 1 : 0)}% of placebo draws`,
      );
      const offHead = joinAnd(offRows.map((l) => RUNG_LABEL[l.rung]));
      return `Signal layer in use: ${what}. ${pass}${gate} ${offHead[0].toUpperCase()}${offHead.slice(1)} did not pass: ${offWords.join("; ")}.`;
    },
  );
  // "Macro momentum is not counted: its test fires too often on pure noise (7.7% against a 7.5% limit)."
  out = out.replace(/\b([A-Z][a-z ]+?) is not counted: its test fires too often on pure noise \((\d+(?:\.\d+)?%) against a (\d+(?:\.\d+)?%) limit\)\./g, (m, name: string, rate: string, limit: string) => {
    const r = (Object.entries(RUNG_LABEL).find(([, v]) => v === name.toLowerCase())?.[0] ?? null) as string | null;
    const l = r ? row(Number(r) as 1 | 2 | 3 | 4) : undefined;
    if (!l) return m;
    const own = l.pct >= cfg.evaluation.chance.rawPassPct ? `beat ${num(l.pct, l.pct % 1 ? 1 : 0)}% of placebo draws but cannot count` : `showed nothing (${ordinal(l.pct)} percentile of placebo draws) and could not have counted anyway`;
    const gap = Number(rate.replace("%", "")) - Number(limit.replace("%", ""));
    return `${name} ${own}: on pure-noise data its test fired ${rate} of the time, ${gap < 0.5 ? "just over" : "over"} the pre-set ${limit} limit (${fmtProbFine(cfg.evaluation.calibration.nominal)} intended).`;
  });
  return out;
}

/** "a", "a and b", "a, b and c". */
export function joinAnd(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const NUMBER_WORD: Record<number, string> = { 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve" };

/** A rate (0–1) as a percent, 1 dp unless whole: 0.022 → "2.2%", 0.01 → "1%". */
function fmtProbFine(p: number): string {
  const v = Math.round(p * 1000) / 10;
  return `${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)}%`;
}

/**
 * Why a candidate has no "would qualify" move (the engine gives one only when
 * strength is the single gate it lacks): with a call grade, more than one gate
 * has to change; without one, its record has to reach a call grade first.
 */
export function noQualifyText(grade: Grade): string {
  return grade === "moderate" || grade === "strong"
    ? "no single move today would: more than one of the gates it lacks has to change."
    : "no single move today would: its record has to reach a call grade first.";
}

/** Plain names for inputs that the engine may name by ticker in a since-last-month line. */
const TICKER_PLAIN: Record<string, string> = {
  VWEHX: "high-yield fund data",
  SPY: "S&P 500 fund data",
  IVV: "S&P 500 fund data",
  IWM: "small-cap fund data",
  LQD: "IG credit fund data",
  DBC: "commodity fund data",
  GLD: "gold fund data",
  EFA: "developed ex-US fund data",
};

/** True when an engine line names one of the eight regimes ("Late cycle 52% → 56%", "Regime change: Late cycle has led …"). */
export function mentionsRegime(text: string): boolean {
  return Object.values(NAME_LABEL).some((label) => text.includes(label));
}

/**
 * A regime sentence from the engine (an alert, a since-last-month move), worded
 * for the regime's display mode (schema regime.display). In "numeric" mode it
 * is only tidied. In "words" mode no probability is left as a percentage: a
 * move "52% → 56%" becomes "toss-up → likely" (or "still a toss-up" when the
 * word does not change), a threshold "above 50%" becomes "above even odds",
 * and any other "NN%" becomes its calibration word.
 */
export function regimeText(text: string, display: "numeric" | "words"): string {
  const out = tidy(text);
  if (display === "numeric") return out;
  return out
    .replace(/(\d+(?:\.\d+)?)% → (\d+(?:\.\d+)?)%/g, (_, a: string, b: string) => {
      const [wa, wb] = [probWord(Number(a) / 100), probWord(Number(b) / 100)];
      // Same word both months: say so rather than print "toss-up → toss-up".
      return wa === wb ? `still ${wa === "toss-up" ? "a toss-up" : wa}` : `${wa} → ${wb}`;
    })
    .replace(/\b(above|below|over|under) 50%/g, "$1 even odds")
    .replace(/(\d+(?:\.\d+)?)%/g, (_, a: string) => probWord(Number(a) / 100));
}

/**
 * A since-last-month line for the verdict: shorthand in plain words, tickers
 * replaced by what they are ("High yield stale: VWEHX not yet through Nov" →
 * "High yield stale: high-yield fund data not yet through Nov"), and a regime
 * move worded for the display mode (regimeText): with the regime shown in
 * words, "Late cycle 52% → 56%" reads "Late cycle still a toss-up". Lines that
 * name no regime keep their numbers.
 */
export function plainSince(line: string, display: "numeric" | "words"): string {
  const out = plainWords(line).replace(/\b(VWEHX|SPY|IVV|IWM|LQD|DBC|GLD|EFA)\b/g, (t) => TICKER_PLAIN[t] ?? t);
  return mentionsRegime(out) ? regimeText(out, display) : out;
}

/** "Leans underweight US equities vs cash, next 12 months (not a call)": a Watch row phrased so it cannot read as an instruction. */
export function watchHeadline(card: Pick<Card, "direction" | "target">): string {
  return `Leans ${card.direction} ${targetPair(card.target)}, next 12 months`;
}

/** The stored record of one target, as much of it as a grade basis needs (structural, so labels.ts keeps type-only imports). */
export type BasisRecord = {
  grade: Grade;
  h1: { pct: number; q: number; pWY: number };
  h12: { pct: number };
  callRecord: { spells: number; hit: number };
  start: string;
};

/** "22 call episodes since 1972, 59% right" ("no call episode since 1972" when none): the record's callRecord as stored (count and hit rate), nothing recounted. */
export function callRecordText(rec: { spells: number; hit: number }, since: string): string {
  if (rec.spells === 0) return `no call episode since ${since.slice(0, 4)}`;
  return `${rec.spells} call ${rec.spells === 1 ? "episode" : "episodes"} since ${since.slice(0, 4)}, ${fmtProb(rec.hit)} right`;
}

/**
 * The grade basis, composed only from stored values of regime-record.json so
 * the card and the evidence page cannot disagree: "1-month test beats 99.2% of
 * placebo draws (false-discovery q 0.07 after the search penalty) · 22 call
 * episodes since 1972, 59% right · 12-month test beats 91% of placebo draws".
 * A Strong grade quotes its family-wise p instead of q. The episode figures
 * are the record's callRecord as stored; nothing is counted here.
 */
export function gradeBasis(rec: BasisRecord): string {
  const bar = rec.grade === "strong" ? `family-wise p ${num(rec.h1.pWY, 3)} after the search penalty` : `false-discovery q ${fmtNearBar(rec.h1.q, cfg.evaluation.grades.moderate.qBHPenMax)} after the search penalty`;
  return [
    `1-month test beats ${num(rec.h1.pct, rec.h1.pct % 1 ? 1 : 0)}% of placebo draws (${bar})`,
    callRecordText(rec.callRecord, rec.start),
    `12-month test beats ${num(rec.h12.pct, rec.h12.pct % 1 ? 1 : 0)}% of placebo draws`,
  ].join(" · ");
}

// ---------------------------------------------------------------- calibration oversize (amendment A9)

/** The null-size calibration's bar for a gated test: nominal rate (5%) and the limit above which the test is oversize (7.5%). */
export const CALIBRATION_BAR = { nominal: cfg.evaluation.calibration.nominal, max: cfg.evaluation.calibration.maxRejection };

/** The card flag of an asset capped by the calibration (config calibration.onOversize.flag; the schema's enum spells it the same). */
export const OVERSIZE_FLAG = "calibration oversize" satisfies Card["flags"][number];

/**
 * A calibration rate (0–1) shown beside the 7.5% limit: 1 dp, with more
 * decimals when 1 dp would read as equal to the limit ("7.52%"; A9 review,
 * INT-A9-2). Use it for every oversize rate a page shows.
 */
export function fmtCalibrationRate(rate: number): string {
  return fmtRateNearLimit(rate, CALIBRATION_BAR.max);
}

/** The oversize limit as a percent: "7.5%". */
export const CALIBRATION_LIMIT_TEXT = fmtLimitPct(CALIBRATION_BAR.max);

/** "8.1% of the time, against a 7.5% limit", or "more often than the 7.5% limit" when the rate is not published. A rate 0–1. */
function oversizeRateText(rate: number | null | undefined): string {
  const limit = CALIBRATION_LIMIT_TEXT;
  return rate != null && Number.isFinite(rate) ? `${fmtCalibrationRate(rate)} of the time, against a ${limit} limit` : `more often than the ${limit} limit`;
}

/**
 * The "calibration oversize" flag in plain words: "On synthetic data with
 * nothing to find, this asset's 1-month test passed 8.1% of the time, against
 * a 7.5% limit (it should pass about 5%). So its pass is not trusted: it can be
 * on Watch but never a call, whatever its record shows."
 */
export function oversizeTargetNote(rate: number | null | undefined): string {
  return `On synthetic data with nothing to find, this asset's 1-month test passed ${oversizeRateText(rate)} (it should pass about ${fmtPct(CALIBRATION_BAR.nominal * 100, 0)}). So its pass is not trusted: it can be on Watch but never a call, whatever its record shows.`;
}

/**
 * Why an oversize ladder rung is blocked, in plain words: "On synthetic data
 * with nothing to find, this rung's test passed 8.4% of the time, against a
 * 7.5% limit (it should pass about 5%). So it cannot pass, whatever its p
 * value: it cannot open the system gate or feed the forecasts."
 */
export function oversizeRungNote(rate: number | null | undefined): string {
  return `On synthetic data with nothing to find, this rung's test passed ${oversizeRateText(rate)} (it should pass about ${fmtPct(CALIBRATION_BAR.nominal * 100, 0)}). So it cannot pass, whatever its p value: it cannot open the system gate or feed the forecasts.`;
}

/** What revision-dependent means, in one line (no tooltip). */
export const REVISION_DEPENDENT_NOTE = "Revision-dependent: the backtest relies on revised data and the real-time result is weaker, so it cannot be graded Strong.";

export const CARD_STATUS_WORD: Record<Card["status"]["kind"], string> = {
  new: "New",
  unchanged: "Unchanged",
  upgraded: "Upgraded",
  downgraded: "Downgraded",
};

/** "New", "Unchanged since Aug 2026", "Upgraded in Oct 2026". */
export function cardStatusText(status: Card["status"]): string {
  if (status.kind === "new") return "New this month";
  if (status.kind === "unchanged") return `Unchanged since ${fmtMonth(status.since)}`;
  return `${CARD_STATUS_WORD[status.kind]} in ${fmtMonth(status.since)}`;
}

export const RUNG_LABEL: Record<1 | 2 | 3 | 4, string> = {
  1: "price trend",
  2: "macro momentum",
  3: "valuation",
  4: "regime context",
};

/** "price trend, macro momentum and regime context". */
export function rungList(rungs: readonly number[]): string {
  const words = rungs.filter((r): r is 1 | 2 | 3 | 4 => r >= 1 && r <= 4).map((r) => RUNG_LABEL[r]);
  if (words.length <= 1) return words[0] ?? "none";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * A driver line's chip in words. For own trend (coord "TR") the engine words
 * the chip from the sign of the raw 12-month return ("Trend · rising") while
 * the contribution follows its z against the asset's own history, so a rising
 * return below its norm could read "rising" beside a negative contribution
 * (audit HONESTY-27, STATS-11). The word is re-derived here from the z in the
 * native reading ("(z −0.4)"), else from the sign of the contribution: "above
 * its norm" / "below its norm", keeping any leg prefix ("US equities: Trend ·
 * below its norm"). Other chips are only tidied.
 */
export function whyChipText(w: { coord: string; chip: string; native: string; pp: number }): string {
  const chip = tidy(w.chip);
  if (w.coord !== "TR") return chip;
  const m = /\(z\s*([+\-\u2212]?\d+(?:\.\d+)?)\)/.exec(w.native);
  const z = m ? Number(m[1].replace("\u2212", "-")) : NaN;
  const sign = Number.isFinite(z) && z !== 0 ? Math.sign(z) : Math.sign(w.pp);
  if (!sign) return chip;
  return chip.replace(/\b(rising|falling)\s*$/, sign > 0 ? "above its norm" : "below its norm");
}

/**
 * The note under "What would flip the name" when the name is a near tie
 * (regime.mixed): small moves flip it, and because level and momentum errors
 * are correlated a move can shift weight in a direction that looks backwards
 * (audit PAGES-19). Null when the name is not mixed or nothing flips it.
 */
export function nearTieNote(
  regime: { names: readonly { id: string; p: number }[]; modal: string; mixed: boolean; flips: unknown; display: "numeric" | "words" },
): string | null {
  if (!regime.mixed || regime.flips === "not close") return null;
  const modal = regime.names.find((n) => n.id === regime.modal);
  const runner = [...regime.names].filter((n) => n.id !== regime.modal).sort((a, b) => b.p - a.p)[0];
  if (!modal || !runner) return null;
  const label = (id: string) => NAME_LABEL[id as NameId] ?? id;
  return `The name is a near tie (${label(modal.id)} ${fmtRegimeP(modal.p, regime.display)} vs ${label(runner.id)} ${fmtRegimeP(runner.p, regime.display)}), so small moves flip it, sometimes in a direction that looks backwards: level and momentum errors are correlated, so a higher level can shift weight toward a name with weaker momentum.`;
}

/** "½ unit", "1 unit", "0 units". */
export function fmtUnits(units: 0 | 0.5 | 1): string {
  return units === 0.5 ? "½ unit" : units === 1 ? "1 unit" : "0 units";
}

export const TRIGGER_EFFECT: Record<Trigger["effect"], string> = {
  flip: "would flip the call",
  drop: "would drop it below call strength",
  qualify: "would qualify it as a call",
};

/**
 * A trigger's effect worded for the target's state (audit PAGES-08,
 * CONSISTENCY-07): a call keeps TRIGGER_EFFECT; an asset that is not a call
 * (on Watch or neither) has no call to flip or drop, so the move is said in
 * terms of its score: a flip reverses its lean (from the sign of today's
 * score, "its near-zero score" when the tilt rounds to 0.0 pp), a drop takes
 * |s| to the drop level (0.5, neutral; off Watch for a Watch item), a
 * qualify brings |s| to call strength (0.75).
 */
export function triggerEffectText(effect: Trigger["effect"], state: "call" | "watch" | "none" = "call", s = 0, nearZero = false): string {
  if (state === "call") return TRIGGER_EFFECT[effect];
  const drop = cfg.forecast.triggers.dropLevel;
  if (effect === "flip") {
    if (nearZero || s === 0) return "would flip the sign of its (near-zero) score";
    return `would flip its lean from ${s < 0 ? "underweight" : "overweight"} to ${s < 0 ? "overweight" : "underweight"}`;
  }
  if (effect === "drop") return `would bring its score down to neutral (|s| ${drop})${state === "watch" ? ", off Watch" : ""}`;
  return `would bring its score to call strength (|s| ${cfg.calls.enter})`;
}

// ---------------------------------------------------------------- chips, pricing, macro outcomes

/** Chip labels by id ("Policy stance", "Priced path", …). */
export const CHIP_LABEL = Object.fromEntries(cfg.chips.list.map((c) => [c.id, c.label])) as Record<string, string>;

/** The three "Markets vs data" chips, which repeat the pricing rows. */
export const PRICING_CHIP_IDS = ["marketsGrowth", "marketsInflation", "marketsPolicy"] as const;

export const PRICING_LABEL = Object.fromEntries(cfg.pricing.rows.map((r) => [r.id, r.label])) as Record<PricingId, string>;

/** What each readout forecasts, in native units. */
export const PRICING_OUTCOME: Record<PricingId, string> = {
  growth: "6-month change in payroll growth y/y",
  inflation: "6-month change in core CPI y/y",
  policy: "12-month change in fed funds",
};

/** What the reading is. */
export const PRICING_READING: Record<PricingId, string> = {
  growth: "Payrolls y/y",
  inflation: "Core CPI y/y",
  policy: "Fed funds",
};

export const PRICING_BADGE = cfg.pricing.badge;
export const PRICING_NO_BADGE = cfg.pricing.noBadge;

/** How many months ahead each readout forecasts (config). */
export const PRICING_HORIZON = Object.fromEntries(cfg.pricing.rows.map((r) => [r.id, r.outcome.months])) as Record<PricingId, number>;

/** The Holm bar for the "Markets have led this data" badge (config pricing.alpha). */
export const PRICING_ALPHA = cfg.pricing.alpha;

/** "2026-10" plus k months, "YYYY-MM". */
export function addMonthsYm(ym: string, k: number): string {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/**
 * One vocabulary for all three readouts (data alone, with market prices, gap):
 * each forecast as the change in its native unit, the month it is for, and
 * the reading it starts from. No level is derived: a level built from the
 * rounded reading plus a rounded change could disagree with the gap and with
 * the engine's own sentence (audit PAGES-05, CONSISTENCY-04, STATS-10). The
 * two changes and the gap share one precision so that with-markets minus
 * data-alone reads as the gap: the stored 1 dp, or, when the history's 2-dp
 * forecasts for this month (`fine`) show that 1 dp would not add up (0.24
 * and 0.26 read +0.2 and +0.3 beside a gap of 0.0), all three at 2 dp.
 */
export function pricingParts(
  row: Pick<PricingRow, "id" | "unit" | "now" | "obsMonth" | "dataOnly" | "marketImplied" | "gap">,
  fine?: { dataOnly: number | null; marketImplied: number | null } | null,
): {
  by: string;
  dataAlone: string;
  withMarkets: string;
  gap: string;
  base: string;
} {
  const h = PRICING_HORIZON[row.id];
  const by = fmtMonth(addMonthsYm(row.obsMonth, h));
  const what = row.id === "policy" ? "fed funds" : row.id === "growth" ? "payroll growth y/y" : "core CPI y/y";
  let d = row.dataOnly;
  let m = row.marketImplied;
  let g = row.gap;
  let digits = 1;
  if (row.unit === "pp" && fine && fine.dataOnly != null && fine.marketImplied != null && Number.isFinite(fine.dataOnly) && Number.isFinite(fine.marketImplied)) {
    const r1 = (v: number) => Math.round(v * 10) / 10;
    if (Math.abs(r1(fine.marketImplied) - r1(fine.dataOnly) - r1(row.gap)) > 1e-9) {
      d = fine.dataOnly;
      m = fine.marketImplied;
      g = Math.round((fine.marketImplied - fine.dataOnly) * 100) / 100;
      digits = 2;
    }
  }
  const unit = (v: number) => (row.unit === "bp" ? fmtBp(v) : fmtPp(v, digits));
  return {
    by,
    dataAlone: `${what} ${unit(d)}`,
    withMarkets: unit(m),
    gap: unit(g),
    base: `from ${fmtPct(row.now)} in ${fmtMonth(row.obsMonth)}`,
  };
}

/** "Markets price weaker growth than the data alone imply", or, when the gap is not flagged, "Gap on growth is inside the flag bar". */
export function pricingHeadline(row: Pick<PricingRow, "id" | "gap" | "flagged">): string {
  if (!row.flagged) {
    const thing = row.id === "policy" ? "the rate path" : row.id;
    return `Gap on ${thing} is inside the flag bar`;
  }
  const up = row.gap > 0;
  const what =
    row.id === "growth" ? (up ? "stronger growth" : "weaker growth") : row.id === "inflation" ? (up ? "hotter inflation" : "cooler inflation") : up ? "a higher rate path" : "a lower rate path";
  return `Markets price ${what} than the data alone imply`;
}

/**
 * A readout's convergence record in words (reviewer fix CONF-3): how often,
 * after a flagged gap, the data then moved toward markets. convergenceN counts
 * the flagged months with a published outcome and convergenceHits how many
 * of them moved toward markets; both are absent in files written before the
 * fields. With convergenceN = 0 the stored share is 0 by convention and means
 * "no record yet", never 0%. With convergenceHits stored, "X of N" is exact at
 * any N. Without it the share (stored to 2 decimals) gives "X of N" exactly
 * only for N ≤ 100; above that the share is given as a percent of N.
 * flaggedSoFar (stored flagged months, from the history) only settles the
 * no-record case for files without convergenceN.
 * - none: true when there is no basis for a share;
 * - cell: a table cell ("58% (7 of 12 with a known outcome)", "58% of 212
 *   with a known outcome", "none flagged yet");
 * - phrase: completes "the data then moved toward markets …" ("in 7 of the
 *   12 flagged months with a known outcome (58%)", "in 58% of the 212 flagged
 *   months with a known outcome", "58% of the time"); when none, a
 *   stand-alone clause ("no flagged month has a known outcome yet").
 */
export function convergenceText(
  row: { convergenceShare: number; convergenceN?: number; convergenceHits?: number },
  flaggedSoFar?: number | null,
): { none: boolean; cell: string; phrase: string } {
  const n = row.convergenceN;
  const share = row.convergenceShare;
  if (n === 0 || (n === undefined && share === 0 && flaggedSoFar === 0)) {
    const flaggedBefore = flaggedSoFar != null && flaggedSoFar > 0;
    return {
      none: true,
      cell: flaggedBefore ? "no outcome yet" : "none flagged yet",
      phrase: flaggedBefore ? "no flagged month has a known outcome yet" : "no flagged months yet",
    };
  }
  if (n === undefined) return { none: false, cell: fmtProb(share), phrase: `${fmtProb(share)} of the time` };
  // "with a known outcome": a flagged month whose outcome is not yet published is in the flag count but not here (audit CONSISTENCY-17, HONESTY-29)
  const months = `the ${fmtCount(n)} flagged ${n === 1 ? "month" : "months"} with a known outcome`;
  if (row.convergenceHits !== undefined || n <= 100) {
    const hits = row.convergenceHits ?? Math.round(share * n);
    return { none: false, cell: `${fmtProb(share)} (${hits} of ${fmtCount(n)} with a known outcome)`, phrase: `in ${hits} of ${months} (${fmtProb(share)})` };
  }
  return { none: false, cell: `${fmtProb(share)} of ${fmtCount(n)} with a known outcome`, phrase: `in ${fmtProb(share)} of ${months}` };
}

/**
 * How unusual today's gap is (engine gapPctile: the share of past months, from
 * the readouts' start, whose gap was smaller in size): "today's gap is larger
 * than 91.5% of the 658 past months". null when the file has no percentile
 * (written before the field, or no gap today) so the line is left out.
 */
export function gapPctileText(row: { gapPctile?: number | null; gapPctileN?: number }): string | null {
  const p = row.gapPctile;
  if (p == null || row.gapPctileN === 0) return null;
  const n = row.gapPctileN;
  return `today's gap is larger than ${num(p, Number.isInteger(p) ? 0 : 1)}% of the ${n != null ? `${fmtCount(n)} ` : ""}past months`;
}

export const MACRO_LABEL = Object.fromEntries(cfg.macroOutcomes.outcomes.map((o) => [o.id, o.label])) as Record<MacroOutcomeId, string>;
export const MACRO_DEFINITION = Object.fromEntries(cfg.macroOutcomes.outcomes.map((o) => [o.id, o.definition])) as Record<MacroOutcomeId, string>;

/** The benchmark each macro outcome must beat. */
export const MACRO_BENCHMARK: Record<MacroOutcomeId, string> = {
  rec: "yield curve plus Sahm rule",
  inf: "inflation level and momentum",
};

/**
 * A macro outcome that is not a takeaway, as a context line composed from its
 * fields, leading with the number that does best out of sample:
 * "benchmark (yield curve plus Sahm rule) 11%, base rate 15%; analog odds 8%
 * do not beat it out of sample".
 */
export function macroContextText(id: MacroOutcomeId, o: { p: number; benchmark: number; baseRate: number }): string {
  return `benchmark (${MACRO_BENCHMARK[id]}) ${fmtProb(o.benchmark)}, base rate ${fmtProb(o.baseRate)}; the analog odds, ${fmtProb(o.p)}, do not beat the benchmark in walk-forward tests`;
}

/**
 * The policy chip, worded so its word and its native band cannot contradict
 * each other. The word comes from the expanding-frame z (spec 3.3); the
 * native reading is the real fed funds rate against a fixed 0.5–1.5% neutral
 * band. Reads the two numbers out of the chip's own text; when they cannot be
 * read, only the z wording is added.
 */
export function policyChipNote(chip: { word: string; z: number | null; native: string }): { word: string; band: string | null } {
  const word = `${chip.word.charAt(0).toUpperCase()}${chip.word.slice(1)} vs history${chip.z != null ? ` (${fmtZ(chip.z, 1)})` : ""}`;
  const text = chip.native.replace(/\u2212/g, "-");
  const rate = /Real fed funds (-?\d+(?:\.\d+)?)%/.exec(text);
  const band = /(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)% neutral band/.exec(text);
  if (!rate || !band) return { word, band: null };
  const r = Number(rate[1]);
  const lo = Number(band[1]);
  const hi = Number(band[2]);
  const where = r < lo ? "below" : r > hi ? "above" : "inside";
  return { word, band: `real rate ${fmtPct(r)}, ${where} the ${band[1]}–${band[2]}% neutral band` };
}

/**
 * The direct answer to "Is it getting more accurate?", on Method & record and
 * its tile on the takeaways, with the live months logged so far when there are
 * any. No two versions share a like-for-like record yet: the record keeps only
 * the current version's backtest, the live statistics pool every logged month
 * and no version has a Sharpe ratio. Wording only.
 */
export function accuracyAnswer(liveMonths: number | null = null): string {
  return liveMonths ? `Too early to tell: ${liveMonths} live ${liveMonths === 1 ? "month" : "months"} so far` : "Too early to tell";
}

// ---------------------------------------------------------------- routes

const BASE = "/analytics/macro/signals";

/** The Signals section's routes (spec 7.1, 7.2). */
export const SIGNALS_ROUTES = {
  takeaways: BASE,
  regime: `${BASE}/regime`,
  pricing: `${BASE}/pricing`,
  assets: `${BASE}/assets`,
  method: `${BASE}/method`,
  /** The technical method (configuration, test families, placebo, null size, power, data), one level under Method & record. */
  methodTechnical: `${BASE}/method/technical`,
} as const;

/** URL slug of a target: "dur", "eq-dur". */
export function targetSlug(id: TargetId): string {
  return id.toLowerCase().replace("_", "-");
}

/** The target for a slug, or null. Case-insensitive, and "_" reads as "-", so "DUR" and "EQ_DUR" find their targets. */
export function targetFromSlug(slug: string): TargetId | null {
  const s = decodeURIComponent(slug).toLowerCase().replace(/_/g, "-");
  return TARGET_IDS.find((id) => targetSlug(id) === s) ?? null;
}

/** Other spellings of each target's slug ("DUR", "EQ_DUR", "eq_dur", "EQ-DUR") that redirect to it. */
export function targetSlugAliases(id: TargetId): string[] {
  const canonical = targetSlug(id);
  return [...new Set([id, id.replace(/_/g, "-"), id.toLowerCase()])].filter((a) => a !== canonical);
}

/** Section anchors that the takeaways link to (ids on the click-in pages). */
export const SIGNALS_ANCHORS = {
  regimeNow: `${SIGNALS_ROUTES.regime}#now`,
  regimeState: `${SIGNALS_ROUTES.regime}#state`,
  regimeFlips: `${SIGNALS_ROUTES.regime}#flips`,
  regimeAnalogs: `${SIGNALS_ROUTES.regime}#analogs`,
  regimeOutcome: (id: MacroOutcomeId) => `${SIGNALS_ROUTES.regime}#outcome-${id}`,
  pricingRow: (id: PricingId) => `${SIGNALS_ROUTES.pricing}#readout-${id}`,
  methodFamilies: `${SIGNALS_ROUTES.methodTechnical}#families`,
  methodCalibration: `${SIGNALS_ROUTES.methodTechnical}#calibration`,
  methodLoneAsset: `${SIGNALS_ROUTES.methodTechnical}#lone-asset`,
  methodV2: `${SIGNALS_ROUTES.method}#v2`,
} as const;

/**
 * The "Markets vs data" row a card's agrees/conflicts lines name first
 * (inflation, growth or the rate path), or null when they name none.
 */
export function pricingRowNamed(lines: readonly string[]): PricingId | null {
  const pick = (line: string): PricingId | null =>
    /inflation/i.test(line) ? "inflation" : /growth/i.test(line) ? "growth" : /priced path|rate path|hikes|cuts/i.test(line) ? "policy" : null;
  // A markets-vs-data line first ("markets price cooler inflation …"), then any line.
  for (const line of lines) if (/markets? (price|imply)|gap/i.test(line) && pick(line)) return pick(line);
  for (const line of lines) if (pick(line)) return pick(line);
  return null;
}

/** An asset's evidence page. */
export function assetHref(id: TargetId): string {
  return `${SIGNALS_ROUTES.assets}/${targetSlug(id)}`;
}

/** Sub-nav entries, in order. `match` lists path prefixes that count as the entry. */
export const SIGNALS_NAV = [
  { href: SIGNALS_ROUTES.takeaways, label: "Takeaways", exact: true },
  { href: SIGNALS_ROUTES.regime, label: "Regime", exact: false },
  { href: SIGNALS_ROUTES.pricing, label: "Markets vs data", exact: false },
  { href: SIGNALS_ROUTES.assets, label: "Asset evidence", exact: false },
  { href: SIGNALS_ROUTES.method, label: "Method & record", exact: false },
] as const;

// ---------------------------------------------------------------- inputs named in the as-of strip

const INPUT_LABEL: Record<string, string> = {
  VWEHX: "High-yield fund prices",
  SPY: "S&P 500 ETF (SPY)",
  IVV: "S&P 500 ETF (IVV)",
  IWM: "Russell 2000 ETF (IWM)",
  LQD: "IG credit ETF (LQD)",
  DBC: "Commodities ETF (DBC)",
  GLD: "Gold ETF (GLD)",
  EFA: "Developed ex-US ETF (EFA)",
  "DX-Y.NYB": "Dollar index",
  INDPRO: "Industrial production",
  PAYEMS: "Payrolls",
  UNRATE: "Unemployment",
  CPIAUCNS: "CPI",
  CPILFENS: "Core CPI",
  FEDFUNDS: "Fed funds",
};

/** A friendly name for a stale input id, falling back to the id. */
export function inputLabel(id: string): string {
  return INPUT_LABEL[id] ?? id;
}
