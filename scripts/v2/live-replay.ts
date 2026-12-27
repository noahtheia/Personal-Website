// The live log as a replay (research/v2/PROTOCOL.md amendment A41 (a)): the two
// entries' stores and books, rebuilt from the recorded raw files and from the
// files of every line of the log, in order. Reads files through the loader it is
// given and fetches nothing.

import { readXlsx } from "../macro-common.ts";
import { combinedLive, liveBook, type LiveBook } from "../../lib/v2/live/engine.ts";
import type { AttemptLine, LogFile, LogPart } from "../../lib/v2/live/log.ts";
import { FIRST_LIVE, LIVE_ENTRIES, stateAfter, type LiveEntryId, type LiveState } from "../../lib/v2/live/rules.ts";
import { fullPanel, mainPanel, P13_LIVE_SERIES, p13Store, p8Store, withoutPrice, type P13Store, type P8Store } from "../../lib/v2/live/store.ts";
import { singleCommodityPanelFrom, type RiskFree } from "../../lib/v2/panels/commodities.ts";
import { firstTable, monthlyColumn } from "../../lib/v2/panels/french.ts";
import { readA24Pins } from "../../lib/v2/panels/index.ts";
import type { Month } from "../../lib/v2/types.ts";
import { P8_P9_RECORDED, type RecordedFile } from "./recorded.ts";
import { fredFileName, FRED_SOURCE, parseCanonical } from "./sources/fred.ts";
import { FRENCH_SOURCE, frenchZipTexts, parseFrenchText } from "./sources/french.ts";
import { parseIndexWeightNames, parseMonthlyPrices, WB_SOURCE, type WorldBankPrices } from "./sources/worldbank.ts";

export type LoadFile = (f: LogFile) => Buffer;

/** The recorded files the live log starts from: P8's workbook and T-bill file, and P13's two rates of each explored member (A41 (i)). */
export function liveRecorded(pinsFile?: string): RecordedFile[] {
  const pins = readA24Pins(pinsFile);
  if (!pins) throw new Error("live: research/v2/a24-pins.json does not exist (A25 R4)");
  const fred = P13_LIVE_SERIES.map((id) => ({ source: FRED_SOURCE, name: fredFileName(id), sha256: pins.fred[fredFileName(id)] }));
  return [...P8_P9_RECORDED.filter((f) => f.source === WB_SOURCE || f.source === FRENCH_SOURCE), ...fred];
}

const seriesOf = (f: LogFile): string => f.name.slice(0, f.name.indexOf(".v"));

export const readWorkbook = (buf: Buffer): WorldBankPrices => parseMonthlyPrices(readXlsx(buf));

export function readTbill(buf: Buffer): RiskFree {
  const texts = [...frenchZipTexts(buf).values()];
  if (texts.length !== 1) throw new Error(`the three-factor zip holds ${texts.length} files`);
  return monthlyColumn(firstTable(parseFrenchText(texts[0]), "monthly", "ff3"), "RF", "ff3");
}

export type NewAttempt = Pick<AttemptLine, "entry" | "formation" | "files"> & { isRun: boolean };
export type Applied = { run: AttemptLine["run"]; problems: string[] };

export type Replay = {
  /** Adds an attempt's files to its entry's store and, if it is the month's run, computes it. */
  apply: (a: NewAttempt) => Applied;
};

