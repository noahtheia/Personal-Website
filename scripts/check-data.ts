// Reports how current the macro snapshots are (rules in lib/data-status.ts):
// a line per problem on the console, a table in the GitHub job summary, and an
// annotation per kind of problem. Exits 1 when a fetch has failed for
// PERSISTENT_FAILURE_DAYS or more in a row, which the fetch scripts themselves
// let pass because they keep the last good data. Late series are reported but
// do not fail the run: most wait on a source that has not published yet.
//
//   npm run data:check

import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DATASETS,
  PERSISTENT_FAILURE_DAYS,
  dataFreshness,
  needsAttention,
  statusCounts,
  type DataSnapshots,
  type FreshnessStatus,
  type SeriesFreshness,
} from "../lib/data-status.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function load(): DataSnapshots {
  const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));
  return Object.fromEntries(DATASETS.map((d) => [d.key, read(d.file)])) as DataSnapshots;
}

const LABEL: Record<FreshnessStatus, string> = {
  failing: "FAILING",
  retrying: "RETRYING",
  late: "LATE",
  current: "CURRENT",
};

const fileOf = (row: SeriesFreshness) => DATASETS.find((d) => d.key === row.dataset)!.file;

function detail(row: SeriesFreshness): string {
  if (row.failure) {
    const days = Math.floor(row.failure.days);
    return `failing since ${row.failure.since.slice(0, 10)} (${days} day${days === 1 ? "" : "s"}): ${row.failure.message}`;
  }
  if (row.ageDays == null) return "no data on file";
  return `${row.ageDays} days old (limit ${row.limitDays})`;
}

/** GitHub workflow command text: %, CR and LF must be escaped. */
const escapeCommand = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

function list(rows: SeriesFreshness[], limit = 12): string {
  const ids = rows.slice(0, limit).map((r) => `${r.dataset}:${r.id}`);
  return ids.join(", ") + (rows.length > limit ? ` and ${rows.length - limit} more` : "");
}

function main(): void {
  const now = new Date();
  const rows = dataFreshness(load(), now);
  const counts = statusCounts(rows);
  const problems = needsAttention(rows);
  const headline =
    `${rows.length} series: ${counts.current} current, ${counts.late} late, ` +
    `${counts.retrying} retrying, ${counts.failing} failing`;

  console.log(`Data status at ${now.toISOString()}: ${headline}.`);
  for (const r of problems) {
    console.log(`${LABEL[r.status].padEnd(8)} ${fileOf(r).padEnd(24)} ${r.id.padEnd(22)} latest ${r.latest ?? "—"}  ${detail(r)}`);
  }

  const failing = problems.filter((r) => r.status === "failing");
  const retrying = problems.filter((r) => r.status === "retrying");
  const late = problems.filter((r) => r.status === "late");
  if (process.env.GITHUB_ACTIONS) {
    // GitHub shows at most 10 annotations of each kind per step, so one per kind.
    if (failing.length) {
      console.log(
        `::error title=Data fetch failing::${escapeCommand(
          `${failing.length} series have failed to fetch for ${PERSISTENT_FAILURE_DAYS}+ days and are showing old data: ${list(failing)}`,
        )}`,
      );
    }
    if (retrying.length) {
      console.log(`::warning title=Data fetch failed::${escapeCommand(`${retrying.length} series failed to fetch this run: ${list(retrying)}`)}`);
    }
    if (late.length) {
      console.log(`::warning title=Data behind schedule::${escapeCommand(`${late.length} series are older than their source usually runs: ${list(late)}`)}`);
    }
  }

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    const lines = [`### Data status`, ``, `${headline}.`, ``];
    if (problems.length) {
      lines.push(`| Status | Series | File | Source | Latest | Detail |`, `|---|---|---|---|---|---|`);
      for (const r of problems) {
        lines.push(`| ${LABEL[r.status]} | ${cell(`${r.name} (${r.id})`)} | ${fileOf(r)} | ${cell(r.source)} | ${r.latest ?? "—"} | ${cell(detail(r))} |`);
      }
      lines.push(``);
    }
    lines.push(
      `A fetch failing for ${PERSISTENT_FAILURE_DAYS} days or more fails the run; late series are a warning. Rules: lib/data-status.ts.`,
      ``,
    );
    appendFileSync(summaryFile, lines.join("\n"));
  }

  if (failing.length) {
    console.error(`${failing.length} series have failed for ${PERSISTENT_FAILURE_DAYS} days or more.`);
    process.exitCode = 1;
  }
}

main();
