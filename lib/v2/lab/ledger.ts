// The trials ledger of the Signals v2 lab (research/v2/PROTOCOL.md section 4):
// research/v2/trials.jsonl, one JSON object per line, append-only. Every
// evaluated candidate appends one line, failures and abandoned ideas included,
// and the ledger is never edited.
//
// - A line is written by appendTrial only, through a file opened in append
//   mode; nothing here rewrites the file.
// - specHash = SHA-256 of the canonical JSON of the spec (keys sorted at every
//   level, no whitespace), so the same trial hashes the same however its spec
//   object was built.
// - prev = SHA-256 of the previous line's exact text (64 zeros on the first
//   line): a hash chain, so an edit, deletion or reorder of any line but the
//   last breaks every later line and readTrials refuses the file. The last line
//   is protected by checkAppendOnly against the committed copy.
// - Metrics have a fixed key order. One key is optional and additive
//   (amendment A5): bhNetSharpe, the net Sharpe of the buy-and-hold book that
//   matches a directional trial, present on directional result lines only; a
//   line without it reads back unchanged.
// - A result line (metrics set) is refused when the ledger already holds a
//   result with the same specHash and quarantineDigest, unless its note starts
//   "rerun:" and gives a reason.
// - The protocol says every trial after the initial grid is added to the
//   ledger before it is run. A line with metrics null declares a trial. A
//   result whose gridFile is null needs an earlier declaration of its spec; a
//   result naming a gridFile must match a trial that grid declares.
// - Exploration results never score a month before the time holdout
//   (lib/v2/quarantine.ts TIME_HOLDOUT_BEFORE).
// - Family H's trials (amendments A33 (f) and A34 (c)), the short list held as
//   one book, span several panels: their specs carry one more key, sleeves,
//   which no other family's may. A spec without it hashes as before.
//
// Single writer: one process appends at a time. Server and scripts only.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { TIME_HOLDOUT_BEFORE } from "../quarantine.ts";
import type { EventKind, Month, PanelId } from "../types.ts";
import { PROTOCOL_COST_BP } from "./portfolio.ts";

export const LEDGER_FILE = path.join(process.cwd(), "research", "v2", "trials.jsonl");
/** prev of the first line. */
export const GENESIS = "0".repeat(64);
/** A rerun of a spec already in the ledger: the note starts with this and gives a reason. */
export const RERUN_PREFIX = "rerun:";
/** Shortest reason a rerun note may give. */
export const RERUN_MIN_REASON = 8;

const PANELS: readonly PanelId[] = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12", "P13"];
const EVENTS: readonly EventKind[] = ["directional", "relative"];
const HEX64 = /^[0-9a-f]{64}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** The family of the combined book (amendment A33 (f)): its specs, and only its, name their sleeves. */
export const COMBINED_FAMILY = "H";
/** Family H's two trials (amendment A34 (c)): the book, and the variant whose member weights are capped at CAP_MULTIPLE times their sleeve's mean absolute weight. */
export const COMBINED_SIGNALS = ["combined_book", "combined_book_capped"] as const;
export const CAP_MULTIPLE = 3;

/** One sleeve of family H's book (amendment A33 (f)): its panel, the spec hashes of the short-list entries it holds and the panel's cost in basis points. */
export type Sleeve = { panel: PanelId; entries: string[]; costBp: number };

export type TrialSpec = {
  /** Protocol family: "A" | "B" | "C" | "D". */
  family: string;
  panel: PanelId;
  /** Signal id (lib/v2/lab/signals.ts). */
  signal: string;
  event: EventKind;
  /** Horizon in months. */
  h: number;
  /** Probability map: "linear" (protocol section 1) or another declared map such as "logistic". */
  map: string;
  /** One-way cost in basis points per unit of turnover. */
  costsBp: number;
  /** Anything else that defines the trial (windows, parameters); null when nothing. */
  extra: { [k: string]: Json } | null;
  /** Family H only (amendments A33 (f), A34 (c)): the book's sleeves in panel order; absent in every other spec. */
  sleeves?: Sleeve[];
};

