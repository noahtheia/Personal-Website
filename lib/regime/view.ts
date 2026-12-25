// Server-side reader for the Signals pages (spec section 7). Pages read the
// four committed regime files through this module and only format them: no
// statistic is computed here or in a page.
//
// Source, in order:
//   1. data/regime-{now,history,record,log}.json, when data/regime-now.json exists;
//   2. else, when REGIME_FIXTURE is "calls", "no-call" or "no-edge",
//      scripts/fixtures/regime/<scenario>/ (development and screenshots only);
//   3. else nothing: getNow() returns null and pages show the calm
//      "not produced its first official month yet" state.
// Each file is validated with lib/regime/schema.ts. A file that fails
// validation is treated as missing for the page, and the reason is kept for
// regimeProblems() so the page can say the data could not be read.
//
// Uses node:fs, so it must never be imported from a client component.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "./config-v1.json";
import { nextRelease, type ReleaseKind } from "./release-calendar.ts";
import { REGIME_FILES, type PricingRow, type RegimeHistory, type RegimeLog, type RegimeNow, type RegimeRecord, type RegimeRecordTarget, type TargetRow, type Card } from "./schema.ts";
import type { CoordId, PricingId, TargetId } from "./types.ts";
import { NAME_LABEL, PRICING_LABEL, TARGET_LABEL, TARGET_VS, addMonthsYm, fmtDay, fmtMonth, fmtMonthShort, inputLabel, type VerdictFacts } from "./labels.ts";
import { TARGET_IDS } from "./ids.ts";
import { fmtLimitPct, fmtRateNearLimit } from "./rate-text.ts";

export type RegimeScenario = "calls" | "no-call" | "no-edge";
export const REGIME_SCENARIOS: readonly RegimeScenario[] = ["calls", "no-call", "no-edge"];

export type RegimeSource = { kind: "data"; dir: string } | { kind: "fixture"; scenario: RegimeScenario; dir: string };

type FileKey = keyof typeof REGIME_FILES;

type Loaded = {
  source: RegimeSource | null;
  now: RegimeNow | null;
  history: RegimeHistory | null;
  record: RegimeRecord | null;
  log: RegimeLog | null;
  /** One line per file that exists but failed to parse or validate. */
  problems: string[];
  /** The same failures by file, for the pages' visible notice. */
  failed: RegimeFileProblem[];
};

/** A regime file that exists but failed to parse or validate: which file, and the first reason. */
export type RegimeFileProblem = { key: FileKey; file: string; reason: string };

let cache: Loaded | null = null;

/** Where the regime files come from, or null when there are none. */
function findSource(): RegimeSource | null {
  const root = process.cwd();
  const dataDir = join(root, "data");
  if (existsSync(join(dataDir, REGIME_FILES.now.file))) return { kind: "data", dir: dataDir };
  const scenario = process.env.REGIME_FIXTURE;
  if (scenario && (REGIME_SCENARIOS as readonly string[]).includes(scenario)) {
    const dir = join(root, "scripts", "fixtures", "regime", scenario);
    if (existsSync(join(dir, REGIME_FILES.now.file))) return { kind: "fixture", scenario: scenario as RegimeScenario, dir };
  }
  return null;
}

function readOne<K extends FileKey>(dir: string, key: K, problems: string[], failed: RegimeFileProblem[]): unknown {
  const { file, schema } = REGIME_FILES[key];
  const path = join(dir, file);
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const reason = `not valid JSON (${(err as Error).message})`;
    problems.push(`${file}: ${reason}`);
    failed.push({ key, file, reason });
    return null;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const reason = `${first ? `${first.path.join(".") || "(root)"}: ${first.message}` : "failed validation"}${parsed.error.issues.length > 1 ? ` (+${parsed.error.issues.length - 1} more)` : ""}`;
    problems.push(`${file}: ${reason}`);
    failed.push({ key, file, reason });
    return null;
  }
  return parsed.data;
}

function load(): Loaded {
  if (cache) return cache;
  const source = findSource();
  const problems: string[] = [];
  const failed: RegimeFileProblem[] = [];
  if (!source) {
    cache = { source: null, now: null, history: null, record: null, log: null, problems, failed };
    return cache;
  }
  cache = {
    source,
    now: readOne(source.dir, "now", problems, failed) as RegimeNow | null,
    history: readOne(source.dir, "history", problems, failed) as RegimeHistory | null,
    record: readOne(source.dir, "record", problems, failed) as RegimeRecord | null,
    log: readOne(source.dir, "log", problems, failed) as RegimeLog | null,
    problems,
    failed,
  };
  if (problems.length) console.error(`[regime view] ${problems.join("; ")}`);
  return cache;
}

/** data/regime-now.json (or the fixture), validated; null when absent or invalid. */
export function getNow(): RegimeNow | null {
  return load().now;
}

