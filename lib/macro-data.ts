// The committed macro snapshots, loaded once per build and shared by the
// macro pages. Server-side only.

import globalJson from "@/data/macro-global.json";
import usJson from "@/data/macro-us.json";
import inflationJson from "@/data/inflation.json";
import type { InflationSnapshot } from "./inflation-stats";
import { buildPillar, PILLARS, type PillarKey, type PillarView, type Snapshots } from "./macro-pillars";
import type { SeriesSnapshot } from "./macro-series";

let snapshots: Snapshots | null = null;
const pillars = new Map<PillarKey, PillarView>();

export function macroSnapshots(): Snapshots {
  snapshots ??= {
    us: usJson as unknown as SeriesSnapshot,
    global: globalJson as unknown as SeriesSnapshot,
    inflation: inflationJson as unknown as InflationSnapshot,
  };
  return snapshots;
}

export function pillarView(key: PillarKey): PillarView {
  let view = pillars.get(key);
  if (!view) {
    view = buildPillar(key, macroSnapshots());
    pillars.set(key, view);
  }
  return view;
}

export function allPillarViews(): PillarView[] {
  return PILLARS.map((p) => pillarView(p.key));
}

/** Most recent retrieval across the US and global snapshots, as "17 Dec 2026". */
export function macroRetrieved(): string {
  const s = macroSnapshots();
  const latest = [s.us.generatedAt, s.global.generatedAt].sort().pop() ?? "";
  const d = new Date(latest);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