export type TrialMetrics = {
  bss: number | null;
  logSkill: number | null;
  ic: number | null;
  brier: number | null;
  climBrier: number | null;
  rel: number | null;
  res: number | null;
  unc: number | null;
  nForecasts: number;
  /** First and last forecast month scored; null when none. */
  months: [Month, Month] | null;
  grossSharpe: number | null;
  netSharpe: number | null;
  turnover: number | null;
  dsr: number | null;
  nwT: number | null;
  /** Directional trials only (amendment A5): net Sharpe of the matching buy-and-hold book (portfolio.ts buyAndHoldInput); absent on relative trials. */
  bhNetSharpe?: number | null;
};

export type RealityCheckRecord = {
  /** Reality-check p on the family's maximum BSS. */
  p: number | null;
  /** The same on the family's maximum net Sharpe. */
  pNetSharpe?: number | null;
  draws: number;
  familyTrials: number;
};

export type Trial = {
  spec: TrialSpec;
  specHash: string;
  /** ISO time of the run (or of the declaration). */
  runAt: string;
  quarantineDigest: string;
  /** Repo-relative grid file that declared the trial (research/v2/grid-1.json), or null for a later trial. */
  gridFile: string | null;
  /** null: a declaration, made before the trial is run. */
  metrics: TrialMetrics | null;
  realityCheck: RealityCheckRecord | null;
  note: string;
  /** SHA-256 of the previous line's text; GENESIS on the first line. */
  prev: string;
};

/** What a caller passes to appendTrial; metric values may be NaN (stored as null). */
export type TrialInput = {
  spec: TrialSpec;
  quarantineDigest: string;
  gridFile?: string | null;
  metrics: (Omit<TrialMetrics, "months"> & { months: [Month, Month] | null }) | null;
  realityCheck?: RealityCheckRecord | null;
  note?: string;
  runAt?: string;
};

export type LedgerOptions = { file?: string; now?: () => Date; root?: string };

// ---------------------------------------------------------------- hashing

