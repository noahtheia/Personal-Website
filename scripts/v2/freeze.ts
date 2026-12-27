// The freeze of signals v2 (step 8 of A33's order; research/v2/PROTOCOL.md
// sections 6 and 16, A36 (h)): research/v2/config-v2.json, built from the
// committed records by stage3-config.ts and written once.
//
//   npm run v2:freeze              shows what would be frozen and what would refuse; writes nothing
//   npm run v2:freeze -- --write   writes research/v2/config-v2.json
//
// THE SECOND NEEDS THE OWNER'S APPROVAL (A34 (a), A36). It reads no panel. The
// file is committed right after it is written; Stage 3 is a separate run with
// its own approval.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeOnce } from "./a33-diagnostics.ts";
import { historyProblem } from "./a33-order.ts";
import { realGit, type Git } from "./explore.ts";
import { buildConfig, CONFIG_REL, configText, type FrozenConfig } from "./stage3-config.ts";
import { earlierRun, preflight, REAL, type Where } from "./stage3.ts";

export type FreezeDeps = Partial<Where> & { git?: Git; now?: () => Date; log?: (line: string) => void };

/** Why the config would not be written: it exists or was committed before, or a tree, record, archive or earlier run that Stage 3 would refuse on. */
export function freezeRefusals(o: Where, git: Git): { refusals: string[]; head: string | null } {
  const pre = preflight(o, null, git);
  const refusals = pre.refusals.filter((r) => !r.startsWith(`${CONFIG_REL} does not exist`));
  if (existsSync(path.join(o.root, CONFIG_REL))) refusals.push(`${CONFIG_REL} exists: the method is already frozen`);
  else {
    const h = historyProblem(CONFIG_REL, git, "the method was frozen before");
    if (h) refusals.push(h);
  }
  return { refusals: [...new Set([...refusals, ...earlierRun(o, git)])], head: pre.cs.head };
}

export function freezeMain(argv: readonly string[], deps: FreezeDeps = {}): { status: 0 | 2; config: FrozenConfig; refusals: string[] } {
  const bad = argv.filter((x) => x !== "--write");
  if (bad.length) throw new Error(`freeze: unknown argument ${bad.join(" ")}`);
  const write = argv.includes("--write");
  const git = deps.git ?? realGit;
  const log = deps.log ?? ((l: string) => console.log(l));
  const o: Where = { root: deps.root ?? REAL.root, outFile: deps.outFile ?? REAL.outFile, workDir: deps.workDir ?? REAL.workDir, cacheDir: deps.cacheDir ?? REAL.cacheDir, archive: deps.archive };
  const { refusals, head } = freezeRefusals(o, git);
  if (write && refusals.length) throw new Error(`refusing to freeze:\n  ${refusals.join("\n  ")}`);
  const config = buildConfig(o.root, { frozenAt: (deps.now ?? (() => new Date()))().toISOString(), commit: head ?? "" });
  for (const e of config.entries) log(`entry ${e.entry}: ${e.spec.panel} ${e.spec.signal} h${e.spec.h} ${e.specHash.slice(0, 12)}, decided on ${e.stage3.decides}, p' = ${e.stage3.multiplier}p${e.stage3.sameSignDecides ? ", same sign required" : ""}`);
  log(`removed by the owner: entry ${config.removed.map((r) => r.entry).join(", ")}`);
  log(`Holm at ${config.holm.level}, m = ${config.holm.m}, bars ${config.holm.bars.map((b) => b.toFixed(4)).join(", ")}`);
  log(`${Object.keys(config.code).length} code files, ${config.rawFiles.length} raw files, protocol ${config.protocol.sha256.slice(0, 12)} (${config.protocol.bytes} bytes)`);
  if (!write) {
    log(refusals.length ? `PREVIEW, nothing written. A freeze would be REFUSED now:\n  ${refusals.join("\n  ")}` : "PREVIEW, nothing written. A freeze would not be refused now; it needs the owner's approval");
    return { status: refusals.length ? 2 : 0, config, refusals };
  }
  const text = configText(config);
  writeOnce(path.join(o.root, CONFIG_REL), text, CONFIG_REL);
  log(`wrote ${CONFIG_REL}, SHA-256 ${createHash("sha256").update(text).digest("hex")}; commit it`);
  return { status: 0, config, refusals: [] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = freezeMain(process.argv.slice(2)).status;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