/** data/regime-history.json, validated; null when absent or invalid. */
export function getHistory(): RegimeHistory | null {
  return load().history;
}

/** data/regime-record.json, validated; null when absent or invalid. */
export function getRecord(): RegimeRecord | null {
  return load().record;
}

/** data/regime-log.json, validated; null when absent or invalid. */
export function getLog(): RegimeLog | null {
  return load().log;
}

/** Where the files were read from (null when none exist). */
export function regimeSource(): RegimeSource | null {
  return load().source;
}

/** Files that exist but could not be read; empty when all is well. */
export function regimeProblems(): string[] {
  return load().problems;
}

/**
 * The files besides regime-now.json that exist but failed their checks, for
 * the calm notice on every page that still renders (a failed regime-now.json
 * is the whole-page "could not be read" state instead). Empty when all is well.
 */
export function regimeFileProblems(): RegimeFileProblem[] {
  const { now, failed } = load();
  return now ? failed.filter((f) => f.key !== "now") : [];
}

/** One file's state: "ok", "missing" (not produced) or "failed" (present but failed its checks). */
export function regimeFileState(key: FileKey): "ok" | "missing" | "failed" {
  const l = load();
  if (l.failed.some((f) => f.key === key)) return "failed";
  return l[key] ? "ok" : "missing";
}

// ---------------------------------------------------------------- dates and releases

/** Today, "YYYY-MM-DD" (UTC), the reference day for "next release" dates. */
export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Next scheduled release of each kind after `after` (default today), or null when the calendar cannot say. */
export function nextReleaseDates(after: string = todayISO()): Record<ReleaseKind, string | null> {
  return {
    cpi: nextRelease("cpi", after),
    employment: nextRelease("employment", after),
    g17: nextRelease("g17", after),
    fomc: nextRelease("fomc", after),
  };
}

// ---------------------------------------------------------------- as-of strip

/** One item of the as-of strip. tone "stale" items render in amber with an icon and a label. */
export type AsOfItem = { key: string; text: string; tone: "normal" | "stale"; label?: string };

function latest(months: string[]): string {
  return months.reduce((a, b) => (b > a ? b : a), months[0]);
}

function obsOf(now: RegimeNow, coords: CoordId[]): string {
  return latest(coords.flatMap((c) => now.meta.obsMonths[c]));
}

/**
 * The as-of strip (spec 7.1, amendment A1: no month-to-date item):
 * "Decision month Nov 2026 · CPI, payrolls, IP and unemployment through Oct ·
 * markets 30 Nov · method v1.0.0 (64e90cc) · next update 1 Jan · next CPI 13 Jan",
 * then the held month and any stale inputs, flagged.
 */
export function asOfItems(now: RegimeNow, after: string = todayISO()): AsOfItem[] {
  const m = now.meta;
  const items: AsOfItem[] = [{ key: "decision", text: `Decision month ${fmtMonth(m.decisionMonth)}`, tone: "normal" }];
  const growth = obsOf(now, ["g_lvl", "g_mom"]);
  const infl = obsOf(now, ["i_lvl", "i_mom"]);
  if (growth === infl) items.push({ key: "macro", text: `CPI, payrolls, IP and unemployment through ${fmtMonthShort(growth)}`, tone: "normal" });
  else {
    items.push({ key: "cpi", text: `CPI through ${fmtMonthShort(infl)}`, tone: "normal" });
    items.push({ key: "growth", text: `payrolls, IP and unemployment through ${fmtMonthShort(growth)}`, tone: "normal" });
  }
  items.push({ key: "markets", text: `markets ${fmtDay(m.marketsAsOf)}`, tone: "normal" });
  items.push({ key: "method", text: `method v${m.version} (${m.configSha256.slice(0, 7)})`, tone: "normal" });
  items.push({ key: "update", text: `next update ${fmtDay(m.nextOfficialUpdate)}`, tone: "normal" });
  const cpi = nextRelease("cpi", after);
  if (cpi) items.push({ key: "cpi-next", text: `next CPI ${fmtDay(cpi)}`, tone: "normal" });
  if (m.officialHeld) items.push({ key: "held", text: `official month held at ${fmtMonth(m.decisionMonth)} until a core input arrives`, tone: "stale", label: "Held" });
  for (const s of m.staleInputs) {
    const last = /^\d{4}-\d{2}$/.test(s.last) ? fmtMonthShort(s.last) : s.last;
    const expected = /^\d{4}-\d{2}$/.test(s.expected) ? fmtMonthShort(s.expected) : s.expected;
    items.push({ key: `stale-${s.id}`, text: `${inputLabel(s.id)} through ${last}, expected ${expected}`, tone: "stale", label: "Late" });
  }
  return items;
}

/** The latest observation month behind any card's driver lines, split into macro and market months. */
export function cardObsMonths(card: Card): { macro: string | null; markets: string | null } {
  const months = [...new Set(card.why.map((w) => w.obsMonth))].sort();
  if (!months.length) return { macro: null, markets: null };
  const markets = months[months.length - 1];
  const macro = months.length > 1 ? months[0] : null;
  return { macro, markets };
}

