// The exploration runner of the Signals v2 lab (research/v2/PROTOCOL.md Stage 1).
// The lead runs it once through the ledger:
//
//   node --experimental-strip-types scripts/v2/explore.ts [--grid FILE]
//   node --experimental-strip-types scripts/v2/explore.ts --dry-run [--grid FILE] [--stride N] [--scratch DIR]
//
// A run:
//   1. refuses unless research/v2/PROTOCOL.md, the grid file, lib/v2/quarantine.ts
//      and research/v2/holdout.json are committed and unchanged from git HEAD,
//      and the lab's code (CODE_PATHS: lib/v2, lib/regime, scripts/v2,
//      scripts/macro-common.ts and the two modules it imports,
//      scripts/nav-common.ts and lib/data-status.ts) is committed too, so every
//      run is against committed rules and code;
//   2. refuses unless the working research/v2/trials.jsonl is the committed one
//      with whole lines appended, and none of the grid's trials is already in it
//      (unless --resume after this grid's crash, which refuses a grid trial the
//      ledger holds from another grid, or --rerun "<reason>");
//   3. loads every panel from the cache in EXPLORE mode only
//      (lib/v2/panels/index.ts loadExplorePanels: lib/v2/quarantine.ts plus the
//      protocol's exploration windows); it has no way to ask for confirm mode;
//   4. re-scores every earlier ledger trial of the grid's families and refuses,
//      before appending anything, unless each matches its ledger line (the data
//      the family's reality check will use are the data those trials were run
//      on; amendment A20);
//   5. evaluates each grid trial (signal, walk-forward forecast, Brier and log
//      skill, rank IC, tilt book with the panel's cost, PROTOCOL_COST_BP in
//      lib/v2/lab/portfolio.ts) and APPENDS it to research/v2/trials.jsonl
//      before moving to the next. Every trial of the grid runs as declared,
//      at every horizon the grid gives (amendment A9), and every one counts in
//      its family's trial accounting;
//   6. runs the reality check per family over every result the ledger holds for
//      the family, from this grid and earlier ones, and appends one family
//      summary line to research/v2/families.jsonl (a separate append-only,
//      hash-chained file: the ledger's format admits trial lines only;
//      amendment A10); with --resume, a family whose line this grid already
//      appended for the same trials and files is not appended again;
//   7. writes the grid's report (explorationFileFor: research/v2/exploration.json
//      for grid-1.json, exploration-N.json for grid-N.json): derived statistics only (per-trial
//      metrics, reliability tables, reality-check p, deflated Sharpe ratios,
//      trial counts, quarantine digests, each panel's basis text and source
//      keys, the manifest hashes and recorded terms of the bytes used).
//      Everything in it is exploratory. The short list by rule (protocol
//      section 1) takes no family D trial: section 5 has family D "reported,
//      not confirmed". A family B entry is marked provisional (amendment A12).
//
// The protocol's amendments as this runner applies them (research/v2/PROTOCOL.md
// sections 8 and 9):
//   A1  a panel marked `averaged` (P6, P8) has every event and book return start one
//       month after formation (t + 2 .. t + h + 1); its trials carry gap: 1 in
//       spec.extra, so they hash as distinct specs, and the reality check
//       re-scores them with the same gap;
//   A3  reality-check offsets k ∈ [1, L − G − 1], G the family's largest
//       lookback + h + gap (lib/v2/lab/reality-check.ts);
//   A4  directional scores (crossSectional false) are standardised by each
//       member's own expanding mean and sd known at t, from 36 scores on;
//       recorded as spec.extra.zStandardise;
//   A5  every book, directional ones included, is centred on the forecast's
//       climatology; each directional trial also reports the net Sharpe of
//       its matching buy-and-hold book (ledger metric bhNetSharpe and
//       exploration.json); families B and D's reality-check p is labelled
//       "uncalibrated (Stage 2 pending)";
//   A8  each panel's basis text, which lists every short-rate splice with its
//       measured gap (P3, P4) and so depends on the data, is written into
//       exploration.json (quarantine.panels[id].basis) with the run;
//   A10 the ledger's DSR deflates a trial with the family's trials so far (the
//       ledger's earlier results and this one); exploration.json reports the
//       final DSR over the whole family (book.dsr) beside it (dsrAtRun);
//   A11 a run refuses unless the manifest entry of every raw file used is
//       committed and records the licence terms the code states;
//   A12 a family B entry on the short list by rule carries provisional: true
//       and a note quoting A12 (PROVISIONAL_NOTE): family B's reality-check p
//       is uncalibrated until Stage 2, and the entry becomes binding only if
//       the Stage 2 null-size calibration supports its p. Family D is never
//       short-listed.
//   A17 panels P8–P11 load like the others, each with its member holdout (P11
//       keyed by P1's) and a rule digest of its own (quarantine.ruleDigestFor);
//   A18 the value signal reads inputs.value, whose lookback is 67 months;
//   A19 P10 scores pass the eligibility gate (signals.ts), whose 35-month
//       window counts in a P10 trial's reach;
//   A20 each grid writes its own report, and a family's reality check covers
//       every ledger trial of the family (step 4 checks the earlier ones).
//   A33 (g) (section 13) family I holds A17's publication-year variants of the
//       short list's P9 entries (spec.extra.blankBefore "publication-year"):
//       each runs on one blanked copy of P9 per run (each member's months before
//       January of its paper's year blanked; same months, members and
//       quarantine digest, which its ledger line records), so the variants share
//       a reality-check calendar. Family I is reported only, never short-listed,
//       its p labelled "uncalibrated (reported only, A33)", and every report of
//       it "post hoc (A33)". A real run of a grid with a family I trial refuses
//       until (e)'s diagnostics and B's and F's calibrations are committed
//       (A33's order of Stage 2), or once family H's grid (step 5) has run or
//       started; it also refuses unless the grid is research/v2/grid-4.json
//       and exactly the variants of entries 1, 4 and 5 (A33_G_ENTRIES), read
//       from the raw files those entries ran on, and refuses --rerun and any
//       run once its report exists, is committed or is in git history, once
//       families.jsonl holds a family I line from another grid (or from this
//       one, without --resume), and once the run's git-ignored working
//       directory (.cache/v2/grid-4) holds finished.json; a run without
//       --resume refuses once that directory exists, and makes it, with
//       started.json, before it appends anything; --resume needs started.json
//       (each step runs once). A real run holds running.json there while it
//       runs, so a second one (with --resume or without) refuses; a run stopped
//       by a signal leaves it, to be removed by hand. A dry run reports each,
//       touches no mark, prints the blanked copy's shapes and checks the
//       variants' calendars on synthetic panels.
//
// --dry-run validates the grid, the commit state (reported, not enforced), the
// ledger, the explore-mode panels, the holdout record and the manifest, and
// prints shapes only (member counts, months, finite counts of each trial's
// scores). It computes no statistic relating a predictor to an outcome on real
// data. It then runs the whole pipeline once on SYNTHETIC panels with the real
// panels' shapes (same calendars, members and missing months; random returns
// and inputs), writing to a scratch directory, to check the code path end to
// end and estimate the real run's time. The scratch ledger is first seeded by
// running, on the same synthetic panels, every earlier grid whose trials the
// real ledger holds in the grid's families, so the dry run goes through step 4
// and through family checks of the real run's size.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drawMap } from "../../lib/regime/placebo.ts";
import { EXPANDING_MIN, forecast, placeboScorer, zScores, type ForecastSpec } from "../../lib/v2/lab/forecast.ts";
import { appendTrial, checkAppendOnly, COMBINED_FAMILY, familyResults, GENESIS, parseLedger, readTrials, sha256, specFromGrid, specHash, type Trial, type TrialInput, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { evaluateForecast, type ForecastMetrics } from "../../lib/v2/lab/metrics.ts";
import { buyAndHoldInput, deflatedSharpe, prepareBook, tiltBook, tiltBookSharpe, trialSharpeVariance, type BookPrep, type BookStats, type Deflation, type Range } from "../../lib/v2/lab/portfolio.ts";
import { forwardDraws, IDENTITY_DRAW, readableSpan, realityCheck, type RealityCheckResult, type RealityTrial, type TrialScore } from "../../lib/v2/lab/reality-check.ts";
import { comboComponents, computeSignal, ELIGIBLE_INPUT, isCrossSectional, parseSignal, signalLookback } from "../../lib/v2/lab/signals.ts";
import { blankBeforePublicationYear } from "../../lib/v2/panels/anomalies.ts";
import { assertExplorePanel, checkHoldoutRecord, loadExplorePanels, manifestHashes, PANEL_IDS, staleTerms, staleTermsAdvice, type ExplorePanel, type SourceHash } from "../../lib/v2/panels/index.ts";
import { ruleDigest, ruleDigestFor, TIME_HOLDOUT_BEFORE } from "../../lib/v2/quarantine.ts";
import type { EventKind, Month, Panel, PanelId } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { cacheIgnored, GRID4_DIR, GRID4_FINISHED, GRID4_REL, GRID4_RUNNING, GRID4_STARTED, historyProblem, laterStepProblems } from "./a33-order.ts";
import { MANIFEST_FILE, V2_CACHE } from "./fetch-common.ts";

export const DEFAULT_GRID = "research/v2/grid-1.json";
export const LEDGER = path.join(ROOT, "research", "v2", "trials.jsonl");
export const FAMILIES = path.join(ROOT, "research", "v2", "families.jsonl");
export const EXPLORATION = path.join(ROOT, "research", "v2", "exploration.json");

/**
 * The report a grid's run writes: exploration.json for grid-1.json (the first
 * run), exploration-N.json for grid-N.json (amendment A20: a later grid's
 * report never overwrites an earlier one's), exploration-<name>.json otherwise.
 */
export function explorationFileFor(gridRel: string): string {
  const base = path.basename(gridRel, ".json");
  if (base === "grid-1") return EXPLORATION;
  const n = /^grid-(\d+)$/.exec(base);
  return path.join(ROOT, "research", "v2", n ? `exploration-${n[1]}.json` : `exploration-${base}.json`);
}

/** Rules a run must find committed and unchanged (the grid file is added per run). */
export const RULE_FILES = ["research/v2/PROTOCOL.md", "lib/v2/quarantine.ts", "research/v2/holdout.json"];
/** Amendment A25 R4: the pins of P12's and P13's bytes, committed before any run that builds P12 or P13. */
export const A24_PINS_REL = "research/v2/a24-pins.json";

/**
 * The panels a run reads (review FET-3): the grid's, and those of every trial
 * the ledger holds in the grid's families (a family's reality check covers
 * them, amendment A20). Sorted by panel number. A run that needs neither P12
 * nor P13 never reads A24's pins or cache.
 */
export function panelsNeeded(grid: readonly GridTrial[], ledger: readonly Pick<Trial, "metrics" | "spec">[]): PanelId[] {
  const fams = new Set(grid.map((g) => g.family));
  const ids = new Set<PanelId>(grid.map((g) => g.panel));
  for (const t of ledger) if (t.metrics && fams.has(t.spec.family)) ids.add(t.spec.panel as PanelId);
  return [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/**
 * The dry run's seeds (amendment A20): each earlier grid that holds a ledger
 * trial in this grid's families, cut to those families (review FET-3: a seed
 * runs only on the panels the run loads, and a family the grid lacks is never
 * re-scored by it).
 */
export function dryRunSeeds(
  grid: readonly GridTrial[],
  gridRel: string,
  ledger: readonly Pick<Trial, "metrics" | "spec" | "gridFile">[],
  readGrid: (rel: string) => GridTrial[],
): { gridFile: string; trials: GridTrial[] }[] {
  const fams = new Set(grid.map((g) => g.family));
  const files = [...new Set(ledger.filter((t) => t.metrics && fams.has(t.spec.family) && t.gridFile && t.gridFile !== gridRel).map((t) => t.gridFile as string))];
  return files.map((g) => ({ gridFile: g, trials: readGrid(g).filter((t) => fams.has(t.family)) }));
}

/** The panels a dry run reads: panelsNeeded's, and its seeds'. */
export function dryRunPanels(grid: readonly GridTrial[], ledger: readonly Pick<Trial, "metrics" | "spec">[], seeds: readonly { trials: readonly GridTrial[] }[]): PanelId[] {
  const ids = new Set<PanelId>([...panelsNeeded(grid, ledger), ...seeds.flatMap((s) => s.trials.map((t) => t.panel))]);
  return [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/**
 * Code a run must find committed and unchanged: every repository module the
 * lab's scripts load. scripts/macro-common.ts imports scripts/nav-common.ts and
 * lib/data-status.ts at run time, so they are the lab's code too
 * (launch.test.ts follows the scripts' imports and checks that this covers them).
 */
export const CODE_PATHS = ["lib/v2", "lib/regime", "scripts/v2", "scripts/macro-common.ts", "scripts/nav-common.ts", "lib/data-status.ts"];

// ---------------------------------------------------------------------------
// The grid
// ---------------------------------------------------------------------------

export type GridTrial = { family: string; panel: PanelId; signal: string; event: EventKind; h: number; crossSectional?: boolean; blankBefore?: typeof BLANK_PUBLICATION_YEAR };

const GRID_KEYS = ["family", "panel", "signal", "event", "h", "crossSectional", "blankBefore"];

/** spec.extra.blankBefore of A17's publication-year variant (amendment A33 (g)): each P9 member's months before January of its paper's publication year are blanked. */
export const BLANK_PUBLICATION_YEAR = "publication-year";

/** A spec's blanking (A33 (g)): BLANK_PUBLICATION_YEAR for a publication-year variant, null otherwise (forecastSpecOf validates the field). */
export function blankBeforeOf(spec: Pick<TrialSpec, "extra">): typeof BLANK_PUBLICATION_YEAR | null {
  return spec.extra?.blankBefore === BLANK_PUBLICATION_YEAR ? BLANK_PUBLICATION_YEAR : null;
}

/** spec.extra.zStandardise of a directional trial (amendment A4): each member's own expanding mean and sd, from EXPANDING_MIN scores on. */
export const Z_OWN_EXPANDING = `own-expanding-${EXPANDING_MIN}`;

/** The reality-check p label of a family whose null size is not yet calibrated (amendment A5: families B and D, the directional ones). */
export const P_UNCALIBRATED = "uncalibrated (Stage 2 pending)";
/** The label of the other families' p (amendment A3 draws). */
export const P_AS_SPECIFIED = "as specified (A3 draws)";
/** Families whose reality-check p is labelled uncalibrated by name (amendment A5; A28: E and F until their Stage 2 calibration, and G); any family with a directional trial is too. */
export const UNCALIBRATED_FAMILIES: readonly string[] = ["B", "D", "E", "F", "G"];

/** Amendment A24's families (A28): E and F, and G (E's publication-year variant, Stage 2). Their hypotheses were chosen after grids 1 and 2 were seen, so they are post hoc. */
export const A24_FAMILIES: readonly string[] = ["E", "F", "G"];
/** The label every report gives a family of A24's. */
export const POST_HOC_A24_LABEL = "post hoc family (A24)";

/**
 * Amendment A33's families, added after every exploration result had been seen: each report labels
 * them POST_HOC_A33_LABEL, and that is all this list does (A33 labels families H and I). (g)'s rules
 * read PUBLICATION_YEAR_FAMILIES; family H's grid runs in scripts/v2/combined-book.ts, never here.
 */
export const A33_FAMILIES: readonly string[] = ["H", "I"];
/** The label every report gives what A33 adds or governs (A33: "post hoc (A33)"), family I's results included. */
export const POST_HOC_A33_LABEL = "post hoc (A33)";
/** A33 (g)'s family: I, A17's publication-year variants of the short list's P9 entries. Only its trials carry blankBefore; its p label, note, report text and the order, grid, data and run-once checks are (g)'s. */
export const PUBLICATION_YEAR_FAMILIES: readonly string[] = ["I"];
/** Family I's reality-check p label (A33 (g)): reported, uncalibrated because family I holds directional trials, and it decides nothing. */
export const P_REPORTED_ONLY_A33 = "uncalibrated (reported only, A33)";
/** The ledger spec hashes of A33's entries 1, 4 and 5 (the short list's P9 entries), whose publication-year variants are family I's trials (A33 (g)), in grid 4's order. */
export const A33_G_ENTRIES: readonly string[] = [
  "7495a0e05e7cba705e68fb803153e9c777284e42af61619d1a4e1b30e5581565",
  "8383b86cd46dca26d9a1f6d9c7e644905ede832234c84726f47694a168beac9b",
  "87e3580bad64b00ddfa2912e48b5036de39a409b40ec2b0094099dfa66aacfad",
];

/** A ledger spec's publication-year variant (A33 (g): "the entry's spec with each P9 member's months before January of its paper's publication year blanked"): the spec in family I with spec.extra.blankBefore added, every other field as it is. */
export function publicationYearVariant(spec: TrialSpec): TrialSpec {
  return { ...spec, family: PUBLICATION_YEAR_FAMILIES[0], extra: { ...(spec.extra ?? {}), blankBefore: BLANK_PUBLICATION_YEAR } };
}

/** Families the protocol reports but does not confirm (section 5: "D. Secondary, reported, not confirmed"; A28: G, E's publication-year variant; A33 (f): H, the short list as one book; A33 (g): I, A17's publication-year variants on P9): their trials never take a short-list place. */
export const NOT_CONFIRMED_FAMILIES: readonly string[] = ["D", "G", "H", "I"];
/** The selection note of a trial in a family that is not confirmed. */
export const NOT_CONFIRMED_NOTE = "reported, not confirmed (protocol section 5): never short-listed";
/** The selection note of a family I trial (A33 (g)), with A33's label. */
export const A33_NOT_CONFIRMED_NOTE = `${POST_HOC_A33_LABEL}; reported, not confirmed (protocol amendment A33 (g)): never short-listed`;

/** Families whose short-list entries are provisional (amendment A12: family B, whose reality-check p is uncalibrated until Stage 2; A28: E and F, until their Stage 2 calibration). */
export const PROVISIONAL_FAMILIES: readonly string[] = ["B", "E", "F"];
/** The note on a provisional short-list entry, quoting amendment A12 of research/v2/PROTOCOL.md. */
export const PROVISIONAL_NOTE =
  "provisional (protocol amendment A12): \"Family B's reality-check p is uncalibrated until Stage 2 (A5). Its trials may meet the section 1 rule in exploration, but any short-list entry from family B is marked provisional. It becomes binding only if the Stage 2 null-size calibration supports its p.\"";

/** The note on an E or F short-list entry, quoting amendment A28 of research/v2/PROTOCOL.md. */
export const A24_PROVISIONAL_NOTE = `${POST_HOC_A24_LABEL}; provisional (protocol amendment A28): "An E or F entry is provisional, like family B's under A12, and its p is reported as uncalibrated."`;

/** Whether a short-list entry of this family is provisional, and its note (amendments A12, A28). */
export function shortlistStatus(family: string): { provisional: boolean; note: string | null } {
  const provisional = PROVISIONAL_FAMILIES.includes(family);
  return { provisional, note: provisional ? (A24_FAMILIES.includes(family) ? A24_PROVISIONAL_NOTE : PROVISIONAL_NOTE) : null };
}

/** The p label of a family (amendment A5; A33 (g): family I's own label, which says its p decides nothing). */
export function familyPStatus(family: string, events: readonly EventKind[]): string {
  if (PUBLICATION_YEAR_FAMILIES.includes(family)) return P_REPORTED_ONLY_A33;
  return UNCALIBRATED_FAMILIES.includes(family) || events.includes("directional") ? P_UNCALIBRATED : P_AS_SPECIFIED;
}

/**
 * The ledger spec of a grid trial: map "linear", the panel's protocol cost and
 * spec.extra:
 *   crossSectional  whether the score is standardised across members each
 *                   month (default: lib/v2/lab/signals.ts isCrossSectional,
 *                   false for the directional trend and slope signals;
 *                   amendment A10);
 *   zStandardise    Z_OWN_EXPANDING when crossSectional is false (amendment
 *                   A4: each member's own expanding mean and sd); absent
 *                   otherwise;
 *   gap             panelGap(panel): 1 on a panel built from period-average
 *                   prices (Panel.averaged; amendment A1) plus the panel's
 *                   publication gap (amendment A27: P12 2, P13 2); absent when 0;
 *   blankBefore     the grid trial's blankBefore, BLANK_PUBLICATION_YEAR for
 *                   A17's publication-year variant (amendment A33 (g)); absent
 *                   when the grid trial has none, so every other spec hashes
 *                   as before.
 * The panel is needed for the gap; without it (grid validation only) the gap
 * is left out.
 */
export function trialSpec(g: GridTrial, panel?: Pick<Panel, "id" | "averaged" | "publicationGap">): TrialSpec {
  if (panel && panel.id !== g.panel) throw new Error(`explore: trial on ${g.panel} given panel ${panel.id}`);
  const cs = g.crossSectional ?? isCrossSectional(g.signal);
  const extra: Record<string, boolean | number | string> = { crossSectional: cs };
  if (!cs) extra.zStandardise = Z_OWN_EXPANDING;
  const gap = panel ? panelGap(panel) : 0;
  if (gap > 0) extra.gap = gap;
  if (g.blankBefore !== undefined) extra.blankBefore = g.blankBefore;
  return specFromGrid(g, { extra });
}

/** A trial's gap on a panel: A1's 1 for a panel of period averages, plus the panel's publication gap (amendment A27). */
export function panelGap(panel: Pick<Panel, "id" | "averaged" | "publicationGap">): number {
  const pub = panel.publicationGap ?? 0;
  if (!Number.isInteger(pub) || pub < 0) throw new Error(`explore: panel ${panel.id} has a bad publication gap ${JSON.stringify(panel.publicationGap)}`);
  return (panel.averaged ? 1 : 0) + pub;
}

/** The largest gap a spec may carry (amendment A27: 1 for averages plus a publication gap of 2, as on P13). */
export const MAX_GAP = 3;

/** The trials of a grid file, validated: known panels, events and signals, combos with components, integer horizons, no duplicate. */
export function parseGrid(raw: unknown): GridTrial[] {
  const trials = (raw as { trials?: unknown } | null)?.trials;
  if (!Array.isArray(trials) || !trials.length) throw new Error("grid: no trials");
  const seen = new Map<string, number>();
  return trials.map((t, i) => {
    const at = `grid trial ${i + 1}`;
    if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`${at}: not an object`);
    const o = t as Record<string, unknown>;
    const unknown = Object.keys(o).filter((k) => !GRID_KEYS.includes(k));
    // A33 (f), A34 (c): family H's trials are books of several panels' entries, with no signal of their own to score.
    if (o.family === COMBINED_FAMILY) throw new Error(`${at}: family ${COMBINED_FAMILY}'s grid (the combined book) runs in scripts/v2/combined-book.ts, not here`);
    if (unknown.length) throw new Error(`${at}: unknown fields ${unknown.join(", ")}`);
    if (!PANEL_IDS.includes(o.panel as PanelId)) throw new Error(`${at}: bad panel ${JSON.stringify(o.panel)}`);
    if (o.crossSectional !== undefined && typeof o.crossSectional !== "boolean") throw new Error(`${at}: crossSectional must be true or false`);
    // A33 (g): blankBefore names A17's publication-year variant, and family I holds exactly those.
    if (o.blankBefore !== undefined && o.blankBefore !== BLANK_PUBLICATION_YEAR) throw new Error(`${at}: blankBefore must be "${BLANK_PUBLICATION_YEAR}" (amendment A33 (g))`);
    if ((o.blankBefore !== undefined) !== PUBLICATION_YEAR_FAMILIES.includes(o.family as string)) throw new Error(`${at}: family ${PUBLICATION_YEAR_FAMILIES.join(", ")} holds A17's publication-year variants, each with blankBefore "${BLANK_PUBLICATION_YEAR}", and no other family has one (amendment A33 (g))`);
    const g: GridTrial = { family: o.family as string, panel: o.panel as PanelId, signal: o.signal as string, event: o.event as EventKind, h: o.h as number };
    if (o.crossSectional !== undefined) g.crossSectional = o.crossSectional as boolean;
    if (o.blankBefore !== undefined) g.blankBefore = BLANK_PUBLICATION_YEAR;
    try {
      parseSignal(String(g.signal));
      if (g.signal === "combo") comboComponents(g.panel);
      if (g.blankBefore !== undefined) forecastSpecOf(trialSpec(g));
      const hash = specHash(trialSpec(g));
      const dup = seen.get(hash);
      if (dup !== undefined) throw new Error(`duplicates grid trial ${dup}`);
      seen.set(hash, i + 1);
    } catch (e) {
      throw new Error(`${at} (${g.family}/${g.panel}/${g.signal}/${g.event}/h${g.h}): ${(e as Error).message}`);
    }
    return g;
  });
}

/** The forecast settings of a ledger spec (see trialSpec); throws for a spec this runner cannot evaluate. */
export function forecastSpecOf(spec: TrialSpec): ForecastSpec {
  if (spec.map !== "linear") throw new Error(`explore: trial map "${spec.map}" is not implemented here (linear only)`);
  const extra = spec.extra ?? {};
  const unknown = Object.keys(extra).filter((k) => k !== "crossSectional" && k !== "zStandardise" && k !== "gap" && k !== "blankBefore");
  if (unknown.length) throw new Error(`explore: unknown spec.extra fields ${unknown.join(", ")}`);
  // A33 (g): A17's publication-year variant, P9's only for now (A28's G would extend it to P12).
  if (extra.blankBefore !== undefined && extra.blankBefore !== BLANK_PUBLICATION_YEAR) throw new Error(`explore: spec.extra.blankBefore must be "${BLANK_PUBLICATION_YEAR}" (amendment A33 (g)) or absent (got ${JSON.stringify(extra.blankBefore)})`);
  if (extra.blankBefore !== undefined && spec.panel !== "P9") throw new Error(`explore: spec.extra.blankBefore applies only to P9's trials (amendment A33 (g)); ${spec.panel} has no publication years`);
  const cs = extra.crossSectional ?? true;
  if (typeof cs !== "boolean") throw new Error("explore: spec.extra.crossSectional must be a boolean");
  if (!cs && extra.zStandardise !== Z_OWN_EXPANDING) throw new Error(`explore: a score that is not cross-sectional is standardised by its own expanding mean and sd (amendment A4): spec.extra.zStandardise must be "${Z_OWN_EXPANDING}"`);
  if (cs && extra.zStandardise !== undefined) throw new Error("explore: spec.extra.zStandardise applies only to scores that are not cross-sectional");
  const gap = extra.gap ?? 0;
  if (!(typeof gap === "number" && Number.isInteger(gap) && gap >= 0 && gap <= MAX_GAP)) throw new Error(`explore: spec.extra.gap must be 1 to ${MAX_GAP} or absent (got ${JSON.stringify(extra.gap)})`);
  if (extra.gap === 0) throw new Error("explore: spec.extra.gap 0 is written by leaving it out");
  return { event: spec.event, h: spec.h, gap, crossSectional: cs };
}

// ---------------------------------------------------------------------------
// Evaluating one trial
// ---------------------------------------------------------------------------

/** What every trial on a panel shares: its excess arrays (one object, so reality-check calendars are shared), the book's asset volatilities, the signal cache and the scoring window. */
export type PanelState = {
  panel: ExplorePanel;
  excess: Float64Array[];
  prep: BookPrep;
  signals: Map<string, Float64Array[]>;
  /** First scored forecast month (the exploration window's start). */
  from: number;
  /** Book return months the statistics cover. */
  range: Range;
  /** A33 (g): BLANK_PUBLICATION_YEAR on the blanked copy that publication-year variants are evaluated on (publicationYearState); absent otherwise. */
  blankBefore?: typeof BLANK_PUBLICATION_YEAR;
};

/** What the placebo path reads of a panel state: any set of a panel's members (Stage 3 scores held-out ones, scripts/v2/stage3-sets.ts), with the arrays, windows and volatilities it is scored on. */
export type ScoredState = Omit<PanelState, "panel" | "signals"> & { panel: Pick<Panel, "id" | "publicationGap"> };

export function panelState(panel: ExplorePanel): PanelState {
  assertExplorePanel(panel);
  const excess = panel.members.map((m) => m.excess);
  const T = panel.months.length;
  const k = panel.months.findIndex((m) => m >= panel.explorationFrom);
  const from = k < 0 ? T - 1 : k;
  return { panel, excess, prep: prepareBook(excess), signals: new Map(), from, range: [Math.min(from + 1, T - 1), T - 1] };
}

/**
 * The state publication-year variants are evaluated on (amendment A33 (g)):
 * panelState of the panel's blanked copy (lib/v2/panels/anomalies.ts
 * blankBeforePublicationYear: each member's arrays blanked before January of
 * its paper's year; same months, members and quarantine digest), with excess
 * arrays, book volatilities and a signal cache of its own. A run builds one per
 * panel and shares it among its variants, so the reality check gives them one
 * calendar, and never lets them read the unblanked arrays. Throws unless every
 * member has a publication year from 1900 to thisYear.
 */
export function publicationYearState(panel: ExplorePanel, thisYear: number): PanelState {
  return { ...panelState(blankBeforePublicationYear(panel, thisYear)), blankBefore: BLANK_PUBLICATION_YEAR };
}

/** Throws unless a trial is on the state its spec asks for: a publication-year variant on the blanked copy, any other trial on the panel itself (A33 (g)). */
function checkBlanking(st: Pick<ScoredState, "blankBefore">, spec: TrialSpec): void {
  const want = blankBeforeOf(spec);
  if ((st.blankBefore ?? null) !== want) throw new Error(`explore: trial ${spec.family}/${spec.panel}/${spec.signal}/h${spec.h} ${want ? "is a publication-year variant, to be evaluated on publicationYearState's blanked copy" : `is evaluated on the panel itself, not on a copy blanked before "${st.blankBefore}"`} (amendment A33 (g))`);
}

export type TrialEval = {
  spec: TrialSpec;
  specHash: string;
  fspec: ForecastSpec;
  scores: Float64Array[];
  forecast: ForecastMetrics;
  book: BookStats;
  /** Directional trials (amendment A5): the matching buy-and-hold book (portfolio.ts buyAndHoldInput) over the same members, months, gap and costs; null for relative trials. */
  buyAndHold: BookStats | null;
  /** The book again, deflated with a family's trial count and Sharpe variances. */
  deflatedBook: (d: Deflation) => BookStats;
};

/** A trial on its panel: scores, walk-forward forecast, accuracy over the exploration window, tilt book with the spec's cost (and, for a directional trial, the matching buy-and-hold book). */
export function evaluateTrial(st: PanelState, spec: TrialSpec): TrialEval {
  if (spec.panel !== st.panel.id) throw new Error(`explore: trial on ${spec.panel} given panel ${st.panel.id}`);
  const fspec = forecastSpecOf(spec);
  checkBlanking(st, spec);
  const want = panelGap(st.panel);
  if ((fspec.gap ?? 0) !== want) throw new Error(`explore: trial ${spec.family}/${spec.panel}/${spec.signal}/h${spec.h} has gap ${fspec.gap ?? 0}, but panel ${st.panel.id} needs ${want} (${st.panel.averaged ? "1 for period averages, amendment A1" : "none for period averages"}; publication gap ${st.panel.publicationGap ?? 0}, amendment A27)`);
  const scores = computeSignal(st.panel, spec.signal, { cache: st.signals });
  const fc = forecast(scores, st.excess, fspec, st.panel.months);
  const fm = evaluateForecast(fc, { from: st.from });
  // Amendment A5: every book is centred on the forecast's climatology, directional ones included.
  const input = { p: fc.p, centre: fc.clim };
  // Amendment A27: the book's volatility scale lags the trade by the panel's publication gap.
  const opts = { event: spec.event, h: spec.h, gap: fspec.gap ?? 0, scaleLag: st.panel.publicationGap ?? 0, costBp: spec.costsBp, range: st.range, months: st.panel.months };
  const book = tiltBook(st.prep, input, opts).stats;
  const buyAndHold = spec.event === "directional" ? tiltBook(st.prep, buyAndHoldInput(fc.p), opts).stats : null;
  return { spec, specHash: specHash(spec), fspec, scores, forecast: fm, book, buyAndHold, deflatedBook: (d) => tiltBook(st.prep, input, { ...opts, deflate: d }).stats };
}

/** Gross deflated Sharpe ratio of a book with a family's trial count and annualised Sharpe variance (the formula tiltBook applies). */
export function grossDsr(b: BookStats, trials: number, sharpeVariance: number): number {
  return deflatedSharpe({ sharpe: b.sharpe / Math.sqrt(12), n: b.n, skew: b.skew, kurtosis: b.kurtosis, trials, sharpeVariance: sharpeVariance / 12 });
}

/** The ledger's metrics of an evaluated trial (dsr: deflated with the family so far). */
export function ledgerMetrics(ev: Pick<TrialEval, "forecast" | "book" | "buyAndHold">, dsr: number): NonNullable<TrialInput["metrics"]> {
  const f = ev.forecast;
  const b = ev.book;
  return {
    bss: f.bss,
    logSkill: f.logSkill,
    ic: f.rankIc,
    brier: f.brier,
    climBrier: f.climBrier,
    rel: f.murphy.reliability,
    res: f.murphy.resolution,
    unc: f.murphy.uncertainty,
    nForecasts: f.n,
    months: f.firstMonth && f.lastMonth ? [f.firstMonth, f.lastMonth] : null,
    grossSharpe: b.sharpe,
    netSharpe: b.netSharpe,
    turnover: b.meanTurnover,
    dsr,
    nwT: b.nwT,
    ...(ev.buyAndHold ? { bhNetSharpe: ev.buyAndHold.netSharpe } : {}),
  };
}

/** The trial's reach for the reality check's G (amendment A3): months its score reads before t (signals.ts signalLookback) + h + gap. */
export function trialReach(spec: TrialSpec): number {
  return signalLookback(spec.signal, spec.panel) + spec.h + (forecastSpecOf(spec).gap ?? 0);
}

/**
 * The trial as the reality check re-scores it: the scores (and the book's
 * asset volatilities) stay as observed; on each draw the probability map and
 * the book are refitted on the shifted outcomes, with the trial's gap
 * (amendment A1); BSS over the same window, net Sharpe of the book over the
 * same range. Its reach sets the family's draws (amendment A3).
 */
export function realityTrial(st: ScoredState, ev: Pick<TrialEval, "spec" | "specHash" | "fspec" | "scores" | "forecast" | "book">): RealityTrial {
  checkBlanking(st, ev.spec);
  // z is fixed (known at t): standardise once, then refit on the given z every draw (the same walk).
  const z = zScores(ev.scores, ev.fspec);
  const zSpec: ForecastSpec = { ...ev.fspec, zGiven: true };
  const scorer = placeboScorer(z, st.excess, zSpec, { from: st.from });
  const opts = { event: ev.spec.event, h: ev.spec.h, gap: ev.fspec.gap ?? 0, scaleLag: st.panel.publicationGap ?? 0, costBp: ev.spec.costsBp, range: st.range };
  return {
    id: ev.specHash,
    reach: trialReach(ev.spec),
    outcomes: st.excess,
    observed: { bss: ev.forecast.bss, netSharpe: ev.book.netSharpe },
    rescore(outcomes): TrialScore {
      const bss = scorer.score(outcomes).bss;
      const fc = forecast(z, outcomes, zSpec);
      const r = tiltBookSharpe(st.prep, { p: fc.p, centre: fc.clim, outcomes }, opts);
      return { bss, netSharpe: r.netSharpe };
    },
  };
}

export const sameNumber = (a: number, b: number, tol = 1e-10) => (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a));

/** Throws unless re-scoring the unshifted outcomes reproduces the observed score (the placebo path and the reported path agree). */
export function checkIdentity(tr: RealityTrial): void {
  const copy = tr.outcomes.map((v) => Float64Array.from(v));
  const [w0, w1] = tr.window ?? readableSpan(tr.outcomes);
  const s = tr.rescore(copy, IDENTITY_DRAW, { map: drawMap(IDENTITY_DRAW, w0, w1), w0, w1 });
  const o = tr.observed!;
  if (!sameNumber(s.bss, o.bss) || !sameNumber(s.netSharpe, o.netSharpe)) {
    throw new Error(`explore: trial ${tr.id.slice(0, 12)}: the placebo path does not reproduce the observed score (bss ${s.bss} vs ${o.bss}, net Sharpe ${s.netSharpe} vs ${o.netSharpe})`);
  }
}

// ---------------------------------------------------------------------------
// The family summary file (append-only, hash-chained)
// ---------------------------------------------------------------------------

export type FamilyLine = {
  family: string;
  runAt: string;
  gridFile: string;
  /** Spec hashes of the family's trials the reality check re-scored, in ledger order. */
  trials: string[];
  quarantineDigests: Record<string, string>;
  realityCheck: {
    p: number | null;
    pNetSharpe: number | null;
    /** P_UNCALIBRATED for families B and D (amendment A5), P_AS_SPECIFIED otherwise. */
    pStatus: string;
    draws: number;
    finiteDraws: { bss: number; netSharpe: number };
    stride: number;
    /** The family's G: offsets 1 .. L − G − 1 on each calendar (amendment A3). */
    G: number;
    calendars: { panel: string; window: [Month, Month]; L: number; draws: number }[];
  };
  observedBest: { bss: number | null; bssTrial: string | null; netSharpe: number | null; netSharpeTrial: string | null };
  deflation: { trials: number; sharpeVariance: number | null; netSharpeVariance: number | null };
  /** Manifest hashes of the raw files the run read. */
  manifest: { key: string; sha256: string }[];
  prev: string;
};

/** Parse families.jsonl: JSON lines, the prev chain intact (SHA-256 of the previous line; GENESIS first). */
export function parseFamilyLines(text: string): FamilyLine[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) throw new Error("families: the last line is incomplete");
  let prev = GENESIS;
  return text
    .slice(0, -1)
    .split("\n")
    .map((line, i) => {
      const o = JSON.parse(line) as FamilyLine;
      if (o.prev !== prev) throw new Error(`families: line ${i + 1}: prev does not match (edited, reordered or truncated)`);
      if (typeof o.family !== "string" || !Array.isArray(o.trials)) throw new Error(`families: line ${i + 1}: not a family line`);
      prev = sha256(line);
      return o;
    });
}

/** Append one family line (prev filled in); the file only grows. */
/**
 * The last line of `file` for the family of `line`, if it was appended by the
 * same grid for the same trials (in order), the same reality-check settings
 * and the same raw file versions; null otherwise.
 */
export function sameFamilyLine(file: string, line: Omit<FamilyLine, "prev">): FamilyLine | null {
  if (!existsSync(file)) return null;
  const last = parseFamilyLines(readFileSync(file, "utf8")).filter((l) => l.family === line.family).pop();
  if (!last || last.gridFile !== line.gridFile) return null;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const rc = (r: FamilyLine["realityCheck"]) => ({ draws: r.draws, stride: r.stride, G: r.G, calendars: r.calendars });
  return same(last.trials, line.trials) && same(last.quarantineDigests, line.quarantineDigests) && same(last.manifest, line.manifest) && same(rc(last.realityCheck), rc(line.realityCheck)) ? last : null;
}

export function appendFamilyLine(file: string, line: Omit<FamilyLine, "prev">): FamilyLine {
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = parseFamilyLines(before);
  const prev = lines.length ? sha256(before.slice(0, -1).split("\n").pop() as string) : GENESIS;
  const full: FamilyLine = { ...line, prev };
  const text = JSON.stringify(full);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${text}\n`, { flag: "a" });
  const after = readFileSync(file, "utf8");
  if (after !== `${before}${text}\n`) throw new Error(`${file} changed while appending (single writer only)`);
  return full;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export type ExploreOptions = {
  /** Explore-mode panels by id (lib/v2/panels/index.ts loadExplorePanels). */
  panels: Partial<Record<PanelId, ExplorePanel>>;
  grid: GridTrial[];
  /** Repo-relative grid file (recorded in the ledger, which checks it declares each trial). */
  gridFile: string;
  /** Root the grid file is relative to. */
  root: string;
  ledgerFile: string;
  familiesFile: string;
  outFile: string;
  /** Keep every stride-th placebo draw (1, every draw, for the real run). */
  stride?: number;
  /** After a crash: grid trials already in the ledger (same spec and quarantine digest, same BSS) are not appended again. */
  resume?: boolean;
  /** Append grid trials already in the ledger again, with the note "rerun: <reason>". */
  rerunReason?: string;
  /** Recorded in exploration.json. */
  meta?: { git?: { head: string | null; clean: boolean }; gridSha256?: string; protocolSha256?: string; manifest?: SourceHash[]; label?: string };
  now?: () => Date;
  log?: (line: string) => void;
  /** Called after each trial is appended (index in the grid). */
  onAppended?: (index: number, trial: Trial) => void;
};

export type ExploreResult = {
  appended: number;
  skipped: number;
  families: { family: string; result: RealityCheckResult; line: FamilyLine; seconds: number }[];
  evalSeconds: number;
  report: ExplorationReport;
};

export type TrialReport = {
  specHash: string;
  /** The grid file whose run appended the trial's latest ledger line (amendment A20: a family's trials can come from several grids). */
  gridFile: string | null;
  family: string;
  panel: PanelId;
  signal: string;
  event: EventKind;
  h: number;
  crossSectional: boolean;
  /** spec.extra.zStandardise (amendment A4), null for cross-sectional scores. */
  zStandardise: string | null;
  /** Months between formation and the first outcome month (amendment A1: 1 on P6). */
  gap: number;
  costsBp: number;
  forecast: Omit<ForecastMetrics, "window" | "first" | "last" | "event" | "h">;
  /** The tilt book, deflated over the whole family (book.dsr, book.netDsr: the final DSR, amendment A10). */
  book: BookStats;
  /** Directional trials (amendment A5): the matching buy-and-hold book's gross and net Sharpe, to read the trial's net Sharpe against; null for relative trials. */
  buyAndHold: { sharpe: number; netSharpe: number; n: number } | null;
  /** DSR as recorded in the ledger line (deflated with the family's trials so far at the time, amendment A10). */
  dsrAtRun: number | null;
  /** A33 (g): BLANK_PUBLICATION_YEAR on a publication-year variant, which was scored on P9 with each member's months before January of its paper's year blanked; absent on every other trial. */
  blankBefore?: typeof BLANK_PUBLICATION_YEAR;
  /** POST_HOC_A33_LABEL on a family I trial (A33); absent on the others. */
  label?: string;
  /**
   * meetsRule: the three conditions of protocol section 1 (BSS > 0, net Sharpe
   * > 0, family reality-check p ≤ 0.10, or ≤ 0.05 for E and F under
   * amendment A28); confirmable: false for a family the
   * protocol does not confirm (section 5: D); eligible: both, so the trial
   * can take a short-list place; note: why a trial that meets the rule cannot.
   */
  selection: { bssPositive: boolean; netSharpePositive: boolean; familyP: number | null; familyPStatus: string; meetsRule: boolean; confirmable: boolean; eligible: boolean; note: string | null };
};

export type ExplorationReport = {
  about: string;
  status: "exploratory";
  label: string;
  runAt: string;
  gridFile: string;
  gridSha256: string | null;
  protocolSha256: string | null;
  git: { head: string | null; clean: boolean } | null;
  /** Per panel: the quarantine digest and membership, and the panel's basis text and source keys as built for this run (the P3 and P4 basis lists every short-rate splice with its measured gap, amendment A8). */
  quarantine: {
    /** The Stage 0 rule digest (P1–P7's); each panel's own rule digest, from which its digest is built, is quarantine.panels[id].ruleDigest (amendment A17). */
    ruleDigest: string;
    timeHoldoutBefore: Month;
    panels: Record<string, { digest: string; ruleDigest: string; mode: "explore"; members: string[]; heldOut: string[]; explorationFrom: Month; calendar: [Month, Month]; basis: string; sources: string[] }>;
  };
  manifest: SourceHash[];
  trialCounts: { total: number; byFamily: Record<string, number> };
  /** label: POST_HOC_A24_LABEL for families E, F and G (amendment A28), POST_HOC_A33_LABEL for family I (A33); absent for the others. */
  families: Record<string, { trials: number; realityCheck: FamilyLine["realityCheck"]; observedBest: FamilyLine["observedBest"]; deflation: FamilyLine["deflation"]; label?: string }>;
  trials: TrialReport[];
  /**
   * The short list by rule (protocol section 1). provisional: true for a
   * family B entry, with a note quoting amendment A12 (binding only if the
   * Stage 2 null-size calibration supports its p); false, note null, otherwise.
   * Family D never appears (section 5).
   */
  shortlistByRule: { specHash: string; gridFile: string | null; family: string; panel: PanelId; signal: string; event: EventKind; h: number; bss: number; dsr: number; familyPStatus: string; provisional: boolean; note: string | null }[];
};

export const finiteOrNull = (x: number) => (Number.isFinite(x) ? x : null);
/** Protocol section 1: the family p bar, and the size of the confirmatory list. */
export const SELECTION_P = 0.1;
export const MAX_PER_FAMILY = 2;
export const MAX_SHORTLIST = 8;

/** Amendment A28, in place of section 1's rule for E and F: family p bar 0.05 and at most one short-list entry each. */
export const FAMILY_SELECTION_P: Readonly<Record<string, number>> = { E: 0.05, F: 0.05 };
export const FAMILY_MAX: Readonly<Record<string, number>> = { E: 1, F: 1 };

/** The exploration report's note on A24's families (amendments A24 to A29). */
export const A24_ABOUT = ` Families E and F are a ${POST_HOC_A24_LABEL}: their hypotheses were chosen after the results of grids 1 and 2 were seen; amendment A24 was drafted before A21's step-down result was committed and revised after it, and every revision is listed in A24. Under amendment A28 each is tested at a family p of 0.05 in place of section 1's 0.10 and places at most one entry, the eligible trial with the higher BSS (ties by DSR); its p is uncalibrated and its entry provisional until A28's Stage 2 calibration. Under amendment A27 a trial's gap includes its panel's publication gap: P12's trials have gap 2 (AQR publishes a month about two months after it ends) and P13's gap 3 (1 for monthly averages, plus 2 because most members' averages for month t are on FRED by the end of t + 2; the lag is irregular, P13's values are pseudo-real-time throughout, and in the live log a member whose month is later has no forecast that month, A16). The book's volatility scale lags by the panel's publication gap: on P12 the scale at the trade at the end of t + 2 uses book returns through t; on P13 the scale at the trade at the end of t + 3 uses book returns through t + 1, which FRED has by the trade.`;

/** The exploration report's note on A33's family I (A33 (g)). */
export const A33_ABOUT = ` Family I is ${POST_HOC_A33_LABEL}: it holds A17's publication-year variants of the short list's P9 entries, which amendment A33 (g) added after every exploration result (grids 1 to 3, A21's step-down and the short list) had been seen. A variant is its entry's spec in family I with spec.extra.blankBefore "${BLANK_PUBLICATION_YEAR}": each P9 member's excess returns are blanked in every month before January of its paper's publication year (the Year column of SignalDoc.csv, the only column read for it), on the same explore-mode panel, whose quarantine digest its ledger line records; forecast.n counts the member-months it scores, which A33 (g) reports beside its entry. A variant is in family I, not in its entry's family, so no reality check of the entry's family covers it (A20). Family I is reported only and never short-listed (selection.confirmable false); its reality-check p is uncalibrated because family I holds directional trials, is labelled "${P_REPORTED_ONLY_A33}" and decides nothing.`;

/**
 * The exploration report's about text for a grid's run, from its families. A grid with a family I trial runs
 * after B's calibration is committed (A33's order of Stage 2, a33OrderProblems), so its text says B's level was
 * calibrated (A33 (b)) where earlier grids' say B's p is uncalibrated and its entries provisional (A5, A12);
 * every other grid's text is as it was (exploration-2.json and exploration-3.json reproduce it).
 */
export function explorationAbout(gridFile: string, families: readonly string[]): string {
  const a24 = families.some((f) => A24_FAMILIES.includes(f));
  const a33 = families.some((f) => A33_FAMILIES.includes(f));
  const familyI = families.some((f) => PUBLICATION_YEAR_FAMILIES.includes(f));
  const calibration = familyI
    ? "Family B's level was calibrated under amendment A33 (b) before this run (research/v2/b-calibration.json, step 2 of A33's order of Stage 2), and family D's reality-check p is uncalibrated (amendment A5); read each directional trial's net Sharpe against its buy-and-hold book's."
    : "The reality-check p of families B and D is uncalibrated until the Stage 2 null-size calibration has run (amendment A5); read each directional trial's net Sharpe against its buy-and-hold book's.";
  const provisional = familyI
    ? "Short-list entries 4 and 5 (family B's P9 trend_12 trials) are binding or removed as research/v2/b-calibration.json records under amendment A33 (b), not as any exploration report marks them."
    : "Family B's short-list entries are provisional (amendment A12: its reality-check p is uncalibrated until Stage 2, and an entry becomes binding only if the Stage 2 null-size calibration supports its p): each carries provisional true and a note quoting A12.";
  return `EXPLORATORY results of the Signals v2 lab (research/v2/PROTOCOL.md ${familyI ? "Stage 2, step 3 of amendment A33's order" : "Stage 1"}, with the amendments of ${a33 ? "sections 8 to 13: A1–A33" : a24 ? "sections 8 to 11: A1–A31" : "sections 8 and 9: A1–A20"}), written by scripts/v2/explore.ts for ${gridFile}. A family's reality check covers every trial the ledger holds for it, from this grid and earlier ones (amendment A20); each trial's gridFile names the grid that ran it. Derived statistics only, computed on exploration data (explore-mode panels: member and time holdouts excluded, exploration windows applied). Every trial is in research/v2/trials.jsonl and every family's reality check in research/v2/families.jsonl. ${calibration} book.dsr is the final DSR over the whole family, dsrAtRun the ledger's DSR over the family's trials so far (amendment A10). ${provisional} Family D is reported, not confirmed (protocol section 5): its trials are never short-listed (selection.confirmable false). Each panel's basis text, with its measured short-rate splices (amendment A8), is under quarantine.panels. Not confirmatory: the short list is confirmed, once, on the holdouts in Stage 3.${a24 ? A24_ABOUT : ""}${familyI ? A33_ABOUT : ""}`;
}

/** A family's p bar (section 1, or A28 for E and F). */
export function selectionP(family: string): number {
  return FAMILY_SELECTION_P[family] ?? SELECTION_P;
}

/** A family's cap on short-list entries (section 1, or A28 for E and F). */
export function maxPerFamily(family: string): number {
  return FAMILY_MAX[family] ?? MAX_PER_FAMILY;
}

function familyOrder(grid: readonly GridTrial[]): string[] {
  const out: string[] = [];
  for (const g of grid) if (!out.includes(g.family)) out.push(g.family);
  return out;
}

/** "B: h = 1, 3 on P2, P7"-style lines: the horizons and panels each family runs at (amendment A9: family B at h = 1 and h = 3, as grid-1.json declares). */
export function familyHorizons(grid: readonly GridTrial[]): string[] {
  return familyOrder(grid).map((f) => {
    const ts = grid.filter((g) => g.family === f);
    const hs = [...new Set(ts.map((g) => g.h))].sort((a, b) => a - b);
    const ps = [...new Set(ts.map((g) => g.panel))];
    return `family ${f}: h = ${hs.join(", ")} on ${ps.join(", ")} (${ts.length} trials)`;
  });
}

/**
 * Evaluate the grid, appending each trial to the ledger before the next; then
 * the reality check per family and its summary line; then exploration.json.
 * Panels must be explore-mode panels; nothing here reads the cache.
 */
export async function runExploration(o: ExploreOptions): Promise<ExploreResult> {
  const log = o.log ?? (() => {});
  const now = o.now ?? (() => new Date());
  const stride = o.stride ?? 1;
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`explore: bad stride ${stride}`);
  if (o.resume && o.rerunReason) throw new Error("explore: --resume and --rerun exclude each other");
  const states = new Map<PanelId, PanelState>();
  const stateOf = (id: PanelId): PanelState => {
    let st = states.get(id);
    if (!st) {
      const p = o.panels[id];
      if (!p) throw new Error(`explore: panel ${id} is not loaded`);
      st = panelState(p);
      states.set(id, st);
    }
    return st;
  };
  // A33 (g): a publication-year variant is evaluated on one blanked copy of its panel per run (same
  // months, members and quarantine digest), every other trial on the panel itself. Every lookup of a
  // trial's state goes through stateFor; a ledger line records the unblanked panel's digest (stateOf).
  const blanked = new Map<PanelId, PanelState>();
  const stateFor = (spec: TrialSpec): PanelState => {
    if (blankBeforeOf(spec) === null) return stateOf(spec.panel);
    forecastSpecOf(spec);
    let st = blanked.get(spec.panel);
    if (!st) {
      st = publicationYearState(stateOf(spec.panel).panel, now().getUTCFullYear());
      blanked.set(spec.panel, st);
    }
    return st;
  };

  // Before computing anything: panels, specs (the gap comes from the panel), and the ledger's duplicates.
  // A variant's blanked copy is built here too, so a member without a valid year refuses before anything is appended.
  const specs = o.grid.map((g) => trialSpec(g, stateOf(g.panel).panel));
  const before = readTrials(o.ledgerFile);
  const done = new Map<string, Trial>();
  specs.forEach((spec, i) => {
    const digest = stateFor(spec).panel.quarantineDigest;
    const hash = specHash(spec);
    const prior = before.filter((t) => t.specHash === hash && t.metrics && t.quarantineDigest === digest).pop();
    if (!prior) return;
    // A trial another grid ran is not this grid's crashed run: --resume would skip it and write this grid's family lines and report from it.
    if (o.resume && prior.gridFile !== o.gridFile) throw new Error(`explore: grid trial ${i + 1} (${spec.family}/${spec.panel}/${spec.signal}/${spec.event}/h${spec.h}) is in the ledger from ${prior.gridFile ?? "no grid file"}; --resume continues only this grid's crashed run; nothing was run`);
    if (o.resume) done.set(hash, prior);
    else if (!o.rerunReason) throw new Error(`explore: grid trial ${i + 1} (${spec.family}/${spec.panel}/${spec.signal}/${spec.event}/h${spec.h}) is already in the ledger; nothing was run (use --resume after a crash, or --rerun "<reason>")`);
  });

  // Earlier runs' trials of the grid's families (A20: the reality check covers every ledger trial of
  // a family) must re-score exactly as their ledger lines recorded them, or the data changed: checked
  // before any trial is appended, so a run on changed data writes nothing.
  const evals = new Map<string, TrialEval>();
  const dsrAtRun = new Map<string, number | null>();
  const gridHashes = new Set(specs.map(specHash));
  for (const fam of familyOrder(o.grid)) {
    for (const t of familyResults(before, fam)) {
      if (gridHashes.has(t.specHash) || evals.has(t.specHash)) continue;
      const st = stateFor(t.spec);
      if (t.quarantineDigest !== st.panel.quarantineDigest) throw new Error(`explore: family ${fam} trial ${t.specHash.slice(0, 12)} was run under another quarantine digest; it cannot be re-scored on these panels`);
      const ev = evaluateTrial(st, t.spec);
      const same = sameNumber(t.metrics!.bss ?? NaN, ev.forecast.bss) && sameNumber(t.metrics!.netSharpe ?? NaN, ev.book.netSharpe);
      if (!same) throw new Error(`explore: family ${fam} trial ${t.specHash.slice(0, 12)} (${t.spec.panel}/${t.spec.signal}/h${t.spec.h}) re-scored on these panels differs from its ledger line (did the data change?); nothing was run`);
      evals.set(t.specHash, ev);
      dsrAtRun.set(t.specHash, t.metrics?.dsr ?? null);
    }
  }
  if (evals.size) log(`${evals.size} earlier trials of families ${familyOrder(o.grid).join(", ")} re-scored and matched their ledger lines`);

  // Trials, one at a time, each appended before the next.
  let appended = 0;
  let skipped = 0;
  const t0 = Date.now();
  for (let i = 0; i < o.grid.length; i++) {
    const spec = specs[i];
    const st = stateFor(spec);
    const ev = evaluateTrial(st, spec);
    evals.set(ev.specHash, ev);
    const tag = `${spec.family} ${spec.panel} ${spec.signal} ${spec.event} h${spec.h}`;
    const prior = done.get(ev.specHash);
    if (prior) {
      const same = sameNumber(prior.metrics!.bss ?? NaN, ev.forecast.bss) && sameNumber(prior.metrics!.netSharpe ?? NaN, ev.book.netSharpe);
      if (!same) throw new Error(`explore: --resume: ${tag} gives a different result from its ledger line (did the data change?); rerun with --rerun "<reason>"`);
      dsrAtRun.set(ev.specHash, prior.metrics!.dsr);
      skipped++;
      log(`[${i + 1}/${o.grid.length}] ${tag}: already in the ledger (resume), recomputed and matched`);
      continue;
    }
    const family = familyResults(readTrials(o.ledgerFile), spec.family).filter((t) => t.specHash !== ev.specHash);
    const sharpes = [...family.map((t) => t.metrics!.grossSharpe ?? NaN), ev.book.sharpe].filter(Number.isFinite);
    const nTrials = family.length + 1;
    const dsr = grossDsr(ev.book, nTrials, nTrials > 1 ? trialSharpeVariance(sharpes) : 0);
    const trial = appendTrial(
      {
        spec,
        // A33 (g): the unblanked panel's digest (the blanked copy keeps it).
        quarantineDigest: stateOf(spec.panel).panel.quarantineDigest,
        gridFile: o.gridFile,
        metrics: ledgerMetrics(ev, dsr),
        realityCheck: null,
        note: o.rerunReason ? `rerun: ${o.rerunReason}` : `exploration run (${o.gridFile})`,
        runAt: now().toISOString(),
      },
      { file: o.ledgerFile, root: o.root },
    );
    dsrAtRun.set(ev.specHash, trial.metrics?.dsr ?? null);
    appended++;
    o.onAppended?.(i, trial);
    log(
      `[${i + 1}/${o.grid.length}] ${tag}: appended ${trial.specHash.slice(0, 12)} (${ev.forecast.n} scored forecasts ${ev.forecast.firstMonth ?? "-"}..${ev.forecast.lastMonth ?? "-"}, book months ${ev.book.n})`,
    );
  }
  const evalSeconds = (Date.now() - t0) / 1000;

  // Reality check per family, over every result the ledger holds for it.
  const ledger = readTrials(o.ledgerFile);
  const gridOf = new Map<string, string | null>();
  for (const t of ledger) if (t.metrics) gridOf.set(t.specHash, t.gridFile);
  const famOut: ExploreResult["families"] = [];
  const famReport: ExplorationReport["families"] = {};
  const famTrials = new Map<string, TrialEval[]>();
  for (const fam of familyOrder(o.grid)) {
    const results = familyResults(ledger, fam);
    const members: TrialEval[] = results.map((t) => {
      const st = stateFor(t.spec);
      if (t.quarantineDigest !== st.panel.quarantineDigest) throw new Error(`explore: family ${fam} trial ${t.specHash.slice(0, 12)} was run under another quarantine digest; it cannot be re-scored on these panels`);
      let ev = evals.get(t.specHash);
      if (!ev) {
        ev = evaluateTrial(st, t.spec);
        // An earlier run's trial must re-score exactly as its ledger line recorded it: the family
        // reality check would otherwise test numbers the ledger never saw (the data changed).
        const same = sameNumber(t.metrics!.bss ?? NaN, ev.forecast.bss) && sameNumber(t.metrics!.netSharpe ?? NaN, ev.book.netSharpe);
        if (!same) throw new Error(`explore: family ${fam} trial ${t.specHash.slice(0, 12)} (${t.spec.panel}/${t.spec.signal}/h${t.spec.h}) re-scored on these panels differs from its ledger line (did the data change?); nothing was written to ${path.basename(o.familiesFile)}`);
        // (Unreachable for trials in the ledger before this run, which were checked above.)
        evals.set(t.specHash, ev);
        dsrAtRun.set(t.specHash, t.metrics?.dsr ?? null);
      }
      return ev;
    });
    famTrials.set(fam, members);
    const rts = members.map((ev) => realityTrial(stateFor(ev.spec), ev));
    for (const rt of rts) checkIdentity(rt);
    const t1 = Date.now();
    let lastShown = -1;
    const result = realityCheck(rts, {
      stride,
      onDraw: (k, D) => {
        const pct = Math.floor((100 * (k + 1)) / D);
        if (pct >= lastShown + 10 || k === D - 1) {
          lastShown = pct;
          log(`  family ${fam}: reality check draw ${k + 1}/${D}`);
        }
      },
    });
    const seconds = (Date.now() - t1) / 1000;
    const gross = members.map((ev) => ev.book.sharpe).filter(Number.isFinite);
    const net = members.map((ev) => ev.book.netSharpe).filter(Number.isFinite);
    const deflation = { trials: members.length, sharpeVariance: finiteOrNull(trialSharpeVariance(gross)), netSharpeVariance: finiteOrNull(trialSharpeVariance(net)) };
    const digests: Record<string, string> = {};
    // A33 (g): a variant's state is the blanked copy, which keeps its panel's digest.
    for (const ev of members) digests[ev.spec.panel] = stateFor(ev.spec).panel.quarantineDigest;
    const pStatus = familyPStatus(fam, members.map((ev) => ev.spec.event));
    const calendars = result.calendars.map((c) => {
      // A calendar's trials share one state's outcomes, so its first trial gives the state (A33 (g): the blanked copy for variants).
      const st = stateFor(evals.get(c.trials[0])!.spec);
      return { panel: st.panel.id, window: [st.panel.months[c.window[0]], st.panel.months[c.window[1]]] as [Month, Month], L: c.L, draws: c.draws };
    });
    const fresh: Omit<FamilyLine, "prev"> = {
      family: fam,
      runAt: now().toISOString(),
      gridFile: o.gridFile,
      trials: members.map((ev) => ev.specHash),
      quarantineDigests: digests,
      realityCheck: { p: finiteOrNull(result.p), pNetSharpe: finiteOrNull(result.pNetSharpe), pStatus, draws: result.draws, finiteDraws: result.finiteDraws, stride, G: result.G, calendars },
      observedBest: { bss: finiteOrNull(result.observed.bss), bssTrial: result.observed.bssTrial, netSharpe: finiteOrNull(result.observed.netSharpe), netSharpeTrial: result.observed.netSharpeTrial },
      deflation,
      manifest: (o.meta?.manifest ?? []).map((m) => ({ key: m.key, sha256: m.sha256 })),
    };
    // --resume after a crash in this phase: a family whose line this grid already appended, for the
    // same trials and files, is not appended again (families.jsonl is append-only); its p must agree.
    const prior = o.resume ? sameFamilyLine(o.familiesFile, fresh) : null;
    if (prior && !(sameNumber(prior.realityCheck.p ?? NaN, fresh.realityCheck.p ?? NaN) && sameNumber(prior.realityCheck.pNetSharpe ?? NaN, fresh.realityCheck.pNetSharpe ?? NaN))) {
      throw new Error(`explore: --resume: family ${fam}'s reality check differs from the line this grid appended before (${path.basename(o.familiesFile)}); nothing was written`);
    }
    if (prior) log(`family ${fam}: its line for ${o.gridFile} is already in ${path.basename(o.familiesFile)} with the same trials and files (resume); not appended again`);
    const line = prior ?? appendFamilyLine(o.familiesFile, fresh);
    famOut.push({ family: fam, result, line, seconds });
    famReport[fam] = { trials: members.length, realityCheck: line.realityCheck, observedBest: line.observedBest, deflation, ...(A24_FAMILIES.includes(fam) ? { label: POST_HOC_A24_LABEL } : A33_FAMILIES.includes(fam) ? { label: POST_HOC_A33_LABEL } : {}) };
    log(`family ${fam}: ${members.length} trials, ${result.draws} draws (G ${result.G}, stride ${stride}), p ${pStatus}, summary ${prior ? "already in" : "appended to"} ${path.basename(o.familiesFile)} (${seconds.toFixed(1)} s)`);
  }

  // exploration.json: derived statistics only.
  const trials: TrialReport[] = [];
  for (const fam of familyOrder(o.grid)) {
    const members = famTrials.get(fam)!;
    const d = famReport[fam].deflation;
    // A family with one trial has no Sharpe variance and its DSR is the PSR; with fewer than two finite Sharpe ratios the DSR is undefined.
    const deflate: Deflation = { trials: d.trials, sharpeVariance: d.trials === 1 ? 0 : (d.sharpeVariance ?? NaN), netSharpeVariance: d.trials === 1 ? 0 : (d.netSharpeVariance ?? NaN) };
    const p = famReport[fam].realityCheck.p;
    const pStatus = famReport[fam].realityCheck.pStatus;
    for (const ev of members) {
      const book = ev.deflatedBook(deflate);
      const { window: _w, first: _a, last: _b, event: _e, h: _h, ...forecastStats } = ev.forecast;
      const bssPositive = ev.forecast.bss > 0;
      const netSharpePositive = book.netSharpe > 0;
      const meetsRule = bssPositive && netSharpePositive && p !== null && p <= selectionP(fam);
      const confirmable = !NOT_CONFIRMED_FAMILIES.includes(fam);
      const a33 = A33_FAMILIES.includes(fam);
      const familyI = PUBLICATION_YEAR_FAMILIES.includes(fam);
      const blank = blankBeforeOf(ev.spec);
      trials.push({
        specHash: ev.specHash,
        gridFile: gridOf.get(ev.specHash) ?? null,
        family: fam,
        panel: ev.spec.panel,
        signal: ev.spec.signal,
        event: ev.spec.event,
        h: ev.spec.h,
        crossSectional: ev.fspec.crossSectional ?? true,
        zStandardise: typeof ev.spec.extra?.zStandardise === "string" ? ev.spec.extra.zStandardise : null,
        gap: ev.fspec.gap ?? 0,
        costsBp: ev.spec.costsBp,
        forecast: forecastStats,
        book,
        buyAndHold: ev.buyAndHold ? { sharpe: ev.buyAndHold.sharpe, netSharpe: ev.buyAndHold.netSharpe, n: ev.buyAndHold.n } : null,
        dsrAtRun: dsrAtRun.get(ev.specHash) ?? null,
        ...(blank ? { blankBefore: blank } : {}),
        ...(a33 ? { label: POST_HOC_A33_LABEL } : {}),
        selection: { bssPositive, netSharpePositive, familyP: p, familyPStatus: pStatus, meetsRule, confirmable, eligible: meetsRule && confirmable, note: confirmable ? null : familyI ? A33_NOT_CONFIRMED_NOTE : NOT_CONFIRMED_NOTE },
      });
    }
  }
  const ranked = trials.filter((t) => t.selection.eligible).sort((a, b) => b.forecast.bss - a.forecast.bss || (b.book.dsr || 0) - (a.book.dsr || 0));
  const perFamily = new Map<string, number>();
  const shortlist: ExplorationReport["shortlistByRule"] = [];
  for (const t of ranked) {
    if (shortlist.length >= MAX_SHORTLIST) break;
    const n = perFamily.get(t.family) ?? 0;
    if (n >= maxPerFamily(t.family)) continue;
    perFamily.set(t.family, n + 1);
    shortlist.push({ specHash: t.specHash, gridFile: t.gridFile, family: t.family, panel: t.panel, signal: t.signal, event: t.event, h: t.h, bss: t.forecast.bss, dsr: t.book.dsr, familyPStatus: t.selection.familyPStatus, ...shortlistStatus(t.family) });
  }
  const byFamily: Record<string, number> = {};
  for (const t of trials) byFamily[t.family] = (byFamily[t.family] ?? 0) + 1;
  const qPanels: ExplorationReport["quarantine"]["panels"] = {};
  for (const st of states.values()) {
    const p = st.panel;
    qPanels[p.id] = {
      digest: p.quarantineDigest,
      ruleDigest: ruleDigestFor(p.id),
      mode: p.mode,
      members: p.members.map((m) => m.id),
      heldOut: [...p.heldOut],
      explorationFrom: p.explorationFrom,
      calendar: [p.months[0], p.months[p.months.length - 1]],
      basis: p.basis,
      sources: p.sources.map((x) => x.name),
    };
  }
  const report: ExplorationReport = {
    about: explorationAbout(o.gridFile, familyOrder(o.grid)),
    status: "exploratory",
    label: o.meta?.label ?? `Exploratory: ${trials.length} trials in ${Object.keys(byFamily).length} families`,
    runAt: now().toISOString(),
    gridFile: o.gridFile,
    gridSha256: o.meta?.gridSha256 ?? null,
    protocolSha256: o.meta?.protocolSha256 ?? null,
    git: o.meta?.git ?? null,
    quarantine: { ruleDigest: ruleDigest(), timeHoldoutBefore: TIME_HOLDOUT_BEFORE, panels: qPanels },
    manifest: o.meta?.manifest ?? [],
    trialCounts: { total: trials.length, byFamily },
    families: famReport,
    trials,
    shortlistByRule: shortlist,
  };
  mkdirSync(path.dirname(o.outFile), { recursive: true });
  const tmp = `${o.outFile}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(report, null, 1)}\n`);
  renameSync(tmp, o.outFile);
  log(`wrote ${o.outFile}: ${trials.length} trials, short list by rule: ${shortlist.length}`);
  return { appended, skipped, families: famOut, evalSeconds, report };
}

// ---------------------------------------------------------------------------
// Commit state and ledger checks
// ---------------------------------------------------------------------------

export type Git = (args: string[]) => string;

export const realGit: Git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export type CommitState = { head: string | null; untracked: string[]; dirtyRules: string[]; dirtyCode: string[]; ok: boolean };

/** Whether the rule files are tracked and unchanged from HEAD, and the code paths have no change or untracked file. */
export function commitState(rules: readonly string[], code: readonly string[], git: Git = realGit): CommitState {
  let head: string | null = null;
  try {
    head = git(["rev-parse", "HEAD"]).trim() || null;
  } catch {
    head = null;
  }
  const tracked = new Set(
    git(["ls-files", "--", ...rules])
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const untracked = rules.filter((f) => !tracked.has(f));
  const status = (paths: readonly string[]) =>
    git(["status", "--porcelain", "--untracked-files=all", "--", ...paths])
      .split("\n")
      .map((s) => s.trimEnd())
      .filter(Boolean);
  const dirtyRules = status(rules);
  const dirtyCode = status(code);
  return { head, untracked, dirtyRules, dirtyCode, ok: !!head && !untracked.length && !dirtyRules.length && !dirtyCode.length };
}

/** A33's order of Stage 2: the records steps 1 and 2 write ((e)'s diagnostics, B's calibration and F's under A28), committed before step 3, family I's grid, runs. */
export const A33_ORDER_FILES = ["research/v2/a33-diagnostics.json", "research/v2/b-calibration.json", "research/v2/f-calibration.json"];

/**
 * Why a run of this grid would break A33's order of Stage 2: for a grid with a
 * family I trial, each of A33_ORDER_FILES that is not committed or differs
 * from HEAD; nothing for any other grid (git is not asked).
 */
export function a33OrderProblems(grid: readonly GridTrial[], git: Git = realGit): string[] {
  if (!grid.some((g) => PUBLICATION_YEAR_FAMILIES.includes(g.family))) return [];
  const lines = (args: string[]) =>
    git(args)
      .split("\n")
      .map((l) => l.trimEnd())
      .filter(Boolean);
  const tracked = new Set(lines(["ls-files", "--", ...A33_ORDER_FILES]).map((l) => l.trim()));
  const changed = new Set(lines(["status", "--porcelain", "--untracked-files=all", "--", ...A33_ORDER_FILES]).map((l) => l.slice(3)));
  return A33_ORDER_FILES.flatMap((f) => (!tracked.has(f) ? [`not committed: ${f}`] : changed.has(f) ? [`differs from HEAD: ${f}`] : []));
}

/**
 * Why a grid with a family I trial is not A33 (g)'s: its trials must be the
 * publication-year variants of A33_G_ENTRIES, each once, and nothing else (A33
 * (g): "For entries 1, 4 and 5, Stage 2 adds A17's variant"; no trial of another
 * family, whose lines A33 (g) keeps as they are). A variant is its entry's
 * ledger spec as publicationYearVariant gives it, compared by spec hash, so a
 * trial that differs from it in any other field is refused. Nothing for any
 * other grid (the ledger is not read).
 */
export function a33GridProblems(grid: readonly GridTrial[], ledger: readonly Pick<Trial, "spec" | "specHash" | "metrics">[]): string[] {
  if (!grid.some((g) => PUBLICATION_YEAR_FAMILIES.includes(g.family))) return [];
  const problems: string[] = [];
  const want = A33_G_ENTRIES.map((h) => {
    const entry = ledger.find((t) => t.specHash === h && t.metrics);
    if (!entry) problems.push(`entry ${h.slice(0, 12)} has no result in the ledger`);
    return entry ? specHash(publicationYearVariant(entry.spec)) : null;
  });
  const found = want.map(() => 0);
  grid.forEach((g, i) => {
    const k = want.indexOf(specHash(trialSpec(g)));
    if (k >= 0) found[k]++;
    else problems.push(`grid trial ${i + 1} (${g.family}/${g.panel}/${g.signal}/${g.event}/h${g.h}${g.blankBefore ? `, blanked before ${g.blankBefore}` : ""}) is not the publication-year variant of entry 1, 4 or 5 (${A33_G_ENTRIES.map((h) => h.slice(0, 12)).join(", ")})`);
  });
  want.forEach((w, k) => {
    if (w !== null && found[k] !== 1) problems.push(`the grid has the publication-year variant of entry ${A33_G_ENTRIES[k].slice(0, 12)} ${found[k]} times, not once`);
  });
  return problems;
}

export type RunOnceOptions = {
  /** The grid file, repo-relative: family I's grid is GRID4_REL. */
  gridRel: string;
  /** Its report (explorationFileFor). */
  outFile: string;
  rerun: boolean;
  resume: boolean;
  /** families.jsonl's lines. */
  familyLines: readonly Pick<FamilyLine, "family" | "gridFile">[];
  /** The run's git-ignored working directory (GRID4_DIR), which holds its marks: started.json and finished.json. */
  workDir?: string;
  root?: string;
  git?: Git;
};

/**
 * Why a real run of this grid would compute step 3 of A33's order a second
 * time ("each step runs once"; "Each grid runs once"), for a grid with a family
 * I trial: a grid other than research/v2/grid-4.json (a copy of it would run the
 * step again); --rerun, which appends its trials again; its report
 * (explorationFileFor), which runExploration writes last, existing, committed
 * or in git history; a family I line in families.jsonl from another grid, or
 * from this one without --resume; and the run's working directory: finished.json
 * in it (the run finished, even if its report was removed), started.json absent
 * on --resume, or the directory present without --resume (a run started there:
 * only --resume continues it), running.json in it (a run holds it), or not
 * git-ignored. --resume continues a crashed run only. Nothing for any other grid.
 */
export function a33RunOnceProblems(grid: readonly GridTrial[], o: RunOnceOptions): string[] {
  if (!grid.some((g) => PUBLICATION_YEAR_FAMILIES.includes(g.family))) return [];
  const root = o.root ?? ROOT;
  const git = o.git ?? realGit;
  const workDir = o.workDir ?? GRID4_DIR;
  const rel = (abs: string) => path.relative(root, abs).split(path.sep).join("/");
  const name = path.basename(o.outFile);
  const problems: string[] = [];
  if (o.gridRel !== GRID4_REL) problems.push(`family I's grid is ${GRID4_REL}, not ${o.gridRel} (a copy of it would run step 3 again)`);
  if (o.rerun) problems.push("--rerun would append family I's trials again");
  if (existsSync(o.outFile)) problems.push(`${name} exists (the grid's run has finished)`);
  if (committedText(rel(o.outFile), git) !== null) problems.push(`${name} is committed`);
  else {
    const h = historyProblem(rel(o.outFile), git, "it was committed and then removed: the grid's run has finished");
    if (h) problems.push(h);
  }
  const lines = o.familyLines.filter((l) => PUBLICATION_YEAR_FAMILIES.includes(l.family));
  const others = [...new Set(lines.filter((l) => l.gridFile !== o.gridRel).map((l) => l.gridFile))];
  if (others.length) problems.push(`families.jsonl holds family I's line from ${others.join(", ")} (family I's grid runs once)`);
  if (!o.resume && lines.some((l) => l.gridFile === o.gridRel)) problems.push(`families.jsonl holds family I's line from ${o.gridRel}: the grid's run got that far, and only --resume continues it`);
  const started = path.join(workDir, GRID4_STARTED);
  const finished = path.join(workDir, GRID4_FINISHED);
  if (existsSync(finished)) problems.push(`${rel(finished)} exists (the grid's run has finished)`);
  else if (o.resume && !existsSync(started)) problems.push(`--resume continues a run that started, and ${rel(started)} does not exist`);
  else if (!o.resume && existsSync(workDir)) problems.push(`${rel(workDir)} exists: a run of the grid started there (${startedText(started)}); only --resume continues it`);
  const running = path.join(workDir, GRID4_RUNNING);
  if (existsSync(running)) problems.push(`${rel(running)} exists: a run of the grid holds it (${startedText(running)}; ${pidText(running)}); if that run stopped, remove the file by hand`);
  if (!cacheIgnored(workDir, root, git, GRID4_STARTED)) problems.push(`${rel(workDir)} is not git-ignored (the run's marks must outlive git stash -u and git clean -f)`);
  return problems;
}

type Grid4Mark = { pid?: unknown; startedAt?: unknown; head?: unknown };

const readMark = (file: string): Grid4Mark | null => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Grid4Mark;
  } catch {
    return null;
  }
};

