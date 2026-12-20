// Pull the Atlanta Fed's GDPNow, the New York Fed Staff Nowcast and the
// Cleveland Fed's inflation nowcasts into data/macro-nowcast.json (readers in
// nowcast-sources.ts). All are keyless.
// A source that fails, or comes back shorter or older than the stored copy,
// keeps its stored quarters. Run: `npm run macro:nowcast`.

import path from "node:path";
import { readFileSync } from "node:fs";
import { ROOT, cleanPoints, mergeSnapshot, report, settle, writeSnapshot, type Fresh } from "./macro-common.ts";
import { CLEVELAND_PAGE, CLEVELAND_SERIES, GDPNOW_PAGE, NYFED_PAGE, assembleQuarters, fetchCleveland, fetchGdpnow, fetchNyfed, type GdpnowData } from "./nowcast-sources.ts";
import { trackedPath, type NowcastQuarter, type NowcastSnapshot, type NowcastSource } from "../lib/nowcast.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-nowcast.json");
const CLEVELAND_IDS = Object.values(CLEVELAND_SERIES);
const EXPECTED = ["gdpnow", "nyfed", "gdp_advance", ...CLEVELAND_IDS];

const CLEVELAND_NAMES: Record<string, string> = {
  clev_cpi: "CPI",
  clev_core_cpi: "core CPI",
  clev_pce: "PCE price index",
  clev_core_pce: "core PCE price index",
};

function readPrevious(): NowcastSnapshot | null {
  try {
    return JSON.parse(readFileSync(OUT, "utf8")) as NowcastSnapshot;
  } catch {
    return null;
  }
}

/** A source's part of each quarter, from this run or, where it failed, from the stored file. */
function pick(
  quarters: Map<string, NowcastQuarter>,
  from: NowcastQuarter[],
  parts: (keyof NowcastQuarter)[],
): void {
  for (const q of from) {
    const into = quarters.get(q.quarter) ?? { quarter: q.quarter, advance: null, advanceDate: null, gdpnow: [], gdpnowReleases: [], nyfed: [] };
    for (const part of parts) (into as Record<string, unknown>)[part] = q[part];
    quarters.set(q.quarter, into);
  }
}