// ---------------------------------------------------------------- lookups

export function targetRow(now: RegimeNow, id: TargetId): TargetRow | undefined {
  return now.targets.find((t) => t.id === id);
}

export function recordTarget(record: RegimeRecord | null, id: TargetId): RegimeRecordTarget | undefined {
  return record?.targets.find((t) => t.id === id);
}

export function findCard(now: RegimeNow, id: TargetId): Card | undefined {
  return [...now.calls, ...now.watch].find((c) => c.target === id);
}

export function pricingRow(now: RegimeNow, id: PricingId): PricingRow | undefined {
  return now.pricing.find((p) => p.id === id);
}

const FLAG_RMSE = (config as unknown as { pricing: { flagRmse: number } }).pricing.flagRmse;

/**
 * The size a pricing gap must reach to be flagged, in its native unit:
 * flagRmse (0.5, from the config) × the data-only forecast's out-of-sample
 * RMSE from the record. Null without a record.
 */
export function pricingFlagAt(record: RegimeRecord | null, id: PricingId): number | null {
  const r = record?.pricing.find((p) => p.id === id);
  return r ? FLAG_RMSE * r.oosRmseDataOnly : null;
}

/** The data-only forecast's out-of-sample RMSE (native unit), or null. */
export function pricingRmse(record: RegimeRecord | null, id: PricingId): number | null {
  return record?.pricing.find((p) => p.id === id)?.oosRmseDataOnly ?? null;
}

// ---------------------------------------------------------------- honesty footer and tiles

/**
 * Minimum detectable effects (spec 5.8) as the record states them: the pooled
 * gate (the smallest among the ladder tests) and a single asset at the
 * family-wise bar. Null when the record has none.
 */
export function mdeSummary(record: RegimeRecord | null): { pooled: number | null; perAsset: number | null } {
  if (!record) return { pooled: null, perAsset: null };
  const entries = Object.entries(record.mde);
  const pick = (re: RegExp) => {
    const vals = entries.filter(([k, v]) => re.test(k) && v != null).map(([, v]) => v as number);
    return vals.length ? Math.min(...vals) : null;
  };
  // Engine ids are "ladder:r1".."ladder:r4" and "h1:<target>"; the fixtures write "ladder rung 1" and "single target (WY)".
  return { pooled: pick(/ladder/i), perAsset: pick(/single|target|asset|^h1:/i) };
}

/** Live months logged so far and the first live month (spec 5.7). */
export function liveRecord(log: RegimeLog | null): { months: number; since: string } {
  const since = (config as unknown as { live: { start: string } }).live.start;
  return { months: log?.entries.length ?? 0, since };
}

// ---------------------------------------------------------------- click-in pages (spec 7.2)
// Shaping only: these turn the stored arrays into the [month, value] points and
// month spans the charts draw. Nothing here estimates anything.

/** Index of a month in history.months, or −1. */
export function historyIndex(history: RegimeHistory, month: string): number {
  return history.months.indexOf(month);
}

/**
 * [month, value] pairs of an array aligned with history.months, skipping
 * nulls; optionally only from `from` on and multiplied by `scale` (×100 turns
 * a probability into a percent for a chart axis).
 */
export function historyPoints(
  history: RegimeHistory,
  values: readonly (number | null)[],
  { from, scale = 1, digits = 3 }: { from?: string; scale?: number; digits?: number } = {},
): [string, number][] {
  const out: [string, number][] = [];
  history.months.forEach((m, i) => {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || (from && m < from)) return;
    out.push([m, Number((v * scale).toFixed(digits))]);
  });
  return out;
}

/** Contiguous runs of months where pick(i) holds, as inclusive [from, to] spans. */
export function monthSpans(months: readonly string[], pick: (i: number) => boolean): { from: string; to: string }[] {
  const spans: { from: string; to: string }[] = [];
  let start: string | null = null;
  months.forEach((m, i) => {
    if (pick(i)) {
      if (start == null) start = m;
      if (i === months.length - 1 || !pick(i + 1)) {
        spans.push({ from: start, to: m });
        start = null;
      }
    }
  });
  return spans;
}

/** NBER recessions as chart bands. */
export function nberBands(history: RegimeHistory, from?: string): { from: string; to: string }[] {
  return history.nber.filter(([, b]) => !from || b >= from).map(([a, b]) => ({ from: from && a < from ? from : a, to: b }));
}

/** The last n values of a coordinate's z (for the state table's sparklines). */
export function coordTail(history: RegimeHistory, id: CoordId, n = 120): (number | null)[] {
  return history.coords[id].slice(-n);
}

/**
 * The gap history of a pricing readout: the market-augmented forecast minus
 * the data-only forecast (spec 4.9's definition of the gap) at each month, in
 * native units, with the months the engine flagged.
 */
