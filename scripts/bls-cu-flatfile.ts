// BLS CPI-U flat files: https://download.bls.gov/pub/time.series/cu/
// cu.data.0.Current holds component-level monthly indexes; cu.data.1.AllItems has headline history.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { IndexPoint } from "../lib/inflation-stats.ts";

export const BLS_CU_BASE = "https://download.bls.gov/pub/time.series/cu";
export const BLS_USER_AGENT =
  process.env.BLS_USER_AGENT?.trim() ||
  "Personal-Website-Inflation-Fetch/1.0 (+https://github.com/noahtheia/Personal-Website; contact=noahtheia@users.noreply.github.com)";

const DATA_FILES = ["cu.data.0.Current", "cu.data.1.AllItems"] as const;

export type FlatFileSource = "direct" | "mirror";

function parseDataLines(text: string, want: Set<string>): Map<string, IndexPoint[]> {
  const out = new Map<string, IndexPoint[]>();
  for (const id of want) out.set(id, []);
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("series_id")) continue;
    const parts = line.split("\t");
    if (parts.length < 4) continue;
    const seriesId = parts[0]?.trim() ?? "";
    if (!want.has(seriesId)) continue;
    const year = parts[1]?.trim() ?? "";
    const period = parts[2]?.trim() ?? "";
    const raw = parts[3]?.trim() ?? "";
    if (!/^M(0[1-9]|1[0-2])$/.test(period)) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    out.get(seriesId)!.push({ date: `${year}-${period.slice(1)}`, value });
  }
  return out;
}

function dedupe(points: IndexPoint[]): IndexPoint[] {
  const m = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) m.set(p.date, Math.round(p.value * 1000) / 1000);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value }));
}

export function mergeIndexMaps(maps: Map<string, IndexPoint[]>[], ids: string[]): Map<string, IndexPoint[]> {
  const out = new Map<string, IndexPoint[]>();
  for (const id of ids) {
    const combined: IndexPoint[] = [];
    for (const m of maps) combined.push(...(m.get(id) ?? []));
    out.set(id, dedupe(combined));
  }
  return out;
}

function readLocalDataFile(file: string): string | null {
  const dirs = [
    process.env.BLS_CU_LOCAL_DIR?.trim(),
    path.join(process.cwd(), ".cache"),
  ].filter(Boolean) as string[];
  for (const dir of dirs) {
    const p = path.join(dir, file);
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  return null;
}

async function fetchUrl(url: string, timeout = 600_000): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    redirect: "follow",
    headers: { "user-agent": BLS_USER_AGENT, accept: "text/plain,*/*" },
  });
  const body = await res.text();
  if (!res.ok || body.includes("Access Denied")) {
    throw new Error(`${res.status} ${url} ${body.slice(0, 80).replace(/\s+/g, " ")}`);
  }
  return body;
}

function mirrorUrl(url: string): string | null {
  const base = process.env.BLS_FLATFILE_MIRROR?.trim();
  if (!base) return null;
  return base.endsWith("/") ? `${base}${url}` : `${base}/${url}`;
}

export async function fetchBlsCuFlatIndexes(
  seriesIds: string[],
  opts?: { minPoints?: number },
): Promise<{ byId: Map<string, IndexPoint[]>; source: FlatFileSource }> {
  const want = new Set(seriesIds);
  const maps: Map<string, IndexPoint[]>[] = [];
  let source: FlatFileSource = "direct";

  for (const file of DATA_FILES) {
    const direct = `${BLS_CU_BASE}/${file}`;
    let text: string | null = readLocalDataFile(file);
    if (text) {
      source = "direct";
    } else {
      try {
        text = await fetchUrl(direct);
      } catch {
        const mirrored = mirrorUrl(direct);
        if (mirrored) {
          try {
            text = await fetchUrl(mirrored);
            source = "mirror";
          } catch {
            text = null;
          }
        }
      }
    }
    if (!text) continue;
    maps.push(parseDataLines(text, want));
  }

  if (!maps.length) throw new Error("BLS CU flat files unavailable (direct and mirror failed)");
  const byId = mergeIndexMaps(maps, seriesIds);
  const min = opts?.minPoints ?? 120;
  for (const id of seriesIds) {
    if ((byId.get(id)?.length ?? 0) < min) {
      throw new Error(`BLS flat file ${id} returned ${byId.get(id)?.length ?? 0} points`);
    }
  }
  return { byId, source };
}