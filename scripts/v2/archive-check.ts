// A33 (h)'s archive check, as amendment A35 (e) sets it (research/v2/PROTOCOL.md
// section 15): whether .cache/v2 still holds, under its SHA-256, every raw file
// Stage 3 reads. A file missing from the archive is copied there from the latest
// cached copy if that is the recorded version. It makes no request, and prints
// names, sizes and hashes only.
//
//   npm run v2:archive-check
//
// Exit status 1 when a file is missing or has other bytes: Stage 3 would refuse.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { readA24Pins } from "../../lib/v2/panels/index.ts";
import { V2_CACHE } from "./fetch-common.ts";
import { checkArchive, P8_P9_RECORDED, pinnedStage3Files, type ArchiveRow, type RecordedFile } from "./recorded.ts";

/** Every raw file Stage 3 reads: P8's and P9's four, P13's 74 and the Century workbook. */
export function stage3Files(pinsFile?: string): RecordedFile[] {
  const pins = readA24Pins(pinsFile);
  if (!pins) throw new Error("archive check: research/v2/a24-pins.json does not exist (A25 R4)");
  return [...P8_P9_RECORDED, ...pinnedStage3Files(pins)];
}

/** One line per source, then one per file that is not simply held. */
export function archiveLines(rows: readonly ArchiveRow[]): string[] {
  const sources = [...new Set(rows.map((r) => r.source))];
  const lines = sources.map((s) => {
    const of = rows.filter((r) => r.source === s);
    const n = (status: ArchiveRow["status"]) => of.filter((r) => r.status === status).length;
    const bytes = of.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
    return `${s}: ${of.length} recorded file${of.length === 1 ? "" : "s"}, ${n("held")} held, ${n("copied")} copied now, ${n("problem")} missing or wrong, ${bytes} bytes`;
  });
  for (const r of rows) {
    if (r.status === "copied") lines.push(`  copied into the archive: ${r.source}/${r.name} ${r.sha256.slice(0, 12)}`);
    if (r.status === "problem") lines.push(`  PROBLEM ${r.source}/${r.name} ${r.sha256.slice(0, 12)}: ${r.problem}`);
  }
  return lines;
}

export function archiveCheckMain(argv: readonly string[], o: { cacheDir?: string; pinsFile?: string; log?: (line: string) => void } = {}): number {
  if (argv.length) throw new Error(`archive check: unknown argument ${argv[0]} (it takes none)`);
  const log = o.log ?? ((l: string) => console.log(l));
  const rows = checkArchive(stage3Files(o.pinsFile), o.cacheDir ?? V2_CACHE);
  for (const l of archiveLines(rows)) log(l);
  const bad = rows.filter((r) => r.status === "problem").length;
  log(bad ? `${bad} of ${rows.length} recorded files are not in the archive: Stage 3 would refuse` : `the archive holds all ${rows.length} files Stage 3 reads, each under its recorded SHA-256`);
  return bad ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = archiveCheckMain(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