export function pricingGapPoints(history: RegimeHistory, id: PricingId): { points: [string, number][]; flagged: { from: string; to: string }[] } {
  const p = history.pricing[id];
  const points: [string, number][] = [];
  history.months.forEach((m, i) => {
    const a = p.marketImplied[i];
    const b = p.dataOnly[i];
    if (a == null || b == null) return;
    points.push([m, Number((a - b).toFixed(3))]);
  });
  return { points, flagged: monthSpans(history.months, (i) => p.flagged[i] === true) };
}

/**
 * How often a readout's gap was flagged: the stored flagged months against
 * the months with a gap, from the first month with one. A count of stored
 * booleans, for "flags fire in N% of months".
 */
export function pricingFlagFrequency(history: RegimeHistory | null, id: PricingId): { flagged: number; months: number; since: string } | null {
  if (!history) return null;
  const p = history.pricing[id];
  let flagged = 0;
  let months = 0;
  let since = "";
  history.months.forEach((m, i) => {
    if (p.marketImplied[i] == null || p.dataOnly[i] == null) return;
    if (!since) since = m;
    months += 1;
    if (p.flagged[i]) flagged += 1;
  });
  return months ? { flagged, months, since } : null;
}

/**
 * A readout's two forecasts for the decision month as the history stores them
 * (2 dp), or null when the history does not end at the decision month or has
 * no value: labels.pricingParts uses them so the two changes and the gap it
 * prints add up (audit PAGES-05).
 */
export function pricingFine(history: RegimeHistory | null, now: RegimeNow, id: PricingId): { dataOnly: number | null; marketImplied: number | null } | null {
  if (!history || history.months[history.months.length - 1] !== now.meta.decisionMonth) return null;
  const p = history.pricing[id];
  const i = history.months.length - 1;
  return { dataOnly: p.dataOnly[i] ?? null, marketImplied: p.marketImplied[i] ?? null };
}

/**
 * True when the history's last point for a readout (the forecasts made in the
 * decision month) differs from this month's readout in regime-now.json, so a
 * chart's last point and the readout beside it disagree. Compares two stored
 * values; recomputes nothing.
 */
export function pricingLastPointDiffers(history: RegimeHistory | null, now: RegimeNow, id: PricingId): boolean {
  if (!history || history.months[history.months.length - 1] !== now.meta.decisionMonth) return false;
  const row = pricingRow(now, id);
  if (!row) return false;
  const h = history.pricing[id];
  const last = history.months.length - 1;
  const tol = row.unit === "bp" ? 1 : 0.06;
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) <= tol;
  return !near(h.marketImplied[last], row.marketImplied) || !near(h.dataOnly[last], row.dataOnly) || h.flagged[last] !== row.flagged;
}

const PRICING_ALPHA_CFG = (config as unknown as { pricing: { alpha: number } }).pricing.alpha;

// ---------------------------------------------------------------- calibration oversize (amendment A9)

const CAL_CFG = (config as unknown as { evaluation: { calibration: { maxRejection: number; nominal: number; runRule?: string } } }).evaluation.calibration;

/** The calibration's false-alarm limit for a gated test (config maxRejection, 0.075) and the nominal rate it is meant to hold (0.05). */
export const CALIBRATION_LIMIT = { max: CAL_CFG.maxRejection, nominal: CAL_CFG.nominal };

/** The configured run rule of the null-size calibration (amendment A9), or null when the configuration has none. */
export const CALIBRATION_RUN_RULE: string | null = CAL_CFG.runRule ?? null;

export type CalibrationOversize = {
  /** Ladder rungs whose test fired more than the limit on pure noise: they cannot pass. rate 0–1 (as published: rounded up at 5 dp), null when only the ladder row marks it. */
  rungs: { rung: 1 | 2 | 3 | 4; rate: number | null; consequence: string | null }[];
  /** Assets whose 1-month test fired more than the limit: capped at Watch with the flag "calibration oversize". */
  targets: { target: TargetId; rate: number; consequence: string }[];
};

/**
 * The oversize tests of the calibration the build accepted (amendment A9), as
 * the record publishes them: record.nullSizeMeta.oversize when accepted is
 * true (the consequences apply only then), plus any ladder row the record
 * marks oversize. Empty without a record, without nullSizeMeta or when the
 * file was not accepted (then nothing is graded at all). A lookup: nothing is
 * recomputed from rates.
 */