/** What started.json (or running.json) says of the run that wrote it. */
function startedText(file: string): string {
  if (!existsSync(file)) return `no ${path.basename(file)} names the run`;
  const s = readMark(file);
  return s ? `pid ${String(s.pid)}, started ${String(s.startedAt)} at commit ${String(s.head)}` : `${path.basename(file)} cannot be read`;
}

/** Whether the process a mark names runs now. */
function pidText(file: string): string {
  const pid = readMark(file)?.pid;
  if (typeof pid !== "number") return "no pid";
  try {
    process.kill(pid, 0);
    return "a process with that pid is running";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM" ? "a process with that pid is running" : "no process has that pid now";
  }
}

/**
 * Step 3's mark that its run started, made before anything is appended: the
 * run's working directory, made by this run alone (an exclusive mkdir), and
 * started.json in it. Never removed by the lab, so it outlives git checkout,
 * git stash -u, git clean -f and a reset (the directory is git-ignored), and a
 * second run without --resume refuses. --resume makes no mark: it needs
 * started.json (a33RunOnceProblems). Either way the run then takes
 * running.json, which only one run can make, and the returned function
 * removes it (main calls it when the run ends, in a finally block; a run
 * stopped by a signal leaves it, and a later run refuses until it is removed by
 * hand).
 */
