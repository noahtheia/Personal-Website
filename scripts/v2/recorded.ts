// The recorded raw files Stage 3 reads, and the check that the cache's archive
// holds each of them (research/v2/PROTOCOL.md sections 13 and 15, amendments
// A33 (h) and A35 (e)). A source's latest cached copy is overwritten by its next
// fetch; the archive (.cache/v2/<source>/archive/<sha256><ext>) keeps every
// version, and Stage 3 reads only that. So before any later fetch of a source
// P8 or P9 reads, the check confirms that the archive has the version
// exploration read or, if not, copies the latest cached file there after
// checking its hash. It never replaces or deletes a file.
//
// It hashes files and compares names; it parses none of them. Used by
// scripts/v2/fetch-common.ts (fetchToCache) and scripts/v2/archive-check.ts, so
// it imports nothing from either.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type RecordedFile = { source: string; name: string; sha256: string };

/**
 * The files P8 and P9 read, at the versions exploration-2.json, exploration-4.json
 * and exploration-5.json record (recorded.test.ts checks they agree): the Pink
 * Sheet workbook and French's three-factor file (the T-bill rate) for P8, OSAP's
 * returns and SignalDoc.csv for P9. P13's files and the Century workbook are
 * pinned in research/v2/a24-pins.json (pinnedStage3Files).
 */
export const P8_P9_RECORDED: readonly RecordedFile[] = [
  { source: "worldbank", name: "CMO-Historical-Data-Monthly.xlsx", sha256: "d7a0549513bec7dc4e3d86973f9ff723082cfd045b2c4a3283b6a4088ecc4e14" },
  { source: "french", name: "F-F_Research_Data_Factors_CSV.zip", sha256: "f1a8f8fbe751f733e5d4382744cbf0732160a288f10af8aba400867d8fa029ba" },
  { source: "osap", name: "PredictorLSretWide.parquet", sha256: "fc01df25d4383153cb3ae9e0dd730cc34b6d15a5207abeff09f34beda45bca58" },
  { source: "osap", name: "SignalDoc.csv", sha256: "0ceb11020c2138c2477b732948beaac2e67ccaad8428753e3a79af2bb5ea0178" },
];

/** The one AQR workbook Stage 3 reads (F's Century check, A28). */
export const CENTURY_NAME = "Century-of-Factor-Premia-Monthly.xlsx";

/** The files Stage 3 reads under R4's pins: every FRED file (P13) and the Century workbook. */
export function pinnedStage3Files(pins: { aqr: Readonly<Record<string, string>>; fred: Readonly<Record<string, string>> }): RecordedFile[] {
  const century = pins.aqr[CENTURY_NAME];
  if (!century) throw new Error(`recorded: a24-pins.json has no pin for ${CENTURY_NAME}`);
  return [{ source: "aqr", name: CENTURY_NAME, sha256: century }, ...Object.keys(pins.fred).sort().map((name) => ({ source: "fred", name, sha256: pins.fred[name] }))];
}

export type ArchiveRow = RecordedFile & {
  /** held: the archive already had the version; copied: this check put it there from the latest cached copy; problem: neither has it, or the archive's copy has other bytes. */
  status: "held" | "copied" | "problem";
  problem: string | null;
  bytes: number | null;
};

const sha256Of = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

/** The archive's path of a version (fetch-common.ts recordInManifest writes it, loadArchived reads it). */
export function archivePath(f: RecordedFile, cacheDir: string): string {
  if (!/^[\w.-]+$/.test(f.source) || !/^[\w.-]+$/.test(f.name)) throw new Error(`recorded: bad source or name ${f.source}/${f.name}`);
  if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error(`recorded: ${f.source}/${f.name}: ${f.sha256} is not a SHA-256`);
  return path.join(cacheDir, f.source, "archive", `${f.sha256}${path.extname(f.name)}`);
}

/** One file's check (A35 (e)). */
export function checkRecordedFile(f: RecordedFile, cacheDir: string): ArchiveRow {
  const file = archivePath(f, cacheDir);
  const bad = (problem: string): ArchiveRow => ({ ...f, status: "problem", problem, bytes: null });
  if (existsSync(file)) {
    const buf = readFileSync(file);
    const got = sha256Of(buf);
    return got === f.sha256 ? { ...f, status: "held", problem: null, bytes: buf.length } : bad(`the archived copy hashes to ${got.slice(0, 12)}, not ${f.sha256.slice(0, 12)}`);
  }
  const latest = path.join(cacheDir, f.source, f.name);
  if (!existsSync(latest)) return bad("it is in neither the archive nor the cache");
  const buf = readFileSync(latest);
  const got = sha256Of(buf);
  if (got !== f.sha256) return bad(`it is not in the archive, and the cached copy is another version (${got.slice(0, 12)}, not ${f.sha256.slice(0, 12)})`);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, buf);
  renameSync(tmp, file);
  const back = sha256Of(readFileSync(file));
  return back === f.sha256 ? { ...f, status: "copied", problem: null, bytes: buf.length } : bad(`the copy written to the archive hashes to ${back.slice(0, 12)}`);
}

export function checkArchive(files: readonly RecordedFile[], cacheDir: string): ArchiveRow[] {
  return files.map((f) => checkRecordedFile(f, cacheDir));
}

/** Throws unless the archive holds every file (after the check's own copies), naming each that it does not. */
export function requireArchived(files: readonly RecordedFile[], cacheDir: string, why: string): ArchiveRow[] {
  const rows = checkArchive(files, cacheDir);
  const bad = rows.filter((r) => r.status === "problem");
  if (bad.length) throw new Error(`${why}: ${bad.map((r) => `${r.source}/${r.name}: ${r.problem}`).join("; ")} (A33 (h), A35 (e)); restore the recorded version first`);
  return rows;
}