export function calibrationOversize(record: RegimeRecord | null): CalibrationOversize {
  const out: CalibrationOversize = { rungs: [], targets: [] };
  if (!record) return out;
  const meta = record.nullSizeMeta;
  const listed = meta?.accepted ? (meta.oversize ?? []) : [];
  for (const o of listed) {
    const rung = /^ladder:r([1-4])$/.exec(o.test);
    if (rung) out.rungs.push({ rung: Number(rung[1]) as 1 | 2 | 3 | 4, rate: o.rejection5, consequence: o.consequence });
    const tgt = /^h1:([A-Z_]+)$/.exec(o.test);
    if (tgt && (TARGET_IDS as readonly string[]).includes(tgt[1])) out.targets.push({ target: tgt[1] as TargetId, rate: o.rejection5, consequence: o.consequence });
  }
  for (const l of record.ladder) if (l.oversize && !out.rungs.some((r) => r.rung === l.rung)) out.rungs.push({ rung: l.rung, rate: null, consequence: null });
  out.rungs.sort((a, b) => a.rung - b.rung);
  return out;
}

/** One asset's oversize entry (amendment A9), or null. */
export function oversizeTarget(record: RegimeRecord | null, id: TargetId): CalibrationOversize["targets"][number] | null {
  return calibrationOversize(record).targets.find((t) => t.target === id) ?? null;
}

/**
 * The system gate's false-opening rate on pure noise and the level it is
 * built to hold (amendment A8 / A9: reported beside each other), from
 * record.nullSizeMeta: rate = systemGate.rejection5, design = the
 * "system-gate" family-wise row's designLevel (null when the file does not
 * state it). Null without nullSizeMeta or without a calibrated system-gate
 * row, so the main page's footer item hides.
 */
export function systemGateNoise(record: RegimeRecord | null): { rate: number; design: number | null } | null {
  const meta = record?.nullSizeMeta;
  if (!meta?.systemGate || !meta.systemGate.calibrated) return null;
  const design = meta.familyWise?.find((f) => f.family === "system-gate")?.designLevel ?? null;
  return { rate: meta.systemGate.rejection5, design };
}

/** The main placebo family's draws (record.meta.draws, the entry labelled "main"; the first entry in files without family ids). */
export function mainDraws(record: RegimeRecord | null): { window: [string, string]; n: number } | null {
  if (!record) return null;
  const d = record.meta.draws;
  const e = d.some((x) => x.family) ? d.find((x) => x.family === "main") : d[0];
  return e ? { window: e.window as [string, string], n: e.n } : null;
}

/**
 * The record facts the verdict sentence is spelled out with (labels.verdictWords,
 * audit HONESTY-02/12/13): the main draw count, the ladder rows, the ladder's
 * Holm bar, the system gate's measured false-opening rate on pure noise and its
 * design level, and the number of assets the ladder pools. Null without a record.
 */
export function verdictFacts(record: RegimeRecord | null): VerdictFacts | null {
  const main = mainDraws(record);
  if (!record || !main) return null;
  const ladder = config.evaluation.families.find((f) => f.id === "ladder");
  const gate = systemGateNoise(record);
  return {
    draws: main.n,
    ladder: record.ladder.map((l) => ({ rung: l.rung as 1 | 2 | 3 | 4, pct: l.pct, pHolm: l.pHolm, pass: l.pass, oversize: l.oversize === true })),
    holmAlpha: ladder?.alpha ?? 0.05,
    gate: gate && gate.design != null ? { rate: gate.rate, design: gate.design, datasets: record.nullSizeMeta?.datasets ?? 0 } : null,
    pooledAssets: TARGET_IDS.filter((id) => id !== "EQ_DUR").length,
  };
}

/**
 * The tests behind the chance meter's raw passes (audit HONESTY-03): each test
 * whose stored one-sided placebo percentile is at the raw-pass mark (config
 * evaluation.chance.rawPassPct, 95), counted as the engine counts them (the
 * ladder rungs, each asset at 1 and 12 months, the two macro odds and the
 * three markets-vs-data readouts). Null without a record, or when the stored
 * (rounded) percentiles do not give the month's count, so no list is shown
 * that disagrees with the number beside it.
 */
export function rawPassList(record: RegimeRecord | null, now: RegimeNow): { ladder: string[]; assets: string[]; pricing: string[]; macro: string[] } | null {
  if (!record) return null;
  const bar = config.evaluation.chance.rawPassPct;
  const RUNG = { 1: "price trend", 2: "macro momentum", 3: "valuation", 4: "regime context" } as Record<number, string>;
  const ladder = record.ladder.filter((l) => l.pct >= bar).map((l) => RUNG[l.rung]);
  const assets: string[] = [];
  for (const t of record.targets) {
    const h1 = t.h1.pct >= bar;
    const h12 = t.h12.pct >= bar;
    if (h1 || h12) assets.push(`${TARGET_LABEL[t.id as TargetId]} vs ${TARGET_VS[t.id as TargetId]} (${h1 && h12 ? "1- and 12-month" : h1 ? "1-month" : "12-month"})`);
  }
  const macro = record.macro.filter((m) => m.pct >= bar).map((m) => (m.id === "rec" ? "recession odds" : "inflation odds"));
  const pricing = record.pricing.filter((p) => p.pct >= bar).map((p) => PRICING_LABEL[p.id as PricingId].toLowerCase());
  const count = ladder.length + macro.length + pricing.length + record.targets.reduce((n, t) => n + (t.h1.pct >= bar ? 1 : 0) + (t.h12.pct >= bar ? 1 : 0), 0);
  return count === now.verdict.chance.rawPasses ? { ladder, assets, pricing, macro } : null;
}