/** Canonical JSON: object keys sorted at every level, no whitespace; refuses undefined, functions and non-finite numbers. */
export function canonicalJson(x: unknown): string {
  if (x === null) return "null";
  if (typeof x === "number") {
    if (!Number.isFinite(x)) throw new Error(`canonicalJson: non-finite number ${x}`);
    return JSON.stringify(x);
  }
  if (typeof x === "string" || typeof x === "boolean") return JSON.stringify(x);
  if (Array.isArray(x)) return `[${x.map(canonicalJson).join(",")}]`;
  if (typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype) {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  throw new Error(`canonicalJson: cannot encode ${typeof x}`);
}

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** SHA-256 of the spec's canonical JSON (after validation). */
export function specHash(spec: TrialSpec): string {
  return sha256(canonicalJson(validateSpec(spec)));
}

// ---------------------------------------------------------------- validation

function fail(msg: string): never {
  throw new Error(`ledger: ${msg}`);
}

/** The sleeves of a family H spec, checked (amendment A34 (c)): distinct panels in panel order, each with at least one entry's spec hash, no entry twice, and the panel's protocol cost. */
function validateSleeves(sleeves: unknown): Sleeve[] {
  if (!Array.isArray(sleeves) || !sleeves.length) fail("sleeves must be a list of at least one sleeve");
  const seen = new Set<string>();
  let last = -1;
  return sleeves.map((s: unknown, i): Sleeve => {
    const at = `sleeve ${i + 1}`;
    if (!s || typeof s !== "object" || Array.isArray(s)) fail(`${at}: not an object`);
    const keys = Object.keys(s).sort().join(",");
    if (keys !== "costBp,entries,panel") fail(`${at}: keys must be panel, entries, costBp (got ${keys})`);
    const { panel, entries, costBp } = s as Sleeve;
    const k = PANELS.indexOf(panel);
    if (k < 0) fail(`${at}: bad panel ${JSON.stringify(panel)}`);
    if (k <= last) fail(`${at}: ${panel} is repeated or out of panel order`);
    last = k;
    if (!Array.isArray(entries) || !entries.length) fail(`${at}: no entries`);
    for (const e of entries) {
      if (typeof e !== "string" || !HEX64.test(e)) fail(`${at}: an entry must be a spec hash (got ${JSON.stringify(e)})`);
      if (seen.has(e)) fail(`${at}: entry ${e.slice(0, 12)} is repeated`);
      seen.add(e);
    }
    if (costBp !== PROTOCOL_COST_BP[panel]) fail(`${at}: ${panel}'s cost is ${PROTOCOL_COST_BP[panel]} bp (got ${costBp})`);
    return { panel, entries: [...entries], costBp };
  });
}

/** Family H's fixed fields (amendment A34 (c)): a placeholder panel, no probability map, no cost of its own (the sleeves carry theirs), and the cap on the capped variant only. */
function checkCombined(spec: TrialSpec): void {
  if (!(COMBINED_SIGNALS as readonly string[]).includes(spec.signal)) fail(`family ${COMBINED_FAMILY}'s signal must be ${COMBINED_SIGNALS.join(" or ")} (got ${JSON.stringify(spec.signal)})`);
  const want = { panel: "P9", event: "relative", h: 3, map: "none", costsBp: 0, extra: spec.signal === COMBINED_SIGNALS[1] ? { capMultiple: CAP_MULTIPLE } : null };
  const got = { panel: spec.panel, event: spec.event, h: spec.h, map: spec.map, costsBp: spec.costsBp, extra: spec.extra };
  if (canonicalJson(got) !== canonicalJson(want)) fail(`family ${COMBINED_FAMILY}'s ${spec.signal} spec must have ${canonicalJson(want)} (amendment A34 (c); got ${canonicalJson(got)})`);
}

/** Throws unless the spec is well formed; returns it with exactly the spec's keys (and, for family H only, sleeves). */
export function validateSpec(spec: TrialSpec): TrialSpec {
  if (!spec || typeof spec !== "object") fail("spec missing");
  const combined = spec.family === COMBINED_FAMILY;
  const keys = Object.keys(spec).sort().join(",");
  if (keys !== `costsBp,event,extra,family,h,map,panel,signal${combined ? ",sleeves" : ""}`) fail(`spec keys must be family, panel, signal, event, h, map, costsBp, extra${combined ? `, and for family ${COMBINED_FAMILY} sleeves (amendment A33 (f))` : ""} (got ${keys})`);
  if (typeof spec.family !== "string" || !/^[A-Z]$/.test(spec.family)) fail(`bad family ${JSON.stringify(spec.family)}`);
  if (!PANELS.includes(spec.panel)) fail(`bad panel ${JSON.stringify(spec.panel)}`);
  if (typeof spec.signal !== "string" || !/^[a-z][a-z0-9_]*$/.test(spec.signal)) fail(`bad signal ${JSON.stringify(spec.signal)}`);
  if (!EVENTS.includes(spec.event)) fail(`bad event ${JSON.stringify(spec.event)}`);
  if (!Number.isInteger(spec.h) || spec.h < 1) fail(`bad horizon ${spec.h}`);
  if (typeof spec.map !== "string" || !/^[a-z][a-z0-9_-]*$/.test(spec.map)) fail(`bad map ${JSON.stringify(spec.map)}`);
  if (typeof spec.costsBp !== "number" || !Number.isFinite(spec.costsBp) || spec.costsBp < 0) fail(`bad costsBp ${spec.costsBp}`);
  if (spec.extra !== null && (typeof spec.extra !== "object" || Array.isArray(spec.extra))) fail("extra must be an object or null");
  canonicalJson(spec.extra);
  if (combined) checkCombined(spec);
  return { family: spec.family, panel: spec.panel, signal: spec.signal, event: spec.event, h: spec.h, map: spec.map, costsBp: spec.costsBp, extra: spec.extra, ...(combined ? { sleeves: validateSleeves(spec.sleeves) } : {}) };
}

/** A family H spec's quarantine digest (amendments A33 (f), A34 (c)): the SHA-256 of its sleeves' panels' digests, in the sleeves' (panel) order, joined by newlines. */
export function combinedDigest(sleeves: readonly Pick<Sleeve, "panel">[], digests: Partial<Record<PanelId, string>>): string {
  if (!sleeves.length) fail("combinedDigest: no sleeve");
  return sha256(
    sleeves
      .map(({ panel }) => {
        const d = digests[panel];
        if (typeof d !== "string" || !HEX64.test(d)) fail(`combinedDigest: ${panel} has no quarantine digest`);
        return d;
      })
      .join("\n"),
  );
}

/** The metrics in the order a line stores them; the rest are numbers or null. */
const METRIC_KEYS = ["bss", "logSkill", "ic", "brier", "climBrier", "rel", "res", "unc", "nForecasts", "months", "grossSharpe", "netSharpe", "turnover", "dsr", "nwT"] as const;
/** Optional metrics, stored after METRIC_KEYS in this order when given (a number or null), omitted when absent. */
const OPTIONAL_METRIC_KEYS = ["bhNetSharpe"] as const;

function normaliseMetrics(m: TrialInput["metrics"] | TrialMetrics): TrialMetrics | null {
  if (m === null) return null;
  if (!m || typeof m !== "object" || Array.isArray(m)) fail("metrics must be an object or null");
  const extraKeys = Object.keys(m).filter((k) => !(METRIC_KEYS as readonly string[]).includes(k) && !(OPTIONAL_METRIC_KEYS as readonly string[]).includes(k));
  if (extraKeys.length) fail(`unknown metrics ${extraKeys.join(", ")}`);
  const out: Record<string, unknown> = {};
  for (const k of METRIC_KEYS) {
    const v = (m as Record<string, unknown>)[k];
    if (k === "nForecasts") {
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0) fail(`metrics.nForecasts must be a count (got ${v})`);
      out[k] = v;
    } else if (k === "months") {
      if (v === null || v === undefined) out[k] = null;
      else {
        const ms = v as unknown[];
        if (!Array.isArray(ms) || ms.length !== 2 || typeof ms[0] !== "string" || typeof ms[1] !== "string" || !MONTH.test(ms[0]) || !MONTH.test(ms[1]) || ms[0] > ms[1]) {
          fail(`metrics.months must be [first, last] months (got ${JSON.stringify(v)})`);
        }
        if (ms[0] < TIME_HOLDOUT_BEFORE) fail(`metrics.months starts ${ms[0]}, inside the time holdout (before ${TIME_HOLDOUT_BEFORE}): exploration never scores it`);
        out[k] = [ms[0], ms[1]];
      }
    } else if (v === null || v === undefined) out[k] = null;
    else if (typeof v === "number") out[k] = Number.isFinite(v) ? v : null;
    else fail(`metrics.${k} must be a number or null`);
  }
  for (const k of OPTIONAL_METRIC_KEYS) {
    const v = (m as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (v === null) out[k] = null;
    else if (typeof v === "number") out[k] = Number.isFinite(v) ? v : null;
    else fail(`metrics.${k} must be a number or null`);
  }
  if ((out.nForecasts as number) > 0 && !out.months) fail("metrics with forecasts need their months");
  return out as TrialMetrics;
}

function normaliseReality(r: RealityCheckRecord | null | undefined): RealityCheckRecord | null {
  if (r === null || r === undefined) return null;
  if (typeof r !== "object" || Array.isArray(r)) fail("realityCheck must be an object or null");
  const unknown = Object.keys(r).filter((k) => !["p", "pNetSharpe", "draws", "familyTrials"].includes(k));
  if (unknown.length) fail(`unknown realityCheck fields ${unknown.join(", ")}`);
  const p = r.p === null || (typeof r.p === "number" && Number.isNaN(r.p)) ? null : r.p;
  if (p !== null && !(typeof p === "number" && p > 0 && p <= 1)) fail(`realityCheck.p must be in (0, 1] (got ${r.p})`);
  const out: RealityCheckRecord = { p, draws: r.draws, familyTrials: r.familyTrials };
  if (r.pNetSharpe !== undefined) {
    const q = r.pNetSharpe === null || Number.isNaN(r.pNetSharpe) ? null : r.pNetSharpe;
    if (q !== null && !(q > 0 && q <= 1)) fail(`realityCheck.pNetSharpe must be in (0, 1] (got ${r.pNetSharpe})`);
    out.pNetSharpe = q;
  }
  if (!Number.isInteger(r.draws) || r.draws < 0) fail(`realityCheck.draws must be a count (got ${r.draws})`);
  if (!Number.isInteger(r.familyTrials) || r.familyTrials < 1) fail(`realityCheck.familyTrials must be at least 1 (got ${r.familyTrials})`);
  return out;
}

/** True for a note that marks a rerun with a reason: "rerun: <reason of at least RERUN_MIN_REASON characters>". */
export function isRerunNote(note: string): boolean {
  return note.startsWith(RERUN_PREFIX) && note.slice(RERUN_PREFIX.length).trim().length >= RERUN_MIN_REASON;
}

// ---------------------------------------------------------------- reading

/** The line as appendTrial writes it (fixed key order). */
function lineOf(t: Trial): string {
  return JSON.stringify({
    spec: t.spec,
    specHash: t.specHash,
    runAt: t.runAt,
    quarantineDigest: t.quarantineDigest,
    gridFile: t.gridFile,
    metrics: t.metrics,
    realityCheck: t.realityCheck,
    note: t.note,
    prev: t.prev,
  });
}

/**
 * Parse ledger text: every line a trial in the exact form appendTrial writes,
 * each specHash matching its spec, the prev chain intact, the text ending with
 * a newline. Throws, naming the line, on anything else.
 */
export function parseLedger(text: string): Trial[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) fail("the last line is incomplete (no final newline)");
  const lines = text.slice(0, -1).split("\n");
  const out: Trial[] = [];
  let prev = GENESIS;
  lines.forEach((line, i) => {
    const at = `line ${i + 1}`;
    let o: Trial;
    try {
      o = JSON.parse(line) as Trial;
    } catch {
      fail(`${at}: not JSON`);
    }
    if (!o || typeof o !== "object") fail(`${at}: not an object`);
    let t: Trial;
    try {
      t = {
        spec: validateSpec(o.spec),
        specHash: o.specHash,
        runAt: o.runAt,
        quarantineDigest: o.quarantineDigest,
        gridFile: o.gridFile,
        metrics: normaliseMetrics(o.metrics),
        realityCheck: normaliseReality(o.realityCheck),
        note: o.note,
        prev: o.prev,
      };
    } catch (e) {
      fail(`${at}: ${(e as Error).message}`);
    }
    if (t.specHash !== sha256(canonicalJson(t.spec))) fail(`${at}: specHash does not match its spec (edited?)`);
    if (typeof t.runAt !== "string" || Number.isNaN(Date.parse(t.runAt))) fail(`${at}: bad runAt`);
    if (typeof t.quarantineDigest !== "string" || !HEX64.test(t.quarantineDigest)) fail(`${at}: bad quarantineDigest`);
    if (t.gridFile !== null && typeof t.gridFile !== "string") fail(`${at}: bad gridFile`);
    if (typeof t.note !== "string") fail(`${at}: bad note`);
    if (t.prev !== prev) fail(`${at}: prev does not match line ${i} (the ledger was edited, reordered or truncated)`);
    if (lineOf(t) !== line) fail(`${at}: not in the form appendTrial writes (edited?)`);
    out.push(t);
    prev = sha256(line);
  });
  return out;
}

