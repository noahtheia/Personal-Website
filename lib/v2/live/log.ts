// The Signals v2 live log, research/v2/live-log.jsonl (research/v2/PROTOCOL.md
// amendment A41 (a)): one JSON object a line, append-only, each line carrying
// the SHA-256 of the one before it. Pure; no I/O.

import { createHash } from "node:crypto";
import type { Month } from "../types.ts";
import type { LiveForecast, LiveOutcome, LiveRecord } from "./engine.ts";
import type { LiveEntryId, LiveState } from "./rules.ts";

export const GENESIS = "0".repeat(64);

export type LogFile = { source: string; name: string; sha256: string };
export type LogPart = { forecast: LiveForecast | null; outcomes: LiveOutcome[]; record: LiveRecord };

export type AboutLine = { prev: string; kind: "about"; at: string; text: string[] };
export type AttemptLine = {
  prev: string;
  kind: "attempt";
  entry: LiveEntryId;
  /** Formation month t. */
  formation: Month;
  /** When the attempt started, UTC. */
  at: string;
  /** The commit whose code ran. */
  commit: string;
  /** Every file read, in the order it is added to the store. */
  files: LogFile[];
  problems: string[];
  /** Null when the attempt did not become the month's run. */
  run:
    | (LogPart & {
        state: LiveState;
        /** The members without a forecast. */
        without: string[];
        /** The full-panel log of P8 (entry 3 only). */
        fullPanel: LogPart | null;
        combined: { bookMonths: number; netSharpe: number | null };
      })
    | null;
};
export type LogLine = AboutLine | AttemptLine;

/** What the log is, where it differs from exploration, and what is not in it (its first line; "about" lines stand only before the first attempt). */
export const ABOUT: readonly string[] = [
  "The live log of Signals v2 (research/v2/PROTOCOL.md, amendments A33 (i) and (j), A35 and A41). Append-only; prev is the SHA-256 of the line before.",
  "Entry 3 is commodity reversal (P8, rev_12_60), confirmed at Stage 3. Entry 2 is bond carry (P13, carry), not confirmed at Stage 3 and never a call. Entries 1 and 5 have no live forecast in v2, because their data end in 2025-12.",
  "p is the probability, issued once, that a member's excess return over the months formation + gap + 1 to formation + gap + 3 is above the members' average; clim is the clipped climatology it is scored against. Entry 3 has a gap of 1 month and entry 2 of 3.",
  "The main log uses the members explored before Stage 3 and is the only one the call and withdrawal rules read. fullPanel is entry 3 on all 40 commodities, reported beside it.",
  "Entry 3's live book is scaled on returns one to three months older than the backtest's, because the T-bill rate is published later than the prices (A35 (d)). For the same reason its map learns from an outcome one or two months later than in exploration (A41 (c)).",
  "The books' monthly returns, their weights and the raw values are not published. The files' SHA-256 are.",
];

/** The second opening line: the label A33 requires (A42 (e)). */
export const ABOUT_LABEL: readonly string[] = [
  "Post hoc (A33): the following are \"post hoc (A33)\", because A33 set them after the exploration results were seen and before Stage 3: the rule that makes an entry a call or withdraws it, the predictions of the live Brier skill and net Sharpe, the held-out sets of entries 1, 3 and 5, and the combined book.",
];

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Parses the log; throws unless every line follows from the one before and the text ends with a line break. */
export function parseLog(text: string): LogLine[] {
  if (!text.endsWith("\n")) throw new Error("live log: the last line is not complete");
  let prev = GENESIS;
  let begun = false;
  return text
    .slice(0, -1)
    .split("\n")
    .map((raw, i) => {
      const line = JSON.parse(raw) as LogLine;
      if (line.prev !== prev) throw new Error(`live log: line ${i + 1} does not follow from the one before it (the log was edited, reordered or cut)`);
      if (!(line.kind === "about" ? !begun : line.kind === "attempt" && i > 0)) throw new Error(`live log: line ${i + 1} is of the wrong kind`);
      if (JSON.stringify(line) !== raw) throw new Error(`live log: line ${i + 1} is not in canonical form`);
      begun = line.kind === "attempt";
      prev = sha256(raw);
      return line;
    });
}

/** A log with its opening lines and no attempt. */
export const newLog = (at: string): string => [ABOUT, ABOUT_LABEL].reduce((text, t) => appendLine(text, { kind: "about", at, text: [...t] }), "");

export const attemptsOf = (lines: readonly LogLine[]): AttemptLine[] => lines.filter((l): l is AttemptLine => l.kind === "attempt");

/** The log's text with one more line. */
export function appendLine(text: string, line: Omit<AboutLine, "prev"> | Omit<AttemptLine, "prev">): string {
  if (text) parseLog(text);
  const prev = text ? sha256(text.slice(0, -1).split("\n").pop()!) : GENESIS;
  const next = `${text}${JSON.stringify({ prev, ...line })}\n`;
  parseLog(next);
  return next;
}