/**
 * The lowest false-discovery q one asset can reach on its own (A8-STAT-1): it
 * beats every main draw while the others show nothing, q = K_spec × (number of
 * assets) / (D + 1), capped at 1; and the draw count and decision month at
 * which that floor first reaches the Moderate bar (the main window gains one
 * draw per decision month). Shared by the technical method page and the asset pages.
 */
export function loneAssetFloor(record: RegimeRecord | null, decisionMonth: string): { q: number; bar: number; draws: number; firstDraws: number; firstMonth: string | null } | null {
  const main = mainDraws(record);
  if (!main) return null;
  const kSpec = config.specSearch.kSpec;
  const bar = config.evaluation.grades.moderate.qBHPenMax;
  const nAssets = TARGET_IDS.length;
  const loneQ = (d: number) => Math.min(1, kSpec * Math.min(1, nAssets / (d + 1)));
  let first = main.n;
  while (first < main.n + 5000 && loneQ(first) > bar) first++;
  return { q: loneQ(main.n), bar, draws: main.n, firstDraws: first, firstMonth: first > main.n ? addMonthsYm(decisionMonth, first - main.n) : null };
}

/** True when any asset holds a call grade (Moderate or Strong) this month. */
export function anyCallGrade(now: RegimeNow): boolean {
  return now.targets.some((t) => t.grade === "moderate" || t.grade === "strong");
}

/**
 * Cross-file consistency checks: the same quantity read from two of the four
 * files must agree, so a page never shows two numbers for one thing. Returns
 * one plain line per disagreement (empty when all agree). Nothing is
 * recomputed: each check compares two stored values. Shown on the technical method page
 * and logged at build.
 */