/** Read and check the ledger ([] when the file does not exist yet). */
export function readTrials(file = LEDGER_FILE): Trial[] {
  return existsSync(file) ? parseLedger(readFileSync(file, "utf8")) : [];
}

/**
 * Throws unless `after` is `before` with whole lines appended: every earlier
 * line byte-for-byte in place, and the result a valid ledger. Use it against
 * the committed copy (git show HEAD:research/v2/trials.jsonl) to protect the
 * last line too.
 */
export function checkAppendOnly(before: string, after: string): void {
  parseLedger(before);
  if (!after.startsWith(before)) {
    const a = before.split("\n");
    const b = after.split("\n");
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    fail(`line ${i + 1} changed or removed (append-only)`);
  }
  parseLedger(after);
}

// ---------------------------------------------------------------- writing

type GridTrial = { family: string; panel: string; signal: string; event: string; h: number; sleeves?: unknown };

function gridDeclares(gridFile: string, spec: TrialSpec, root: string): void {
  if (path.isAbsolute(gridFile) || gridFile.split(/[\\/]/).includes("..")) fail(`gridFile must be repo-relative (got ${gridFile})`);
  const file = path.join(root, gridFile);
  if (!existsSync(file)) fail(`gridFile ${gridFile} not found`);
  const grid = JSON.parse(readFileSync(file, "utf8")) as { trials?: GridTrial[] };
  if (!Array.isArray(grid.trials)) fail(`gridFile ${gridFile} has no trials`);
  const hit = grid.trials.some((g) => g.family === spec.family && g.panel === spec.panel && g.signal === spec.signal && g.event === spec.event && g.h === spec.h && canonicalJson(g.sleeves ?? null) === canonicalJson(spec.sleeves ?? null));
  if (!hit) fail(`${gridFile} does not declare ${spec.family}/${spec.panel}/${spec.signal}/${spec.event}/h${spec.h}`);
}