export function startGrid4Run(o: { resume: boolean; head: string | null; argv: readonly string[]; workDir?: string; now?: () => Date }): () => void {
  const workDir = o.workDir ?? GRID4_DIR;
  const at = (o.now ?? (() => new Date()))().toISOString();
  const mark = `${JSON.stringify({ pid: process.pid, startedAt: at, head: o.head, argv: o.argv })}\n`;
  if (o.resume) {
    if (!existsSync(path.join(workDir, GRID4_STARTED))) throw new Error(`refusing to run: --resume continues a run that started, and ${GRID4_STARTED} is not in ${workDir}`);
  } else {
    mkdirSync(path.dirname(workDir), { recursive: true });
    try {
      mkdirSync(workDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`refusing to run: ${workDir} appeared after the checks (${startedText(path.join(workDir, GRID4_STARTED))}): another run of the grid started`);
      throw e;
    }
    writeFileSync(path.join(workDir, GRID4_STARTED), mark, { flag: "wx" });
  }
  const running = path.join(workDir, GRID4_RUNNING);
  try {
    writeFileSync(running, mark, { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`refusing to run: ${running} exists: another run of the grid holds it (${startedText(running)}; ${pidText(running)}); if that run stopped, remove the file by hand`);
    throw e;
  }
  return () => {
    if (readMark(running)?.pid === process.pid) unlinkSync(running);
  };
}

/** Step 3's mark that its run finished, written once after its report (a33RunOnceProblems refuses any run once it exists). */
export function finishGrid4Run(o: { head: string | null; appended: number; skipped: number; workDir?: string; now?: () => Date }): void {
  const at = (o.now ?? (() => new Date()))().toISOString();
  writeFileSync(path.join(o.workDir ?? GRID4_DIR, GRID4_FINISHED), `${JSON.stringify({ pid: process.pid, finishedAt: at, head: o.head, appended: o.appended, skipped: o.skipped })}\n`, { flag: "wx" });
}

/**
 * Why a run of family I's grid would not read the raw files its entries ran on
 * (A33 (g) reports each variant beside its entry, so both come from the same
 * bytes): each file the run reads must be recorded, with the same SHA-256, by
 * the latest families.jsonl line that holds each of A33_G_ENTRIES (family A's
 * and B's grid-2 lines). Nothing for any other grid.
 */
export function a33DataProblems(grid: readonly GridTrial[], manifest: readonly { key: string; sha256: string }[], familyLines: readonly FamilyLine[]): string[] {
  if (!grid.some((g) => PUBLICATION_YEAR_FAMILIES.includes(g.family))) return [];
  const problems = new Set<string>();
  if (!manifest.length) problems.add("the run reads no recorded raw file");
  for (const h of A33_G_ENTRIES) {
    const line = familyLines.filter((l) => l.trials.includes(h)).pop();
    if (!line) {
      problems.add(`no line of families.jsonl holds entry ${h.slice(0, 12)}`);
      continue;
    }
    const recorded = new Map(line.manifest.map((m) => [m.key, m.sha256]));
    for (const m of manifest) {
      const r = recorded.get(m.key);
      if (r !== m.sha256) problems.add(`${m.key} is ${m.sha256.slice(0, 12)}, but family ${line.family}'s line for ${line.gridFile}, which holds entry ${h.slice(0, 12)}, ${r === undefined ? "did not read it" : `read ${r.slice(0, 12)}`}`);
    }
  }
  return [...problems];
}

/** The committed copy of a repo file at HEAD, or null when HEAD has none. */
export function committedText(rel: string, git: Git = realGit): string | null {
  try {
    return git(["show", `HEAD:${rel}`]);
  } catch {
    return null;
  }
}

/** Throws unless the working ledger is valid and is the committed ledger with whole lines appended. */
export function checkLedgerAgainstHead(file: string, rel: string, git: Git = realGit): { lines: number; committed: number } {
  const working = existsSync(file) ? readFileSync(file, "utf8") : "";
  const head = committedText(rel, git);
  if (head !== null) {
    if (!existsSync(file)) throw new Error(`${rel} is committed but missing from the working tree`);
    checkAppendOnly(head, working);
  }
  return { lines: parseLedger(working).length, committed: head === null ? 0 : parseLedger(head).length };
}

/** Throws unless the working families file is valid and is the committed one with whole lines appended. */
/**
 * Keys ("source/name") of the raw files used whose manifest entry (the newest
 * one for the cached bytes: SHA-256, retrieval time, URL and licence terms) is
 * not in the committed manifest, so the run's provenance would point at an
 * uncommitted record. An entry that records new terms for bytes already
 * recorded (amendment A11) must be committed too.
 */
export function uncommittedSources(used: readonly SourceHash[], rel: string, git: Git = realGit): string[] {
  const head = committedText(rel, git);
  type Entry = { source: string; name: string; sha256: string; retrievedAt?: string; url?: string; licence?: string };
  const entries = head === null ? [] : ((JSON.parse(head) as { entries?: Entry[] }).entries ?? []);
  const id = (key: string, e: { sha256: string; retrievedAt?: string; url?: string; licence?: string }) => JSON.stringify([key, e.sha256, e.retrievedAt ?? "", e.url ?? "", e.licence ?? ""]);
  const known = new Set(entries.map((e) => id(`${e.source}/${e.name}`, e)));
  return used.filter((u) => !known.has(id(u.key, u))).map((u) => u.key);
}

export function checkFamiliesAgainstHead(file: string, rel: string, git: Git = realGit): { lines: number } {
  const working = existsSync(file) ? readFileSync(file, "utf8") : "";
  const head = committedText(rel, git);
  if (head !== null && !working.startsWith(head)) throw new Error(`${rel}: a committed line was changed or removed (append-only)`);
  return { lines: parseFamilyLines(working).length };
}

// ---------------------------------------------------------------------------
// Dry run: shapes, and the pipeline on synthetic panels
// ---------------------------------------------------------------------------

/** Deterministic uniform [0, 1) generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A synthetic copy of an explore-mode panel: the same calendar, members and
 * missing months; every finite excess return replaced by an independent
 * N(0, 0.04²) draw and every finite input by 0.02 + N(0, 0.01²). No real value
 * survives. For checking the pipeline, never for results.
 */
export function syntheticPanel(p: ExplorePanel, seed: number): ExplorePanel {
  const u = rng(seed ^ createHash("sha256").update(p.id).digest().readUInt32LE(0));
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const members = p.members.map((m) => ({
    ...m,
    excess: Float64Array.from(m.excess, (v) => (Number.isFinite(v) ? 0.04 * normal() : NaN)),
    // The eligibility gate (amendment A19) is a shape, not a value: it is kept as it is.
    inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, k === ELIGIBLE_INPUT ? Float64Array.from(v) : Float64Array.from(v, (x) => (Number.isFinite(x) ? 0.02 + 0.01 * normal() : NaN))])),
  }));
  return { ...p, label: `${p.label} (SYNTHETIC)`, members };
}