export function regimeConsistency(): string[] {
  const { now, history, record } = load();
  if (!now) return [];
  const out: string[] = [];
  const D = now.meta.decisionMonth;
  const close = (a: number | null | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;
  if (history) {
    const last = history.months.length - 1;
    if (history.months[last] !== D) out.push(`History ends in ${fmtMonth(history.months[last])}, but the decision month is ${fmtMonth(D)}.`);
    else {
      const pairs: [string, (number | null)[], number][] = [
        ["Recession analog odds", history.rec, now.macro.rec.p],
        ["Recession benchmark", history.recBenchmark, now.macro.rec.benchmark],
        ["Inflation analog odds", history.inf, now.macro.inf.p],
        ["Inflation benchmark", history.infBenchmark, now.macro.inf.benchmark],
      ];
      for (const [label, arr, v] of pairs) if (!close(arr[last], v, 0.006)) out.push(`${label}: ${arr[last] == null ? "missing" : Math.round((arr[last] as number) * 100) + "%"} in the history file for ${fmtMonth(D)}, ${Math.round(v * 100)}% in this month's output.`);
      for (const row of now.pricing) {
        // history.pricing is indexed by the month a forecast was made (the decision month), so this
        // month's readout is the history's last point, whatever the observation month of its data.
        const h = history.pricing[row.id];
        const tol = row.unit === "bp" ? 1 : 0.06;
        if (!close(h.marketImplied[last], row.marketImplied, tol) || !close(h.dataOnly[last], row.dataOnly, tol))
          out.push(
            `Markets vs data, ${row.id}: the history file's forecasts made in ${fmtMonth(D)} (${h.marketImplied[last] ?? "—"} with markets, ${h.dataOnly[last] ?? "—"} data alone) differ from this month's readout (${row.marketImplied}, ${row.dataOnly}), so the chart's last point and the readout disagree.`,
          );
        if (h.flagged[last] !== row.flagged) out.push(`Markets vs data, ${row.id}: flagged is ${row.flagged} in this month's readout, ${h.flagged[last]} in the history file for ${fmtMonth(D)}.`);
      }
      for (const t of now.targets) {
        const s = history.scores[t.id][last];
        if (!close(s, t.s, 0.051)) out.push(`${t.id} score: ${s ?? "missing"} in the history file, ${t.s} in this month's output.`);
      }
    }
  }
  if (record) {
    for (const p of now.pricing) {
      const r = record.pricing.find((x) => x.id === p.id);
      if (r && p.badge !== r.pHolm <= PRICING_ALPHA_CFG) out.push(`Markets vs data, ${p.id}: the badge is ${p.badge ? "shown" : "not shown"}, but the stored Holm p is ${r.pHolm} against a bar of ${PRICING_ALPHA_CFG}.`);
    }
    for (const t of now.targets) {
      const r = record.targets.find((x) => x.id === t.id);
      if (r && r.grade !== t.grade) out.push(`${t.id} grade: ${t.grade} in this month's output, ${r.grade} in the record.`);
    }
    for (const c of [...now.calls, ...now.watch]) {
      const r = record.targets.find((x) => x.id === c.target);
      if (r && (r.callRecord.spells !== c.record.spells || Math.abs(r.callRecord.hit - c.record.hit) > 0.005))
        out.push(`${c.target} call record: the card says ${c.record.spells} episodes, ${Math.round(c.record.hit * 100)}% right; the record file ${r.callRecord.spells}, ${Math.round(r.callRecord.hit * 100)}%.`);
    }
    out.push(...oversizeDisagreements(now, record));
    // Audit CONSISTENCY-12: the run's identity and the chance meter, stored in both files.
    if (record.meta.configSha256 !== now.meta.configSha256) out.push(`Configuration hash: ${now.meta.configSha256.slice(0, 12)}… in this month's output, ${record.meta.configSha256.slice(0, 12)}… in the record.`);
    if (record.meta.version !== now.meta.version) out.push(`Version: ${now.meta.version} in this month's output, ${record.meta.version} in the record.`);
    const main = mainDraws(record);
    const lag = config.evaluation.windows.ladder.endLag;
    if (main && main.window[1] !== addMonthsYm(D, -lag)) out.push(`The record's main placebo window ends in ${fmtMonth(main.window[1])}, not ${fmtMonth(addMonthsYm(D, -lag))} (the decision month less ${lag}).`);
    const ch = now.verdict.chance;
    const rc = record.chance;
    const band = (b: { mean: number; lo: number; hi: number }, r: readonly number[]) => Math.abs(b.mean - r[0]) <= 0.051 && b.lo === r[1] && b.hi === r[2];
    if (rc.rawPasses !== ch.rawPasses) out.push(`Raw passes: ${ch.rawPasses} in this month's output, ${rc.rawPasses} in the record.`);
    if (!band(ch.rawExpected, rc.rawExpected)) out.push(`Passes expected by chance: ${ch.rawExpected.mean} (${ch.rawExpected.lo}–${ch.rawExpected.hi}) in this month's output, ${rc.rawExpected[0]} (${rc.rawExpected[1]}–${rc.rawExpected[2]}) in the record.`);
    if (rc.watch !== now.watch.length) out.push(`Watch count: ${now.watch.length} cards in this month's output, ${rc.watch} in the record's chance meter.`);
    if (ch.watchExpected && !band(ch.watchExpected, rc.watchExpected)) out.push(`Watch items expected by chance: ${ch.watchExpected.mean} in this month's output, ${rc.watchExpected[0]} in the record.`);
    if (record.statisticsExamined.total !== now.meta.statisticsExamined) out.push(`Statistics examined: ${now.meta.statisticsExamined} in this month's output, ${record.statisticsExamined.total} in the record.`);
  }
  // A flip must lead away from today's most likely name, never to it.
  if (now.regime.flips !== "not close") {
    for (const f of now.regime.flips) {
      const to = /\(→\s*([^)]+)\)/.exec(f.move)?.[1]?.trim();
      if (to && to === NAME_LABEL[now.regime.modal]) out.push(`Regime flips: "${f.move}" leads to ${to}, which is already today's most likely name.`);
    }
  }
  for (const c of now.calls) {
    if (c.status.kind === "new" && c.status.since !== D) out.push(`${c.target} is "new" but dated ${fmtMonth(c.status.since)}.`);
    if ((c.status.kind === "upgraded" || c.status.kind === "downgraded") && c.status.since !== D && now.verdict.sinceLastMonth.some((l) => /^(Upgraded|Downgraded)/.test(l) && l.toLowerCase().includes(c.direction)))
      out.push(`${c.target} was ${c.status.kind} in ${fmtMonth(c.status.since)}, but the since-last-month list reports the change this month.`);
  }
  return out;
}

/**
 * The amendment A9 consequences, checked across this month's output and the
 * record (one plain line per disagreement): an asset whose 1-month test is
 * oversize in the accepted calibration is never graded above Watch (in either
 * file), is never a call, and its card carries the flag "calibration
 * oversize"; a card carrying that flag is listed as oversize; a ladder rung
 * that is oversize never passes and is never among the signals in use; and
 * the record's ladder rows mark exactly the rungs the oversize list names.
 * Compares stored values only.
 */