/**
 * Append one trial (or one declaration, metrics null). Validates it, applies
 * the duplicate and declaration rules above, opens the file in append mode and
 * writes one line, then checks the file grew by exactly that line. Returns the
 * trial as written.
 */
export function appendTrial(input: TrialInput, opts: LedgerOptions = {}): Trial {
  const file = opts.file ?? LEDGER_FILE;
  const root = opts.root ?? process.cwd();
  const spec = validateSpec(input.spec);
  const hash = sha256(canonicalJson(spec));
  if (typeof input.quarantineDigest !== "string" || !HEX64.test(input.quarantineDigest)) fail("quarantineDigest must be a SHA-256 hex digest");
  const gridFile = input.gridFile ?? null;
  const metrics = normaliseMetrics(input.metrics);
  const realityCheck = normaliseReality(input.realityCheck);
  if (realityCheck && !metrics) fail("a declaration has no reality check");
  const note = input.note ?? "";
  if (typeof note !== "string" || note.includes("\n")) fail("note must be one line");
  const runAt = input.runAt ?? (opts.now ?? (() => new Date()))().toISOString();
  if (Number.isNaN(Date.parse(runAt))) fail(`bad runAt ${runAt}`);
  if (gridFile !== null) gridDeclares(gridFile, spec, root);

  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const trials = parseLedger(before);
  const same = trials.filter((t) => t.specHash === hash);
  if (metrics) {
    if (same.some((t) => t.metrics && t.quarantineDigest === input.quarantineDigest) && !isRerunNote(note)) {
      fail(`trial ${hash.slice(0, 12)} (${spec.family}/${spec.panel}/${spec.signal}/${spec.event}/h${spec.h}) is already in the ledger with this quarantine digest; a rerun needs a note "${RERUN_PREFIX} <reason>"`);
    }
    if (gridFile === null && !same.some((t) => t.metrics === null)) {
      fail(`trial ${hash.slice(0, 12)} is in no grid and was not declared: append it with metrics null before running it (protocol section 4)`);
    }
  } else if (same.length) {
    fail(`trial ${hash.slice(0, 12)} is already declared or run`);
  }

  const trial: Trial = {
    spec,
    specHash: hash,
    runAt,
    quarantineDigest: input.quarantineDigest,
    gridFile,
    metrics,
    realityCheck,
    note,
    prev: trials.length ? sha256(before.slice(0, -1).split("\n").pop() as string) : GENESIS,
  };
  const line = lineOf(trial);
  appendFileSync(file, `${line}\n`, { flag: "a" });
  const after = readFileSync(file, "utf8");
  if (after !== `${before}${line}\n`) fail(`${file} changed while appending (single writer only)`);
  checkAppendOnly(before, after);
  return trial;
}

// ---------------------------------------------------------------- queries

/** The spec of a grid trial, with the map (default "linear"), the protocol's cost for the panel (portfolio.ts PROTOCOL_COST_BP) and no extra unless given. */
export function specFromGrid(g: { family: string; panel: PanelId; signal: string; event: EventKind; h: number }, opts?: { map?: string; costsBp?: number; extra?: TrialSpec["extra"] }): TrialSpec {
  return validateSpec({
    family: g.family,
    panel: g.panel,
    signal: g.signal,
    event: g.event,
    h: g.h,
    map: opts?.map ?? "linear",
    costsBp: opts?.costsBp ?? PROTOCOL_COST_BP[g.panel],
    extra: opts?.extra ?? null,
  });
}

/**
 * The family's current results: the latest result line per specHash, in the
 * order each spec first appeared (declarations are not results). Its length is
 * the family's trial count for the deflated Sharpe ratio and the reality check.
 */
export function familyResults(trials: readonly Trial[], family: string): Trial[] {
  const latest = new Map<string, Trial>();
  for (const t of trials) if (t.spec.family === family && t.metrics) latest.set(t.specHash, t);
  return [...latest.values()];
}