async function main() {
  const prev = readPrevious();
  const [gdpnow, nyfed, cleveland] = await Promise.all([settle("gdpnow", fetchGdpnow), settle("nyfed", fetchNyfed), settle("cleveland", fetchCleveland)]);
  const freshQuarters = assembleQuarters(
    gdpnow.ok ? gdpnow.value : ({ updates: new Map(), advance: new Map() } satisfies GdpnowData),
    nyfed.ok ? nyfed.value : new Map(),
  );
  // Advance estimates come from GDPNow's file; without it, the stored ones still tell which quarter is being tracked.
  if (!gdpnow.ok) {
    const stored = new Map((prev?.quarters ?? []).map((q) => [q.quarter, q]));
    for (const q of freshQuarters) {
      q.advance = stored.get(q.quarter)?.advance ?? null;
      q.advanceDate = stored.get(q.quarter)?.advanceDate ?? null;
    }
  }

  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  if (gdpnow.ok) {
    fresh.set("gdpnow", {
      name: "GDPNow",
      source: "Federal Reserve Bank of Atlanta",
      sourceUrl: GDPNOW_PAGE,
      detail: "GDPNow model estimate of real GDP growth for the quarter being tracked, percent at a seasonally adjusted annual rate, after each update. Not an official forecast of the Atlanta Fed.",
      unit: "%",
      freq: "W",
      points: cleanPoints(trackedPath(freshQuarters, "gdpnow")),
    });
    fresh.set("gdp_advance", {
      name: "Real GDP, advance estimate",
      source: "BEA via Federal Reserve Bank of Atlanta",
      sourceUrl: GDPNOW_PAGE,
      detail: "BEA's first (advance) estimate of real GDP growth for each quarter, percent at a seasonally adjusted annual rate, as recorded in GDPNow's track record.",
      unit: "%",
      freq: "Q",
      points: cleanPoints(freshQuarters.flatMap((q) => (q.advance != null ? [[q.quarter, q.advance] as SeriesPoint] : []))),
    });
  } else {
    failures.set("gdpnow", gdpnow.error);
    failures.set("gdp_advance", gdpnow.error);
  }
  if (nyfed.ok) {
    fresh.set("nyfed", {
      name: "New York Fed Staff Nowcast",
      source: "Federal Reserve Bank of New York",
      sourceUrl: NYFED_PAGE,
      detail: "New York Fed Staff Nowcast of real GDP growth for the quarter being tracked, percent at a seasonally adjusted annual rate, weekly. Not an official forecast of the New York Fed.",
      unit: "%",
      freq: "W",
      points: cleanPoints(trackedPath(freshQuarters, "nyfed")),
    });
  } else {
    failures.set("nyfed", nyfed.error);
  }

  for (const id of CLEVELAND_IDS) {
    if (!cleveland.ok) {
      failures.set(id, cleveland.error);
      continue;
    }
    fresh.set(id, {
      name: `Inflation nowcast: ${CLEVELAND_NAMES[id]}`,
      source: "Federal Reserve Bank of Cleveland",
      sourceUrl: CLEVELAND_PAGE,
      detail: `Cleveland Fed nowcast of the month's change in the ${CLEVELAND_NAMES[id]}, percent month over month, seasonally adjusted, not annualized. Each month keeps its latest estimate: the one standing when the official figure came out, or today's for months not yet published. Not an official forecast of the Cleveland Fed.`,
      unit: "% m/m",
      freq: "M",
      points: cleanPoints(cleveland.value.get(id) ?? []),
    });
  }

  const { snapshot, refreshed, changed } = mergeSnapshot(prev, fresh, EXPECTED, failures);

  // Each source's quarters follow its flat series: where that kept the stored copy, so do they.
  const kept = new Set((snapshot.failures ?? []).map((f) => f.id));
  const quarters = new Map<string, NowcastQuarter>();
  const parts: Record<NowcastSource, (keyof NowcastQuarter)[]> = { gdpnow: ["gdpnow", "gdpnowReleases", "advance", "advanceDate"], nyfed: ["nyfed"] };
  for (const source of ["gdpnow", "nyfed"] as const) {
    pick(quarters, kept.has(source) ? (prev?.quarters ?? []) : freshQuarters, parts[source]);
  }
  const merged = [...quarters.values()]
    .filter((q) => q.gdpnow.length || q.nyfed.length)
    .sort((a, b) => a.quarter.localeCompare(b.quarter))
    .map((q) => ({ ...q, gdpnow: q.gdpnow.map(([d, v]) => [d, Number(v.toFixed(4))] as SeriesPoint), nyfed: q.nyfed.map(([d, v]) => [d, Number(v.toFixed(4))] as SeriesPoint) }));

  const quartersChanged = JSON.stringify(prev?.quarters ?? []) !== JSON.stringify(merged);
  const out: NowcastSnapshot = {
    ...snapshot,
    generatedAt: changed || quartersChanged ? new Date().toISOString() : snapshot.generatedAt,
    quarters: merged,
  };
  if (changed || quartersChanged) writeSnapshot(OUT, out);
  report(out, EXPECTED, refreshed);
  const current = merged.find((q) => q.advance == null);
  if (current) {
    const last = (p: SeriesPoint[]) => (p.length ? `${p[p.length - 1][1].toFixed(2)}% on ${p[p.length - 1][0]}` : "—");
    console.log(`${current.quarter}: GDPNow ${last(current.gdpnow)}, New York Fed ${last(current.nyfed)}`);
  }
  if (!changed && !quartersChanged) console.log("No change.");
  if (refreshed === 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