export function oversizeDisagreements(now: RegimeNow, record: RegimeRecord): string[] {
  const out: string[] = [];
  const over = calibrationOversize(record);
  const meta = record.nullSizeMeta;
  const limit = fmtLimitPct(CALIBRATION_LIMIT.max);
  const rateText = (rate: number | null) => (rate == null ? `more than ${limit}` : fmtRateNearLimit(rate, CALIBRATION_LIMIT.max));
  const aboveWatch = (g: string) => g === "moderate" || g === "strong";
  for (const o of over.targets) {
    const what = `${o.target} is oversize in the calibration (its 1-month test fires ${rateText(o.rate)} on pure noise, above the ${limit} limit), so it is capped at Watch`;
    const row = now.targets.find((t) => t.id === o.target);
    if (row && (aboveWatch(row.grade) || row.isCall)) out.push(`${what}, but this month's output grades it ${row.grade}${row.isCall ? " and makes it a call" : ""}.`);
    const rec = record.targets.find((t) => t.id === o.target);
    if (rec && aboveWatch(rec.grade)) out.push(`${what}, but the record grades it ${rec.grade}.`);
    if (now.calls.some((c) => c.target === o.target)) out.push(`${what}, but it has a call card.`);
    const watch = now.watch.find((c) => c.target === o.target);
    if (watch && !watch.flags.includes("calibration oversize")) out.push(`${what}, but its Watch card lacks the "calibration oversize" flag.`);
  }
  for (const c of [...now.calls, ...now.watch]) {
    if (c.flags.includes("calibration oversize") && !over.targets.some((t) => t.target === c.target))
      out.push(`${c.target}'s card carries the "calibration oversize" flag, but the accepted calibration in the record does not list its test as oversize.`);
  }
  const listed = meta?.accepted ? (meta.oversize ?? []) : [];
  for (const l of record.ladder) {
    const named = listed.some((o) => o.test === `ladder:r${l.rung}`);
    const marked = l.oversize === true;
    if (meta?.accepted && meta.oversize && named !== marked)
      out.push(`Ladder rung ${l.rung}: the calibration ${named ? "lists" : "does not list"} its test as oversize, but the record's ladder row ${marked ? "marks" : "does not mark"} it.`);
    if ((named || marked) && l.pass) out.push(`Ladder rung ${l.rung} is oversize in the calibration, so it cannot pass, but the record marks it as passing.`);
    if ((named || marked) && now.verdict.operativeRungs.includes(l.rung)) out.push(`Ladder rung ${l.rung} is oversize in the calibration, so it cannot be used, but this month's output lists it among the signals in use.`);
  }
  return out;
}

let consistencyLogged = false;
/** regimeConsistency(), logged once per server process. */
export function regimeConsistencyLogged(): string[] {
  const out = regimeConsistency();
  if (out.length && !consistencyLogged) {
    consistencyLogged = true;
    console.warn(`[regime view] ${out.length} cross-file disagreement(s): ${out.join(" | ")}`);
  }
  return out;
}

/** The modal named regime of a membership row (the largest stored probability). */
export function modalOf(names: Record<string, number[]>, i: number): { id: string; p: number } {
  let best = { id: "", p: -1 };
  for (const [id, arr] of Object.entries(names)) if (arr[i] > best.p) best = { id, p: arr[i] };
  return best;
}

/**
 * The variant log grouped by version, in the order each version first
 * appears (oldest first), each with its entries as stored. Shaping only, for
 * the version history on the Method & record page.
 */
export function variantVersions(record: RegimeRecord | null): { version: string; entries: RegimeRecord["variantLog"] }[] {
  const out: { version: string; entries: RegimeRecord["variantLog"] }[] = [];
  for (const e of record?.variantLog ?? []) {
    const seen = out.find((v) => v.version === e.version);
    if (seen) seen.entries.push(e);
    else out.push({ version: e.version, entries: [e] });
  }
  return out;
}

/** One target's rows in the live log (spec 5.7), oldest first. */
export function liveRowsFor(
  log: RegimeLog | null,
  id: TargetId,
): { decisionMonth: string; loggedAt: string; s: number; call: { dir: 1 | -1; grade: RegimeLog["entries"][number]["calls"][number]["grade"]; tiltPp12: number } | null; watch: boolean }[] {
  return (log?.entries ?? []).map((e) => {
    const call = e.calls.find((c) => c.target === id) ?? null;
    return {
      decisionMonth: e.decisionMonth,
      loggedAt: e.loggedAt,
      s: e.s[id],
      call: call ? { dir: call.dir, grade: call.grade, tiltPp12: call.tiltPp12 } : null,
      watch: e.watch.includes(id),
    };
  });
}

/**
 * True when the inflation-momentum axis (i_mom) is calibrated well enough for
 * its probability to be printed as a number: its slope in the record lies in
 * the configured band (audit STATS-07). The names' display mode reads only
 * g_lvl, g_mom and i_lvl, so the inflation direction needs its own check. A
 * missing record or axis counts as outside.
 */
export function inflationDirNumeric(record: RegimeRecord | null): boolean {
  const band = (config as unknown as { regimes: { measurement: { calibration: { slopeBand: [number, number] } } } }).regimes.measurement.calibration.slopeBand;
  const row = record?.calibration.find((c) => c.axis === "i_mom");
  return row != null && row.slope >= band[0] && row.slope <= band[1];
}
