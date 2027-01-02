import fs from "node:fs";
import path from "node:path";
import { normalizeCounty } from "./counties.ts";

export type VoltageClass = "<138 kV" | "138 kV" | "230 kV" | "345 kV+" | "unknown";

export type PowerProximity = {
  basis: "parcel" | "county centroid";
  substationMiles: number | null;
  substationKv: number | null;
  lineMiles: number | null;
  lineKv: number | null;
  lineClass: VoltageClass;
  line230Miles: number | null;
  nearPower: boolean;
  reasons: string[];
};

type CountyPower = {
  lat: number;
  lon: number;
  substationMiles: number | null;
  substationKv: number | null;
  lineMiles: number | null;
  lineKv: number | null;
  lineClass: VoltageClass;
  line230Miles: number | null;
  line230Kv: number | null;
};

type Lookup = {
  source: Record<string, string>;
  counts: Record<string, number>;
  counties: Record<string, CountyPower>;
};

let cached: Lookup | null = null;

export function loadPowerLookup(): Lookup {
  if (cached) return cached;
  const file = path.join(process.cwd(), "data", "farmland", "power-lookup.json");
  cached = JSON.parse(fs.readFileSync(file, "utf8")) as Lookup;
  return cached;
}

export function voltageClass(kv: number | null | undefined): VoltageClass {
  if (kv == null || !Number.isFinite(kv) || kv <= 0) return "unknown";
  if (kv >= 345) return "345 kV+";
  if (kv >= 230) return "230 kV";
  if (kv >= 138) return "138 kV";
  return "<138 kV";
}

function flag(subMiles: number | null, line230Miles: number | null, lineClass: VoltageClass, lineMiles: number | null): { nearPower: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (subMiles != null && subMiles <= 1) reasons.push(`within ${subMiles.toFixed(1)} mi of a substation`);
  const onHighVoltage = line230Miles != null && line230Miles <= 1;
  if (onHighVoltage) reasons.push(`near ${lineClass === "345 kV+" || (line230Miles != null && line230Miles <= 1) ? "230 kV+" : lineClass} line`);
  if (!onHighVoltage && lineMiles != null && lineMiles <= 1 && (lineClass === "230 kV" || lineClass === "345 kV+")) {
    reasons.push(`near ${lineClass} line`);
  }
  return { nearPower: reasons.length > 0, reasons };
}

/** County-centroid lookup. Parcel coordinates are not required. */
export function powerForCounty(county: string | null | undefined): PowerProximity | null {
  const name = normalizeCounty(county ?? "");
  const counties = loadPowerLookup().counties;
  const row = counties[name] ?? counties[name.replace("La Salle", "LaSalle")] ?? counties[name.replace(/\s+/g, "")];
  if (!row) return null;
  const lineClass = row.lineClass ?? voltageClass(row.lineKv);
  const marked = flag(row.substationMiles, row.line230Miles, lineClass, row.lineMiles);
  if (marked.nearPower && row.line230Kv != null && row.line230Kv >= 345) {
    marked.reasons = marked.reasons.map((reason) => reason.replace("230 kV+", "345 kV"));
  }
  return {
    basis: "county centroid",
    substationMiles: row.substationMiles,
    substationKv: row.substationKv,
    lineMiles: row.lineMiles,
    lineKv: row.lineKv,
    lineClass,
    line230Miles: row.line230Miles,
    nearPower: marked.nearPower,
    reasons: marked.reasons,
  };
}
