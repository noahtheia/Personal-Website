// Amendment A24 (A30): the pins and the shape report written by the one A24
// fetch (npm run v2:fetch:fred, which runs scripts/v2/fetch.ts --only fred,aqr).
//
// research/v2/a24-pins.json lists the SHA-256 of every file P12, P13 and the
// Century replication read (A25 R4); written once, never changed by a later
// fetch. research/v2/a24-shapes.json is the shape report: every declared id
// with its holdout status; for each exploration member, its first and last
// month with a return; the count of exploration members with a return in each
// month (as runs) over exploreSpan, the months in which any exploration member
// has one; the computed exploration window. It is built from the
// explore-mode panels, so it reads no held-out member, and it holds no value,
// mean, standard deviation or other statistic of a return or rate.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Month } from "../types.ts";
import type { ExplorePanel, A24Pins } from "./index.ts";
import { a24DeclaredIds } from "./a24-holdouts.ts";
import { isHeldOut } from "../quarantine.ts";

export type A24Shape = {
  panel: "P12" | "P13";
  declared: { id: string; heldOut: boolean }[];
  /** Exploration members only: first and last month with a finite excess return (null when none). */
  explore: { id: string; first: Month | null; last: Month | null }[];
  /** Runs of the count of exploration members with a finite excess return: [from, to, count]. */
  exploreCounts: [Month, Month, number][];
  explorationFrom: Month;
  /** The first and last month in which any exploration member has a finite return (not the panel's calendar; review PAN-2). */
  exploreSpan: [Month, Month];
};

/** The shape of one explore-mode A24 panel. Only finiteness is read. */
export function a24Shape(p: Pick<ExplorePanel, "id" | "months" | "members" | "explorationFrom" | "mode" | "heldOut">): A24Shape {
  if (p.id !== "P12" && p.id !== "P13") throw new Error(`a24 shapes: ${p.id} is not an A24 panel`);
  if (p.mode !== "explore") throw new Error(`a24 shapes: ${p.id} is not in explore mode`);
  for (const m of p.members) if (isHeldOut(p.id, m.id)) throw new Error(`a24 shapes: ${p.id} ${m.id} is held out`);
  const declared = a24DeclaredIds()[p.id].map((id) => ({ id, heldOut: isHeldOut(p.id, id) }));
  const loaded = new Set(p.members.map((m) => m.id));
  for (const d of declared) if (!d.heldOut && !loaded.has(d.id)) throw new Error(`a24 shapes: ${p.id} ${d.id} is declared but not loaded`);
  const explore = p.members.map((m) => {
    let first: Month | null = null;
    let last: Month | null = null;
    for (let k = 0; k < p.months.length; k++) {
      if (!Number.isFinite(m.excess[k])) continue;
      first ??= p.months[k];
      last = p.months[k];
    }
    return { id: m.id, first, last };
  });
  // Only the span in which some exploration member has a return (review PAN-2, QRT-1): no run, and no calendar bound, reaches a month set by anything else.
  const count = (k: number) => p.members.reduce((n, m) => n + (Number.isFinite(m.excess[k]) ? 1 : 0), 0);
  let k0 = 0;
  while (k0 < p.months.length && !count(k0)) k0++;
  let k1 = p.months.length - 1;
  while (k1 >= k0 && !count(k1)) k1--;
  if (k0 > k1) throw new Error(`a24 shapes: ${p.id} has no exploration member with a return`);
  const exploreCounts: [Month, Month, number][] = [];
  for (let k = k0; k <= k1; k++) {
    const n = count(k);
    const run = exploreCounts[exploreCounts.length - 1];
    if (run && run[2] === n) run[1] = p.months[k];
    else exploreCounts.push([p.months[k], p.months[k], n]);
  }
  return { panel: p.id, declared, explore, exploreCounts, explorationFrom: p.explorationFrom, exploreSpan: [p.months[k0], p.months[k1]] };
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 1)}\n`);
  renameSync(tmp, file);
}

export const A24_PINS_ABOUT =
  "Amendment A25, R4 (research/v2/PROTOCOL.md section 11): the one version of each AQR workbook and FRED series that grid 3, any re-scoring and Stage 3 read, by file name and SHA-256. The bytes are in the git-ignored .cache/v2/<source>/archive/<sha256><ext>; the builders read them through loadArchived, which checks the hash. Written once by the A24 fetch, after P12 and P13 were built and checked from these bytes, and never changed. No later run fetches these files (A30): npm run v2:fetch:fred -- --cached rebuilds the report from these bytes, and records the code's licence terms for a pinned file whose recorded terms differ as a new manifest entry made from its archived copy (A11). holdoutCommit is the commit that held P12's and P13's recorded lists (research/v2/holdout.json) when the bytes were fetched (A25 R2); changedSinceEarlierAttempt lists the AQR files whose bytes differ from those an earlier, interrupted attempt recorded (A30).";

/**
 * Writes research/v2/a24-pins.json once; when it exists, it must pin the same
 * bytes (else throws), and is left as it is, with the first run's holdout
 * commit and changedSinceEarlierAttempt. Returns whether it was written now.
 */
export function writeA24Pins(file: string, pins: Omit<A24Pins, "about" | "pinnedAt">, now: () => Date = () => new Date()): boolean {
  if (existsSync(file)) {
    const had = JSON.parse(readFileSync(file, "utf8")) as A24Pins;
    const same = had.fredVintage === pins.fredVintage && JSON.stringify(had.aqr) === JSON.stringify(pins.aqr) && JSON.stringify(had.fred) === JSON.stringify(pins.fred);
    if (!same) throw new Error(`a24 pins: ${path.basename(file)} already pins other versions; the pins are never changed (A25 R4)`);
    return false;
  }
  writeJson(file, {
    about: A24_PINS_ABOUT,
    fredVintage: pins.fredVintage,
    pinnedAt: now().toISOString(),
    holdoutCommit: pins.holdoutCommit,
    changedSinceEarlierAttempt: pins.changedSinceEarlierAttempt,
    aqr: pins.aqr,
    fred: pins.fred,
  });
  return true;
}

export const A24_SHAPES_ABOUT =
  "Amendment A30's shape report for P12 and P13 (research/v2/PROTOCOL.md section 11), from the explore-mode panels built on the pinned bytes: every declared id with its holdout status; for each exploration member, its first and last month with a return; runs of the count of exploration members with a return ([from, to, count]); exploreSpan, the first and last month in which any exploration member has a return; the computed exploration window (A26). No value or statistic of a return or rate; no held-out member is read.";

/** The extra counts and names A26 and A30 ask the fetch to report: no value. */
export type A24FetchNotes = {
  /** A26: months the same-named SMB, UMD and HML Devil sheets agree across the three workbooks, exploration countries only (counts). */
  agreement: string[];
  /** A30: the Century workbook's sheet names, read from xl/workbook.xml only. */
  centurySheets: string[];
  /** FEA-02: files fetched by an earlier, interrupted attempt whose bytes changed by this one (AQR only; a FRED change stops the fetch). */
  changedSinceEarlierAttempt: string[];
};

export function writeA24Shapes(file: string, shapes: A24Shape[], notes: A24FetchNotes): void {
  writeJson(file, { about: A24_SHAPES_ABOUT, panels: Object.fromEntries(shapes.map((s) => [s.panel, s])), ...notes });
}