/** The stores and books at the end of the exploration calendars. */
export function startReplay(recorded: readonly RecordedFile[], load: LoadFile): Replay {
  const one = (source: string) => {
    const hits = recorded.filter((f) => f.source === source);
    if (hits.length !== 1) throw new Error(`live: ${hits.length} recorded files of ${source}, not one`);
    return load(hits[0]);
  };
  const book = readXlsx(one(WB_SOURCE));
  const prices = parseMonthlyPrices(book);
  const rf = readTbill(one(FRENCH_SOURCE));
  const p8: P8Store = p8Store(singleCommodityPanelFrom({ ...prices, weightNames: parseIndexWeightNames(book) }, rf, []), { prices, rf });
  const p13: P13Store = p13Store(recorded.filter((f) => f.source === FRED_SOURCE).map((f) => parseCanonical(load(f), seriesOf(f))));

  const spec = (id: LiveEntryId) => ({ ...LIVE_ENTRIES[id], firstLive: FIRST_LIVE });
  const base = p8.raw(LIVE_ENTRIES[3].exploredTo);
  const main: Record<LiveEntryId, LiveBook> = {
    2: liveBook(mainPanel(p13.raw(LIVE_ENTRIES[2].exploredTo)), spec(2)),
    3: liveBook(mainPanel(base), spec(3)),
  };
  // The full-panel book holds held-out members, so nothing is computed on it before entry 3's first run.
  let full: LiveBook | null = null;
  const state: Record<LiveEntryId, LiveState | null> = { 2: null, 3: null };

  const finish = (entry: LiveEntryId, r: ReturnType<LiveBook["run"]>, fullPart: LogPart | null): AttemptLine["run"] => {
    const record = main[entry].record();
    state[entry] = stateAfter(LIVE_ENTRIES[entry], state[entry], record);
    return { ...r, record, state: state[entry], without: main[entry].members.filter((id) => !(r.forecast && id in r.forecast.p)), fullPanel: fullPart, combined: combinedLive([main[2], main[3]]) };
  };

  const commodity = (a: NewAttempt, t: Month): Applied => {
    const problems: string[] = [];
    const read = <T>(source: string, ext: string, parse: (b: Buffer) => T): T | undefined => {
      const f = a.files.find((x) => x.source === source && x.name.endsWith(ext));
      if (!f) return undefined;
      const buf = load(f);
      try {
        return parse(buf);
      } catch (error) {
        problems.push(`${f.name} could not be read: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    };
    const wb = read(WB_SOURCE, ".xlsx", readWorkbook);
    const bill = read(FRENCH_SOURCE, ".zip", readTbill);
    const lacking = p8.add({ prices: wb, rf: bill });
    if (lacking.length) problems.push(`the workbook has no series for ${lacking.join(", ")}`);
    if (!a.isRun) return { run: null, problems };
    if (!wb || !wb.months.includes(t)) throw new Error(`live: the run for ${t} has no workbook with that month`);
    const without = withoutPrice(wb, t);
    const raw = p8.raw(t);
    const r = main[3].run({ formation: t, panel: mainPanel(raw), without });
    full ??= liveBook(fullPanel(base), spec(3));
    const rFull = full.run({ formation: t, panel: fullPanel(raw), without });
    return { run: finish(3, r, { ...rFull, record: full.record() }), problems };
  };
  const bonds = (a: NewAttempt, t: Month): Applied => {
    p13.add(a.files.map((f) => parseCanonical(load(f), seriesOf(f))));
    if (!a.isRun) return { run: null, problems: [] };
    return { run: finish(2, main[2].run({ formation: t, panel: mainPanel(p13.raw(t)) }), null), problems: [] };
  };
  return { apply: (a) => (a.entry === 3 ? commodity(a, a.formation) : bonds(a, a.formation)) };
}

/** Where two values differ by more than rounding, as a path; null when they agree. */
export function firstDifference(a: unknown, b: unknown, at = ""): string | null {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 ? null : `${at}: ${a} and ${b}`;
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) {
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}/${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : `${at}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
}

/** Replays the log's attempts; throws when one no longer gives what its line says (A41 (a)). */
export function replayLog(lines: readonly AttemptLine[], recorded: readonly RecordedFile[], load: LoadFile): Replay {
  const r = startReplay(recorded, load);
  for (const l of lines) {
    const got = r.apply({ entry: l.entry, formation: l.formation, files: l.files, isRun: l.run !== null });
    // Through JSON, as the line was written.
    const d = firstDifference(JSON.parse(JSON.stringify(got.run)), l.run);
    if (d) throw new Error(`live: replaying the files does not give the logged run of entry ${l.entry} for ${l.formation} (${d}); nothing is issued`);
  }
  return r;
}
