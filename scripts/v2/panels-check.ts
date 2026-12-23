// Shapes of the Signals v2 panels as exploration sees them: loaded from the
// cache in EXPLORE mode only (lib/v2/panels/index.ts loadExplorePanels, which
// applies lib/v2/quarantine.ts and the protocol's exploration windows). Prints
// shapes only: member counts, held-out ids, calendars, first and last months,
// finite and missing counts, inputs' spans, and counts of values outside a wide
// plausible range; each panel's basis text (the P3 and P4 one lists every
// short-rate splice with its measured gap in rate levels, amendment A8); and
// whether every raw file's manifest entry records the licence terms the code
// states (amendment A11). No statistic of any return is computed.
//
//   node --experimental-strip-types scripts/v2/panels-check.ts

import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { A24_PANEL_IDS, A24_PINS_FILE, checkHoldoutRecord, loadExplorePanels, manifestHashes, PRE_A24_PANEL_IDS, staleTerms, staleTermsAdvice, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import type { Month, PanelId } from "../../lib/v2/types.ts";

/** Plausible monthly excess returns: anything outside is counted (a parse check, not a statistic). */
const PLAUSIBLE: readonly [number, number] = [-0.6, 1.5];

type Shape = { first: Month | null; last: Month | null; finite: number; nanInside: number };

function shapeOf(months: Month[], v: Float64Array): Shape {
  let a = -1;
  let b = -1;
  let finite = 0;
  for (let k = 0; k < v.length; k++) {
    if (!Number.isFinite(v[k])) continue;
    finite++;
    if (a < 0) a = k;
    b = k;
  }
  return { first: a < 0 ? null : months[a], last: b < 0 ? null : months[b], finite, nanInside: a < 0 ? 0 : b - a + 1 - finite };
}

function printPanel(p: ExplorePanel): void {
  let outside = 0;
  for (const m of p.members) for (const v of m.excess) if (Number.isFinite(v) && (v < PLAUSIBLE[0] || v > PLAUSIBLE[1])) outside++;
  console.log(`${p.id} ${p.label} [${p.mode}]`);
  console.log(`  calendar ${p.months[0]}..${p.months[p.months.length - 1]} (${p.months.length} months); readable from ${p.explorationFrom}; quarantine digest ${p.quarantineDigest.slice(0, 16)}`);
  console.log(`  members ${p.members.length} explored, ${p.heldOut.length} held out${p.heldOut.length ? ` [${p.heldOut.join(", ")}]` : ""}; values outside ${PLAUSIBLE[0]}..${PLAUSIBLE[1]}: ${outside}`);
  for (const m of p.members) {
    const s = shapeOf(p.months, m.excess);
    const inputs = Object.entries(m.inputs).map(([k, v]) => {
      const t = shapeOf(p.months, v);
      return `${k} ${t.first ?? "-"}..${t.last ?? "-"} (${t.finite}, NaN inside ${t.nanInside})`;
    });
    console.log(`    ${m.id.padEnd(16)} excess ${s.first ?? "-"}..${s.last ?? "-"} finite ${String(s.finite).padStart(4)} NaN inside ${s.nanInside}${inputs.length ? `; ${inputs.join("; ")}` : ""}`);
  }
  console.log(`  sources: ${p.sources.map((s) => s.name).join(", ")}`);
  console.log(`  basis: ${p.basis}`);
}

function checkPanels(panels: Partial<Record<PanelId, ExplorePanel>>, ids: readonly PanelId[]): void {
  const loaded = ids.map((id) => panels[id]!);
  for (const p of loaded) printPanel(p);
  for (const line of checkHoldoutRecord(panels)) console.log(`holdout ${line}`);
  const used = manifestHashes(loaded);
  console.log(`manifest: the ${used.length} cached files the panels read are recorded versions`);
  const stale = staleTerms(loaded, used);
  if (stale.length) console.log(`manifest: ${stale.length} recorded licence terms differ from the code's (amendment A11; ${staleTermsAdvice(stale)}):\n  ${stale.join("\n  ")}`);
  else console.log("manifest: every file's recorded licence terms are the code's (amendment A11)");
}

async function main(): Promise<void> {
  // P1 to P11 first, so that a failure of P12 or P13 (for example a withdrawn A24 archive, A24's HON-04) hides nothing about them (review).
  checkPanels(await loadExplorePanels({ panels: PRE_A24_PANEL_IDS }), PRE_A24_PANEL_IDS);
  // P12 and P13 only once the A24 fetch has pinned their bytes (A25 R4).
  if (!existsSync(A24_PINS_FILE)) {
    console.log("P12 and P13 are not built: research/v2/a24-pins.json does not exist yet (the A24 fetch writes it)");
    return;
  }
  const a24 = A24_PANEL_IDS;
  try {
    checkPanels(await loadExplorePanels({ panels: a24 }), a24);
  } catch (error) {
    console.error(`P12 and P13: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
