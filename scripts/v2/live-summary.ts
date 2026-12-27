// data/signals-v2.json, what the Signals pages show of Signals v2: each frozen
// entry's exploration and held-out results (research/v2/config-v2.json and
// stage3.json) and its live state from the log (lib/v2/live/view.ts has the
// shape). The live runner rewrites it after each attempt.
//
//   npm run v2:live-summary     write it from the committed files

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attemptsOf, parseLog, type LogLine } from "../../lib/v2/live/log.ts";
import { LIVE_ENTRIES, stateAfter, type LiveEntryId } from "../../lib/v2/live/rules.ts";
import { NO_RECORD, type SignalsV2, type V2Entry, type V2EntryId, type V2Live } from "../../lib/v2/live/view.ts";
import type { Month } from "../../lib/v2/types.ts";
import { ROOT } from "../macro-common.ts";
import { POST_HOC_A33_LABEL } from "./explore.ts";

const V2 = path.join(ROOT, "research", "v2");

type Pair = [number, number];
type Score = { key: string; members: { withReturns: number }; forecast: { firstMonth: Month; lastMonth: Month; bss: number }; book: { netSharpe: number; netMaxDrawdown: number; dsr: number }; placebo: { p: number }; deflation: { trials: number } };
type Report = {
  runAt: string;
  results: {
    verdicts: { entry: V2EntryId; verdict: string; holm: { pPrime: number; bar: number }; prediction: { bss: Pair; netSharpe: Pair } }[];
    scores: Score[];
    combinedBook: { predictedNetSharpe: { live: Pair }; books: { signal: string; book: { net: { sharpe: number } } }[] };
  };
};
type Config = { entries: { entry: V2EntryId; exploration: { metrics: { bss: number; netSharpe: number } } }[] };

const readJson = <T>(name: string): T => JSON.parse(readFileSync(path.join(V2, name), "utf8")) as T;

function liveOf(id: LiveEntryId, lines: readonly LogLine[]): V2Live {
  const runs = attemptsOf(lines).filter((l) => l.entry === id && l.run);
  const last = runs[runs.length - 1]?.run;
  const newest = [...runs].reverse().find((l) => l.run!.forecast);
  const f = newest?.run?.forecast;
  return {
    state: last?.state ?? stateAfter(LIVE_ENTRIES[id], null, NO_RECORD),
    latest: f ? { formation: f.formation, issuedAt: newest!.at, clim: f.clim, members: Object.entries(f.p).map(([m, p]) => ({ id: m, p })).sort((a, b) => b.p - a.p || (a.id < b.id ? -1 : 1)), without: newest!.run!.without } : null,
    record: last?.record ?? NO_RECORD,
    fullPanel: id === 3 ? (last?.fullPanel?.record ?? NO_RECORD) : null,
  };
}

export function summaryOf(lines: readonly LogLine[], report: Report = readJson("stage3.json"), config: Config = readJson("config-v2.json")): SignalsV2 {
  const score = (key: string): Score => {
    const s = report.results.scores.find((x) => x.key === key);
    if (!s) throw new Error(`live summary: stage3.json has no score ${key}`);
    return s;
  };
  const entries = report.results.verdicts
    .map((v): V2Entry => {
      const s = score(`entry-${v.entry}`);
      const e = config.entries.find((x) => x.entry === v.entry)!.exploration.metrics;
      const since = v.entry === 1 ? score("entry-1-variant") : null;
      return {
        entry: v.entry,
        explored: { bss: e.bss, netSharpe: e.netSharpe },
        heldOut: {
          bss: s.forecast.bss,
          netSharpe: s.book.netSharpe,
          confirmed: v.verdict === "confirmed",
          members: s.members.withReturns,
          months: [s.forecast.firstMonth, s.forecast.lastMonth],
          p: v.holm.pPrime,
          bar: v.holm.bar,
          netMaxDrawdown: s.book.netMaxDrawdown,
          deflatedSharpe: s.book.dsr,
        },
        predicted: { bss: v.prediction.bss, netSharpe: v.prediction.netSharpe },
        sincePublication: since ? { bss: since.forecast.bss, netSharpe: since.book.netSharpe, p: since.placebo.p } : null,
        live: v.entry === 2 || v.entry === 3 ? liveOf(v.entry, lines) : null,
      };
    })
    .sort((a, b) => a.entry - b.entry);
  const runs = attemptsOf(lines).filter((l) => l.run);
  return {
    about: "Signals v2 for the Signals pages: derived statistics from research/v2/stage3.json, config-v2.json and live-log.jsonl. Written by scripts/v2/live-summary.ts; do not edit.",
    label: `${POST_HOC_A33_LABEL}: each live entry's state and its rule, predicted, combined, and the held-out sets of entries 1, 3 and 5`,
    testedOn: report.runAt.slice(0, 10),
    trials: score("entry-3").deflation.trials,
    entries,
    combined: {
      heldOutNetSharpe: report.results.combinedBook.books.find((b) => b.signal === "combined_book")!.book.net.sharpe,
      predictedLiveNetSharpe: report.results.combinedBook.predictedNetSharpe.live,
      live: runs[runs.length - 1]?.run?.combined ?? { bookMonths: 0, netSharpe: null },
    },
  };
}

export const buildSummary = (lines: readonly LogLine[]): string => `${JSON.stringify(summaryOf(lines), null, 1)}\n`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const log = path.join(V2, "live-log.jsonl");
  writeFileSync(path.join(ROOT, "data", "signals-v2.json"), buildSummary(existsSync(log) ? parseLog(readFileSync(log, "utf8")) : []));
  console.log("wrote data/signals-v2.json");
}