/**
 * The dry run's check of publication-year variants (A33 (g)): a family's
 * variants on a panel ran on the panel's blanked copy, so each of the family's
 * calendars on that panel starts at the copy's first readable month (where
 * readableSpan of its excess starts, January of the earliest year unless the
 * window starts later), and the family and its variants carry A33's label.
 * Returns a line per family checked; throws on any difference.
 */
export function checkVariantRun(out: ExplorationReport, families: readonly { family: string; line: FamilyLine }[], panels: Partial<Record<PanelId, ExplorePanel>>, thisYear: number): string[] {
  const lines: string[] = [];
  for (const id of new Set(out.trials.filter((t) => t.blankBefore).map((t) => t.panel))) {
    const p = panels[id];
    if (!p) throw new Error(`dry run: panel ${id} of a publication-year variant is not loaded`);
    const b = blankBeforePublicationYear(p, thisYear);
    const start = b.months[readableSpan(b.members.map((m) => m.excess))[0]];
    for (const f of families) {
      const variants = out.trials.filter((t) => t.family === f.family && t.panel === id && t.blankBefore);
      if (!variants.length) continue;
      const cals = f.line.realityCheck.calendars.filter((c) => c.panel === id);
      if (!cals.length || cals.some((c) => c.window[0] !== start)) throw new Error(`dry run: family ${f.family}'s ${id} calendar does not start at the blanked copy's first readable month, ${start} (A33 (g))`);
      if (variants.some((t) => t.label !== POST_HOC_A33_LABEL) || out.families[f.family]?.label !== POST_HOC_A33_LABEL) throw new Error(`dry run: family ${f.family}'s variants lack the label "${POST_HOC_A33_LABEL}"`);
      lines.push(`family ${f.family} (${POST_HOC_A33_LABEL}): ${variants.length} publication-year variants on ${id}'s blanked copy, calendar from ${start} (the unblanked panel's window from ${p.explorationFrom}), p labelled "${f.line.realityCheck.pStatus}", never short-listed`);
    }
  }
  return lines;
}

/** Shapes of one trial's scores on its explore-mode panel: no outcome is touched. */
export function scoreShape(p: ExplorePanel, signal: string, event: EventKind, cache: Map<string, Float64Array[]>): { finite: number; membersWithScore: number; months: number; first: Month | null; last: Month | null } {
  const scores = computeSignal(p, signal, { cache });
  const need = event === "relative" ? 2 : 1;
  let finite = 0;
  let months = 0;
  let first: Month | null = null;
  let last: Month | null = null;
  const withScore = new Set<number>();
  for (let t = 0; t < p.months.length; t++) {
    let n = 0;
    scores.forEach((s, i) => {
      if (Number.isFinite(s[t])) {
        n++;
        withScore.add(i);
      }
    });
    finite += n;
    if (n >= need) {
      months++;
      first ??= p.months[t];
      last = p.months[t];
    }
  }
  return { finite, membersWithScore: withScore.size, months, first, last };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

type Args = { grid: string; dryRun: boolean; resume: boolean; rerun: string | null; stride: number; scratch: string | null };

function parseArgs(argv: string[]): Args {
  const a: Args = { grid: DEFAULT_GRID, dryRun: false, resume: false, rerun: null, stride: 20, scratch: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${x} needs a value`);
      return v;
    };
    if (x === "--grid") a.grid = val();
    else if (x === "--dry-run") a.dryRun = true;
    else if (x === "--resume") a.resume = true;
    else if (x === "--rerun") a.rerun = val();
    else if (x === "--stride") a.stride = Number(val());
    else if (x === "--scratch") a.scratch = val();
    else throw new Error(`unknown argument ${x}`);
  }
  if (!a.dryRun && (argv.includes("--stride") || argv.includes("--scratch"))) throw new Error("--stride and --scratch are for --dry-run only (the real run uses every draw)");
  if (!Number.isInteger(a.stride) || a.stride < 1) throw new Error("--stride must be a positive integer");
  if (a.rerun !== null && a.rerun.trim().length < 8) throw new Error('--rerun needs a reason of at least 8 characters');
  return a;
}

export const fileSha = (abs: string) => createHash("sha256").update(readFileSync(abs)).digest("hex");

async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  const gridAbs = path.resolve(ROOT, args.grid);
  const gridRel = path.relative(ROOT, gridAbs).split(path.sep).join("/");
  if (gridRel.startsWith("..") || path.isAbsolute(gridRel)) throw new Error(`the grid file must be inside the repository (${args.grid})`);
  const grid = parseGrid(JSON.parse(readFileSync(gridAbs, "utf8")));
  const fams = familyOrder(grid).map((f) => `${f} ${grid.filter((g) => g.family === f).length}`);
  console.log(`grid ${gridRel}: ${grid.length} trials (families ${fams.join(", ")}); valid`);
  console.log(`  every grid trial runs as declared (amendment A9): ${familyHorizons(grid).join("; ")}`);
  console.log(`  short list by rule: a family ${PROVISIONAL_FAMILIES.join(", ")} entry is provisional (amendment A12: binding only if the Stage 2 null-size calibration supports its p); family ${NOT_CONFIRMED_FAMILIES.join(", ")} is never short-listed (protocol section 5)`);

  // The panels this run reads; the A24 pins when it builds P12 or P13 (A25 R4; not in RULE_FILES, which A21's calibration binds).
  const ledgerNow = readTrials(LEDGER);
  const readGrid = (rel: string) => parseGrid(JSON.parse(readFileSync(path.join(ROOT, rel), "utf8")));
  const seeds = args.dryRun ? dryRunSeeds(grid, gridRel, ledgerNow, readGrid) : [];
  const needed = args.dryRun ? dryRunPanels(grid, ledgerNow, seeds) : panelsNeeded(grid, ledgerNow);
  const a24Panels = needed.some((id) => id === "P12" || id === "P13");
  console.log(`  panels read: ${needed.join(", ")}${a24Panels ? ` (P12 and P13 from the bytes pinned in ${A24_PINS_REL})` : ""}`);
  // Committed rules and code.
  const cs = commitState([...RULE_FILES, gridRel, ...(a24Panels ? [A24_PINS_REL] : [])], CODE_PATHS);
  const problems = [
    ...cs.untracked.map((f) => `not committed: ${f}`),
    ...cs.dirtyRules.map((l) => `rule file differs from HEAD: ${l}`),
    ...cs.dirtyCode.map((l) => `code differs from HEAD: ${l}`),
    ...(cs.head ? [] : ["no git HEAD"]),
  ];
  if (problems.length) {
    const shown = problems.slice(0, 12).concat(problems.length > 12 ? [`... and ${problems.length - 12} more`] : []);
    if (!args.dryRun) throw new Error(`refusing to run: the rules and the lab's code must be committed and unchanged from HEAD:\n  ${shown.join("\n  ")}`);
    console.log(`commit state: a real run would be REFUSED now (${problems.length} problems):\n  ${shown.join("\n  ")}`);
  } else console.log(`commit state: rules and code committed at ${cs.head}`);
  // A33's order of Stage 2: family I's grid (step 3) runs after (e)'s diagnostics and B's and F's calibrations are committed,
  // holds exactly the variants of entries 1, 4 and 5 (A33 (g)), and runs once.
  const familyI = grid.some((g) => PUBLICATION_YEAR_FAMILIES.includes(g.family));
  if (familyI) {
    const order = a33OrderProblems(grid);
    const msg = `family ${PUBLICATION_YEAR_FAMILIES.join(", ")}'s grid runs only after (e)'s diagnostics and B's and F's calibrations are committed (amendment A33, order of Stage 2): ${order.join("; ")}`;
    if (order.length && !args.dryRun) throw new Error(`refusing to run: ${msg}`);
    console.log(order.length ? `order: a real run would be REFUSED now: ${msg}` : `order (amendment A33): ${A33_ORDER_FILES.join(", ")} committed`);
    const variants = a33GridProblems(grid, ledgerNow);
    const vmsg = `family ${PUBLICATION_YEAR_FAMILIES.join(", ")}'s grid holds the publication-year variants of entries 1, 4 and 5, each once, and no other trial (amendment A33 (g)): ${variants.join("; ")}`;
    if (variants.length && !args.dryRun) throw new Error(`refusing to run: ${vmsg}`);
    console.log(variants.length ? `trials: a real run would be REFUSED now: ${vmsg}` : `trials (amendment A33 (g)): the publication-year variants of entries ${A33_G_ENTRIES.map((h) => h.slice(0, 12)).join(", ")}, each once`);
    const familyLines = parseFamilyLines(readFileSync(FAMILIES, "utf8"));
    const later = laterStepProblems(3, "family I's grid (step 3)", { root: ROOT, cacheRoot: V2_CACHE, git: realGit, trials: ledgerNow, lines: familyLines });
    const lmsg = `step 3 of amendment A33's order of Stage 2 runs before family H's grid: ${later.join("; ")}`;
    if (later.length && !args.dryRun) throw new Error(`refusing to run: ${lmsg}`);
    console.log(later.length ? `order: a real run would be REFUSED now: ${lmsg}` : "order (amendment A33): no later step has run or started");
    const outFile = explorationFileFor(gridRel);
    const once = a33RunOnceProblems(grid, { gridRel, outFile, rerun: args.rerun !== null, resume: args.resume, familyLines });
    const omsg = `step 3 of amendment A33's order of Stage 2 runs once: ${once.join("; ")}`;
    if (once.length && !args.dryRun) throw new Error(`refusing to run: ${omsg}`);
    console.log(once.length ? `run once: a real run would be REFUSED now: ${omsg}` : `run once (amendment A33): ${GRID4_REL}, ${path.basename(outFile)} absent and never committed, --rerun not given, ${args.resume ? "--resume continues the run that started" : "no run started"}`);
  }

  // Ledger and family file: committed lines intact.
  const ledgerRel = path.relative(ROOT, LEDGER).split(path.sep).join("/");
  const famRel = path.relative(ROOT, FAMILIES).split(path.sep).join("/");
  const lc = checkLedgerAgainstHead(LEDGER, ledgerRel);
  const fc = checkFamiliesAgainstHead(FAMILIES, famRel);
  console.log(`ledger ${ledgerRel}: ${lc.lines} lines (${lc.committed} committed), append-only check passed; ${famRel}: ${fc.lines} lines`);

  // Panels: explore mode only, the ones this run reads.
  const panels = await loadExplorePanels({ panels: needed });
  const loaded = needed.map((id) => panels[id]!);
  for (const p of loaded) assertExplorePanel(p);
  for (const line of checkHoldoutRecord(panels)) console.log(`holdout ${line}`);
  const manifest = manifestHashes(loaded);
  console.log(`manifest: ${manifest.length} raw files used, each cached copy is a recorded version`);
  const manifestRel = path.relative(ROOT, MANIFEST_FILE).split(path.sep).join("/");
  const notCommitted = uncommittedSources(manifest, manifestRel);
  if (notCommitted.length) {
    const msg = `${notCommitted.length} raw file versions used are not in the committed ${manifestRel} (${notCommitted.slice(0, 5).join(", ")}${notCommitted.length > 5 ? ", ..." : ""}); commit the manifest first`;
    if (!args.dryRun) throw new Error(`refusing to run: ${msg}`);
    console.log(`manifest: a real run would be REFUSED now: ${msg}`);
  } else console.log(`manifest: every raw file version used is in the committed ${manifestRel}`);
  const stale = staleTerms(loaded, manifest);
  if (stale.length) {
    const msg = `${stale.length} raw files used have recorded licence terms that differ from the code's (amendment A11); ${staleTermsAdvice(stale)}; then commit ${manifestRel}:\n  ${stale.join("\n  ")}`;
    if (!args.dryRun) throw new Error(`refusing to run: ${msg}`);
    console.log(`manifest: a real run would be REFUSED now: ${msg}`);
  } else console.log("manifest: every raw file used records the licence terms the code states (amendment A11)");
  // A33 (g): each variant is reported beside its entry, so it reads the raw files its entry ran on.
  if (familyI) {
    const data = a33DataProblems(grid, manifest, parseFamilyLines(readFileSync(FAMILIES, "utf8")));
    const dmsg = `family ${PUBLICATION_YEAR_FAMILIES.join(", ")}'s variants read the raw files entries 1, 4 and 5 ran on (amendment A33 (g)): ${data.join("; ")}`;
    if (data.length && !args.dryRun) throw new Error(`refusing to run: ${dmsg}`);
    console.log(data.length ? `data: a real run would be REFUSED now: ${dmsg}` : `data (amendment A33 (g)): ${manifest.map((m) => `${m.key} ${m.sha256.slice(0, 12)}`).join(", ")}, the files entries 1, 4 and 5 ran on`);
  }
  const meta = {
    git: { head: cs.head, clean: cs.ok },
    gridSha256: fileSha(gridAbs),
    protocolSha256: fileSha(path.join(ROOT, "research", "v2", "PROTOCOL.md")),
    manifest,
  };

  if (args.dryRun) {
    await dryRun(grid, gridRel, panels, meta, args, seeds);
    return;
  }

  // Step 3 of A33's order: its start marked (git-ignored, never removed) and the run's lock taken before anything is
  // appended; its end marked after its report; the lock released when the run ends.
  const release = familyI ? startGrid4Run({ resume: args.resume, head: cs.head, argv }) : () => {};
  let result: ExploreResult;
  try {
    result = await runExploration({
      panels,
      grid,
      gridFile: gridRel,
      root: ROOT,
      ledgerFile: LEDGER,
      familiesFile: FAMILIES,
      outFile: explorationFileFor(gridRel),
      stride: 1,
      resume: args.resume,
      rerunReason: args.rerun ?? undefined,
      meta,
      log: (l) => console.log(l),
    });
    if (familyI) finishGrid4Run({ head: cs.head, appended: result.appended, skipped: result.skipped });
  } finally {
    release();
  }
  console.log(`done: ${result.appended} trials appended, ${result.skipped} resumed; EXPLORATORY results in ${path.relative(ROOT, explorationFileFor(gridRel))}`);
}

async function dryRun(
  grid: GridTrial[],
  gridRel: string,
  panels: Partial<Record<PanelId, ExplorePanel>>,
  meta: ExploreOptions["meta"],
  args: Args,
  seeds: { gridFile: string; trials: GridTrial[] }[],
): Promise<void> {
  console.log("\nDRY RUN: shapes only on real data (no statistic relating a predictor to an outcome)");
  const ids = PANEL_IDS.filter((id) => panels[id]);
  for (const id of ids) {
    const p = panels[id]!;
    const finiteExcess = p.members.reduce((n, m) => n + m.excess.reduce((c, v) => c + (Number.isFinite(v) ? 1 : 0), 0), 0);
    console.log(
      `  ${id} explore: ${p.members.length} members (${p.heldOut.length} held out), calendar ${p.months[0]}..${p.months[p.months.length - 1]}, readable from ${p.explorationFrom}, ${finiteExcess} finite member-months, digest ${p.quarantineDigest.slice(0, 12)}`,
    );
  }
  // A33 (g): a publication-year variant's shapes are those of the blanked copy it runs on (counts only).
  const thisYear = new Date().getUTCFullYear();
  const blankedShapes = new Map<PanelId, ExplorePanel>();
  for (const id of new Set(grid.filter((g) => g.blankBefore).map((g) => g.panel))) {
    const b = blankBeforePublicationYear(panels[id]!, thisYear);
    blankedShapes.set(id, b);
    const years = b.members.map((m) => m.publicationYear!);
    const finite = b.members.reduce((n, m) => n + m.excess.reduce((c, v) => c + (Number.isFinite(v) ? 1 : 0), 0), 0);
    const [w0, w1] = readableSpan(b.members.map((m) => m.excess));
    console.log(
      `  ${id} publication-year variant (amendment A33 (g)): ${b.members.length} members, each blanked before January of its paper's year (${Math.min(...years)} to ${Math.max(...years)}), readable ${b.months[w0]}..${b.months[w1]}, ${finite} finite member-months`,
    );
  }
  const ledger = readTrials(LEDGER);
  const caches = new Map<string, Map<string, Float64Array[]>>();
  let already = 0;
  console.log("  trials (scores only):");
  for (const g of grid) {
    const p = g.blankBefore ? blankedShapes.get(g.panel)! : panels[g.panel]!;
    const key = g.blankBefore ? `${g.panel} ${g.blankBefore}` : g.panel;
    if (!caches.has(key)) caches.set(key, new Map());
    const s = scoreShape(p, g.signal, g.event, caches.get(key)!);
    const spec = trialSpec(g, p);
    const hash = specHash(spec);
    const inLedger = ledger.some((t) => t.specHash === hash && t.metrics && t.quarantineDigest === p.quarantineDigest);
    if (inLedger) already++;
    const z = spec.extra!.crossSectional ? "cross-sectional" : String(spec.extra!.zStandardise);
    console.log(
      `    ${g.family} ${g.panel} ${g.signal.padEnd(12)} ${g.event.padEnd(11)} h${g.h} gap ${spec.extra!.gap ?? 0} z=${z} reach ${trialReach(spec)} cost ${spec.costsBp}bp${g.blankBefore ? ` blanked before ${g.blankBefore}` : ""}: scores for ${s.membersWithScore}/${p.members.length} members, ${s.months} usable months ${s.first ?? "-"}..${s.last ?? "-"}${inLedger ? " [ALREADY IN LEDGER]" : ""}`,
    );
    if (!s.months) throw new Error(`dry run: ${g.family}/${g.panel}/${g.signal} has no month with a usable score`);
  }
  console.log(`  ${already} of ${grid.length} grid trials are already in the ledger${already ? " (a real run would refuse without --resume or --rerun)" : ""}`);

  // The whole pipeline on synthetic panels with the real panels' shapes.
  const base = args.scratch ? path.resolve(args.scratch) : tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, "v2-explore-dry-"));
  const synth: Partial<Record<PanelId, ExplorePanel>> = {};
  for (const id of ids) synth[id] = syntheticPanel(panels[id]!, 20261222);
  console.log(`\nSYNTHETIC pipeline check (random returns and inputs on the real shapes; stride ${args.stride}) in ${dir}`);
  const files = { ledgerFile: path.join(dir, "trials.jsonl"), familiesFile: path.join(dir, "families.jsonl"), outFile: path.join(dir, "exploration.json") };
  const fams = familyOrder(grid);
  // Seed: every earlier grid whose trials the real ledger holds in this grid's families, cut to those families, run first on the same synthetic panels (amendment A20; review FET-3).
  for (const { gridFile: g, trials: seedGrid } of seeds) {
    await runExploration({ panels: synth, grid: seedGrid, gridFile: g, root: ROOT, ...files, outFile: path.join(dir, `seed-${path.basename(g)}`), stride: args.stride, meta: { ...meta, label: "SYNTHETIC dry-run seed: not results" } });
    console.log(`  seeded the scratch ledger with ${g}'s ${seedGrid.length} trials in this grid's families on the synthetic panels`);
  }
  const seededLines = existsSync(files.ledgerFile) ? parseLedger(readFileSync(files.ledgerFile, "utf8")).length : 0;
  const seededFams = existsSync(files.familiesFile) ? parseFamilyLines(readFileSync(files.familiesFile, "utf8")).length : 0;
  let n = 0;
  const r = await runExploration({
    panels: synth,
    grid,
    gridFile: gridRel,
    root: ROOT,
    ...files,
    stride: args.stride,
    meta: { ...meta, label: "SYNTHETIC dry-run check: not results" },
    onAppended: () => n++,
    log: (l) => {
      if (/re-scored and matched/.test(l)) console.log(`  ${l}`);
    },
  });
  if (seeds.some((x) => x.trials.length) && !r.families.some((f) => f.line.trials.length > grid.filter((g) => g.family === f.family).length)) throw new Error("dry run: the seeded trials were not in the family checks");
  const lines = parseLedger(readFileSync(files.ledgerFile, "utf8"));
  const famLines = parseFamilyLines(readFileSync(files.familiesFile, "utf8"));
  const out = JSON.parse(readFileSync(files.outFile, "utf8")) as ExplorationReport;
  if (lines.length !== seededLines + grid.length || n !== grid.length) throw new Error(`dry run: ${lines.length - seededLines} ledger lines for ${grid.length} trials`);
  if (famLines.length !== seededFams + fams.length) throw new Error("dry run: family lines missing");
  const familySize = r.families.reduce((a, f) => a + f.line.trials.length, 0);
  if (out.trials.length !== familySize || out.status !== "exploratory") throw new Error("dry run: exploration.json incomplete");
  for (const id of new Set(grid.map((g) => g.panel))) if (out.quarantine.panels[id]?.basis !== panels[id]!.basis) throw new Error(`dry run: exploration.json lacks ${id}'s basis text`);
  const withForecasts = lines.filter((t) => (t.metrics?.nForecasts ?? 0) > 0).length;
  const withBook = out.trials.filter((t) => t.book.n > 0).length;
  console.log(`  ledger: ${lines.length - seededLines} lines appended one per trial (after ${seededLines} seeded), chain valid; ${withForecasts} of ${lines.length} trials with scored forecasts, ${withBook} of ${out.trials.length} reported with book returns`);
  console.log(`  families: ${famLines.length - seededFams} summary lines (after ${seededFams} seeded), chain valid; report: ${out.trials.length} trials (families ${r.families.map((f) => `${f.family} ${f.line.trials.length}`).join(", ")}), quarantine digests and ${out.manifest.length} manifest hashes recorded`);
  console.log("  identity check: re-scoring the unshifted outcomes reproduced every observed score");
  let projected = r.evalSeconds;
  for (const f of r.families) {
    const drawsFull = Math.max(...f.result.calendars.map((c) => forwardDraws(c.L, f.result.G).length));
    const perDraw = f.seconds / Math.max(1, f.result.draws);
    projected += perDraw * drawsFull;
    console.log(
      `  family ${f.family}: ${f.result.familyTrials} trials, G ${f.result.G}, ${f.result.draws} draws in ${f.seconds.toFixed(1)} s; the real run has ${drawsFull} draws (about ${((perDraw * drawsFull) / 60).toFixed(1)} min); p ${f.line.realityCheck.pStatus}`,
    );
  }
  const directional = out.trials.filter((t) => t.event === "directional");
  if (directional.some((t) => !t.buyAndHold)) throw new Error("dry run: a directional trial has no buy-and-hold book");
  const withBh = lines.filter((t) => t.spec.event === "directional" && t.metrics && "bhNetSharpe" in t.metrics).length;
  console.log(`  directional trials: ${directional.length}, each with its buy-and-hold book in exploration.json and ${withBh} with bhNetSharpe in the ledger (amendment A5)`);
  const notConfirmed = out.trials.filter((t) => !t.selection.confirmable);
  const listed = out.shortlistByRule.find((t) => NOT_CONFIRMED_FAMILIES.includes(t.family));
  if (listed) throw new Error(`dry run: a family ${listed.family} trial is on the short list`);
  // A33 (g): the variants ran on the blanked synthetic copy, so their calendars start where its readable span does, and they carry A33's label.
  const variantLines = checkVariantRun(out, r.families, synth, thisYear);
  if (blankedShapes.size && !variantLines.length) throw new Error("dry run: no publication-year variant was reported");
  for (const l of variantLines) console.log(`  ${l}`);
  console.log(`  not confirmed (protocol section 5): ${notConfirmed.length} trials of families ${[...new Set(notConfirmed.map((t) => t.family))].join(", ") || "-"}, kept off the short list; each panel's basis text is in exploration.json (amendment A8)`);
  for (const t of out.shortlistByRule) {
    const want = shortlistStatus(t.family);
    if (t.provisional !== want.provisional || t.note !== want.note) throw new Error(`dry run: short-list entry ${t.specHash.slice(0, 12)} (family ${t.family}) is not marked as amendment A12 requires`);
  }
  const provisional = out.shortlistByRule.filter((t) => t.provisional).length;
  console.log(
    `  short list by rule (SYNTHETIC, not results): ${out.shortlistByRule.length} entries, ${provisional} provisional; every family ${PROVISIONAL_FAMILIES.join(", ")} entry is marked provisional: true with a note quoting amendment A12 (binding only if the Stage 2 null-size calibration supports its p); family ${NOT_CONFIRMED_FAMILIES.join(", ")} is never short-listed`,
  );
  console.log(`  evaluation ${r.evalSeconds.toFixed(1)} s; projected real run about ${(projected / 60).toFixed(1)} min`);
  console.log("\ndry run complete: nothing was written to research/v2/");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
